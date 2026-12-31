import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { escapeHtml, safeHttpsUrl } from '../src/lib/escape.js';
import { formatDateDotIL, formatNumberIL, formatTimeHMJerusalem } from '../src/lib/money.js';
import {
  MAX_DIAG_ENTRIES,
  buildDiagnosticsReport,
  clearDiagnosticLog,
  getDiagnosticLog,
  recordDiagnosticEvent,
  sanitizeDiagText,
} from '../src/lib/diagnostics.js';
import {
  PAYSLIP_LINE_SPECS,
  buildForm106Rows,
  evaluatePayslipComparison,
  evaluatePayslipLine,
  selectPayslipHints,
} from '../src/lib/payslipDiff.js';
import {
  DEFAULT_SETTINGS,
  GENERAL_SECTOR_PRESET,
  calculatePayroll,
  sanitizePayslipAudit,
} from '../src/lib/israeliLaborLaw.js';
import { buildBackupV4, migrateBackup } from '../src/lib/schema.js';
import { renderAnnualAuditView } from '../src/views/annualAuditView.js';

const ROOT = process.cwd();

test('ST4-1. escapeHtml & safeHttpsUrl neutralize XSS payloads', () => {
  assert.equal(
    escapeHtml('<script>alert("xss")</script>'),
    '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;',
  );
  assert.equal(
    escapeHtml(`<img src=x onerror='alert(1)'>`),
    '&lt;img src=x onerror=&#39;alert(1)&#39;&gt;',
  );
  assert.equal(escapeHtml('A & B "Hebrew" עברית'), 'A &amp; B &quot;Hebrew&quot; עברית');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(42), '42');

  assert.equal(safeHttpsUrl('https://www.gov.il/he/test'), 'https://www.gov.il/he/test');
  assert.equal(safeHttpsUrl('http://example.com'), '');
  assert.equal(safeHttpsUrl('javascript:alert(1)'), '');
  assert.equal(safeHttpsUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(safeHttpsUrl('not a url'), '');
  assert.equal(safeHttpsUrl(''), '');
});

test('ST4-2. index.html CSP policy is strict and contains zero inline scripts', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const cspMatch = html.match(/http-equiv=["']Content-Security-Policy["'][^>]*content="([^"]+)"/i);
  assert.ok(cspMatch, 'Missing Content-Security-Policy meta tag');
  const csp = cspMatch[1];

  const scriptSrcMatch = csp.match(/script-src\s+([^;]+)/i);
  assert.ok(scriptSrcMatch, 'CSP missing script-src');
  assert.ok(!scriptSrcMatch[1].includes("'unsafe-inline'"), 'script-src must not allow unsafe-inline');
  assert.ok(!scriptSrcMatch[1].includes("'unsafe-eval'"), 'script-src must not allow unsafe-eval');

  assert.ok(/object-src\s+'none'/i.test(csp), 'CSP must set object-src none');
  assert.ok(/base-uri\s+'self'/i.test(csp), 'CSP must set base-uri self');
  assert.ok(/form-action\s+'self'/i.test(csp), 'CSP must set form-action self');
  assert.ok(/firestore\.googleapis\.com/i.test(csp), 'CSP must allow Firestore endpoint');
  assert.ok(/identitytoolkit\.googleapis\.com/i.test(csp), 'CSP must allow Firebase Auth endpoint');
  assert.ok(/fonts\.googleapis\.com/i.test(csp), 'CSP must allow Google Fonts CSS');
  assert.ok(/fonts\.gstatic\.com/i.test(csp), 'CSP must allow Google Fonts files');

  // Verify no inline <script> bodies
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptTags.length >= 1, 'Expected external script tags');
  for (const [, attrs, body] of scriptTags) {
    assert.ok(/\bsrc=["'][^"']+["']/i.test(attrs), `Script tag without src found: ${attrs}`);
    assert.equal(body.trim(), '', 'Script tag must not contain inline JS body');
  }
});

