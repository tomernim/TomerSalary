import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  roundHalfAwayFromZero,
  toAgorot,
  fromAgorot,
  formatAgorot,
  sumAgorot,
  mulRateAgorot,
  mulFractionAgorot,
  todayYMDJerusalem,
  currentMonthJerusalem,
  getMonthKeyForDate,
  addDaysYMD,
  diffDaysYMD,
  getShiftDurationMinutes,
} from '../src/lib/money.js';
import {
  PROVISIONAL_2027_WARNING,
  SUPPORTED_TAX_YEARS,
  TAX_CONSTANTS_BY_YEAR,
  getConstantsForYear,
  getConstantsForMonth,
} from '../src/lib/taxConstants.js';
import {
  calculateGrossIncomeTax,
  calculateGrossIncomeTaxAgorot,
  calculateIsraeliNetSalary,
  compareMonthWithConstants,
} from '../src/lib/israeliNetSalary.js';
import { DEFAULT_SETTINGS, calculatePayroll } from '../src/lib/israeliLaborLaw.js';
import { renderLawGuideView } from '../src/views/lawGuideView.js';
import { renderAnnualAuditView } from '../src/views/annualAuditView.js';

const FIXTURES_DIR = fileURLToPath(new URL('./fixtures', import.meta.url));

test('G1. All golden payslip fixtures pass line-by-line in integer agorot', () => {
  const files = readdirSync(FIXTURES_DIR)
    .filter((f) => f.startsWith('golden-payslip.') && f.endsWith('.json'))
    .sort();
  assert.ok(files.length >= 1, 'Expected at least one golden-payslip.*.json fixture');

  for (const file of files) {
    const fixture = JSON.parse(readFileSync(join(FIXTURES_DIR, file), 'utf8'));
    assert.equal(fixture.schema, 'golden-payslip-v1', `${file}: invalid schema tag`);
    assert.equal(typeof fixture.synthetic, 'boolean', `${file}: must declare synthetic boolean`);
    assert.ok(fixture.monthKey, `${file}: missing monthKey`);

    const result = calculateIsraeliNetSalary({
      ...fixture.input,
      monthKey: fixture.monthKey,
    });

    for (const [key, expected] of Object.entries(fixture.expectedAgorot)) {
      assert.equal(Number.isInteger(result[key]), true, `${file}: ${key} must be an integer`);
      assert.equal(result[key], expected, `${file}: mismatch at ${key}`);
      const shekelKey = key.replace(/Agorot$/, '');
      if (shekelKey in result) {
        assert.equal(
          result[shekelKey],
          fromAgorot(expected),
          `${file}: shekel field ${shekelKey} must match fromAgorot(${key})`,
        );
      }
    }

    // Conservation invariant: deductions + net === gross
    assert.equal(
      result.totalDeductionsAgorot + result.netSalaryAgorot,
      result.grossTotalAgorot,
      `${file}: deductions + net must equal gross`,
    );
  }
});

