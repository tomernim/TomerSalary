/**
 * Zero-dependency syntax, XSS sink, financial-logging, and secret-scan linter.
 * Usage: npm run lint
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = ['src', 'public', 'scripts', 'tests'];
const EXTRA_CHECK_FILES = ['vite.config.js'];
const AUDITED_INNER_HTML_FILES = new Set([
  'src/main.js',
  'src/views/annualAuditView.js',
]);
const FORBIDDEN_SINK_PATTERNS = [
  { name: 'insertAdjacentHTML', re: /\binsertAdjacentHTML\s*\(/ },
  { name: 'outerHTML', re: /\.outerHTML\s*=/ },
  { name: 'document.write', re: /\bdocument\.write\s*\(/ },
  { name: 'eval()', re: /\beval\s*\(/ },
  { name: 'new Function()', re: /\bnew\s+Function\s*\(/ },
];
const UNESCAPED_INTERP_RE =
  /\$\{\s*(?!escapeHtml\(|safeHttpsUrl\(|format)[a-zA-Z_$][\w$]*\.(note|email|displayName|title|message)\b(?!\s*\?|\s*&&|\s*\|\|)/;
const CONSOLE_LOG_RE = /\bconsole\.log\s*\(/;
const CONSOLE_FINANCIAL_RE =
  /\bconsole\.(?:log|warn|error|info|debug)\s*\([^)]*\b(?:netSalary|grossTotal|hourlyRate|creditPoints|payslipAudit|bank)\b/;
const AIZA_SECRET_RE = /AIza[0-9A-Za-z_-]{20,}/;

function walk(dir, exts) {
  const full = join(ROOT, dir);
  if (!existsSync(full)) return [];
  const results = [];
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const abs = join(full, entry.name);
    if (entry.isDirectory()) {
      results.push(...walk(relative(ROOT, abs), exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(relative(ROOT, abs).replaceAll('\\', '/'));
    }
  }
  return results;
}

const errors = [];
const jsFiles = [
  ...SCAN_DIRS.flatMap((d) => walk(d, ['.js', '.mjs'])),
  ...EXTRA_CHECK_FILES.filter((f) => existsSync(join(ROOT, f))),
];

// 1. ESM-aware syntax check via node --check
for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', join(ROOT, file)], { stdio: 'pipe' });
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : String(err);
    errors.push(`[SYNTAX] ${file}: ${stderr}`);
  }
}

// 2. Source security / XSS / logging checks
const srcFiles = walk('src', ['.js', '.mjs']);
let innerHtmlAssignments = 0;

for (const file of srcFiles) {
  const content = readFileSync(join(ROOT, file), 'utf8');
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

    for (const rule of FORBIDDEN_SINK_PATTERNS) {
      if (rule.re.test(line)) {
        errors.push(`[XSS/DANGER] ${file}:${lineNo}: forbidden ${rule.name}`);
      }
    }

    if (/\.innerHTML\s*=/.test(line)) {
      innerHtmlAssignments += 1;
      if (!AUDITED_INNER_HTML_FILES.has(file)) {
        errors.push(`[INNER_HTML] ${file}:${lineNo}: innerHTML used outside audited allowlist`);
      }
      if (UNESCAPED_INTERP_RE.test(line)) {
        errors.push(`[UNESCAPED_HTML] ${file}:${lineNo}: potentially unescaped interpolation near innerHTML`);
      }
    }

    if (CONSOLE_LOG_RE.test(line)) {
      errors.push(`[CONSOLE_LOG] ${file}:${lineNo}: remove console.log from production src`);
    }

    if (CONSOLE_FINANCIAL_RE.test(line)) {
      errors.push(`[CONSOLE_FINANCIAL] ${file}:${lineNo}: financial field referenced in console output`);
    }
  }
}

// Check full src template literals for obvious unescaped user text interpolation
for (const file of srcFiles) {
  const content = readFileSync(join(ROOT, file), 'utf8');
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
    // Skip pure JS objects/strings where HTML tags aren't present
    if (!/[<>]/.test(line)) continue;
    if (UNESCAPED_INTERP_RE.test(line)) {
      errors.push(`[UNESCAPED_TEMPLATE] ${file}:${i + 1}: potentially unescaped field in HTML template: ${trimmed}`);
    }
  }
}

// 3. Secret scan (no AIza keys in tracked source/public/index/tests/scripts)
const secretScanFiles = [
  ...jsFiles,
  ...walk('public', ['.js', '.webmanifest', '.html', '.svg', '.json']),
  ...(existsSync(join(ROOT, 'index.html')) ? ['index.html'] : []),
  ...(existsSync(join(ROOT, '.env.example')) ? ['.env.example'] : []),
];

for (const file of secretScanFiles) {
  const content = readFileSync(join(ROOT, file), 'utf8');
  if (AIZA_SECRET_RE.test(content)) {
    errors.push(`[SECRET] ${file}: potential Google/Firebase API key (AIza...) detected`);
  }
}

if (errors.length > 0) {
  console.error(`Lint failed with ${errors.length} issue(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(
  `Lint passed: ${jsFiles.length} JS/MJS files syntax-checked, ${srcFiles.length} src files scanned, ${innerHtmlAssignments} audited innerHTML assignment(s), 0 secrets, 0 violations.`,
);