test('ST4-3. No hardcoded AIza Google/Firebase API keys in source/public/tests/scripts', () => {
  const secretRe = /AIza[0-9A-Za-z_-]{20,}/;
  function scanDir(relDir) {
    const absDir = join(ROOT, relDir);
    if (!existsSync(absDir)) return;
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const relPath = join(relDir, entry.name);
      if (entry.isDirectory()) scanDir(relPath);
      else if (/\.(js|mjs|json|html|webmanifest|svg|example)$/.test(entry.name)) {
        const text = readFileSync(join(ROOT, relPath), 'utf8');
        assert.equal(secretRe.test(text), false, `Potential AIza secret found in ${relPath}`);
      }
    }
  }
  for (const dir of ['src', 'public', 'tests', 'scripts']) scanDir(dir);
  for (const file of ['index.html', '.env.example']) {
    if (existsSync(join(ROOT, file))) {
      assert.equal(secretRe.test(readFileSync(join(ROOT, file), 'utf8')), false, `Potential AIza secret in ${file}`);
    }
  }
});

test('ST4-4. PWA manifest shortcuts, icons exist, and SW supports offline asset caching', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'public/manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.lang, 'he');
  assert.equal(manifest.dir, 'rtl');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
  for (const icon of manifest.icons) {
    assert.ok(existsSync(join(ROOT, 'public', icon.src)), `Missing manifest icon: public/${icon.src}`);
  }

  assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 2, 'Manifest must define Hebrew shortcuts');
  const shortcutUrls = manifest.shortcuts.map((s) => s.url);
  assert.ok(shortcutUrls.some((u) => u.includes('action=add-shift')), 'Expected add-shift shortcut');
  assert.ok(shortcutUrls.some((u) => u.includes('annualSub=audit')), 'Expected payslip audit shortcut');
  for (const sc of manifest.shortcuts) {
    assert.ok(sc.name && sc.name.trim().length > 0);
    for (const ic of sc.icons || []) {
      assert.ok(existsSync(join(ROOT, 'public', ic.src)), `Missing shortcut icon: public/${ic.src}`);
    }
  }

  const sw = readFileSync(join(ROOT, 'public/sw.js'), 'utf8');
  assert.ok(/sachar-pwa-v([6-9]|\d{2,})/.test(sw), 'SW cache name should be bumped to v6+');
  assert.ok(sw.includes('./asset-manifest.json'), 'SW should precache Vite asset-manifest.json');
  assert.ok(sw.includes("url.pathname.includes('/assets/')"), 'SW should runtime cache-first /assets/');
  assert.ok(sw.includes("caches.match('./index.html')"), 'SW must have navigation fallback to index.html');
  assert.ok(sw.includes('url.origin !== self.location.origin'), 'SW must never cache cross-origin APIs');
  assert.ok(sw.includes('SKIP_WAITING'), 'SW must handle SKIP_WAITING for update prompt');
});

test('ST4-5. Diagnostics ring buffer caps at 100 entries and redacts sensitive data', () => {
  clearDiagnosticLog();
  for (let i = 0; i < 120; i++) {
    recordDiagnosticEvent('info', 'evt', { message: `event-${i}`, tab: 'dashboard' });
  }
  const log = getDiagnosticLog();
  assert.equal(log.length, MAX_DIAG_ENTRIES);
  assert.equal(log[0].message, 'event-20');
  assert.equal(log[log.length - 1].message, 'event-119');

  const sanitized = sanitizeDiagText('User test@example.com earned ₪12,345.67 or 500 ₪');
  assert.ok(!sanitized.includes('test@example.com'));
  assert.ok(!sanitized.includes('12,345.67'));
  assert.ok(!sanitized.includes('500 ₪'));

  const reportJson = buildDiagnosticsReport({
    appVersion: 'stage-4',
    schemaVersion: 3,
    lastError: { kind: 'window_error', message: 'Boom for user@site.il total ₪9,999.00' },
    tab: 'annual',
    isOffline: false,
    userAgent: 'TestBrowser/1.0',
  });
  const report = JSON.parse(reportJson);
  assert.equal(report.app, 'TomerSalary');
  assert.equal(report.appVersion, 'stage-4');
  assert.equal(report.browser, 'TestBrowser/1.0');
  assert.ok(!reportJson.includes('user@site.il'));
  assert.ok(!reportJson.includes('9,999'));
  assert.equal('shifts' in report, false);
  assert.equal('netSalary' in report, false);
  assert.equal('settings' in report, false);
  clearDiagnosticLog();
});