test('G2. money.js rounding policy, float traps, formatting, and Jerusalem date/DST helpers', () => {
  // Half away from zero (positive & negative)
  assert.equal(roundHalfAwayFromZero(0.5), 1);
  assert.equal(roundHalfAwayFromZero(1.5), 2);
  assert.equal(roundHalfAwayFromZero(-0.5), -1);
  assert.equal(roundHalfAwayFromZero(-1.5), -2);
  assert.equal(Object.is(roundHalfAwayFromZero(-0.4), 0), true);
  assert.equal(roundHalfAwayFromZero(NaN), 0);
  assert.equal(roundHalfAwayFromZero(Infinity), 0);

  // Float traps
  assert.equal(toAgorot(1.005), 101);
  assert.equal(toAgorot(35.855), 3586);
  assert.equal(toAgorot(0.145), 15);
  assert.equal(toAgorot(-1.005), -101);
  assert.equal(toAgorot(-0.005), -1);
  assert.equal(toAgorot(0.1 + 0.2), 30);
  assert.equal(toAgorot('39.11'), 3911);
  assert.equal(toAgorot(''), 0);

  // Exact round-trip & helpers
  assert.equal(fromAgorot(3911), 39.11);
  assert.equal(Object.is(fromAgorot(-0), 0), true);
  assert.equal(sumAgorot(10, 20, [30, 40], NaN), 100);
  assert.equal(mulRateAgorot(10000, 0.0104), 104);
  assert.equal(mulRateAgorot(770300, 0.0323), 24881);
  assert.equal(mulFractionAgorot(51160, 7, 12), 29843);
  assert.equal(mulFractionAgorot(1000, 1, 0), 0);

  const fmtPos = formatAgorot(123456);
  assert.ok(fmtPos.includes('1,234.56'));
  assert.ok(formatAgorot(500, { signed: true }).startsWith('+'));

  // Jerusalem date attribution (UTC 23:30 on Jan 31 = Feb 1 01:30 IST!)
  const lateUtcJan = new Date('2026-01-31T23:30:00.000Z');
  assert.equal(todayYMDJerusalem(lateUtcJan), '2026-02-01');
  assert.equal(currentMonthJerusalem(lateUtcJan), '2026-02');
  assert.equal(getMonthKeyForDate(lateUtcJan), '2026-02');
  assert.equal(getMonthKeyForDate('2025-12-31'), '2025-12');
  assert.equal(getMonthKeyForDate('2026-01'), '2026-01');
  assert.equal(getMonthKeyForDate('bad'), null);

  // DST-safe calendar math
  assert.equal(addDaysYMD('2026-03-26', 2), '2026-03-28');
  assert.equal(diffDaysYMD('2026-03-26', '2026-03-28'), 2);
  assert.equal(diffDaysYMD('2026-10-24', '2026-10-26'), 2);

  // Shift duration crossing midnight + Israel DST
  assert.equal(getShiftDurationMinutes('2026-06-10', '22:00', '06:00'), 480);
  // Fall-back 2026 (Oct 24 night -> Oct 25 02:00 repeats 01:00-02:00): +60m
  assert.equal(getShiftDurationMinutes('2026-10-24', '22:00', '06:00'), 540);
  // Spring-forward 2026 (Mar 26 night -> Mar 27 02:00 jumps to 03:00): -60m
  assert.equal(getShiftDurationMinutes('2026-03-26', '22:00', '06:00'), 420);
});

test('G3. Per-tax-year registry: exact years, 2027 provisional warning, and fallbacks', () => {
  assert.deepEqual(SUPPORTED_TAX_YEARS, [2025, 2026, 2027]);

  const c2025 = getConstantsForYear(2025);
  assert.equal(c2025.year, 2025);
  assert.equal(c2025.fallback, false);
  assert.equal(c2025.provisional, false);
  assert.equal(c2025.note, 'לפני ריווח המדרגות');
  assert.equal(c2025.niReducedCeilingAgorot, 752200);
  assert.equal(c2025.niCeilingAgorot, 5069500);

  const c2026 = getConstantsForYear(2026);
  assert.equal(c2026.year, 2026);
  assert.equal(c2026.fallback, false);
  assert.equal(c2026.provisional, false);
  assert.equal(c2026.niReducedCeilingAgorot, 770300);
  assert.equal(c2026.niCeilingAgorot, 5191000);

  const c2027 = getConstantsForYear(2027);
  assert.equal(c2027.year, 2027);
  assert.equal(c2027.fallback, false);
  assert.equal(c2027.provisional, true);
  assert.equal(c2027.provisionalWarning, PROVISIONAL_2027_WARNING);

  const c2028 = getConstantsForYear(2028);
  assert.equal(c2028.year, 2026); // nearest earlier verified
  assert.equal(c2028.fallback, true);
  assert.equal(c2028.requestedYear, 2028);

  const c2023 = getConstantsForYear(2023);
  assert.equal(c2023.year, 2025);
  assert.equal(c2023.fallback, true);

  assert.equal(getConstantsForMonth('2025-12').year, 2025);
  assert.equal(getConstantsForMonth('2026-01').year, 2026);
  assert.equal(getConstantsForMonth('2027-03-15').provisional, true);
});

