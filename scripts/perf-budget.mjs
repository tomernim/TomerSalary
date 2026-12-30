/**
 * Zero-dependency production bundle performance budget check.
 * Measures gzip sizes of initial HTML, JS, CSS, and lazy chunks in dist/.
 * Usage: npm run build && npm run perf
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST_DIR = join(process.cwd(), 'dist');
const INDEX_PATH = join(DIST_DIR, 'index.html');

// Budgets (KB gzip, 1 KB = 1024 bytes)
const BUDGETS_KB = {
  html: Number(process.env.PERF_BUDGET_HTML_KB || 15),
  initialJs: Number(process.env.PERF_BUDGET_INITIAL_JS_KB || 350),
  initialCss: Number(process.env.PERF_BUDGET_CSS_KB || 60),
  totalJsInclFirebase: Number(process.env.PERF_BUDGET_TOTAL_JS_KB || 350),
};

if (!existsSync(INDEX_PATH)) {
  console.error('Missing dist/index.html. Run `npm run build` before `npm run perf`.');
  process.exit(1);
}

function resolveDistAsset(href) {
  if (!href || /^https?:\/\//i.test(href) || href.startsWith('//') || href.startsWith('data:')) {
    return null;
  }
  const clean = href.split('?')[0].split('#')[0];
  // Strip GitHub Pages subpath (/TomerSalary/) or leading ./ or /
  const stripped = clean
    .replace(/^\/TomerSalary\//, '')
    .replace(/^\.\//, '')
    .replace(/^\//, '');
  const full = join(DIST_DIR, ...stripped.split('/'));
  return existsSync(full) ? { rel: posix.normalize(stripped), full } : null;
}

function measureFile(absPath) {
  const buf = readFileSync(absPath);
  const gz = gzipSync(buf, { level: 9 });
  return { rawBytes: buf.length, gzBytes: gz.length };
}

function fmtKB(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

const htmlRaw = readFileSync(INDEX_PATH);
const htmlStr = htmlRaw.toString('utf8');
const htmlGz = gzipSync(htmlRaw, { level: 9 }).length;

const initialJsRefs = new Set();
const initialCssRefs = new Set();

for (const m of htmlStr.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
  const res = resolveDistAsset(m[1]);
  if (res && res.rel.endsWith('.js')) initialJsRefs.add(res.rel);
}
for (const m of htmlStr.matchAll(/<link\b[^>]*rel=["']modulepreload["'][^>]*href=["']([^"']+)["'][^>]*>/gi)) {
  const res = resolveDistAsset(m[1]);
  if (res && res.rel.endsWith('.js')) initialJsRefs.add(res.rel);
}
for (const m of htmlStr.matchAll(/<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']modulepreload["'][^>]*>/gi)) {
  const res = resolveDistAsset(m[1]);
  if (res && res.rel.endsWith('.js')) initialJsRefs.add(res.rel);
}
for (const m of htmlStr.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi)) {
  const res = resolveDistAsset(m[1]);
  if (res && res.rel.endsWith('.css')) initialCssRefs.add(res.rel);
}

let initialJsGz = 0;
let initialJsRaw = 0;
const initialJsDetails = [];
for (const rel of [...initialJsRefs].sort()) {
  const stats = measureFile(join(DIST_DIR, rel));
  initialJsGz += stats.gzBytes;
  initialJsRaw += stats.rawBytes;
  initialJsDetails.push({ rel, ...stats });
}

let initialCssGz = 0;
let initialCssRaw = 0;
const initialCssDetails = [];
for (const rel of [...initialCssRefs].sort()) {
  const stats = measureFile(join(DIST_DIR, rel));
  initialCssGz += stats.gzBytes;
  initialCssRaw += stats.rawBytes;
  initialCssDetails.push({ rel, ...stats });
}

const assetsDir = join(DIST_DIR, 'assets');
const lazyDetails = [];
let totalAllJsGz = initialJsGz;
let totalAllJsRaw = initialJsRaw;
if (existsSync(assetsDir)) {
  for (const name of readdirSync(assetsDir).sort()) {
    if (!name.endsWith('.js')) continue;
    const rel = `assets/${name}`;
    if (initialJsRefs.has(rel)) continue;
    const stats = measureFile(join(assetsDir, name));
    lazyDetails.push({ rel, ...stats });
    totalAllJsGz += stats.gzBytes;
    totalAllJsRaw += stats.rawBytes;
  }
}

console.log('Performance Budget Report (gzip level 9)');
console.log('----------------------------------------');
console.log(`Initial HTML:  ${fmtKB(htmlGz)} gz (${fmtKB(htmlRaw.length)} raw) / budget ${BUDGETS_KB.html} KB`);
console.log(`Initial JS:    ${fmtKB(initialJsGz)} gz (${fmtKB(initialJsRaw)} raw) / budget ${BUDGETS_KB.initialJs} KB`);
for (const f of initialJsDetails) {
  console.log(`  - ${f.rel}: ${fmtKB(f.gzBytes)} gz (${fmtKB(f.rawBytes)} raw)`);
}
console.log(`Initial CSS:   ${fmtKB(initialCssGz)} gz (${fmtKB(initialCssRaw)} raw) / budget ${BUDGETS_KB.initialCss} KB`);
for (const f of initialCssDetails) {
  console.log(`  - ${f.rel}: ${fmtKB(f.gzBytes)} gz (${fmtKB(f.rawBytes)} raw)`);
}
console.log(`Lazy JS chunks (${lazyDetails.length}):`);
for (const f of lazyDetails) {
  console.log(`  - ${f.rel}: ${fmtKB(f.gzBytes)} gz (${fmtKB(f.rawBytes)} raw)`);
}
console.log(`Total JS (incl. Firebase/lazy): ${fmtKB(totalAllJsGz)} gz (${fmtKB(totalAllJsRaw)} raw) / budget ${BUDGETS_KB.totalJsInclFirebase} KB`);

const failures = [];
if (htmlGz > BUDGETS_KB.html * 1024) {
  failures.push(`Initial HTML ${fmtKB(htmlGz)} exceeds ${BUDGETS_KB.html} KB`);
}
if (initialJsGz > BUDGETS_KB.initialJs * 1024) {
  failures.push(`Initial JS ${fmtKB(initialJsGz)} exceeds ${BUDGETS_KB.initialJs} KB`);
}
if (initialCssGz > BUDGETS_KB.initialCss * 1024) {
  failures.push(`Initial CSS ${fmtKB(initialCssGz)} exceeds ${BUDGETS_KB.initialCss} KB`);
}
if (totalAllJsGz > BUDGETS_KB.totalJsInclFirebase * 1024) {
  failures.push(`Total JS incl. Firebase ${fmtKB(totalAllJsGz)} exceeds ${BUDGETS_KB.totalJsInclFirebase} KB`);
}

if (failures.length > 0) {
  console.error('\nPerformance budget FAILED:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('\nPerformance budget PASSED.');