test('ST4-6. Intl he-IL / Asia/Jerusalem helpers in money.js', () => {
  assert.equal(formatNumberIL(12345.6, { maxFractionDigits: 2 }), '12,345.6');
  assert.equal(formatNumberIL(NaN), '0');
  assert.equal(formatDateDotIL('2026-12-30'), '30.12.2026');
  assert.equal(formatDateDotIL('bad-date'), '—');
  assert.equal(formatTimeHMJerusalem('2026-06-15T12:30:00.000Z'), '15:30'); // IDT = UTC+3
  assert.equal(formatTimeHMJerusalem('2026-12-15T12:30:00.000Z'), '14:30'); // IST = UTC+2
  assert.equal(formatTimeHMJerusalem(''), '');
});

test('ST4-7. B8 payslip diff tolerance, %, unfavorable/favorable status, and plain-Hebrew hints', () => {
  // Within rounding tolerance (<= 10 ILS)
  const okLine = evaluatePayslipLine({
    key: 'netSalary',
    label: 'נטו',
    expected: 10000,
    actual: 9993,
    unit: 'ils',
    kind: 'income',
  });
  assert.equal(okLine.status, 'ok');
  assert.equal(okLine.diff, -7);
  assert.equal(okLine.diffPct, -0.1);

  // Unfavorable income (employer paid less)
  const lowIncome = evaluatePayslipLine({
    key: 'workPay',
    label: 'שכר עבודה',
    expected: 10000,
    actual: 9500,
    unit: 'ils',
    kind: 'income',
  });
  assert.equal(lowIncome.status, 'unfavorable_major');
  assert.equal(lowIncome.diff, -500);
  assert.equal(lowIncome.diffPct, -5);

  // Unfavorable deduction (employer deducted more)
  const highDeduction = evaluatePayslipLine({
    key: 'incomeTax',
    label: 'מס הכנסה',
    expected: 1000,
    actual: 1242,
    unit: 'ils',
    kind: 'deduction',
  });
  assert.equal(highDeduction.status, 'unfavorable_major');
  assert.equal(highDeduction.diffPct, 24.2);

  // Favorable deduction (lower deduction)
  const lowDeduction = evaluatePayslipLine({
    key: 'btlTotal',
    label: 'ב״ל',
    expected: 500,
    actual: 450,
    unit: 'ils',
    kind: 'deduction',
  });
  assert.equal(lowDeduction.status, 'favorable');

  // Zero expected edge case
  const zeroLine = evaluatePayslipLine({
    key: 'khEmployee',
    label: 'קה״ש',
    expected: 0,
    actual: 100,
    unit: 'ils',
    kind: 'deduction',
  });
  assert.equal(zeroLine.diffPct, null);

  // Trigger ALL required plain-Hebrew hint causes using synthetic values
  const syntheticSummary = {
    totals: {
      totalNetHours: 160,
      workPay: 8000,
      havraaPay: 298.43,
      travelPay: 452,
      grandTotalPay: 8750.43,
      totalRestMinutes: 480,
    },
    netEstimate: {
      incomeTax: 400,
      btlTotal: 450,
      pensionEmployee: 580,
      khEmployee: 207,
      netSalary: 7113.43,
    },
  };

  // Case A: hours, OT/work, havraa mismatch, travel cap, credit points, pension mismatch, KH missing
  const cmpA = evaluatePayslipComparison({
    summary: syntheticSummary,
    settings: { ...DEFAULT_SETTINGS, employmentSector: 'security' },
    inputs: {
      totalHours: 150,
      workPay: 7200,
      havraaPay: 200,
      travelPay: 300,
      grossTotal: 7700,
      incomeTax: 884, // +484 (~2 credit points)
      pensionEmployee: 480,
      khEmployee: 0,
    },
  });
  const hintIdsA = new Set(cmpA.hints.map((h) => h.id));
  assert.ok(hintIdsA.has('missing_hours'), 'Expected missing_hours hint');
  assert.ok(hintIdsA.has('overtime_tier'), 'Expected overtime_tier hint');
  assert.ok(hintIdsA.has('havraa_seniority'), 'Expected havraa_seniority hint');
  assert.ok(hintIdsA.has('travel_cap'), 'Expected travel_cap hint');
  assert.ok(hintIdsA.has('credit_points'), 'Expected credit_points hint');
  assert.ok(hintIdsA.has('pension_base'), 'Expected pension_base hint');
  assert.ok(hintIdsA.has('missing_kh'), 'Expected missing_kh hint');

  // Case B: missing tax coordination (~47% withholding)
  const taxHints = selectPayslipHints({
    summary: syntheticSummary,
    settings: DEFAULT_SETTINGS,
    inputs: { grossTotal: 8750, incomeTax: 4100 },
  });
  assert.ok(taxHints.some((h) => h.id === 'missing_tax_coordination'), 'Expected missing_tax_coordination hint');

  // Case C: havraa === 0 and pension === 0
  const zeroHints = selectPayslipHints({
    summary: syntheticSummary,
    settings: { ...DEFAULT_SETTINGS, employmentSector: 'security' },
    inputs: { havraaPay: 0, pensionEmployee: 0 },
  });
  assert.ok(zeroHints.some((h) => h.id === 'havraa_seniority'));
  assert.ok(zeroHints.some((h) => h.id === 'pension_base'));
});