test('G4. Tax bracket boundaries, NI ceilings, credit points, and 45a cap across 2025 vs 2026', () => {
  // 7,010 & 10,060 identical in both years
  assert.equal(calculateGrossIncomeTax(7010, 1, 2025).grossTaxAgorot, 70100);
  assert.equal(calculateGrossIncomeTax(7010, 1, 2026).grossTaxAgorot, 70100);
  assert.equal(calculateGrossIncomeTax(10060, 1, 2025).grossTaxAgorot, 112800);
  assert.equal(calculateGrossIncomeTax(10060, 1, 2026).grossTaxAgorot, 112800);

  // 16,150 boundary: 20% in both years
  assert.equal(calculateGrossIncomeTax(16150, 1, 2025).marginalRate, 0.20);
  assert.equal(calculateGrossIncomeTax(16150, 1, 2026).marginalRate, 0.20);

  // 19,000: 31% in 2025 vs still 20% in 2026!
  const t19k2025 = calculateGrossIncomeTax(19000, 1, 2025);
  const t19k2026 = calculateGrossIncomeTax(19000, 1, 2026);
  assert.equal(t19k2025.marginalRate, 0.31);
  assert.equal(t19k2026.marginalRate, 0.20);
  // Difference: (19000 - 16150) * (0.31 - 0.20) = 2850 * 0.11 = 313.50 ILS (31,350 agorot)
  assert.equal(t19k2025.grossTaxAgorot - t19k2026.grossTaxAgorot, 31350);

  // 22,440: 31% in both; 25,100: 35% in 2025 vs 31% in 2026
  assert.equal(calculateGrossIncomeTax(22440, 1, 2025).marginalRate, 0.31);
  assert.equal(calculateGrossIncomeTax(25100, 1, 2025).marginalRate, 0.35);
  assert.equal(calculateGrossIncomeTax(25100, 1, 2026).marginalRate, 0.31);

  // 46,690, 60,130, and surtax > 60,130
  assert.equal(calculateGrossIncomeTax(46690, 1, 2026).marginalRate, 0.35);
  assert.equal(calculateGrossIncomeTax(60130, 1, 2026).marginalRate, 0.47);
  assert.equal(calculateGrossIncomeTaxAgorot(6013100, 1, 2026).marginalRate, 0.50);

  // NI ceilings: 60,000 gross capped at 50,695 (2025) vs 51,910 (2026)
  const high2025 = calculateIsraeliNetSalary({
    grossTotal: 60000,
    monthKey: '2025-12',
    settings: { creditPoints: 2.25, enablePension: false, enableKerenHishtalmut: false },
  });
  const high2026 = calculateIsraeliNetSalary({
    grossTotal: 60000,
    monthKey: '2026-01',
    settings: { creditPoints: 2.25, enablePension: false, enableKerenHishtalmut: false },
  });
  // 2025 NI: 7522*1.04% + (50695-7522)*7% = 7823 + 302211 = 310034 agorot
  assert.equal(high2025.nationalInsuranceAgorot, 310034);
  // 2026 NI: 7703*1.04% + (51910-7703)*7% = 8011 + 309449 = 317460 agorot
  assert.equal(high2026.nationalInsuranceAgorot, 317460);

  // Credit points & Section 45a cap (7% of 9,700 = 679 -> 35% = 237.65 = 23,765 agorot)
  const penCap = calculateIsraeliNetSalary({
    grossTotal: 20000,
    regularBasePay: 20000,
    monthKey: '2026-01',
    settings: { creditPoints: 2.25, enablePension: true, pensionEmployeePct: 7, enableKerenHishtalmut: false },
  });
  assert.equal(penCap.creditPointsValueAgorot, 54450);
  assert.equal(penCap.pensionTaxCredit45aAgorot, 23765);
});

test('G5. Dec 2025 vs Jan 2026 same gross & compareMonthWithConstants delta tool', () => {
  const input = {
    grossTotal: 20000,
    workPay: 20000,
    regularBasePay: 20000,
    settings: { employmentSector: 'general', creditPoints: 2.25, enablePension: true, pensionEmployeePct: 6, enableKerenHishtalmut: false },
  };

  const dec2025 = calculateIsraeliNetSalary({ ...input, monthKey: '2025-12' });
  const jan2026 = calculateIsraeliNetSalary({ ...input, monthKey: '2026-01' });

  assert.equal(dec2025.taxYear, 2025);
  assert.equal(jan2026.taxYear, 2026);
  // Bracket widening reduces gross tax on 20,000 by exactly 313.50 ILS (31,350 agorot)
  assert.equal(dec2025.grossIncomeTaxAgorot - jan2026.grossIncomeTaxAgorot, 31350);
  assert.equal(dec2025.incomeTaxAgorot - jan2026.incomeTaxAgorot, 31350);

  const delta = compareMonthWithConstants(input, TAX_CONSTANTS_BY_YEAR[2025], TAX_CONSTANTS_BY_YEAR[2026]);
  assert.equal(delta.fromYear, 2025);
  assert.equal(delta.toYear, 2026);
  assert.equal(delta.incomeTaxDeltaAgorot, -31350);
  assert.equal(delta.netDeltaAgorot, jan2026.netSalaryAgorot - dec2025.netSalaryAgorot);
  assert.ok(delta.netDeltaAgorot > 30000, `Expected >300 ILS net gain, got ${delta.netDeltaAgorot} agorot`);
  assert.equal(delta.lines.find((l) => l.key === 'incomeTax').deltaAgorot, -31350);

  // End-to-end calculatePayroll selects constants by referenceYmd
  const shiftsDec = [
    { id: 'd1', date: '2025-12-01', startTime: '08:00', endTime: '17:00', customHourlyRate: 200 },
  ];
  const shiftsJan = [
    { id: 'j1', date: '2026-01-04', startTime: '08:00', endTime: '17:00', customHourlyRate: 200 },
  ];
  const pDec = calculatePayroll(shiftsDec, { ...DEFAULT_SETTINGS, employmentSector: 'general' }, { referenceYmd: '2025-12-01' });
  const pJan = calculatePayroll(shiftsJan, { ...DEFAULT_SETTINGS, employmentSector: 'general' }, { referenceYmd: '2026-01-01' });
  assert.equal(pDec.netEstimate.taxYear, 2025);
  assert.equal(pJan.netEstimate.taxYear, 2026);

  // 2027 emits provisional warning insight
  const p2027 = calculatePayroll(
    [{ id: 'y27', date: '2027-02-01', startTime: '08:00', endTime: '17:00' }],
    DEFAULT_SETTINGS,
    { referenceYmd: '2027-02-01' },
  );
  assert.equal(p2027.netEstimate.taxYear, 2027);
  assert.equal(p2027.insights.some((i) => i.id === 'provisional_tax_constants'), true);
});