test('ST4-8. B8 Form 106 rows & annualAuditView render %, history, and CSV export CTA', () => {
  const formRows = buildForm106Rows({
    grossTotal: 120000,
    workPay: 110000,
    havraaPay: 3580,
    travelPay: 6420,
    incomeTaxMonthlySum: 8000,
    annualIncomeTaxDue: 7200,
    estimatedTaxRefund: 800,
    nationalInsurance: 3000,
    healthTax: 4200,
    pensionEmployee: 7900,
    khEmployee: 2800,
    netSalary: 94100,
    employerPension: 8500,
    employerSeverance: 9100,
    employerKH: 8400,
    totalEmployerBenefits: 26000,
  });
  const keys = formRows.map((r) => r.key);
  for (const requiredKey of [
    'grossTotal',
    'incomeTaxMonthlySum',
    'nationalInsurance',
    'healthTax',
    'pensionEmployee',
    'employerPension',
    'employerSeverance',
    'khEmployee',
    'employerKH',
    'havraaPay',
    'travelPay',
  ]) {
    assert.ok(keys.includes(requiredKey), `Form 106 rows missing ${requiredKey}`);
  }

  const shifts = [
    { id: 'sh1', date: '2026-12-01', startTime: '08:00', endTime: '17:00', entryType: 'work' },
  ];
  const summaryHtml = renderAnnualAuditView({
    shifts,
    settings: DEFAULT_SETTINGS,
    annualYear: 2026,
    annualSubTab: 'summary',
    auditYear: 2026,
    auditMonth: 12,
    auditInputs: {},
  });
  assert.ok(summaryHtml.includes('data-action="export-106-csv"'));
  assert.ok(summaryHtml.includes('פירוט רכיבי טופס 106 שנתי'));
  assert.ok(summaryHtml.includes('ביטוח לאומי (עובד)'));
  assert.ok(summaryHtml.includes('ביטוח בריאות (עובד)'));
  assert.ok(summaryHtml.includes('role="group" aria-label="עמודות שכר לפי חודשים"'));

  const auditHtml = renderAnnualAuditView({
    shifts,
    settings: DEFAULT_SETTINGS,
    annualYear: 2026,
    annualSubTab: 'audit',
    auditYear: 2026,
    auditMonth: 12,
    auditInputs: { '2026-12': { totalHours: '8', netSalary: '100' }, '2026-11': { netSalary: '5000' } },
  });
  assert.ok(auditHtml.includes('audit-diff-pct'), 'Expected percentage diff in audit table');
  assert.ok(auditHtml.includes('היסטוריית בדיקות תלוש שמורות'), 'Expected saved comparison history');
  assert.ok(auditHtml.includes('data-action="audit-jump-month"'));
});

test('ST4-9. Employer contribution lines: engine wiring, match within tolerance, empty actual, and no false alarms', () => {
  const specByKey = new Map(PAYSLIP_LINE_SPECS.map((s) => [s.key, s]));
  assert.equal(specByKey.get('employerPension')?.label, 'תגמולי פנסיה מעסיק');
  assert.equal(specByKey.get('employerSeverance')?.label, 'פיצויים מעסיק');
  assert.equal(specByKey.get('employerKH')?.label, 'קרן השתלמות מעסיק');
  for (const key of ['employerPension', 'employerSeverance', 'employerKH']) {
    assert.equal(specByKey.get(key)?.unit, 'ils');
    assert.equal(specByKey.get(key)?.tolerance, 10);
    assert.equal(specByKey.get(key)?.warnTolerance, 50);
  }

  // Real payroll engine summary (Security sector)
  const shifts = Array.from({ length: 18 }, (_, i) => ({
    id: `emp-sh-${i}`,
    date: `2026-12-${String(i + 1).padStart(2, '0')}`,
    startTime: '07:00',
    endTime: '16:00',
    entryType: 'work',
  }));
  const payroll = calculatePayroll(shifts, DEFAULT_SETTINGS, { referenceYmd: '2026-12-01' });
  const net = payroll.netEstimate;
  assert.ok(net.employerPension > 100);
  assert.ok(net.employerSeverance > 100);
  assert.ok(net.employerKH > 100);

  // 1. Empty actual (omitted / '' / null / undefined) => status 'empty', not counted, no hints
  const emptyCmp = evaluatePayslipComparison({
    summary: payroll,
    settings: DEFAULT_SETTINGS,
    inputs: { employerPension: '', employerSeverance: null, employerKH: undefined },
  });
  assert.equal(emptyCmp.filledCount, 0);
  assert.equal(emptyCmp.flaggedCount, 0);
  assert.deepEqual(emptyCmp.hints, []);
  for (const key of ['employerPension', 'employerSeverance', 'employerKH']) {
    const row = emptyCmp.rows.find((r) => r.key === key);
    assert.equal(row.expected, net[key]);
    assert.equal(row.actual, null);
    assert.equal(row.diff, null);
    assert.equal(row.diffPct, null);
    assert.equal(row.status, 'empty');
  }

  // 2. Match within ±10 ₪ tolerance => status 'ok', diff & diffPct computed, no false-alarm hints
  const matchCmp = evaluatePayslipComparison({
    summary: payroll,
    settings: DEFAULT_SETTINGS,
    inputs: {
      employerPension: String(Math.round((net.employerPension - 6.5) * 100) / 100),
      employerSeverance: String(net.employerSeverance),
      employerKH: String(Math.round((net.employerKH + 8.2) * 100) / 100),
    },
  });
  assert.equal(matchCmp.filledCount, 3);
  assert.equal(matchCmp.flaggedCount, 0);
  assert.deepEqual(matchCmp.hints, []);
  for (const key of ['employerPension', 'employerSeverance', 'employerKH']) {
    const row = matchCmp.rows.find((r) => r.key === key);
    assert.equal(row.status, 'ok');
    assert.ok(Number.isFinite(row.diff));
    assert.ok(Number.isFinite(row.diffPct));
  }

  // 3. General sector without study fund (expected === 0): actual '0' causes NO false alarm
  const generalSettings = { ...DEFAULT_SETTINGS, ...GENERAL_SECTOR_PRESET, enableKerenHishtalmut: false };
  const generalPayroll = calculatePayroll(shifts, generalSettings, { referenceYmd: '2026-12-01' });
  assert.equal(generalPayroll.netEstimate.employerKH, 0);
  const zeroExpectedCmp = evaluatePayslipComparison({
    summary: generalPayroll,
    settings: generalSettings,
    inputs: { employerKH: '0' },
  });
  const khRow = zeroExpectedCmp.rows.find((r) => r.key === 'employerKH');
  assert.equal(khRow.status, 'ok');
  assert.equal(khRow.diff, 0);
  assert.equal(khRow.diffPct, 0);
  assert.equal(zeroExpectedCmp.flaggedCount, 0);
  assert.deepEqual(zeroExpectedCmp.hints, []);
});