test('G6. Float-trap shift inputs produce exact integer agorot totals with zero penny drift', () => {
  // 10 shifts of 10h @ 39.11 NIS/h (security 5_days_9h: 9h@100%, 1h@125%) + travel 22.60/day
  const shifts = Array.from({ length: 10 }, (_, idx) => {
    const day = String(idx + 1).padStart(2, '0');
    return {
      id: `ft-${idx}`,
      date: `2026-06-${day}`,
      startTime: '08:00',
      endTime: '18:00',
      entryType: 'work',
      dayType: 'weekday_only',
    };
  });
  const res = calculatePayroll(shifts, {
    employmentSector: 'general',
    workweekType: '5_days_9h',
    hourlyRate: 39.11,
    travelDaily: 22.6,
    enablePension: true,
    enableKerenHishtalmut: true,
  }, { referenceYmd: '2026-06-01' });

  assert.equal(Number.isInteger(res.totals.workPayAgorot), true);
  assert.equal(Number.isInteger(res.totals.travelPayAgorot), true);
  assert.equal(Number.isInteger(res.totals.havraaPayAgorot), true);
  assert.equal(Number.isInteger(res.totals.grandTotalPayAgorot), true);
  assert.equal(
    res.totals.grandTotalPayAgorot,
    res.totals.workPayAgorot + res.totals.travelPayAgorot + res.totals.havraaPayAgorot,
  );
  assert.equal(res.totals.travelPayAgorot, 22600); // 10 * 2260 exact
  assert.equal(
    res.netEstimate.totalDeductionsAgorot + res.netEstimate.netSalaryAgorot,
    res.netEstimate.grossTotalAgorot,
  );
});

test('G7. Constants panel & 2027 provisional warning render properly in UI views', () => {
  const html = renderLawGuideView({
    settings: DEFAULT_SETTINGS,
    holidayGuideYear: 2026,
    lawSubTab: 'constants',
    refYmd: '2026-12-01',
    shifts: [],
    deltaMonthKey: 'custom',
    deltaYearA: 2025,
    deltaYearB: 2026,
    deltaManualGross: '20000',
  });
  assert.ok(html.includes('קבועי שכר לפי שנת מס'));
  assert.ok(html.includes('2025'));
  assert.ok(html.includes('2026'));
  assert.ok(html.includes('2027'));
  assert.ok(html.includes('2026-12-30'));
  assert.ok(html.includes('gov.il/he/departments/israel_tax_authority'));
  assert.ok(html.includes('btl.gov.il/Insurance/Rates/Pages/default.aspx'));
  assert.ok(html.includes(PROVISIONAL_2027_WARNING));
  assert.ok(html.includes('צ׳קליסט עדכון שנתי של קבועי שכר'));
  assert.ok(html.includes('השוואת שנות מס וחישוב הפרשים רטרואקטיבי'));
  assert.ok(html.includes('313.50')); // 20,000 gross tax saving 2025 -> 2026

  const annual2027Html = renderAnnualAuditView({
    shifts: [{ id: 's27', date: '2027-01-10', startTime: '08:00', endTime: '17:00', entryType: 'work' }],
    settings: DEFAULT_SETTINGS,
    annualYear: 2027,
    annualSubTab: 'summary',
    auditYear: 2027,
    auditMonth: 1,
    auditInputs: {},
  });
  assert.ok(annual2027Html.includes(PROVISIONAL_2027_WARNING));
  assert.ok(annual2027Html.includes('נתונים מעודכנים ל־2026-12-30'));
});