test('ST4-10. Employer contribution gaps (> tolerance) compute ₪ and % diffs and emit base/rate Hebrew hints', () => {
  const syntheticSummary = {
    totals: {
      totalNetHours: 180,
      workPay: 9000,
      havraaPay: 298.43,
      travelPay: 452,
      grandTotalPay: 9750.43,
    },
    netEstimate: {
      incomeTax: 420,
      btlTotal: 510,
      pensionEmployee: 673.49,
      khEmployee: 210,
      netSalary: 7936.94,
      employerPension: 720,
      employerSeverance: 750,
      employerKH: 630,
    },
  };

  // Under-deposit minor (-30 ₪), under-deposit major (-250 ₪), over-deposit (+90 ₪) with custom khEmployerPct=5%
  const customSettings = {
    ...DEFAULT_SETTINGS,
    employmentSector: 'general',
    enableKerenHishtalmut: true,
    khEmployerPct: 5,
  };
  const gapCmp = evaluatePayslipComparison({
    summary: syntheticSummary,
    settings: customSettings,
    inputs: {
      employerPension: '690',   // -30 ₪ (-4.2%) -> unfavorable_minor
      employerSeverance: '500', // -250 ₪ (-33.3%) -> unfavorable_major
      employerKH: '720',        // +90 ₪ (+14.3%) -> favorable
    },
  });

  const erPenRow = gapCmp.rows.find((r) => r.key === 'employerPension');
  assert.equal(erPenRow.status, 'unfavorable_minor');
  assert.equal(erPenRow.diff, -30);
  assert.equal(erPenRow.diffPct, -4.2);

  const erSevRow = gapCmp.rows.find((r) => r.key === 'employerSeverance');
  assert.equal(erSevRow.status, 'unfavorable_major');
  assert.equal(erSevRow.diff, -250);
  assert.equal(erSevRow.diffPct, -33.3);

  const erKhRow = gapCmp.rows.find((r) => r.key === 'employerKH');
  assert.equal(erKhRow.status, 'favorable');
  assert.equal(erKhRow.diff, 90);
  assert.equal(erKhRow.diffPct, 14.3);

  const penHint = gapCmp.hints.find((h) => h.id === 'employer_pension');
  const sevHint = gapCmp.hints.find((h) => h.id === 'employer_severance');
  const khHint = gapCmp.hints.find((h) => h.id === 'employer_kh');
  assert.ok(penHint, 'Expected employer_pension gap hint');
  assert.ok(penHint.detail.includes('6.5%') && penHint.detail.includes('6%'), 'Hint must mention general 6.5% + 6%');
  assert.ok(penHint.detail.includes('7.5%') && penHint.detail.includes('8.33%'), 'Hint must mention security 7.5% / 8.33%');

  assert.ok(sevHint, 'Expected employer_severance gap hint');
  assert.ok(sevHint.detail.includes('6%') && sevHint.detail.includes('6.5%'), 'Severance hint must mention general 6% / 6.5%');
  assert.ok(sevHint.detail.includes('8.33%') && sevHint.detail.includes('7.5%'), 'Severance hint must mention security 8.33% / 7.5%');

  assert.ok(khHint, 'Expected employer_kh gap hint');
  assert.ok(khHint.detail.includes('5%'), 'KH hint must show study fund employer % from settings (5%)');
});

test('ST4-11. Employer zero-actual hints when expected > 10 mention waiting-period rules (security & general)', () => {
  const summaryWithEmployer = {
    totals: { totalNetHours: 160, workPay: 8000, grandTotalPay: 8000 },
    netEstimate: {
      employerPension: 600,
      employerSeverance: 666.4,
      employerKH: 600,
      netSalary: 6800,
    },
  };

  // Security sector waiting periods: 1 month for pension & severance, 2 months for study fund
  const secCmp = evaluatePayslipComparison({
    summary: summaryWithEmployer,
    settings: { ...DEFAULT_SETTINGS, employmentSector: 'security' },
    inputs: { employerPension: 0, employerSeverance: 0, employerKH: 0 },
  });
  for (const key of ['employerPension', 'employerSeverance', 'employerKH']) {
    assert.equal(secCmp.rows.find((r) => r.key === key)?.status, 'unfavorable_major');
  }
  const secPen = secCmp.hints.find((h) => h.id === 'employer_pension');
  const secSev = secCmp.hints.find((h) => h.id === 'employer_severance');
  const secKh = secCmp.hints.find((h) => h.id === 'employer_kh');
  assert.ok(secPen && secPen.detail.includes('חודש עבודה אחד') && secPen.detail.includes('רטרואקטיבית'));
  assert.ok(secSev && secSev.detail.includes('חודש עבודה אחד') && secSev.detail.includes('רטרואקטיבית'));
  assert.ok(secKh && secKh.detail.includes('חודשיים') && secKh.detail.includes('רטרואקטיבית'));

  // General sector waiting periods: 3 months retroactive with active prior fund (6 months without)
  const genHints = selectPayslipHints({
    summary: summaryWithEmployer,
    settings: { ...DEFAULT_SETTINGS, ...GENERAL_SECTOR_PRESET, enableKerenHishtalmut: true, khEmployerPct: 7.5 },
    inputs: { employerPension: '0', employerSeverance: '0', employerKH: '0' },
  });
  const genPen = genHints.find((h) => h.id === 'employer_pension');
  const genSev = genHints.find((h) => h.id === 'employer_severance');
  const genKh = genHints.find((h) => h.id === 'employer_kh');
  assert.ok(genPen && genPen.detail.includes('3 חודשים') && genPen.detail.includes('רטרואקטיבית'));
  assert.ok(genSev && genSev.detail.includes('3 חודשים') && genSev.detail.includes('רטרואקטיבית'));
  assert.ok(genKh && genKh.detail.includes('7.5%') && genKh.detail.includes('תקופת ההמתנה'));
});

test('ST4-12. Employer comparison UI inputs, Form 106 severance non-duplication, and backup v4 persistence', () => {
  const shifts = [
    { id: 'u1', date: '2026-12-01', startTime: '07:00', endTime: '16:00', entryType: 'work' },
    { id: 'u2', date: '2026-12-02', startTime: '07:00', endTime: '16:00', entryType: 'work' },
  ];
  const html = renderAnnualAuditView({
    shifts,
    settings: DEFAULT_SETTINGS,
    annualYear: 2026,
    annualSubTab: 'audit',
    auditYear: 2026,
    auditMonth: 12,
    auditInputs: {
      '2026-12': {
        employerPension: '0',
        employerSeverance: '999',
        employerKH: '50',
      },
    },
  });

  for (const [key, label] of [
    ['employerPension', 'תגמולי פנסיה מעסיק'],
    ['employerSeverance', 'פיצויים מעסיק'],
    ['employerKH', 'קרן השתלמות מעסיק'],
  ]) {
    assert.ok(html.includes(label), `Audit UI missing label ${label}`);
    const inputRe = new RegExp(`<input\\b[^>]*inputmode="decimal"[^>]*data-audit-input="${key}"[^>]*>`);
    assert.ok(inputRe.test(html), `Audit UI missing decimal input for ${key}`);
  }
  assert.ok(html.includes('מעל הצפוי'), 'Favorable employer contribution should show מעל הצפוי');
  assert.ok(html.includes('חסרה הפקדת תגמולי פנסיה מעסיק בתלוש זה'));

  // Sanitize + Backup v4 round-trip persists all three employer fields
  const rawAudit = {
    '2026-12': {
      employerPension: '612.35',
      employerSeverance: 680.1,
      employerKH: '450',
      unknownField: '999',
    },
  };
  assert.deepEqual(sanitizePayslipAudit(rawAudit), {
    '2026-12': {
      employerPension: '612.35',
      employerSeverance: '680.1',
      employerKH: '450',
    },
  });
  const backupV4 = buildBackupV4({
    settings: DEFAULT_SETTINGS,
    shifts,
    payslipAudit: rawAudit,
    exportedAt: '2026-12-31T10:00:00.000Z',
  });
  const migrated = migrateBackup(backupV4, DEFAULT_SETTINGS);
  assert.deepEqual(migrated.payslipAudit['2026-12'], {
    employerPension: '612.35',
    employerSeverance: '680.1',
    employerKH: '450',
  });

  // Form 106 rows include employerSeverance once without duplication
  const form106 = buildForm106Rows({
    employerPension: 8500,
    employerSeverance: 9100,
    employerKH: 8400,
    totalEmployerBenefits: 26000,
  });
  const sevRows = form106.filter((r) => r.key === 'employerSeverance');
  assert.equal(sevRows.length, 1, 'employerSeverance must appear once in Form 106 rows');
  assert.equal(sevRows[0].group, 'employer');
  assert.equal(sevRows[0].amount, 9100);
});
