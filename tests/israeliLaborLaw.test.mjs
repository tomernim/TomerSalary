import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateMonthlyHavraa,
  calculatePayroll,
  clampSettingsPatch,
  DEFAULT_SETTINGS,
  getAnnualVacationDaysEntitlement,
  getMinimumWageForSettings,
  getSecurityHavraaDays,
  getSecurityMinimumWage,
  ISRAEL_LABOR_LAW_2026,
  buildBackupPayload,
  parseBackupPayload,
  sanitizeCustomTemplates,
  sanitizePayslipAudit,
  sanitizeShiftForStorage,
  SECURITY_CONTRACT_PRESET,
  SECURITY_SECTOR_LAW_2026,
  summarizePayrollSubset,
} from '../src/lib/israeliLaborLaw.js';
import {
  getIsraeliHolidayInfo,
  getLocalTodayYMD,
  getStatutoryHolidaysForYear,
  isValidYMDString,
} from '../src/lib/israeliHolidays.js';
import {
  calculateAnnualTaxSummary,
  calculateIsraeliNetSalary,
  ISRAEL_TAX_2026,
} from '../src/lib/israeliNetSalary.js';
import {
  ISRAEL_CITIES,
  getIsraelDstDeltaMinutes,
  getSolarZmanimForDate,
} from '../src/lib/israeliZmanim.js';
import {
  addMonthsYMD,
  calculatePreferredWorkProgress,
  DEFAULT_PREFERRED_WORK_SETTINGS,
  PREFERRED_WORK_2026,
} from '../src/lib/preferredWorkGrant.js';
import { createSampleShiftsForMonth } from '../src/lib/sampleData.js';
import {
  patchPayslipAuditDom,
  renderAnnualAuditView,
} from '../src/views/annualAuditView.js';

const baseSettings = {
  ...DEFAULT_SETTINGS,
  employmentSector: 'general',
  wageType: 'hourly',
  hourlyRate: 100,
  workweekType: '5_days',
  shortenedDay: 4, // Thursday
  restDay: 'saturday',
  shabbatTimeMode: 'manual',
  shabbatStart: '17:00',
  shabbatEnd: '20:00',
  travelDaily: 0,
  defaultBreakMinutes: 0,
  breakPaid: false,
  autoBreakOver6h: false,
  autoDetectHolidays: true,
  enforce8hRestRule: true,
  securityIncludeHavraa: false,
  pensionEmployeePct: 6,
  pensionEmployerPct: 6.5,
  severancePct: 6,
  enableKerenHishtalmut: false,
};

test('1. Standard 5-day weekday 8.6h shift is 100% regular with no overtime', () => {
  const res = calculatePayroll(
    [{ id: 's1', date: '2026-12-13', startTime: '08:00', endTime: '16:36', dayType: 'regular' }],
    baseSettings,
  );
  const s = res.shifts[0];
  assert.equal(s.buckets.regular100.minutes, 516);
  assert.equal(s.otMinutes, 0);
  assert.equal(s.totalPay, 860);
});

test('2. Standard 5-day weekday 11.6h shift => 8.6h @100%, 2h @125%, 1h @150%', () => {
  const res = calculatePayroll(
    [{ id: 's1', date: '2026-12-13', startTime: '08:00', endTime: '19:36', dayType: 'regular' }],
    baseSettings,
  );
  const s = res.shifts[0];
  assert.equal(s.buckets.regular100.minutes, 516);
  assert.equal(s.buckets.ot125.minutes, 120);
  assert.equal(s.buckets.ot150.minutes, 60);
  assert.equal(s.totalPay, 1260);
});

test('3. Shortened day (Thursday in 5-day week) => 7.6h threshold', () => {
  const res = calculatePayroll(
    [{ id: 's1', date: '2026-12-17', startTime: '08:00', endTime: '17:36', dayType: 'regular' }],
    baseSettings,
  );
  const s = res.shifts[0];
  assert.equal(s.buckets.regular100.minutes, 456);
  assert.equal(s.buckets.ot125.minutes, 120);
  assert.equal(s.totalPay, 1010);
});

test('4. Kol Zchut Night Shift example: 16:00-02:00 (10h) => 7h @100%, 2h @125%, 1h @150%', () => {
  const res = calculatePayroll(
    [{ id: 's1', date: '2026-12-13', startTime: '16:00', endTime: '02:00', dayType: 'regular' }],
    baseSettings,
  );
  const s = res.shifts[0];
  assert.equal(s.isNightShift, true);
  assert.equal(s.buckets.regular100.minutes, 420);
  assert.equal(s.buckets.ot125.minutes, 120);
  assert.equal(s.buckets.ot150.minutes, 60);
  assert.equal(s.totalPay, 1100);
});

test('5. Evening shift with only 1.5h after 22:00 (15:00-23:30) is NOT a night shift', () => {
  const res = calculatePayroll(
    [{ id: 's1', date: '2026-12-13', startTime: '15:00', endTime: '23:30', dayType: 'regular' }],
    baseSettings,
  );
  const s = res.shifts[0];
  assert.equal(s.isNightShift, false);
  assert.equal(s.buckets.regular100.minutes, 510);
  assert.equal(s.totalPay, 850);
});

test('6. Shabbat shift (Saturday 08:00-19:00, 11h, 5-day week) => 8.6h @150%, 2h @175%, 0.4h @200%', () => {
  const res = calculatePayroll(
    [{ id: 's1', date: '2026-12-19', startTime: '08:00', endTime: '19:00', dayType: 'regular' }],
    baseSettings,
  );
  const s = res.shifts[0];
  assert.equal(s.buckets.rest150.minutes, 516);
  assert.equal(s.buckets.rest175.minutes, 120);
  assert.equal(s.buckets.rest200.minutes, 24);
  assert.equal(s.totalPay, 1720);
});

test('7. Friday crossing into Shabbat (6-day week: 14:00-22:00, Shabbat at 17:00, 7h threshold)', () => {
  const res = calculatePayroll(
    [{ id: 's1', date: '2026-12-18', startTime: '14:00', endTime: '22:00', dayType: 'regular' }],
    { ...baseSettings, workweekType: '6_days' },
  );
  const s = res.shifts[0];
  assert.equal(s.buckets.regular100.minutes, 180);
  assert.equal(s.buckets.rest150.minutes, 240);
  assert.equal(s.buckets.rest175.minutes, 60);
  assert.equal(s.totalPay, 1075);
});

test('8. Weekly 42h cap in 6-day week: Sun-Thu 5x8h (40h), Fri 8h => 2h @100%, 2h @125%, 4h @150%', () => {
  const shifts = [
    { id: 'd0', date: '2026-12-13', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
    { id: 'd1', date: '2026-12-14', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
    { id: 'd2', date: '2026-12-15', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
    { id: 'd3', date: '2026-12-16', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
    { id: 'd4', date: '2026-12-17', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
    { id: 'd5', date: '2026-12-18', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
  ];
  const res = calculatePayroll(shifts, { ...baseSettings, workweekType: '6_days' });
  const fri = res.shifts[5];
  assert.equal(fri.buckets.regular100.minutes, 120);
  assert.equal(fri.buckets.ot125.minutes, 120);
  assert.equal(fri.buckets.ot150.minutes, 240);
  assert.equal(fri.totalPay, 1050);
});

test('9. 5-day worker completes 42h Sun-Thu, then works 5h on Shabbat => 2h @175%, 3h @200%', () => {
  const shifts = [
    { id: 'd0', date: '2026-12-13', startTime: '08:00', endTime: '16:36', dayType: 'regular' },
    { id: 'd1', date: '2026-12-14', startTime: '08:00', endTime: '16:36', dayType: 'regular' },
    { id: 'd2', date: '2026-12-15', startTime: '08:00', endTime: '16:36', dayType: 'regular' },
    { id: 'd3', date: '2026-12-16', startTime: '08:00', endTime: '16:36', dayType: 'regular' },
    { id: 'd4', date: '2026-12-17', startTime: '08:00', endTime: '15:36', dayType: 'regular' },
    { id: 'd5', date: '2026-12-19', startTime: '09:00', endTime: '14:00', dayType: 'regular' },
  ];
  const res = calculatePayroll(shifts, baseSettings);
  const sat = res.shifts[5];
  assert.equal(sat.buckets.rest150.minutes, 0);
  assert.equal(sat.buckets.rest175.minutes, 120);
  assert.equal(sat.buckets.rest200.minutes, 180);
  assert.equal(sat.totalPay, 950);
});

test('10. Unpaid break deduction excludes break from net hours and overtime', () => {
  const res = calculatePayroll(
    [{ id: 's1', date: '2026-12-13', startTime: '08:00', endTime: '17:30', breakMinutes: 45, breakPaid: false, dayType: 'regular' }],
    baseSettings,
  );
  const s = res.shifts[0];
  assert.equal(s.netMinutes, 525);
  assert.equal(s.buckets.regular100.minutes, 516);
  assert.equal(s.buckets.ot125.minutes, 9);
});

test('11. Less than 8 hours rest between shifts merges into continuous overtime', () => {
  const res = calculatePayroll(
    [
      { id: 's1', date: '2026-12-13', startTime: '08:00', endTime: '16:36', dayType: 'regular' },
      { id: 's2', date: '2026-12-13', startTime: '21:00', endTime: '23:00', dayType: 'regular' },
    ],
    baseSettings,
  );
  const s2 = res.shifts[1];
  assert.equal(s2.shortRestWarning, true);
  assert.equal(s2.continuedFromPrevious, true);
  assert.equal(s2.buckets.ot125.minutes, 120);
  assert.equal(s2.totalPay, 250);
});

test('12. Monthly wage mode & travel allowance with cap + 2026 minimum wage alert', () => {
  const res = calculatePayroll(
    [
      { id: 's1', date: '2026-12-13', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
      { id: 's2', date: '2026-12-14', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
    ],
    {
      ...baseSettings,
      wageType: 'monthly',
      monthlySalary: 6000,
      monthlyHoursDivisor: 182,
      travelDaily: 25,
      travelMonthlyCap: 40,
    },
  );
  assert.equal(res.totals.travelPay, 40);
  assert.equal(res.insights.some((i) => i.id === 'min_wage'), true);
  assert.equal(ISRAEL_LABOR_LAW_2026.MIN_WAGE_HOURLY, 35.4);
});

/* ================= NEW: Israeli Statutory Holidays Auto-Detection ================= */

test('13. Exactly 9 statutory Israeli holidays detected per calendar year (2026 & 2027)', () => {
  const h2026 = getStatutoryHolidaysForYear(2026);
  const h2027 = getStatutoryHolidaysForYear(2027);
  assert.equal(h2026.length, 9);
  assert.equal(h2027.length, 9);
  assert.equal(h2026.some((h) => h.date === '2026-04-02' && h.id === 'pesach_1'), true);
  assert.equal(h2026.some((h) => h.date === '2026-04-22' && h.id === 'yom_haatzmaut'), true);
  assert.equal(h2026.some((h) => h.date === '2026-09-21' && h.id === 'yom_kippur'), true);
});

test('14. Yom HaAtzmaut statutory shifting rules (2024 Mon->Tue, 2025 Sat->Thu, 2026 Wed->Wed)', () => {
  // 2024: 5 Iyar was Mon May 13 -> postponed to Tue May 14
  assert.equal(getIsraeliHolidayInfo('2024-05-13')?.kind, 'holiday_eve');
  assert.equal(getIsraeliHolidayInfo('2024-05-14')?.id, 'yom_haatzmaut');
  // 2025: 5 Iyar was Sat May 3 -> moved earlier to Thu May 1
  assert.equal(getIsraeliHolidayInfo('2025-04-30')?.kind, 'holiday_eve');
  assert.equal(getIsraeliHolidayInfo('2025-05-01')?.id, 'yom_haatzmaut');
  assert.equal(getIsraeliHolidayInfo('2025-05-03'), null);
  // 2026: 5 Iyar is Wed Apr 22 -> stays Wed Apr 22
  assert.equal(getIsraeliHolidayInfo('2026-04-21')?.kind, 'holiday_eve');
  assert.equal(getIsraeliHolidayInfo('2026-04-22')?.id, 'yom_haatzmaut');
});

test('15. Auto-detects Pesach Day 1 (2026-04-02) with 150%/175%/200% even when dayType="regular"', () => {
  // Thu 2026-04-02 (Pesach 1 — shortened Thu 7.6h threshold! 10.6h shift: 7.6h @150%, 2h @175%, 1h @200%)
  const res = calculatePayroll(
    [{ id: 'p1', date: '2026-04-02', startTime: '08:00', endTime: '18:36', dayType: 'regular' }],
    baseSettings,
  );
  const s = res.shifts[0];
  assert.equal(s.statutoryHolidayMinutesCount, 636);
  assert.equal(s.buckets.rest150.minutes, 456); // 7.6h * 150 = 1140
  assert.equal(s.buckets.rest175.minutes, 120); // 2.0h * 175 = 350
  assert.equal(s.buckets.rest200.minutes, 60);  // 1.0h * 200 = 200
  assert.equal(s.totalPay, 1690);
});

test('16. Auto-detects Erev Pesach (2026-04-01): 7h threshold + holiday 150%/175% after 17:00 sundown', () => {
  // Wed 2026-04-01 12:00-20:00 (8h):
  // 12:00-17:00 = 5h @ 100% (500)
  // 17:00-19:00 = 2h @ 150% (300) -> reaches 7h holiday eve threshold
  // 19:00-20:00 = 1h @ 175% (175) -> OT inside Pesach!
  const res = calculatePayroll(
    [{ id: 'ep1', date: '2026-04-01', startTime: '12:00', endTime: '20:00', dayType: 'regular' }],
    baseSettings,
  );
  const s = res.shifts[0];
  assert.equal(s.buckets.regular100.minutes, 300);
  assert.equal(s.buckets.rest150.minutes, 120);
  assert.equal(s.buckets.rest175.minutes, 60);
  assert.equal(s.totalPay, 975);
});

test('17. Rosh Hashanah 2-day overnight shift stays 150%+ continuously across midnight', () => {
  // Sat 2026-09-12 (1 Tishri) 20:00 -> Sun 2026-09-13 (2 Tishri) 04:00 (8h night shift => 7h @150%, 1h @175%)
  const res = calculatePayroll(
    [{ id: 'rh1', date: '2026-09-12', startTime: '20:00', endTime: '04:00', dayType: 'regular' }],
    baseSettings,
  );
  const s = res.shifts[0];
  assert.equal(s.isNightShift, true);
  assert.equal(s.statutoryHolidayMinutesCount, 480);
  assert.equal(s.buckets.rest150.minutes, 420); // 7h * 150 = 1050
  assert.equal(s.buckets.rest175.minutes, 60);  // 1h * 175 = 175
  assert.equal(s.totalPay, 1225);
});

test('18. Non-statutory holidays (Hanukkah, Purim, Chol HaMoed, Lag BaOmer) stay 100% regular — NO holiday bonus', () => {
  const nonStatutoryDates = [
    '2026-12-06', // Hanukkah (26 Kislev 5787, Sun)
    '2026-03-03', // Purim (14 Adar 5786, Tue)
    '2026-04-05', // Chol HaMoed Pesach (18 Nisan 5786, Sun)
    '2026-09-29', // Chol HaMoed Sukkot (18 Tishri 5787, Tue)
    '2026-05-05', // Lag BaOmer (18 Iyar 5786, Tue)
  ];
  for (const date of nonStatutoryDates) {
    const info = getIsraeliHolidayInfo(date);
    assert.equal(info?.kind, 'non_statutory', `Expected non_statutory for ${date}`);
    const res = calculatePayroll(
      [{ id: `ns-${date}`, date, startTime: '08:00', endTime: '16:00', dayType: 'regular' }],
      baseSettings,
    );
    const s = res.shifts[0];
    assert.equal(s.restMinutesCount, 0, `No holiday premium expected on ${date}`);
    assert.equal(s.buckets.regular100.minutes, 480);
    assert.equal(s.totalPay, 800);
  }
});

test('19. All 9 statutory Israeli holidays for 2027 + their eves match official 5787/5788 calendar', () => {
  const h2027 = getStatutoryHolidaysForYear(2027);
  assert.equal(h2027.length, 9);
  const expected2027 = [
    { id: 'pesach_1', date: '2027-04-22', eveDate: '2027-04-21' },
    { id: 'pesach_7', date: '2027-04-28', eveDate: '2027-04-27' },
    { id: 'yom_haatzmaut', date: '2027-05-12', eveDate: '2027-05-11' },
    { id: 'shavuot', date: '2027-06-11', eveDate: '2027-06-10' },
    { id: 'rosh_hashanah_1', date: '2027-10-02', eveDate: '2027-10-01' },
    { id: 'rosh_hashanah_2', date: '2027-10-03', eveDate: null },
    { id: 'yom_kippur', date: '2027-10-11', eveDate: '2027-10-10' },
    { id: 'sukkot_1', date: '2027-10-16', eveDate: '2027-10-15' },
    { id: 'simchat_torah', date: '2027-10-23', eveDate: '2027-10-22' },
  ];
  assert.deepEqual(
    h2027.map(({ id, date, eveDate }) => ({ id, date, eveDate })),
    expected2027,
  );
});

test('20. 2027 holiday shifts (Yom Kippur, Erev Pesach) & leap-year Purim (Adar II) payroll accuracy', () => {
  // Mon 2027-10-11 Yom Kippur (8.6h threshold -> 10.6h shift = 8.6h @150%, 2h @175%)
  const ykRes = calculatePayroll(
    [{ id: 'yk27', date: '2027-10-11', startTime: '08:00', endTime: '18:36', dayType: 'regular' }],
    baseSettings,
  );
  assert.equal(ykRes.shifts[0].statutoryHolidayMinutesCount, 636);
  assert.equal(ykRes.shifts[0].buckets.rest150.minutes, 516); // 8.6h * 150 = 1290
  assert.equal(ykRes.shifts[0].buckets.rest175.minutes, 120); // 2.0h * 175 = 350
  assert.equal(ykRes.shifts[0].totalPay, 1640);

  // Wed 2027-04-21 Erev Pesach: 12:00-20:00 (5h @100%, 2h @150%, 1h @175% = 975)
  const epRes = calculatePayroll(
    [{ id: 'ep27', date: '2027-04-21', startTime: '12:00', endTime: '20:00', dayType: 'regular' }],
    baseSettings,
  );
  assert.equal(epRes.shifts[0].totalPay, 975);

  // 2027 leap year (5787): 14 Adar I (2027-02-21) is NOT Purim; 14 Adar II (2027-03-23) is Purim (non-statutory -> 100%)
  assert.equal(getIsraeliHolidayInfo('2027-02-21'), null);
  assert.equal(getIsraeliHolidayInfo('2027-03-23')?.kind, 'non_statutory');
  assert.equal(getIsraeliHolidayInfo('2027-03-23')?.id, 'purim');
  const purimRes = calculatePayroll(
    [{ id: 'purim27', date: '2027-03-23', startTime: '08:00', endTime: '16:00', dayType: 'regular' }],
    baseSettings,
  );
  assert.equal(purimRes.shifts[0].restMinutesCount, 0);
  assert.equal(purimRes.shifts[0].totalPay, 800);
});

test('21. 2028 & 2029 Yom HaAtzmaut statutory shifts (2028 Mon->Tue, 2029 Fri->Thu)', () => {
  // 2028: 5 Iyar is Mon May 1 -> postponed to Tue May 2
  assert.equal(getIsraeliHolidayInfo('2028-05-01')?.kind, 'holiday_eve');
  assert.equal(getIsraeliHolidayInfo('2028-05-02')?.id, 'yom_haatzmaut');
  // 2029: 5 Iyar is Fri Apr 20 -> moved earlier to Thu Apr 19
  assert.equal(getIsraeliHolidayInfo('2029-04-18')?.kind, 'holiday_eve');
  assert.equal(getIsraeliHolidayInfo('2029-04-19')?.id, 'yom_haatzmaut');
  assert.equal(getIsraeliHolidayInfo('2029-04-20'), null);
  assert.equal(getStatutoryHolidaysForYear(2028).length, 9);
  assert.equal(getStatutoryHolidaysForYear(2029).length, 9);
});

/* ================= NEW: 2026 Israeli Net Salary Estimator ================= */

test('22. 2026 Net Salary at Minimum Wage (6,443.85 ₪, 2.25 credit points, 6% pension)', () => {
  const net = calculateIsraeliNetSalary({
    grossTotal: 6443.85,
    workPay: 6443.85,
    regularBasePay: 6443.85,
    settings: { creditPoints: 2.25, enablePension: true, pensionEmployeePct: 6, enableKerenHishtalmut: false },
  });
  // Gross tax = 644.39; Credit points = 2.25*242 = 544.50; Pension = 386.63 -> 45a credit = 135.32
  // 644.39 - 544.50 - 135.32 < 0 => 0 ₪ income tax!
  assert.equal(net.incomeTax, 0);
  // BTL (1.04%) = 67.02; Health (3.23%) = 208.14 -> total 275.16
  assert.equal(net.nationalInsurance, 67.02);
  assert.equal(net.healthTax, 208.14);
  assert.equal(net.pensionEmployee, 386.63);
  assert.equal(net.netSalary, 5782.06);
});

test('23. 2026 Net Salary at 20,000 ₪ verifies widened 2026 brackets (20% up to 19,000, 31% above) + BTL split at 7,703 ₪', () => {
  const net = calculateIsraeliNetSalary({
    grossTotal: 20000,
    workPay: 20000,
    regularBasePay: 20000,
    settings: { creditPoints: 2.25, enablePension: true, pensionEmployeePct: 6, enableKerenHishtalmut: true, khEmployeePct: 2.5, khCapToExempt: true },
  });
  // Gross tax 2026:
  // 7010*0.10 = 701
  // 3050*0.14 = 427
  // 8940*0.20 = 1788 (widened up to 19,000!)
  // 1000*0.31 = 310
  // Total gross tax = 3226.00
  assert.equal(net.grossIncomeTax, 3226);
  assert.equal(net.marginalTaxRate, 0.31);
  assert.equal(net.creditPointsValue, 544.5);
  // Section 45a cap: 7% of 9700 = 679 -> 35% = 237.65
  assert.equal(net.pensionTaxCredit45a, 237.65);
  // Income tax = 3226 - 544.5 - 237.65 = 2443.85
  assert.equal(net.incomeTax, 2443.85);
  // BTL: 7703*0.0104 + 12297*0.07 = 80.1112 + 860.79 = 940.90
  assert.equal(net.nationalInsurance, 940.9);
  // Health: 7703*0.0323 + 12297*0.0517 = 248.8069 + 635.7549 = 884.56
  assert.equal(net.healthTax, 884.56);
  // Pension employee: 6% of 20000 = 1200; KH employee: 2.5% of 15712 (exempt cap) = 392.80
  assert.equal(net.pensionEmployee, 1200);
  assert.equal(net.khEmployee, 392.8);
  assert.equal(ISRAEL_TAX_2026.BTL_REDUCED_LIMIT, 7703);
});

test('24. High salary (65,000 ₪) applies 51,910 ₪ BTL ceiling and 50% surtax bracket above 60,130 ₪', () => {
  const net = calculateIsraeliNetSalary({
    grossTotal: 65000,
    workPay: 65000,
    regularBasePay: 65000,
    settings: { creditPoints: 2.25, enablePension: false, enableKerenHishtalmut: false },
  });
  assert.equal(net.marginalTaxRate, 0.50);
  // BTL capped at 51,910: 7703*0.0104 + (51910-7703)*0.07 = 80.1112 + 3094.49 = 3174.60
  assert.equal(net.nationalInsurance, 3174.6);
});

/* ================= NEW: Dynamic Shabbat & Holiday Times by City & Date ================= */

test('25. Dynamic Shabbat zmanim match official Israeli calendars in winter (IST) and summer (IDT)', () => {
  assert.equal(DEFAULT_SETTINGS.shabbatTimeMode, 'auto');
  assert.equal(DEFAULT_SETTINGS.city, 'tel_aviv');
  assert.ok(ISRAEL_CITIES.length >= 25);

  // Winter Fri 2026-12-18 / Sat 2026-12-19 (IST UTC+2)
  const tlvWinFri = getSolarZmanimForDate('2026-12-18', 'tel_aviv');
  const tlvWinSat = getSolarZmanimForDate('2026-12-19', 'tel_aviv');
  assert.equal(tlvWinFri.entryTime, '16:19');
  assert.equal(tlvWinSat.exitTime, '17:19');
  assert.equal(tlvWinFri.isDST, false);

  const jlmWinFri = getSolarZmanimForDate('2026-12-18', 'jerusalem');
  const jlmWinSat = getSolarZmanimForDate('2026-12-19', 'jerusalem');
  assert.equal(jlmWinFri.entryTime, '15:58');
  assert.equal(jlmWinSat.exitTime, '17:18');

  const hfaWinFri = getSolarZmanimForDate('2026-12-18', 'haifa');
  const hfaWinSat = getSolarZmanimForDate('2026-12-19', 'haifa');
  assert.equal(hfaWinFri.entryTime, '16:06');
  assert.equal(hfaWinSat.exitTime, '17:17');

  // Summer Fri 2027-06-04 (IDT UTC+3)
  const jlmSumFri = getSolarZmanimForDate('2027-06-04', 'jerusalem');
  const tlvSumFri = getSolarZmanimForDate('2027-06-04', 'tel_aviv');
  assert.equal(jlmSumFri.entryTime, '19:01');
  assert.equal(tlvSumFri.entryTime, '19:23');
  assert.equal(tlvSumFri.isDST, true);

  // Summer Sat 2026-05-30 Havdalah Jerusalem
  const jlmMaySat = getSolarZmanimForDate('2026-05-30', 'jerusalem');
  assert.equal(jlmMaySat.exitTime, '20:20');
});

test('26. Dynamic payroll: Jerusalem Friday shift earns more Shabbat minutes than Tel Aviv (40m vs 20m offset)', () => {
  const shift = [{ id: 'fri-win', date: '2026-12-18', startTime: '14:00', endTime: '19:00', dayType: 'regular' }];
  const tlv = calculatePayroll(shift, { ...baseSettings, shabbatTimeMode: 'auto', city: 'tel_aviv' }).shifts[0];
  const jlm = calculatePayroll(shift, { ...baseSettings, shabbatTimeMode: 'auto', city: 'jerusalem' }).shifts[0];

  // Tel Aviv entry 16:19 => 14:00-16:19 = 139 min @100%, 16:19-19:00 = 161 min @150%
  assert.equal(tlv.buckets.regular100.minutes, 139);
  assert.equal(tlv.buckets.rest150.minutes, 161);

  // Jerusalem entry 15:58 => 14:00-15:58 = 118 min @100%, 15:58-19:00 = 182 min @150%
  assert.equal(jlm.buckets.regular100.minutes, 118);
  assert.equal(jlm.buckets.rest150.minutes, 182);
  assert.ok(jlm.totalPay > tlv.totalPay);
});

test('27. Dynamic seasonal shift: Tel Aviv Friday 14:00-19:00 enters Shabbat in winter (16:19) but stays 100% regular in summer (19:23)', () => {
  const autoTlv = { ...baseSettings, shabbatTimeMode: 'auto', city: 'tel_aviv' };
  const winter = calculatePayroll(
    [{ id: 'w', date: '2026-12-18', startTime: '14:00', endTime: '19:00', dayType: 'regular' }],
    autoTlv,
  ).shifts[0];
  const summer = calculatePayroll(
    [{ id: 's', date: '2027-06-04', startTime: '14:00', endTime: '19:00', dayType: 'regular' }],
    autoTlv,
  ).shifts[0];

  assert.equal(winter.shabbatMinutesCount, 161);
  assert.equal(summer.shabbatMinutesCount, 0);
  assert.equal(summer.buckets.regular100.minutes, 300);
  assert.equal(summer.totalPay, 500);
});

test('28. Dynamic holiday entry by city: 2027 Erev Pesach (2027-04-21) enters earlier in Jerusalem (18:31) than Tel Aviv (18:54)', () => {
  const shift = [{ id: 'ep27-dyn', date: '2027-04-21', startTime: '16:00', endTime: '20:00', dayType: 'regular' }];
  const jlm = calculatePayroll(shift, { ...baseSettings, shabbatTimeMode: 'auto', city: 'jerusalem' }).shifts[0];
  const tlv = calculatePayroll(shift, { ...baseSettings, shabbatTimeMode: 'auto', city: 'tel_aviv' }).shifts[0];

  // Jerusalem entry 18:31 -> 18:31-20:00 = 89 min @150%; Tel Aviv entry 18:54 -> 18:54-20:00 = 66 min @150%
  assert.equal(jlm.statutoryHolidayMinutesCount, 89);
  assert.equal(tlv.statutoryHolidayMinutesCount, 66);
  assert.ok(jlm.totalPay > tlv.totalPay);
});

/* ================= NEW: Per-Shift Custom Base Hourly Wage ================= */

test('29. Shift with customHourlyRate applies all overtime (125%/150%) and Shabbat (150%/175%) multipliers on the custom rate', () => {
  // Default base rate is 100 ₪/h, shift overrides to 80 ₪/h:
  // 11.6h weekday: 8.6h*80 = 688, 2h*100 = 200, 1h*120 = 120 => 1008
  const wd = calculatePayroll(
    [{ id: 'cr1', date: '2026-12-13', startTime: '08:00', endTime: '19:36', dayType: 'regular', customHourlyRate: 80 }],
    baseSettings,
  ).shifts[0];
  assert.equal(wd.hasCustomRate, true);
  assert.equal(wd.baseHourlyRate, 80);
  assert.equal(wd.totalPay, 1008);
  assert.equal(wd.regularBasePay, 688);
  assert.equal(wd.tags.some((t) => t.id === 'custom_rate'), true);

  // Shabbat shift with custom rate 60 ₪/h (10.6h): 8.6h*90 = 774, 2h*105 = 210 => 984
  const sh = calculatePayroll(
    [{ id: 'cr2', date: '2026-12-19', startTime: '08:00', endTime: '18:36', dayType: 'shabbat', customHourlyRate: 60 }],
    baseSettings,
  ).shifts[0];
  assert.equal(sh.totalPay, 984);
  assert.equal(sh.regularBasePay, 516); // 8.6h * 60 base 100% rate
});

test('30. Mixed shifts (default rate + custom rate) compute combined regularBasePay accurately for 2026 pension', () => {
  const res = calculatePayroll(
    [
      { id: 'm1', date: '2026-12-13', startTime: '08:00', endTime: '16:00', dayType: 'regular' }, // 8h * 100 = 800
      { id: 'm2', date: '2026-12-14', startTime: '08:00', endTime: '16:00', dayType: 'regular', customHourlyRate: 150 }, // 8h * 150 = 1200
    ],
    { ...baseSettings, enablePension: true, pensionEmployeePct: 6, pensionBaseMode: 'regular_base' },
  );
  assert.equal(res.totals.workPay, 2000);
  assert.equal(res.netEstimate.pensionBase, 2000);
  assert.equal(res.netEstimate.pensionEmployee, 120); // 6% of 2000
});

/* ================= NEW: General Israeli Labor Law 2026-2027 Fixes ================= */

test('31. Default settings target Security & Guarding Sector with full statutory defaults', () => {
  assert.equal(DEFAULT_SETTINGS.employmentSector, 'security');
  assert.equal(DEFAULT_SETTINGS.securityWeekend36h, true);
  assert.equal(DEFAULT_SETTINGS.securityIncludeHavraa, true);
  assert.equal(DEFAULT_SETTINGS.pensionEmployeePct, 7.0);
  assert.equal(DEFAULT_SETTINGS.pensionEmployerPct, 7.5);
  assert.equal(DEFAULT_SETTINGS.severancePct, 8.33);
  assert.equal(DEFAULT_SETTINGS.enableKerenHishtalmut, true);
  assert.equal(DEFAULT_SETTINGS.breakPaid, true);
});

test('32. Erev Yom Kippur triggers 6-hour threshold in 5-day week (and 7h cap in 6-day week)', () => {
  // Sun 2026-09-20 is Erev Yom Kippur: 08:00-16:00 (8h) => 6h @100%, 2h @125% = 850 ₪
  const res5 = calculatePayroll(
    [{ id: 'eyk5', date: '2026-09-20', startTime: '08:00', endTime: '16:00', dayType: 'regular' }],
    { ...baseSettings, workweekType: '5_days', holidayEveHours: 8 },
  );
  const s5 = res5.shifts[0];
  assert.equal(s5.dailyThresholdMin, 360);
  assert.equal(s5.buckets.regular100.minutes, 360);
  assert.equal(s5.buckets.ot125.minutes, 120);
  assert.equal(s5.totalPay, 850);

  // In 6-day workweek, Erev Yom Kippur is capped at 7h even if holidayEveHours=8
  const res6 = calculatePayroll(
    [{ id: 'eyk6', date: '2026-09-20', startTime: '08:00', endTime: '16:00', dayType: 'regular' }],
    { ...baseSettings, workweekType: '6_days', holidayEveHours: 8 },
  );
  assert.equal(res6.shifts[0].dailyThresholdMin, 420);
  assert.equal(res6.shifts[0].buckets.regular100.minutes, 420);
  assert.equal(res6.shifts[0].buckets.ot125.minutes, 60);
});

test('33. Section 2(b) Hours of Work and Rest Law: Friday in 5-day workweek is capped at 7 hours', () => {
  // Fri 2026-12-18 07:00-16:00 (9h, before manual 17:00 Shabbat): 7h @100%, 2h @125% = 950 ₪
  const res = calculatePayroll(
    [{ id: 'fri5', date: '2026-12-18', startTime: '07:00', endTime: '16:00', dayType: 'regular' }],
    { ...baseSettings, workweekType: '5_days', shabbatStart: '17:00' },
  );
  const s = res.shifts[0];
  assert.equal(s.dailyThresholdMin, 420);
  assert.equal(s.buckets.regular100.minutes, 420);
  assert.equal(s.buckets.ot125.minutes, 120);
  assert.equal(s.totalPay, 950);
  assert.equal(s.tags.some((t) => t.id === 'rest_eve'), true);
});

test('34. Section 2: 6-day workweek holiday eve is always capped at 7 hours even if holidayEveHours=8', () => {
  // Wed 2026-04-01 Erev Pesach 07:00-16:00 (9h, before 17:00 holiday): 7h @100%, 2h @125%
  const res = calculatePayroll(
    [{ id: 'ep6', date: '2026-04-01', startTime: '07:00', endTime: '16:00', dayType: 'regular' }],
    { ...baseSettings, workweekType: '6_days', holidayEveHours: 8 },
  );
  assert.equal(res.shifts[0].dailyThresholdMin, 420);
  assert.equal(res.shifts[0].buckets.regular100.minutes, 420);
  assert.equal(res.shifts[0].buckets.ot125.minutes, 120);
});

test('35. Public Sector 40-hour workweek (5_days_40h): 8h/day, 40h weekly cap, 173.33 monthly divisor', () => {
  const shifts = [
    { id: 'p0', date: '2026-12-13', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
    { id: 'p1', date: '2026-12-14', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
    { id: 'p2', date: '2026-12-15', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
    { id: 'p3', date: '2026-12-16', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
    { id: 'p4', date: '2026-12-17', startTime: '08:00', endTime: '16:00', dayType: 'regular' }, // 40h completed
    { id: 'p5', date: '2026-12-18', startTime: '08:00', endTime: '11:00', dayType: 'regular' }, // 3h Friday => 2h @125%, 1h @150%
  ];
  const res = calculatePayroll(shifts, { ...baseSettings, workweekType: '5_days_40h' });
  assert.equal(res.workweekConfig.weeklyCapHours, 40);
  assert.equal(res.workweekConfig.monthlyHours, 173.33);
  const fri = res.shifts[5];
  assert.equal(fri.buckets.regular100.minutes, 0);
  assert.equal(fri.buckets.ot125.minutes, 120);
  assert.equal(fri.buckets.ot150.minutes, 60);
  assert.equal(fri.totalPay, 400);
});

test('36. Section 22: Consecutive night-shift weeks trigger warning; alternating weeks do not', () => {
  const consec = calculatePayroll(
    [
      { id: 'n1', date: '2026-12-13', startTime: '22:00', endTime: '05:00', dayType: 'regular' }, // Week 1
      { id: 'n2', date: '2026-12-20', startTime: '22:00', endTime: '05:00', dayType: 'regular' }, // Week 2 (consecutive!)
    ],
    baseSettings,
  );
  assert.equal(consec.insights.some((i) => i.id.startsWith('consecutive_night_')), true);

  const alternating = calculatePayroll(
    [
      { id: 'n1', date: '2026-12-13', startTime: '22:00', endTime: '05:00', dayType: 'regular' }, // Week 1
      { id: 'n3', date: '2026-12-27', startTime: '22:00', endTime: '05:00', dayType: 'regular' }, // Week 3 (non-consecutive)
    ],
    baseSettings,
  );
  assert.equal(alternating.insights.some((i) => i.id.startsWith('consecutive_night_')), false);
});

test('37. Break warnings distinguish manual labor (>6h) vs non-manual labor (>9h in 5-day week)', () => {
  const shift8h30 = [{ id: 'b1', date: '2026-12-13', startTime: '08:00', endTime: '16:30', dayType: 'regular' }];
  const nonManual8h30 = calculatePayroll(shift8h30, { ...baseSettings, isManualLabor: false }).shifts[0];
  const manual8h30 = calculatePayroll(shift8h30, { ...baseSettings, isManualLabor: true }).shifts[0];
  assert.equal(nonManual8h30.warnings.length, 0);
  assert.equal(manual8h30.warnings.length, 1);

  const shift9h30 = [{ id: 'b2', date: '2026-12-13', startTime: '08:00', endTime: '17:30', dayType: 'regular' }];
  const nonManual9h30 = calculatePayroll(shift9h30, { ...baseSettings, isManualLabor: false }).shifts[0];
  assert.equal(nonManual9h30.warnings.length, 1);
});

/* ================= NEW: Security & Guarding Sector Extension Orders (2014, 2022, 2026-2027) ================= */

test('38. Security Sector 36h fixed weekend (Kol-Zchut Ex 1): Summer Friday 12:00-20:00 starts 150%+ at 16:00', () => {
  // Summer Fri 2027-06-04 (halachic Tel Aviv Shabbat is 19:23, but security 36h window starts 16:00!)
  // Friday threshold = 7h: 12:00-16:00 (4h @100%), 16:00-19:00 (3h @150%), 19:00-20:00 (1h @175%)
  const res = calculatePayroll(
    [{ id: 'sec-fri', date: '2027-06-04', startTime: '12:00', endTime: '20:00', dayType: 'regular' }],
    {
      employmentSector: 'security',
      securityWeekend36h: true,
      securityIncludeHavraa: false,
      hourlyRate: 100,
      shabbatTimeMode: 'auto',
      city: 'tel_aviv',
      travelDaily: 0,
    },
  );
  const s = res.shifts[0];
  assert.equal(s.buckets.regular100.minutes, 240); // 4h * 100 = 400
  assert.equal(s.buckets.rest150.minutes, 180);    // 3h * 150 = 450
  assert.equal(s.buckets.rest175.minutes, 60);     // 1h * 175 = 175
  assert.equal(s.totalPay, 1025);
});

test('39. Security Sector 36h fixed weekend (Kol-Zchut Ex 2): Sat 23:00-Sun 06:00 => 5h @150%, 2h @100% + tour-guard opt-out', () => {
  const shift = [{ id: 'sec-sat', date: '2026-12-19', startTime: '23:00', endTime: '06:00', dayType: 'regular' }];
  const sec36 = calculatePayroll(shift, {
    employmentSector: 'security',
    securityWeekend36h: true,
    securityIncludeHavraa: false,
    hourlyRate: 100,
    travelDaily: 0,
  }).shifts[0];
  assert.equal(sec36.isNightShift, true);
  assert.equal(sec36.buckets.rest150.minutes, 300);    // 23:00-04:00 = 5h @150%
  assert.equal(sec36.buckets.regular100.minutes, 120); // 04:00-06:00 = 2h @100%
  assert.equal(sec36.totalPay, 950);

  // Tour/delegation guard exception (securityWeekend36h: false) follows halachic Shabbat (exited ~17:19) => 0 rest min
  const tourGuard = calculatePayroll(shift, {
    employmentSector: 'security',
    securityWeekend36h: false,
    securityIncludeHavraa: false,
    hourlyRate: 100,
    shabbatTimeMode: 'auto',
    city: 'tel_aviv',
    travelDaily: 0,
  }).shifts[0];
  assert.equal(tourGuard.buckets.rest150.minutes, 0);
  assert.equal(tourGuard.buckets.regular100.minutes, 420);

  // Non-Jewish Friday rest day in security 36h mode: Thu 16:00 -> Sat 04:00
  const friRest = calculatePayroll(
    [{ id: 'sec-thu', date: '2026-12-17', startTime: '14:00', endTime: '20:00', dayType: 'regular' }],
    {
      employmentSector: 'security',
      securityWeekend36h: true,
      restDay: 'friday',
      securityIncludeHavraa: false,
      hourlyRate: 100,
      travelDaily: 0,
    },
  ).shifts[0];
  assert.equal(friRest.buckets.regular100.minutes, 120); // 14:00-16:00
  assert.equal(friRest.buckets.rest150.minutes, 240);    // 16:00-20:00
});

test('40. Security Sector Minimum Wages (2026 vs Jan 2027 vs Apr 2027) across all 7 roles + date-aware alert', () => {
  // 2026 (01.04.2026 - 31.12.2026)
  assert.equal(getSecurityMinimumWage('guard', '2026-12-21').hourly, 39.11);
  assert.equal(getSecurityMinimumWage('guard', '2026-12-21').monthly, 7118.85);
  assert.equal(getSecurityMinimumWage('supervisor', '2026-12-21').hourly, 39.16);
  assert.equal(getSecurityMinimumWage('supervisor', '2026-12-21').monthly, 7126.85);
  assert.equal(getSecurityMinimumWage('inspector_4d', '2026-12-21').hourly, 39.16);
  assert.equal(getSecurityMinimumWage('basic_6d', '2026-12-21').hourly, 40.71);
  assert.equal(getSecurityMinimumWage('advanced_b_8d', '2026-12-21').hourly, 46.02);
  assert.equal(getSecurityMinimumWage('advanced_a_15d', '2026-12-21').hourly, 49.56);
  assert.equal(getSecurityMinimumWage('senior_20d', '2026-12-21').hourly, 56.64);

  // 01.01.2027 step-up (+750 guard, +850 supervisor)
  assert.equal(getSecurityMinimumWage('guard', '2027-01-01').hourly, 39.53);
  assert.equal(getSecurityMinimumWage('guard', '2027-01-01').monthly, 7193.85);
  assert.equal(getSecurityMinimumWage('supervisor', '2027-01-01').hourly, 40.08);
  assert.equal(getSecurityMinimumWage('supervisor', '2027-01-01').monthly, 7293.85);
  assert.equal(getSecurityMinimumWage('inspector_4d', '2027-01-01').hourly, 39.53);
  assert.equal(getSecurityMinimumWage('basic_6d', '2027-01-01').hourly, 40.71);

  // 01.04.2027 step-up (+800 guard, +900 supervisor)
  assert.equal(getSecurityMinimumWage('guard', '2027-04-01').hourly, 39.8);
  assert.equal(getSecurityMinimumWage('supervisor', '2027-04-01').hourly, 40.35);

  // Date-aware min_wage alert: 39.30 ₪/h is ABOVE Dec 2026 guard min (39.11), BELOW Jan 2027 guard min (39.53)!
  const dec2026 = calculatePayroll(
    [{ id: 'w1', date: '2026-12-20', startTime: '07:00', endTime: '15:00', dayType: 'regular' }],
    { employmentSector: 'security', securityRole: 'guard', hourlyRate: 39.3 },
  );
  assert.equal(dec2026.insights.some((i) => i.id === 'min_wage'), false);

  const jan2027 = calculatePayroll(
    [{ id: 'w2', date: '2027-01-05', startTime: '07:00', endTime: '15:00', dayType: 'regular' }],
    { employmentSector: 'security', securityRole: 'guard', hourlyRate: 39.3 },
  );
  assert.equal(jan2027.insights.some((i) => i.id === 'min_wage'), true);
});

test('41. Security Monthly Havraa (511.60 ₪/day) & Mandatory KH exact Kol-Zchut 100h example', () => {
  // Seniority days table (Section 11, 2014 Order)
  assert.equal(getSecurityHavraaDays(1), 7);
  assert.equal(getSecurityHavraaDays(4), 9);
  assert.equal(getSecurityHavraaDays(11), 10);
  assert.equal(getSecurityHavraaDays(16), 11);
  assert.equal(getSecurityHavraaDays(20), 12);
  assert.equal(getSecurityHavraaDays(25), 13);

  // Exact Kol-Zchut published example: 100 regular hours in Year 1
  const h100 = calculateMonthlyHavraa({
    totalRegularMinutes: 100 * 60,
    shiftCount: 13,
    settings: { employmentSector: 'security', securityIncludeHavraa: true, securitySeniorityYears: 1 },
  });
  assert.equal(h100.havraaPay, 163.97);

  // KH on 100h (Section 7 of 2022 Order): 100 * 35.40 = 3540 + 163.97 = 3703.97 -> emp 92.60, er 277.80
  const net100 = calculateIsraeliNetSalary({
    grossTotal: 4074.97,
    workPay: 3911,
    regularBasePay: 3911,
    weekdayRegularPay: 3911,
    otAndRestPay: 0,
    travelPay: 0,
    havraaPay: 163.97,
    totalRegularMinutes: 100 * 60,
    settings: { employmentSector: 'security', enableKerenHishtalmut: true, securityKhBaseMode: 'min_wage' },
  });
  assert.equal(net100.khBase, 3703.97);
  assert.equal(net100.khEmployee, 92.6);
  assert.equal(net100.employerKH, 277.8);

  // Full-time 182h Year 1 => 298.43 ₪ havraa, KH base = 6443.85 + 298.43 = 6742.28 ₪
  const h182 = calculateMonthlyHavraa({
    totalRegularMinutes: 182 * 60,
    shiftCount: 22,
    settings: { employmentSector: 'security', securityIncludeHavraa: true, securitySeniorityYears: 1 },
  });
  assert.equal(h182.havraaPay, 298.43);

  const net182 = calculateIsraeliNetSalary({
    grossTotal: 7417.28,
    workPay: 7118.85,
    regularBasePay: 7118.85,
    weekdayRegularPay: 7118.85,
    otAndRestPay: 0,
    travelPay: 0,
    havraaPay: 298.43,
    totalRegularMinutes: 182 * 60,
    settings: { employmentSector: 'security', enableKerenHishtalmut: true, securityKhBaseMode: 'min_wage' },
  });
  assert.equal(net182.khBase, 6742.28);
});

test('42. Security Sector Enhanced Pension & Severance Split (7%/7.5%/8.33%+6% + 5% travel)', () => {
  // Base weekday 5,000 + OT/Rest 2,000 = 7,000 workPay; Havraa 200; Travel 400 -> grossTotal 7,600
  const net = calculateIsraeliNetSalary({
    grossTotal: 7600,
    workPay: 7000,
    regularBasePay: 5000,
    weekdayRegularPay: 5000,
    otAndRestPay: 2000,
    travelPay: 400,
    havraaPay: 200,
    totalRegularMinutes: 120 * 60,
    settings: {
      employmentSector: 'security',
      enablePension: true,
      pensionEmployeePct: 7.0,
      pensionEmployerPct: 7.5,
      severancePct: 8.33,
      enableKerenHishtalmut: true,
      securityKhBaseMode: 'min_wage',
    },
  });
  // Employee pension: 7% of (7000+200) = 504 + 5% of 400 = 20 => 524.00
  assert.equal(net.pensionTravelEmployee, 20);
  assert.equal(net.pensionEmployee, 524);
  // Employer pension: 7.5% of 7200 = 540 + 5% of 400 = 20 => 560.00
  assert.equal(net.employerPensionTravel, 20);
  assert.equal(net.employerPension, 560);
  // Employer severance: 8.33% of (5000+200) = 433.16 + 6% of 2000 = 120 => 553.16
  assert.equal(net.employerSeverance, 553.16);
});

test('43. Security Sector Routine Overtime Permit: 4h daily OT, 37h/week, 74h in 4 consecutive weeks', () => {
  const secSettings = {
    employmentSector: 'security',
    workweekType: '5_days',
    securityIncludeHavraa: false,
    hourlyRate: 45,
    travelDaily: 0,
  };

  // 12h regular weekday (8.6h reg + 3.4h OT <= 4h OT) => NO daily OT warning in security!
  const sh12 = calculatePayroll(
    [{ id: 's12', date: '2026-12-13', startTime: '07:00', endTime: '19:00', dayType: 'regular' }],
    secSettings,
  );
  assert.equal(sh12.shifts[0].overSecurityDailyLimit, false);
  assert.equal(sh12.insights.some((i) => i.id === 'security_daily_ot'), false);

  // 13h regular weekday (8.6h reg + 4.4h OT > 4h OT) => triggers security_daily_ot warning!
  const sh13 = calculatePayroll(
    [{ id: 's13', date: '2026-12-13', startTime: '07:00', endTime: '20:00', dayType: 'regular' }],
    secSettings,
  );
  assert.equal(sh13.shifts[0].overSecurityDailyLimit, true);
  assert.equal(sh13.insights.some((i) => i.id === 'security_daily_ot'), true);

  // 4 consecutive weeks with 6 x 10.6h (each week has 42h reg + ~21.6h OT <= 37h weekly, but 4-week total ~86.4h > 74h!)
  const fourWeekShifts = [];
  const weekStarts = ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22'];
  for (const ws of weekStarts) {
    const baseDay = Number(ws.slice(8, 10));
    for (let d = 0; d < 6; d++) {
      const dd = String(baseDay + d).padStart(2, '0');
      fourWeekShifts.push({
        id: `fw-${ws}-${d}`,
        date: `2026-11-${dd}`,
        startTime: '07:00',
        endTime: '17:36', // 10.6h/day -> ~21.6h OT per week, 86.4h OT in 4 weeks
        dayType: 'regular',
      });
    }
  }
  const fourWeekRes = calculatePayroll(fourWeekShifts, secSettings);
  // Under 37h/week so NO weekly_ot warning in security!
  assert.equal(fourWeekRes.insights.some((i) => i.id.startsWith('weekly_ot_')), false);
  // Over 74h in 4 consecutive weeks => triggers security_4week_ot_ warning!
  assert.equal(fourWeekRes.insights.some((i) => i.id.startsWith('security_4week_ot_')), true);
});

test('44. Security Sector unpaid break triggers legal warning; paid break stays full pay with no unpaid-break warning', () => {
  const unpaid = calculatePayroll(
    [{ id: 'ub', date: '2026-12-13', startTime: '07:00', endTime: '15:00', breakMinutes: 30, breakPaid: false, dayType: 'regular' }],
    { employmentSector: 'security', hourlyRate: 45, travelDaily: 0 },
  );
  assert.equal(unpaid.shifts[0].unpaidBreakMin, 30);
  assert.equal(unpaid.insights.some((i) => i.id === 'security_unpaid_break'), true);

  const paid = calculatePayroll(
    [{ id: 'pb', date: '2026-12-13', startTime: '07:00', endTime: '15:00', breakMinutes: 30, breakPaid: true, dayType: 'regular' }],
    { employmentSector: 'security', hourlyRate: 45, travelDaily: 0 },
  );
  assert.equal(paid.shifts[0].unpaidBreakMin, 0);
  assert.equal(paid.shifts[0].netMinutes, 480);
  assert.equal(paid.insights.some((i) => i.id === 'security_unpaid_break'), false);
});

test('45. Uncapped Keren Hishtalmut above 15,712 ₪ adds employer excess taxable benefit (זקיפת שווי)', () => {
  const capped = calculateIsraeliNetSalary({
    grossTotal: 20000,
    workPay: 20000,
    regularBasePay: 20000,
    settings: {
      employmentSector: 'general',
      enablePension: false,
      enableKerenHishtalmut: true,
      khEmployeePct: 2.5,
      khEmployerPct: 7.5,
      khCapToExempt: true,
    },
  });
  assert.equal(capped.khTaxableBenefit, 0);
  assert.equal(capped.taxableGross, 20000);

  const uncapped = calculateIsraeliNetSalary({
    grossTotal: 20000,
    workPay: 20000,
    regularBasePay: 20000,
    settings: {
      employmentSector: 'general',
      enablePension: false,
      enableKerenHishtalmut: true,
      khEmployeePct: 2.5,
      khEmployerPct: 7.5,
      khCapToExempt: false,
    },
  });
  // Employer KH: 7.5% of 20000 = 1500; exempt max: 7.5% of 15712 = 1178.40 -> taxable benefit = 321.60
  assert.equal(uncapped.employerKH, 1500);
  assert.equal(uncapped.khTaxableBenefit, 321.6);
  assert.equal(uncapped.taxableGross, 20321.6);
  assert.ok(uncapped.incomeTax > capped.incomeTax);
  assert.ok(uncapped.nationalInsurance > capped.nationalInsurance);
});

test('46. summarizePayrollSubset matches calculatePayroll totals & scopes min-wage check by reference month', () => {
  const shifts = [
    { id: 'dec1', date: '2026-12-20', startTime: '07:00', endTime: '15:00', dayType: 'regular' },
    { id: 'jan1', date: '2027-01-05', startTime: '07:00', endTime: '15:00', dayType: 'regular' },
  ];
  const secSettings = { employmentSector: 'security', securityRole: 'guard', hourlyRate: 39.3, travelDaily: 22.6 };
  const all = calculatePayroll(shifts, secSettings);

  const decShifts = all.shifts.filter((s) => s.date.startsWith('2026-12-'));
  const decSummary = summarizePayrollSubset({
    calculatedShifts: decShifts,
    weeks: all.weeks.filter((w) => decShifts.some((s) => s.weekKey === w.weekKey)),
    weeklyInsights: all.weeklyInsights,
    settings: all.settings,
    baseHourlyRate: all.baseHourlyRate,
    referenceYmd: '2026-12-01',
  });
  assert.equal(decSummary.activeMinWage.hourly, 39.11);
  assert.equal(decSummary.insights.some((i) => i.id === 'min_wage'), false);
  assert.ok(decSummary.totals.havraaPay > 0);
  assert.equal(
    decSummary.totals.grandTotalPay,
    Math.round((decSummary.totals.workPay + decSummary.totals.travelPay + decSummary.totals.havraaPay) * 100) / 100,
  );

  const janShifts = all.shifts.filter((s) => s.date.startsWith('2027-01-'));
  const janSummary = summarizePayrollSubset({
    calculatedShifts: janShifts,
    weeks: all.weeks.filter((w) => janShifts.some((s) => s.weekKey === w.weekKey)),
    weeklyInsights: all.weeklyInsights,
    settings: all.settings,
    baseHourlyRate: all.baseHourlyRate,
    referenceYmd: '2027-01-01',
  });
  assert.equal(janSummary.activeMinWage.hourly, 39.53);
  assert.equal(janSummary.insights.some((i) => i.id === 'min_wage'), true);
});

/* ==========================================================================
   Preferred / Required Work Grant Engine Tests (מענק עבודה מועדפת — 2026)
   ========================================================================== */

function generateWeekdayShifts(startYmd, numWeeks, daysPerWeek = 5) {
  const [y, m, d] = startYmd.split('-').map(Number);
  const startDayNum = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  const out = [];
  let idx = 0;
  for (let w = 0; w < numWeeks; w++) {
    for (let dow = 0; dow < daysPerWeek; dow++) {
      const dt = new Date((startDayNum + w * 7 + dow) * 86400000);
      const ymd = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
      out.push({
        id: `pw-${++idx}`,
        date: ymd,
        startTime: '07:00',
        endTime: '15:00',
        breakMinutes: 0,
        breakPaid: true,
      });
    }
  }
  return out;
}

test('47. Preferred Work 2026 constants & DEFAULT_SETTINGS integration match official Bituach Leumi rates', () => {
  assert.equal(PREFERRED_WORK_2026.FULL_GRANT_ILS, 11461);
  assert.equal(PREFERRED_WORK_2026.AGRICULTURE_PARTIAL_GRANT_ILS, 7641);
  assert.equal(PREFERRED_WORK_2026.UNEMPLOYMENT_BENCHMARK_DAYS, 138);
  assert.equal(PREFERRED_WORK_2026.TARGET_DAYS_FULL, 150);
  assert.equal(PREFERRED_WORK_2026.TARGET_MONTHS_FULL, 6);
  assert.equal(PREFERRED_WORK_2026.TARGET_DAYS_AGRICULTURE, 100);
  assert.equal(PREFERRED_WORK_2026.TARGET_MONTHS_AGRICULTURE, 4);
  assert.equal(DEFAULT_SETTINGS.preferredWorkEnabled, true);
  assert.equal(DEFAULT_SETTINGS.preferredCount5As6, true);
  assert.equal(DEFAULT_SETTINGS.preferredIndustry, DEFAULT_PREFERRED_WORK_SETTINGS.preferredIndustry);
});

test('48. Preferred Work 5-day workweek conversion rule: 25 full 5-day weeks = 125 actual + 25 bonus = 150 credited days', () => {
  // 2026-01-04 is Sunday; 25 full weeks of Sun-Thu = 125 actual days -> 150 credited days
  const shifts25w = generateWeekdayShifts('2026-01-04', 25, 5);
  const res25 = calculatePreferredWorkProgress({
    shifts: shifts25w,
    settings: {
      ...baseSettings,
      workweekType: '5_days',
      preferredServiceType: 'idf',
      preferredDischargeDate: '2025-11-01',
      preferredIndustry: 'hotels',
      preferredCount5As6: true,
    },
    todayYmd: '2026-07-01',
  });
  assert.equal(res25.loggedActualFullDays, 125);
  assert.equal(res25.fiveToSixBonusDays, 25);
  assert.equal(res25.totalCreditedDays, 150);
  assert.equal(res25.remainingDaysFull, 0);
  assert.equal(res25.daysProgressPct, 100);
  assert.equal(res25.startedWithinFirstYear, true);
  assert.equal(res25.unemploymentRuleStatus, 'exempt');

  // With 26 full weeks (~6 full calendar months Jan-Jun) -> BOTH 150 days AND 6 full months met!
  const shifts26w = generateWeekdayShifts('2026-01-04', 26, 5);
  const res26 = calculatePreferredWorkProgress({
    shifts: shifts26w,
    settings: {
      ...baseSettings,
      workweekType: '5_days',
      preferredServiceType: 'idf',
      preferredDischargeDate: '2025-11-01',
      preferredIndustry: 'hotels',
      preferredCount5As6: true,
    },
    todayYmd: '2026-07-10',
  });
  assert.ok(res26.totalCreditedDays >= 150);
  assert.ok(res26.totalFullMonths >= 6);
  assert.equal(res26.remainingMonthsFull, 0);
  assert.equal(res26.overallProgressPct, 100);
  assert.equal(res26.isEligibleFull, true);
  assert.equal(res26.overallStatus, 'eligible_full');
  assert.equal(res26.estimatedFullGrant, 11461);
});

test('49. Cumulative 6-month rule (Bituach Leumi FAQ): 150 days in ~5.5 months is NOT yet eligible', () => {
  // Working 6 days/week for 25 weeks starting Jan 4 -> 150 actual days across ~5.6 calendar months (capped at 1.0/month)
  const shifts = generateWeekdayShifts('2026-01-04', 25, 6);
  const res = calculatePreferredWorkProgress({
    shifts,
    settings: {
      ...baseSettings,
      workweekType: '6_days',
      preferredServiceType: 'idf',
      preferredDischargeDate: '2025-12-01',
      preferredIndustry: 'construction',
    },
    todayYmd: '2026-06-28',
  });
  assert.equal(res.totalCreditedDays, 150);
  assert.equal(res.remainingDaysFull, 0);
  assert.equal(res.daysProgressPct, 100);
  assert.ok(res.totalFullMonths < 6, `Expected < 6 full months, got ${res.totalFullMonths}`);
  assert.ok(res.remainingMonthsFull > 0);
  assert.equal(res.overallProgressPct, res.monthsProgressPct);
  assert.equal(res.isEligibleFull, false);
  assert.ok(res.alerts.some((a) => a.title.includes('טרם הושלמו 6 חודשים')));
});

test('50. 6-day workweek and disabled 5->6 switch do not award the weekly bonus day', () => {
  const shifts = generateWeekdayShifts('2026-02-01', 2, 5); // 2 weeks × 5 days = 10 actual
  const res6Day = calculatePreferredWorkProgress({
    shifts,
    settings: { ...baseSettings, workweekType: '6_days', preferredCount5As6: true },
    todayYmd: '2026-03-01',
  });
  assert.equal(res6Day.apply5To6, false);
  assert.equal(res6Day.fiveToSixBonusDays, 0);
  assert.equal(res6Day.totalCreditedDays, 10);

  const resDisabled = calculatePreferredWorkProgress({
    shifts,
    settings: { ...baseSettings, workweekType: '5_days', preferredCount5As6: false },
    todayYmd: '2026-03-01',
  });
  assert.equal(resDisabled.apply5To6, false);
  assert.equal(resDisabled.fiveToSixBonusDays, 0);
  assert.equal(resDisabled.totalCreditedDays, 10);
});

test('51. Full workday qualification: short <7h excluded, 7h night & 6h Erev Yom Kippur qualify, split shifts combine, 12h OT = 1 day', () => {
  const shifts = [
    // Short 5h shift -> excluded into partialShortDaysCount
    { id: 'short', date: '2026-09-13', startTime: '08:00', endTime: '13:00', breakMinutes: 0, breakPaid: true },
    // 7h night shift -> qualifies (420 min)
    { id: 'night7', date: '2026-09-14', startTime: '23:00', endTime: '06:00', breakMinutes: 0, breakPaid: true },
    // Two split 4h shifts on same date -> combine to 8h = 1 qualifying day
    { id: 'split1', date: '2026-09-15', startTime: '08:00', endTime: '12:00', breakMinutes: 0, breakPaid: true },
    { id: 'split2', date: '2026-09-15', startTime: '16:00', endTime: '20:00', breakMinutes: 0, breakPaid: true },
    // 12h overtime shift -> still max 1 day
    { id: 'ot12', date: '2026-09-16', startTime: '07:00', endTime: '19:00', breakMinutes: 0, breakPaid: true },
    // Erev Yom Kippur 2026 (2026-09-20): 6h statutory full day qualifies in 5-day week!
    { id: 'eyk6', date: '2026-09-20', startTime: '08:00', endTime: '14:00', breakMinutes: 0, breakPaid: true },
  ];
  const res = calculatePreferredWorkProgress({
    shifts,
    settings: { ...baseSettings, workweekType: '5_days', preferredCount5As6: false },
    todayYmd: '2026-10-01',
  });
  assert.equal(res.partialShortDaysCount, 1);
  assert.equal(res.loggedActualFullDays, 4);
  assert.equal(res.totalCreditedDays, 4);
});

test('52. Excludes per-shift opt-out, pre-discharge shifts, and post-deadline shifts accurately', () => {
  const shifts = [
    { id: 'pre', date: '2024-05-15', startTime: '07:00', endTime: '15:00' }, // before discharge
    { id: 'optout', date: '2024-07-01', startTime: '07:00', endTime: '15:00', preferredWorkEligible: false },
    { id: 'valid1', date: '2024-07-02', startTime: '07:00', endTime: '15:00' },
    { id: 'post', date: '2026-07-01', startTime: '07:00', endTime: '15:00' }, // after 2026-06-01 deadline
  ];
  const res = calculatePreferredWorkProgress({
    shifts,
    settings: {
      ...baseSettings,
      preferredDischargeDate: '2024-06-01',
      preferredMiluimDays: 0,
      preferredCount5As6: false,
    },
    todayYmd: '2026-07-15',
  });
  assert.equal(res.excludedBeforeDischargeShifts, 1);
  assert.equal(res.excludedOptOutShifts, 1);
  assert.equal(res.excludedAfterDeadlineShifts, 1);
  assert.equal(res.loggedActualFullDays, 1);
  assert.equal(res.totalCreditedDays, 1);
});

test('53. Miluim days extend the 24-month completion window day-for-day', () => {
  const shifts = [
    { id: 'in-ext', date: '2026-02-10', startTime: '07:00', endTime: '15:00' },
    { id: 'past-ext', date: '2026-02-20', startTime: '07:00', endTime: '15:00' },
  ];
  const res = calculatePreferredWorkProgress({
    shifts,
    settings: {
      ...baseSettings,
      preferredDischargeDate: '2024-01-01',
      preferredMiluimDays: 45, // 2026-01-01 + 45d = 2026-02-15
      preferredCount5As6: false,
    },
    todayYmd: '2026-02-12',
  });
  assert.equal(res.baseCompletionDeadline, '2026-01-01');
  assert.equal(res.completionDeadline, '2026-02-15');
  assert.equal(res.isCompletionWindowExpired, false);
  assert.equal(res.loggedActualFullDays, 1);
  assert.equal(res.excludedAfterDeadlineShifts, 1);
});

test('54. Unemployment benefit deduction (Section 174(c)): 20 days -> 9,800 ₪; 138 days -> 0 ₪', () => {
  const res20 = calculatePreferredWorkProgress({
    shifts: [],
    settings: {
      ...baseSettings,
      preferredUnemploymentDays: 20,
    },
    todayYmd: '2026-06-01',
  });
  assert.equal(res20.estimatedFullGrant, 9800);
  assert.equal(res20.unemploymentDeductionILS, 1661);
  assert.equal(res20.estimatedAgricultureGrant, Math.round(7641 * (118 / 138)));

  const res138 = calculatePreferredWorkProgress({
    shifts: [],
    settings: {
      ...baseSettings,
      preferredDischargeDate: '2025-11-01',
      preferredPriorDays: 150,
      preferredPriorMonths: 6,
      preferredPriorStartDate: '2026-01-01',
      preferredUnemploymentDays: 138,
    },
    todayYmd: '2026-08-01',
  });
  assert.equal(res138.estimatedFullGrant, 0);
  assert.equal(res138.isEligibleFull, false);
});

test('55. Year-1 start exempts from unemployment check; Year-2 start requires unemployment confirmation (or Year-1 priorStartDate)', () => {
  // Started in Year 2 (discharge 2025-01-01, first shift 2026-02-01) without unemployment confirmation
  const resUnconfirmed = calculatePreferredWorkProgress({
    shifts: [{ id: 'y2', date: '2026-02-01', startTime: '07:00', endTime: '15:00' }],
    settings: {
      ...baseSettings,
      preferredDischargeDate: '2025-01-01',
      preferredPriorDays: 149,
      preferredPriorMonths: 6,
      preferredYear2UnemploymentEligible: false,
    },
    todayYmd: '2026-09-01',
  });
  assert.equal(resUnconfirmed.startedWithinFirstYear, false);
  assert.equal(resUnconfirmed.unemploymentRuleStatus, 'required_unconfirmed');
  assert.equal(resUnconfirmed.isEligibleFull, false);

  // Confirming unemployment eligibility in Year 2 unlocks eligibility
  const resConfirmed = calculatePreferredWorkProgress({
    shifts: [{ id: 'y2', date: '2026-02-01', startTime: '07:00', endTime: '15:00' }],
    settings: {
      ...baseSettings,
      preferredDischargeDate: '2025-01-01',
      preferredPriorDays: 149,
      preferredPriorMonths: 6,
      preferredYear2UnemploymentEligible: true,
    },
    todayYmd: '2026-09-01',
  });
  assert.equal(resConfirmed.unemploymentRuleStatus, 'met');
  assert.equal(resConfirmed.isEligibleFull, true);

  // Prior preferred work start date inside Year 1 grants exemption even if app shifts are in Year 2
  const resPriorYear1 = calculatePreferredWorkProgress({
    shifts: [{ id: 'y2', date: '2026-02-01', startTime: '07:00', endTime: '15:00' }],
    settings: {
      ...baseSettings,
      preferredDischargeDate: '2025-01-01',
      preferredPriorStartDate: '2025-10-15',
      preferredPriorDays: 149,
      preferredPriorMonths: 6,
      preferredYear2UnemploymentEligible: false,
    },
    todayYmd: '2026-09-01',
  });
  assert.equal(resPriorYear1.startedWithinFirstYear, true);
  assert.equal(resPriorYear1.unemploymentRuleStatus, 'exempt');
  assert.equal(resPriorYear1.isEligibleFull, true);
});

test('56. Agriculture partial grant: 4 full months & 100 credited days qualifies for 7,641 ₪ partial grant', () => {
  const res = calculatePreferredWorkProgress({
    shifts: [],
    settings: {
      ...baseSettings,
      preferredDischargeDate: '2025-10-01',
      preferredIndustry: 'agriculture',
      preferredPriorDays: 100,
      preferredPriorMonths: 4,
      preferredPriorStartDate: '2025-11-01',
    },
    todayYmd: '2026-04-01',
  });
  assert.equal(res.supportsAgriculturePartial, true);
  assert.equal(res.isEligibleAgriculturePartial, true);
  assert.equal(res.isEligibleFull, false);
  assert.equal(res.estimatedAgricultureGrant, 7641);
  assert.equal(res.overallStatus, 'eligible_partial');
});

test('57. Security non-eligible site, clerical role, and ineligible service mark profile ineligible + security tips', () => {
  const resNonEligibleSec = calculatePreferredWorkProgress({
    shifts: [],
    settings: {
      ...baseSettings,
      employmentSector: 'security',
      preferredDischargeDate: '2025-10-01',
      preferredIndustry: 'security_non_eligible',
      preferredPriorDays: 150,
      preferredPriorMonths: 6,
      preferredPriorStartDate: '2025-11-01',
    },
    todayYmd: '2026-06-01',
  });
  assert.equal(resNonEligibleSec.industryEligible, false);
  assert.equal(resNonEligibleSec.isEligibleFull, false);
  assert.equal(resNonEligibleSec.overallStatus, 'ineligible');
  assert.ok(resNonEligibleSec.alerts.some((a) => a.severity === 'warning' && a.title.includes('אתר האבטחה')));

  const resClerical = calculatePreferredWorkProgress({
    shifts: [],
    settings: {
      ...baseSettings,
      preferredIndustry: 'hotels',
      preferredIsClerical: true,
      preferredPriorDays: 150,
      preferredPriorMonths: 6,
    },
    todayYmd: '2026-06-01',
  });
  assert.equal(resClerical.industryEligible, false);
  assert.equal(resClerical.isEligibleFull, false);
  assert.equal(resClerical.overallStatus, 'ineligible');

  const resEligibleSec = calculatePreferredWorkProgress({
    shifts: [],
    settings: {
      ...baseSettings,
      employmentSector: 'security',
      preferredIndustry: 'hotels',
      preferredIsClerical: false,
    },
    todayYmd: '2026-06-01',
  });
  assert.equal(resEligibleSec.industryEligible, true);
  assert.ok(resEligibleSec.alerts.some((a) => a.title.includes('חברת שמירה')));
});

test('58. Claim deadline (42 months) expiration & leap-year date clamping', () => {
  assert.equal(addMonthsYMD('2024-02-29', 24), '2026-02-28');
  assert.equal(addMonthsYMD('2024-01-31', 42), '2027-07-31');

  const resExpired = calculatePreferredWorkProgress({
    shifts: [],
    settings: {
      ...baseSettings,
      preferredDischargeDate: '2022-01-01', // 42m deadline = 2025-07-01
      preferredPriorDays: 150,
      preferredPriorMonths: 6,
      preferredPriorStartDate: '2022-03-01',
    },
    todayYmd: '2026-01-10',
  });
  assert.equal(resExpired.claimDeadline, '2025-07-01');
  assert.equal(resExpired.isClaimWindowExpired, true);
  assert.equal(resExpired.isEligibleFull, false);
  assert.equal(resExpired.overallStatus, 'expired');
});

/* ==========================================================================
   Signed Security Guard Employment Contract Tests (Clauses 15, 17, 18, 24, 26)
   ========================================================================== */

test('59. Contract Clause 24: Security KH defaults to actual base + Havraa (uncapped, employee bears tax above 15,712 ₪)', () => {
  assert.equal(DEFAULT_SETTINGS.securityKhBaseMode, 'actual_base');
  assert.equal(DEFAULT_SETTINGS.khCapToExempt, false);
  assert.equal(DEFAULT_SETTINGS.employmentStartDate, '2026-12-27');
  assert.equal(DEFAULT_SETTINGS.salaryPayDay, 9);
  assert.equal(DEFAULT_SETTINGS.minWeeklyShifts, 5);
  assert.equal(SECURITY_CONTRACT_PRESET.securityKhBaseMode, 'actual_base');
  assert.equal(SECURITY_CONTRACT_PRESET.khCapToExempt, false);

  // 100 regular hours @ 45 ₪/h = 4,500 base + 163.97 havraa = 4,663.97 KH base (higher than 2022 Order min_wage 3,703.97!)
  const netContract = calculateIsraeliNetSalary({
    grossTotal: 4663.97,
    workPay: 4500,
    regularBasePay: 4500,
    weekdayRegularPay: 4500,
    otAndRestPay: 0,
    travelPay: 0,
    havraaPay: 163.97,
    totalRegularMinutes: 100 * 60,
    settings: { employmentSector: 'security', enableKerenHishtalmut: true },
  });
  assert.equal(netContract.khBase, 4663.97);
  assert.equal(netContract.khEmployee, 116.6);  // 2.5% of 4663.97
  assert.equal(netContract.employerKH, 349.8);  // 7.5% of 4663.97
  assert.equal(netContract.khTaxableBenefit, 0);

  // High actual base above 15,712 ₪ -> uncapped KH with taxable benefit (זקיפת שווי)
  const netHigh = calculateIsraeliNetSalary({
    grossTotal: 18000,
    workPay: 17700,
    regularBasePay: 17700,
    weekdayRegularPay: 17700,
    otAndRestPay: 0,
    travelPay: 0,
    havraaPay: 300,
    totalRegularMinutes: 182 * 60,
    settings: { employmentSector: 'security', enableKerenHishtalmut: true },
  });
  assert.equal(netHigh.khBase, 18000);
  assert.equal(netHigh.employerKH, 1350); // 7.5% of 18,000
  // Exempt max = 7.5% of 15,712 = 1,178.40 -> taxable benefit = 171.60
  assert.equal(netHigh.khTaxableBenefit, 171.6);
});

test('60. Contract Clause 17: Company shuttle opt-out (global & per-shift) zeros travel pay & travel pension', () => {
  const twoShifts = [
    { id: 'sh1', date: '2026-12-27', startTime: '07:00', endTime: '16:00', dayType: 'regular' },
    { id: 'sh2', date: '2026-12-28', startTime: '07:00', endTime: '16:00', dayType: 'regular' },
  ];

  // Global shuttle ON => 0 travel pay, 0 travel pension, shuttleDaysCount = 2
  const globalShuttle = calculatePayroll(twoShifts, {
    ...DEFAULT_SETTINGS,
    hourlyRate: 45,
    travelDaily: 22.6,
    useCompanyShuttle: true,
  });
  assert.equal(globalShuttle.totals.uniqueDaysWorked, 2);
  assert.equal(globalShuttle.totals.travelDaysWorked, 0);
  assert.equal(globalShuttle.totals.shuttleDaysCount, 2);
  assert.equal(globalShuttle.totals.travelPay, 0);
  assert.equal(globalShuttle.netEstimate.pensionTravelEmployee, 0);
  assert.equal(globalShuttle.netEstimate.employerPensionTravel, 0);

  // Per-shift override: global OFF, day 1 shuttle ON -> only 1 day gets travel pay (22.60 ₪)
  const mixed1 = calculatePayroll(
    [
      { ...twoShifts[0], usedCompanyShuttle: true },
      { ...twoShifts[1], usedCompanyShuttle: null },
    ],
    { ...DEFAULT_SETTINGS, hourlyRate: 45, travelDaily: 22.6, useCompanyShuttle: false },
  );
  assert.equal(mixed1.totals.travelDaysWorked, 1);
  assert.equal(mixed1.totals.shuttleDaysCount, 1);
  assert.equal(mixed1.totals.travelPay, 22.6);
  assert.equal(mixed1.netEstimate.pensionTravelEmployee, 1.13); // 5% of 22.60

  // Per-shift override: global ON, day 2 self-commute (usedCompanyShuttle: false) -> 1 day gets travel pay
  const mixed2 = calculatePayroll(
    [
      { ...twoShifts[0], usedCompanyShuttle: null },
      { ...twoShifts[1], usedCompanyShuttle: false },
    ],
    { ...DEFAULT_SETTINGS, hourlyRate: 45, travelDaily: 22.6, useCompanyShuttle: true },
  );
  assert.equal(mixed2.totals.travelDaysWorked, 1);
  assert.equal(mixed2.totals.shuttleDaysCount, 1);
  assert.equal(mixed2.totals.travelPay, 22.6);
});

test('61. Contract Clause 26 (5_days_9h default): 9h regular day shifts have 0 daily OT until hour 10, while 9h night shifts stay 7h + 2h @125%', () => {
  assert.equal(DEFAULT_SETTINGS.workweekType, '5_days_9h');
  assert.equal(SECURITY_CONTRACT_PRESET.workweekType, '5_days_9h');

  const weekShifts = [
    { id: 'c1', date: '2026-12-27', startTime: '07:00', endTime: '16:00', dayType: 'regular' }, // Sun 9h @100% (9)
    { id: 'c2', date: '2026-12-28', startTime: '07:00', endTime: '16:00', dayType: 'regular' }, // Mon 9h @100% (18)
    { id: 'c3', date: '2026-12-29', startTime: '07:00', endTime: '16:00', dayType: 'regular' }, // Tue 9h @100% (27)
    { id: 'c4', date: '2026-12-30', startTime: '22:00', endTime: '07:00', dayType: 'regular' }, // Wed night 9h: 7h @100% + 2h @125% (34 reg)
    { id: 'c5', date: '2026-12-31', startTime: '15:00', endTime: '00:00', dayType: 'regular' }, // Thu 9h: 2h inside 22-00 => night shift (7h @100% + 2h @125%, 41 reg)
  ];
  const res = calculatePayroll(weekShifts, {
    ...DEFAULT_SETTINGS,
    hourlyRate: 100,
    travelDaily: 0,
    securityIncludeHavraa: false,
  });

  // Sun 07:00-16:00 = 540m (9h) @100%, 0 daily OT -> 900 ₪
  assert.equal(res.shifts[0].buckets.regular100.minutes, 540);
  assert.equal(res.shifts[0].buckets.ot125.minutes, 0);
  assert.equal(res.shifts[0].totalPay, 900);

  // Wed night 22:00-07:00 = 420m @100% + 120m @125% -> 700 + 250 = 950 ₪
  assert.equal(res.shifts[3].isNightShift, true);
  assert.equal(res.shifts[3].buckets.regular100.minutes, 420);
  assert.equal(res.shifts[3].buckets.ot125.minutes, 120);
  assert.equal(res.shifts[3].totalPay, 950);

  assert.equal(res.weeks.length, 1);
  assert.equal(res.weeks[0].shiftCount, 5);
});

test('62. Contract Clauses 18 & 24: Retroactive pension (1m) and KH (2m) insights from employmentStartDate', () => {
  const secCfg = { ...DEFAULT_SETTINGS, employmentStartDate: '2026-12-27', hourlyRate: 45, travelDaily: 0 };

  // Pre-start date (2026-12-15) -> no retro notice
  const pre = calculatePayroll(
    [{ id: 'r0', date: '2026-12-15', startTime: '07:00', endTime: '16:00', dayType: 'regular' }],
    secCfg,
  );
  assert.equal(pre.insights.some((i) => i.id.startsWith('contract_retro_')), false);

  // Month 1 (2026-12-28 < 2027-01-27) -> both pension & KH retro notice
  const m1 = calculatePayroll(
    [{ id: 'r1', date: '2026-12-28', startTime: '07:00', endTime: '16:00', dayType: 'regular' }],
    secCfg,
  );
  assert.equal(m1.insights.some((i) => i.id === 'contract_retro_pension_kh'), true);
  assert.equal(m1.insights.some((i) => i.id === 'contract_retro_kh'), false);

  // Month 2 (2027-02-10 >= 2027-01-27 && < 2027-02-27) -> KH-only retro notice
  const m2 = calculatePayroll(
    [{ id: 'r2', date: '2027-02-10', startTime: '07:00', endTime: '16:00', dayType: 'regular' }],
    secCfg,
  );
  assert.equal(m2.insights.some((i) => i.id === 'contract_retro_pension_kh'), false);
  assert.equal(m2.insights.some((i) => i.id === 'contract_retro_kh'), true);

  // Month 3+ (2027-03-05 >= 2027-02-27) -> both active, no retro notice
  const m3 = calculatePayroll(
    [{ id: 'r3', date: '2027-03-05', startTime: '07:00', endTime: '16:00', dayType: 'regular' }],
    secCfg,
  );
  assert.equal(m3.insights.some((i) => i.id.startsWith('contract_retro_')), false);
});

test('63. Contract Clause 26: Optional globalOvertimePay flows into gross, security pension & 6% OT severance without altering KH base', () => {
  const shift = [{ id: 'g1', date: '2027-03-01', startTime: '07:00', endTime: '15:00', dayType: 'regular' }]; // 8h * 100 = 800
  const baseCfg = {
    ...DEFAULT_SETTINGS,
    hourlyRate: 100,
    travelDaily: 0,
    securityIncludeHavraa: false,
    enablePension: true,
    enableKerenHishtalmut: true,
    globalOvertimePay: 0,
  };
  const withoutGlobal = calculatePayroll(shift, baseCfg);
  const withGlobal = calculatePayroll(shift, { ...baseCfg, globalOvertimePay: 1000 });

  assert.equal(withoutGlobal.totals.globalOvertimePay, 0);
  assert.equal(withGlobal.totals.globalOvertimePay, 1000);
  assert.equal(withGlobal.totals.workPay, 800);
  assert.equal(withGlobal.totals.grandTotalPay, 1800);

  // Security pension increases by 7% emp (+70), 7.5% er (+75), 6% OT severance (+60)
  assert.equal(Math.round((withGlobal.netEstimate.pensionEmployee - withoutGlobal.netEstimate.pensionEmployee) * 100) / 100, 70);
  assert.equal(Math.round((withGlobal.netEstimate.employerPension - withoutGlobal.netEstimate.employerPension) * 100) / 100, 75);
  assert.equal(Math.round((withGlobal.netEstimate.employerSeverance - withoutGlobal.netEstimate.employerSeverance) * 100) / 100, 60);

  // KH base stays on actual regular base (800 ₪), NOT inflated by overtime!
  assert.equal(withGlobal.netEstimate.khBase, 800);
  assert.equal(withGlobal.netEstimate.khBase, withoutGlobal.netEstimate.khBase);

  // Empty month with 0 shifts -> globalOvertimePay stays 0
  const emptyMonth = calculatePayroll([], { ...baseCfg, globalOvertimePay: 1000 });
  assert.equal(emptyMonth.totals.globalOvertimePay, 0);
  assert.equal(emptyMonth.totals.grandTotalPay, 0);
});

test('64. 5_days_9h mode (Ghanem ruling & 9h shift contract): 4x9h=0 OT, 5x9h=42h+2h@125%+1h@150%, 11h day=9h+2h@125%, Fri=7h cap', () => {
  const cfg9h = {
    ...DEFAULT_SETTINGS,
    workweekType: '5_days_9h',
    hourlyRate: 100,
    travelDaily: 0,
    securityIncludeHavraa: false,
  };

  // 4 regular 9h day shifts (36h total) => 0 overtime!
  const fourDays = [
    { id: 'd1', date: '2026-12-27', startTime: '07:00', endTime: '16:00', dayType: 'regular' },
    { id: 'd2', date: '2026-12-28', startTime: '07:00', endTime: '16:00', dayType: 'regular' },
    { id: 'd3', date: '2026-12-29', startTime: '07:00', endTime: '16:00', dayType: 'regular' },
    { id: 'd4', date: '2026-12-30', startTime: '07:00', endTime: '16:00', dayType: 'regular' },
  ];
  const res4 = calculatePayroll(fourDays, cfg9h);
  assert.equal(res4.totals.totalOtMinutes, 0);
  assert.equal(res4.totals.buckets.regular100.minutes, 36 * 60);
  assert.equal(res4.totals.workPay, 3600);

  // 5 regular 9h day shifts (45h total) => 5th shift gets 6h @100% + 2h @125% + 1h @150% (weekly OT > 42h!)
  const fiveDays = [
    ...fourDays,
    { id: 'd5', date: '2026-12-31', startTime: '07:00', endTime: '16:00', dayType: 'regular' },
  ];
  const res5 = calculatePayroll(fiveDays, cfg9h);
  assert.equal(res5.totals.buckets.regular100.minutes, 42 * 60);
  assert.equal(res5.totals.buckets.ot125.minutes, 2 * 60);
  assert.equal(res5.totals.buckets.ot150.minutes, 1 * 60);
  // 42*100 + 2*125 + 1*150 = 4,600 ₪
  assert.equal(res5.totals.workPay, 4600);
  assert.equal(res5.shifts[4].buckets.regular100.minutes, 6 * 60);
  assert.equal(res5.shifts[4].buckets.ot125.minutes, 2 * 60);
  assert.equal(res5.shifts[4].buckets.ot150.minutes, 1 * 60);

  // Single 11h regular day shift => 9h @100% + 2h @125% (daily OT starts at hour 10!)
  const sh11 = calculatePayroll(
    [{ id: 'd11', date: '2026-12-27', startTime: '07:00', endTime: '18:00', dayType: 'regular' }],
    cfg9h,
  ).shifts[0];
  assert.equal(sh11.buckets.regular100.minutes, 9 * 60);
  assert.equal(sh11.buckets.ot125.minutes, 2 * 60);
  assert.equal(sh11.totalPay, 1150);

  // Friday 07:00-16:00 (9h before 16:00 Shabbat) => STILL 7h @100% + 2h @125% (Section 2(b))
  const shFri = calculatePayroll(
    [{ id: 'dfri', date: '2027-01-01', startTime: '07:00', endTime: '16:00', dayType: 'regular' }],
    cfg9h,
  ).shifts[0];
  assert.equal(shFri.buckets.regular100.minutes, 7 * 60);
  assert.equal(shFri.buckets.ot125.minutes, 2 * 60);
  assert.equal(shFri.totalPay, 950);

  // Security routine daily OT permit (max 4h daily OT): 13h (9+4) OK, 13.5h (9+4.5) warns
  const sh13 = calculatePayroll(
    [{ id: 'd13', date: '2026-12-27', startTime: '07:00', endTime: '20:00', dayType: 'regular' }],
    cfg9h,
  );
  assert.equal(sh13.shifts[0].overSecurityDailyLimit, false);
  const sh135 = calculatePayroll(
    [{ id: 'd135', date: '2026-12-27', startTime: '07:00', endTime: '20:30', dayType: 'regular' }],
    cfg9h,
  );
  assert.equal(sh135.shifts[0].overSecurityDailyLimit, true);
});

test('65. Israel DST night shifts: fall-back adds +60m (10h actual), spring-forward subtracts -60m (8h actual)', () => {
  // Israel fall-back 2026: night of Sat Oct 24 -> Sun Oct 25 (last Sunday of Oct)
  assert.equal(getIsraelDstDeltaMinutes('2026-10-24', 22 * 60, 31 * 60), 60);
  // Israel spring-forward 2026: night of Thu Mar 26 -> Fri Mar 27 (Friday before last Sunday of Mar)
  assert.equal(getIsraelDstDeltaMinutes('2026-03-26', 22 * 60, 31 * 60), -60);
  // Regular night has 0 delta
  assert.equal(getIsraelDstDeltaMinutes('2026-06-15', 22 * 60, 31 * 60), 0);

  const fallBack = calculatePayroll(
    [{ id: 'dst-fb', date: '2026-10-24', startTime: '22:00', endTime: '07:00', dayType: 'weekday_only' }],
    baseSettings,
  ).shifts[0];
  assert.equal(fallBack.dstDeltaMin, 60);
  assert.equal(fallBack.netMinutes, 10 * 60);
  assert.ok(fallBack.tags.some((t) => t.label.includes('שעון חורף')));

  const springFwd = calculatePayroll(
    [{ id: 'dst-sf', date: '2026-03-26', startTime: '22:00', endTime: '07:00', dayType: 'weekday_only' }],
    baseSettings,
  ).shifts[0];
  assert.equal(springFwd.dstDeltaMin, -60);
  assert.equal(springFwd.netMinutes, 8 * 60);
  assert.ok(springFwd.tags.some((t) => t.label.includes('שעון קיץ')));
});

test('66. Same-day split shifts (>=8h gap) accumulate daily OT & overlapping shifts emit overlap warning', () => {
  // Daytime split shift on same calendar day: 06:00-10:00 (4h) + 18:30-23:30 (5h, only 1.5h after 22:00 -> NOT night)
  // Gap is 8.5h (>=8h), total on same day = 9h vs 8.6h threshold => 0.4h (24m) @125%!
  const splitRes = calculatePayroll(
    [
      { id: 'sp1', date: '2026-12-13', startTime: '06:00', endTime: '10:00', dayType: 'regular' },
      { id: 'sp2', date: '2026-12-13', startTime: '18:30', endTime: '23:30', dayType: 'regular' },
    ],
    baseSettings,
  );
  assert.equal(splitRes.shifts[0].buckets.regular100.minutes, 240);
  assert.equal(splitRes.shifts[1].buckets.ot125.minutes, 24);

  // Overlapping shifts on same day trigger overlapWarning
  const overlapRes = calculatePayroll(
    [
      { id: 'ov1', date: '2026-12-14', startTime: '08:00', endTime: '16:00', dayType: 'regular' },
      { id: 'ov2', date: '2026-12-14', startTime: '14:00', endTime: '20:00', dayType: 'regular' },
    ],
    baseSettings,
  );
  assert.equal(overlapRes.shifts[1].overlapWarning, true);
  assert.ok(overlapRes.shifts[1].warnings.some((w) => w.includes('חפיפת')));
});

test('67. Day->Night <8h continuation uses min(prev, night) threshold & NaN break / malformed dates never crash', () => {
  // Day 08:00-14:00 (6h, cap 8.6h) + Night 20:00-02:00 (6h, gap 6h < 8h, night cap 7h) => combined 12h with 7h cap!
  const contRes = calculatePayroll(
    [
      { id: 'dn1', date: '2026-12-13', startTime: '08:00', endTime: '14:00', dayType: 'regular' },
      { id: 'dn2', date: '2026-12-13', startTime: '20:00', endTime: '02:00', dayType: 'regular' },
    ],
    baseSettings,
  );
  // Shift 1 took 6h regular; Shift 2 gets only 1h regular (up to 7h night threshold!) + 2h @125% + 3h @150%
  assert.equal(contRes.shifts[1].buckets.regular100.minutes, 60);
  assert.equal(contRes.shifts[1].buckets.ot125.minutes, 120);
  assert.equal(contRes.shifts[1].buckets.ot150.minutes, 180);

  // NaN breakMinutes and malformed date should never produce NaN or throw
  assert.equal(isValidYMDString('2026-02-30'), false);
  assert.equal(isValidYMDString('not-a-date'), false);
  assert.equal(isValidYMDString(getLocalTodayYMD()), true);
  assert.equal(getIsraeliHolidayInfo('invalid-date'), null);

  const nanBreak = calculatePayroll(
    [{ id: 'nb', date: '2026-12-13', startTime: '08:00', endTime: '16:00', breakMinutes: NaN }],
    baseSettings,
  );
  assert.equal(Number.isFinite(nanBreak.totals.workPay), true);
  assert.equal(nanBreak.shifts[0].netMinutes, 8 * 60);
});

test('68. Erev Yom Kippur 6h cap takes precedence over 7h night shift in 5-day workweek', () => {
  // 2026-09-20 is Erev Yom Kippur (9 Tishrei 5787)
  const info = getIsraeliHolidayInfo('2026-09-20');
  assert.equal(info?.id, 'erev_yom_kippur');

  const res = calculatePayroll(
    [{ id: 'eyk', date: '2026-09-20', startTime: '00:00', endTime: '08:00', dayType: 'regular' }],
    baseSettings,
  ).shifts[0];
  assert.equal(res.isNightShift, true);
  assert.equal(res.dailyThresholdMin, 6 * 60);
  assert.equal(res.buckets.regular100.minutes, 6 * 60);
  assert.equal(res.buckets.ot125.minutes, 2 * 60);
});

test('69. Yom HaAtzmaut uses statutory 20:00-20:00 window & 8th day of Hanukkah detected on 3 Tevet (29-day Kislev)', () => {
  // 2026-04-21 is Erev Yom HaAtzmaut; 2026-04-22 is Yom HaAtzmaut
  const eveInfo = getIsraeliHolidayInfo('2026-04-21');
  assert.equal(eveInfo?.id, 'erev_yom_haatzmaut');

  // Shift 18:00-22:00 on Erev Yom HaAtzmaut: 18:00-20:00 (2h @100%), 20:00-22:00 (2h @150% statutory!)
  const yhaShift = calculatePayroll(
    [{ id: 'yha', date: '2026-04-21', startTime: '18:00', endTime: '22:00', dayType: 'regular' }],
    { ...baseSettings, shabbatTimeMode: 'manual', shabbatStart: '19:00', shabbatEnd: '20:00' },
  ).shifts[0];
  assert.equal(yhaShift.buckets.regular100.minutes, 120);
  assert.equal(yhaShift.buckets.rest150.minutes, 120);

  // 2029-12-09 is 3 Tevet 5790 (Kislev 5790 has 29 days, so 8th day of Hanukkah falls on 3 Tevet!)
  const hanukkah8 = getIsraeliHolidayInfo('2029-12-09');
  assert.equal(hanukkah8?.id, 'hanukkah');
  assert.equal(hanukkah8?.kind, 'non_statutory');
});

test('70. Security severance split on Shabbat rest150: 8.33% on base 100% + 6% on 50% rest supplement', () => {
  const secCfg = {
    ...DEFAULT_SETTINGS,
    employmentSector: 'security',
    hourlyRate: 100,
    travelDaily: 0,
    securityIncludeHavraa: false,
    enableKerenHishtalmut: false,
    enablePension: true,
    pensionEmployeePct: 7,
    pensionEmployerPct: 7.5,
    severancePct: 8.33,
  };
  // Single 8h Saturday shift -> 8h @150% = 1,200 ₪ (base 100% = 800 ₪, supplement 50% = 400 ₪)
  const res = calculatePayroll(
    [{ id: 'sat1', date: '2026-12-19', startTime: '08:00', endTime: '16:00', dayType: 'regular' }],
    secCfg,
  );
  assert.equal(res.totals.workPay, 1200);
  // Expected severance: 800 * 8.33% (66.64) + 400 * 6% (24.00) = 90.64 ₪ (NOT 1200 * 6% = 72 ₪!)
  assert.equal(res.netEstimate.employerSeverance, 90.64);
});

test('71. Paid leave (vacation, holiday_pay, miluim): zero travel pay, excluded from PW workdays, miluim auto-extends PW deadline', () => {
  const cfg = {
    ...DEFAULT_SETTINGS,
    hourlyRate: 100,
    travelDaily: 22.6,
    useCompanyShuttle: false,
    securityIncludeHavraa: false,
    preferredDischargeDate: '2025-10-01',
    preferredMiluimDays: 5,
    preferredIndustry: 'hotels',
  };
  const shifts = [
    { id: 'w1', date: '2026-06-01', startTime: '07:00', endTime: '16:00', entryType: 'work' },
    { id: 'v1', date: '2026-06-02', entryType: 'vacation', paidHours: 9, note: 'חופשה' },
    { id: 'h1', date: '2026-06-03', entryType: 'holiday_pay', paidHours: 9 },
    { id: 'm1', date: '2026-06-04', entryType: 'miluim' },
    { id: 'm2', date: '2026-06-05', entryType: 'miluim' },
  ];

  const pay = calculatePayroll(shifts, cfg);
  // Only 1 actual work day gets travel pay (22.60 ₪), NOT vacation/holiday/miluim
  assert.equal(pay.totals.travelDaysWorked, 1);
  assert.equal(pay.totals.travelPay, 22.6);
  // Work 9h (900) + Vacation 9h (900) + Holiday Pay 9h (900) + Miluim (0) = 2,700 ₪
  assert.equal(pay.totals.workPay, 2700);
  assert.equal(pay.totals.leaveSummary.vacationDays, 1);
  assert.equal(pay.totals.leaveSummary.holidayPayDays, 1);
  assert.equal(pay.totals.leaveSummary.miluimDays, 2);

  // Preferred Work: only 1 worked day counted, 4 leave shifts excluded, 2 logged miluim days added to 5 manual = 7 total extension!
  const pw = calculatePreferredWorkProgress({ shifts, settings: cfg, todayYmd: '2026-06-10' });
  assert.equal(pw.loggedActualFullDays, 1);
  assert.equal(pw.excludedLeaveShifts, 4);
  assert.equal(pw.loggedMiluimDays, 2);
  assert.equal(pw.miluimDays, 7);
  assert.equal(pw.completionDeadline, '2027-10-08'); // 2027-10-01 + 7 days
});

test('72. Statutory Israeli consecutive sick leave progression: Day 1 = 0%, Day 2 = 50%, Day 3 = 50%, Day 4 = 100%, gap resets', () => {
  const cfg = { ...baseSettings, hourlyRate: 100 };
  const shifts = [
    { id: 'sk1', date: '2026-05-10', entryType: 'sick', paidHours: 8 },
    { id: 'sk2', date: '2026-05-11', entryType: 'sick', paidHours: 8 },
    { id: 'sk3', date: '2026-05-12', entryType: 'sick', paidHours: 8 },
    { id: 'sk4', date: '2026-05-13', entryType: 'sick', paidHours: 8 },
    // Gap of 5 days -> new sick illness resets to Day 1 (0%)
    { id: 'sk5', date: '2026-05-19', entryType: 'sick', paidHours: 8 },
  ];
  const res = calculatePayroll(shifts, cfg);
  assert.equal(res.shifts[0].totalPay, 0);
  assert.equal(res.shifts[1].totalPay, 400);
  assert.equal(res.shifts[2].totalPay, 400);
  assert.equal(res.shifts[3].totalPay, 800);
  assert.equal(res.shifts[4].totalPay, 0);
  assert.equal(res.totals.workPay, 1600);
  assert.equal(res.totals.leaveSummary.sickDays, 5);
});

test('73. Preferred Work fixes: Week-1 non-panic projection, 30d Friday-start month cap=24, missing dischargeDate, security+caregiving', () => {
  // Week-1 single shift should NOT project 2029 panic
  const pwWeek1 = calculatePreferredWorkProgress({
    shifts: [{ id: 'w1', date: '2026-06-01', startTime: '07:00', endTime: '16:00' }],
    settings: { ...baseSettings, preferredDischargeDate: '2026-01-01', preferredIndustry: 'hotels' },
    todayYmd: '2026-06-02',
  });
  assert.equal(pwWeek1.onTrackForDeadline, true);
  assert.ok(pwWeek1.projectedCompletionDate && pwWeek1.projectedCompletionDate < '2027-02-01');

  // September 2028 starts on Friday (30 days, only 20 Sun-Thu weekdays -> 4 full 5-day weeks = 24 credited days = 1.00 full month!)
  const sep2028Shifts = [];
  for (let d = 1; d <= 30; d++) {
    const dow = new Date(Date.UTC(2028, 8, d)).getUTCDay();
    if (dow >= 0 && dow <= 4) {
      sep2028Shifts.push({
        id: `s28-${d}`,
        date: `2028-09-${String(d).padStart(2, '0')}`,
        startTime: '07:00',
        endTime: '16:00',
      });
    }
  }
  const pwSep28 = calculatePreferredWorkProgress({
    shifts: sep2028Shifts,
    settings: { ...baseSettings, preferredDischargeDate: '2028-01-01', preferredIndustry: 'hotels' },
    todayYmd: '2028-10-01',
  });
  assert.equal(pwSep28.monthlyBreakdown[0].monthFraction, 1);

  // Missing dischargeDate must NOT grant isEligibleFull even with 150 prior days + 6 prior months
  const pwNoDischarge = calculatePreferredWorkProgress({
    shifts: [],
    settings: {
      ...baseSettings,
      preferredDischargeDate: '',
      preferredIndustry: 'hotels',
      preferredPriorDays: 150,
      preferredPriorMonths: 6,
    },
    todayYmd: '2026-06-01',
  });
  assert.equal(pwNoDischarge.isEligibleFull, false);

  // Caregiving in security sector is NOT eligible (security only recognized in 6 specific sites)
  const pwSecCare = calculatePreferredWorkProgress({
    shifts: [],
    settings: {
      ...baseSettings,
      employmentSector: 'security',
      preferredDischargeDate: '2026-01-01',
      preferredIndustry: 'caregiving',
    },
    todayYmd: '2026-06-01',
  });
  assert.equal(pwSecCare.industryEligible, false);
});

test('74. Annual Form 106 tax summary estimates tax refund on partial-year / variable income', () => {
  const cfg = { ...baseSettings, creditPoints: 2.25, enablePension: false, enableKerenHishtalmut: false };
  // 4 high-earning months (20,000 ₪ each) + 8 empty months => high monthly tax withheld, low annual tax due => refund!
  const months = Array.from({ length: 12 }, (_, idx) => {
    const gross = idx < 4 ? 20000 : 0;
    const netEstimate = calculateIsraeliNetSalary({ grossTotal: gross, settings: cfg });
    return { totals: { grandTotalPay: gross, shiftCount: gross > 0 ? 15 : 0 }, netEstimate };
  });
  const annual = calculateAnnualTaxSummary(months, cfg);
  assert.equal(annual.grossTotal, 80000);
  assert.equal(annual.activeMonths, 4);
  assert.ok(annual.incomeTaxMonthlySum > 5000);
  assert.ok(annual.estimatedTaxRefund > 4000, `Expected substantial refund, got ${annual.estimatedTaxRefund}`);
});

test('75. clampSettingsPatch, sanitizeCustomTemplates & sanitizeShiftForStorage strictly enforce Firestore bounds', () => {
  const clamped = clampSettingsPatch({
    hourlyRate: -50,
    creditPoints: 999,
    salaryPayDay: 0,
    employmentSector: 'hacked',
    preferredDischargeDate: 'bad-date',
    breakPaid: 1,
    unknownKey: 'drop-me',
  });
  assert.equal(clamped.hourlyRate, 0);
  assert.equal(clamped.creditPoints, 50);
  assert.equal(clamped.salaryPayDay, 1);
  assert.equal('employmentSector' in clamped, false);
  assert.equal(clamped.preferredDischargeDate, '');
  assert.equal(clamped.breakPaid, true);
  assert.equal('unknownKey' in clamped, false);

  // Max 12 templates
  const manyTpls = Array.from({ length: 15 }, (_, i) => ({ name: `T${i}`, startTime: '07:00', endTime: '16:00' }));
  assert.equal(sanitizeCustomTemplates(manyTpls).length, 12);

  // Shift storage sanitizer produces valid leave shift & clamps break/note
  const cleanShift = sanitizeShiftForStorage(
    { date: '2026-07-01', entryType: 'vacation', paidHours: 99, note: 'x'.repeat(1500) },
    DEFAULT_SETTINGS,
  );
  assert.equal(cleanShift.entryType, 'vacation');
  assert.equal(cleanShift.paidHours, 24);
  assert.equal(cleanShift.note.length, 1000);
  assert.equal(cleanShift.preferredWorkEligible, false);
});

test('76. Sector-aware sampleData generates realistic zero-warning Security shifts & collision-free General shifts', () => {
  const secSamples = createSampleShiftsForMonth(2026, 12, DEFAULT_SETTINGS);
  const secPay = calculatePayroll(secSamples, DEFAULT_SETTINGS);
  const secWarnings = secPay.shifts.flatMap((s) => s.warnings || []);
  assert.equal(secWarnings.length, 0, `Unexpected security sample warnings: ${secWarnings.join('; ')}`);

  const genCfg = { ...baseSettings, employmentSector: 'general', workweekType: '5_days', defaultBreakMinutes: 30, breakPaid: false };
  const genSamples = createSampleShiftsForMonth(2026, 12, genCfg);
  const genPay = calculatePayroll(genSamples, genCfg);
  const overlapOrRest = genPay.shifts.filter((s) => s.overlapWarning || s.continuedFromPrevious);
  assert.equal(overlapOrRest.length, 0);
});

test('77. Annual vacation entitlement matches Security Extension Order (12/13/18/19/23) vs General law', () => {
  assert.equal(getAnnualVacationDaysEntitlement(1, 'security'), 12);
  assert.equal(getAnnualVacationDaysEntitlement(5, 'security'), 13);
  assert.equal(getAnnualVacationDaysEntitlement(6, 'security'), 18);
  assert.equal(getAnnualVacationDaysEntitlement(8, 'security'), 19);
  assert.equal(getAnnualVacationDaysEntitlement(9, 'security'), 23);

  assert.equal(getAnnualVacationDaysEntitlement(1, 'general', '5_days'), 12);
  assert.equal(getAnnualVacationDaysEntitlement(1, 'general', '6_days'), 14);
});

test('78. globalOvertimePay requires worked hours & warns when combined with hourly OT in same month', () => {
  const cfg = { ...DEFAULT_SETTINGS, hourlyRate: 100, globalOvertimePay: 1000, travelDaily: 0, securityIncludeHavraa: false };
  // Month with only a Miluim entry (0 worked minutes) -> globalOvertimePay stays 0
  const miluimOnly = calculatePayroll([{ id: 'm1', date: '2026-12-10', entryType: 'miluim' }], cfg);
  assert.equal(miluimOnly.totals.globalOvertimePay, 0);

  // Month with a 12h shift (hourly OT > 0) + globalOvertimePay -> emits double-count informational insight
  const bothOt = calculatePayroll(
    [{ id: 'ot1', date: '2026-12-13', startTime: '07:00', endTime: '19:00', entryType: 'work' }],
    cfg,
  );
  assert.equal(bothOt.totals.globalOvertimePay, 1000);
  assert.ok(bothOt.insights.some((ins) => ins.title.includes('שעות נוספות גלובלי')));
});

test('79. calculateIsraeliNetSalary guards empty-string and NaN pension/KH rates without dropping to 0%', () => {
  const net = calculateIsraeliNetSalary({
    grossTotal: 10000,
    regularBasePay: 10000,
    settings: {
      ...baseSettings,
      enablePension: true,
      pensionEmployeePct: '',
      pensionEmployerPct: NaN,
      enableKerenHishtalmut: true,
      khEmployeePct: '',
      khEmployerPct: undefined,
    },
  });
  assert.equal(net.pensionEmployee, 600);
  assert.equal(net.employerPension, 650);
  assert.equal(net.khEmployee, 250);
  assert.equal(net.employerKH, 750);
  assert.equal(Number.isFinite(net.netSalary), true);
});

test('80. firestore.rules schema parity: every DEFAULT_SETTINGS, customTemplate & shift storage key is permitted', async () => {
  const { readFileSync } = await import('node:fs');
  const rulesText = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');

  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    assert.ok(
      rulesText.includes(`'${key}'`),
      `DEFAULT_SETTINGS key "${key}" is missing from firestore.rules!`,
    );
  }

  const sampleLeave = sanitizeShiftForStorage(
    { date: '2026-07-01', entryType: 'vacation', paidHours: 9, note: 'test' },
    DEFAULT_SETTINGS,
  );
  for (const key of Object.keys(sampleLeave)) {
    if (key === 'id') continue; // document ID is stripped before Firestore write
    assert.ok(
      rulesText.includes(`'${key}'`),
      `Shift storage key "${key}" is missing from firestore.rules!`,
    );
  }

  assert.ok(
    rulesText.includes('/users/{userId}/templates/{templateId}'),
    'Dedicated /users/{userId}/templates/{templateId} subcollection match block is missing from firestore.rules!',
  );

  const sampleTpl = sanitizeCustomTemplates([
    { name: 'בוקר', startTime: '07:00', endTime: '16:00' },
  ])[0];
  for (const key of Object.keys(sampleTpl)) {
    if (key === 'id') continue; // document ID is stripped before Firestore write
    assert.ok(
      rulesText.includes(`'${key}'`),
      `Custom template key "${key}" is missing from firestore.rules!`,
    );
  }
});

test('81. Payslip audit live DOM patching updates diffs & diagnostics without replacing <input> nodes (no reversed digits)', () => {
  function extractBalancedElementInner(html, id) {
    const idIdx = html.indexOf(`id="${id}"`);
    assert.notEqual(idIdx, -1, `Missing element #${id}`);
    const openStart = html.lastIndexOf('<', idIdx);
    const tagMatch = html.slice(openStart).match(/^<([a-z0-9-]+)/i);
    const tag = tagMatch[1].toLowerCase();
    const contentStart = html.indexOf('>', idIdx) + 1;
    const tagRe = new RegExp(`<(\\/?)${tag}\\b[^>]*>`, 'gi');
    tagRe.lastIndex = contentStart;
    let depth = 1;
    let m;
    while ((m = tagRe.exec(html)) !== null) {
      depth += m[1] === '/' ? -1 : 1;
      if (depth === 0) return html.slice(contentStart, m.index);
    }
    throw new Error(`Unclosed #${id}`);
  }

  function parseAuditFragment(html) {
    const slots = {};
    for (const id of ['audit-clear-slot', 'audit-summary-slot', 'audit-diagnostics-slot']) {
      slots[id] = { innerHTML: extractBalancedElementInner(html, id) };
    }
    const diffs = new Map();
    for (const m of html.matchAll(/<td\b([^>]*)data-audit-diff="([^"]+)"([^>]*)>([\s\S]*?)<\/td>/g)) {
      const attrs = `${m[1]} ${m[3]}`;
      const cls = attrs.match(/class="([^"]*)"/)?.[1] || '';
      diffs.set(m[2], {
        className: cls,
        innerHTML: m[4],
        getAttribute: (name) => (name === 'data-audit-diff' ? m[2] : null),
      });
    }
    const statuses = new Map();
    for (const m of html.matchAll(/<td\b[^>]*data-audit-status="([^"]+)"[^>]*>([\s\S]*?)<\/td>/g)) {
      statuses.set(m[1], {
        innerHTML: m[2],
        getAttribute: (name) => (name === 'data-audit-status' ? m[1] : null),
      });
    }
    const inputs = new Map();
    for (const m of html.matchAll(/<input\b[^>]*data-audit-input="([^"]+)"[^>]*>/g)) {
      inputs.set(m[1], { rawTag: m[0] });
    }
    return {
      inputs,
      querySelector(sel) {
        if (sel.startsWith('#')) return slots[sel.slice(1)] || null;
        const dm = sel.match(/^\[data-audit-diff="([^"]+)"\]$/);
        if (dm) return diffs.get(dm[1]) || null;
        const sm = sel.match(/^\[data-audit-status="([^"]+)"\]$/);
        if (sm) return statuses.get(sm[1]) || null;
        const im = sel.match(/^\[data-audit-input="([^"]+)"\]$/);
        if (im) return inputs.get(im[1]) || null;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '[data-audit-diff]') return [...diffs.values()];
        if (sel === '[data-audit-status]') return [...statuses.values()];
        return [];
      },
    };
  }

  const shifts = [
    { id: 'a1', date: '2026-12-13', startTime: '08:00', endTime: '18:00', entryType: 'work' },
    { id: 'a2', date: '2026-12-14', startTime: '08:00', endTime: '18:00', entryType: 'work' },
  ];
  const auditInputs = {};
  const baseArgs = {
    shifts,
    settings: baseSettings,
    annualYear: 2026,
    annualSubTab: 'audit',
    auditYear: 2026,
    auditMonth: 12,
    auditInputs,
  };

  const initialHtml = renderAnnualAuditView(baseArgs);
  const panel = parseAuditFragment(initialHtml);
  panel.ownerDocument = {
    createElement(tag) {
      assert.equal(tag, 'template');
      return {
        _html: '',
        set innerHTML(val) {
          this._html = val;
          this.content = parseAuditFragment(val);
        },
      };
    },
  };

  const hoursInputRef = panel.querySelector('[data-audit-input="totalHours"]');
  assert.ok(hoursInputRef.rawTag.includes('dir="ltr"'));
  assert.equal(panel.querySelector('#audit-clear-slot').innerHTML, '');
  assert.equal(panel.querySelector('#audit-summary-slot').innerHTML, '');

  // Simulate typing '1', then '2', then '3' -> value progresses '1' -> '12' -> '123' while <input> node stays untouched
  for (const typed of ['1', '12', '123']) {
    auditInputs['2026-12'] = { totalHours: typed };
    const ok = patchPayslipAuditDom(panel, { ...baseArgs, auditInputs });
    assert.equal(ok, true);
    assert.equal(
      panel.querySelector('[data-audit-input="totalHours"]'),
      hoursInputRef,
      'Active <input> DOM node must not be replaced during live typing',
    );
  }

  // At 123 hours vs 20.00 expected hours -> +103.00 hours favorable diff, clear button & summary strip visible
  assert.ok(panel.querySelector('#audit-clear-slot').innerHTML.includes('נקה שדות'));
  assert.ok(panel.querySelector('#audit-summary-slot').innerHTML.includes('נבדקו <strong>1</strong>'));
  assert.ok(panel.querySelector('[data-audit-diff="totalHours"]').innerHTML.includes('+103.00'));
  assert.equal(panel.querySelector('[data-audit-diff="totalHours"]').className, 'audit-diff-pos');

  // Typing a low hour count (e.g. '12') triggers the missing-hours legal diagnostic banner live
  auditInputs['2026-12'] = { totalHours: '12' };
  patchPayslipAuditDom(panel, { ...baseArgs, auditInputs });
  assert.ok(panel.querySelector('#audit-diagnostics-slot').innerHTML.includes('חוסר של 8.00 שעות'));

  // Clearing the input removes summary, clear button, and diagnostics
  delete auditInputs['2026-12'];
  patchPayslipAuditDom(panel, { ...baseArgs, auditInputs });
  assert.equal(panel.querySelector('#audit-clear-slot').innerHTML, '');
  assert.equal(panel.querySelector('#audit-summary-slot').innerHTML, '');
  assert.equal(panel.querySelector('#audit-diagnostics-slot').innerHTML, '');
  assert.ok(panel.querySelector('[data-audit-status="totalHours"]').innerHTML.includes('ממתין להזנה'));
});

test('82. Backup export/import includes sanitized payslipAudit & remains backward compatible with v1/v2 backups', () => {
  const dirtyAudit = JSON.parse(
    '{"2026-12":{"totalHours":"182.5","netSalary":9500,"badKey":123,"workPay":-5,"havraaPay":"NaN","travelPay":99999999},"2026-13":{"netSalary":100},"bad":{"netSalary":100},"__proto__":{"netSalary":100}}',
  );
  assert.deepEqual(sanitizePayslipAudit(dirtyAudit), {
    '2026-12': {
      totalHours: '182.5',
      netSalary: '9500',
    },
  });

  const payload = buildBackupPayload({
    settings: DEFAULT_SETTINGS,
    shifts: [{ id: 'sh-1', date: '2026-12-27', startTime: '07:00', endTime: '16:00' }],
    customTemplates: [{ id: 't1', name: 'בוקר', startTime: '07:00', endTime: '16:00' }],
    payslipAudit: dirtyAudit,
    exportedAt: '2026-12-30T00:00:00.000Z',
  });
  assert.equal(payload.version, 3);
  assert.deepEqual(payload.payslipAudit, {
    '2026-12': { totalHours: '182.5', netSalary: '9500' },
  });

  const restored = parseBackupPayload(payload, DEFAULT_SETTINGS);
  assert.equal(restored.version, 3);
  assert.equal(restored.shifts.length, 1);
  assert.equal(restored.customTemplates.length, 1);
  assert.equal(restored.auditMonthCount, 1);
  assert.deepEqual(restored.payslipAudit, {
    '2026-12': { totalHours: '182.5', netSalary: '9500' },
  });

  // Legacy v1 backup: no payslipAudit, customTemplates nested inside settings
  const v1 = parseBackupPayload(
    {
      version: 1,
      settings: {
        hourlyRate: 45,
        customTemplates: [{ name: 'ישנה', startTime: '08:00', endTime: '16:00' }],
      },
      shifts: [{ id: 'old-1', date: '2026-06-01', startTime: '08:00', endTime: '16:00' }],
    },
    DEFAULT_SETTINGS,
  );
  assert.equal(v1.version, 1);
  assert.equal(v1.shifts.length, 1);
  assert.equal(v1.customTemplates.length, 1);
  assert.deepEqual(v1.payslipAudit, {});
  assert.equal(v1.auditMonthCount, 0);

  // Legacy v2 backup: no payslipAudit, top-level customTemplates
  const v2 = parseBackupPayload(
    {
      version: 2,
      settings: { hourlyRate: 45 },
      shifts: [],
      customTemplates: [{ name: 'v2', startTime: '07:00', endTime: '15:00' }],
    },
    DEFAULT_SETTINGS,
  );
  assert.equal(v2.version, 2);
  assert.equal(v2.customTemplates.length, 1);
  assert.deepEqual(v2.payslipAudit, {});
  assert.equal(v2.auditMonthCount, 0);

  assert.equal(parseBackupPayload({ settings: {} }), null);
});

test('83. 2026 legal constant objects include official sourceUrl and verifiedOn provenance metadata', () => {
  const objects = [
    ['ISRAEL_LABOR_LAW_2026', ISRAEL_LABOR_LAW_2026, ['btl.gov.il']],
    ['SECURITY_SECTOR_LAW_2026', SECURITY_SECTOR_LAW_2026, ['gov.il']],
    ['ISRAEL_TAX_2026', ISRAEL_TAX_2026, ['gov.il']],
    ['PREFERRED_WORK_2026', PREFERRED_WORK_2026, ['btl.gov.il']],
  ];
  for (const [name, obj, allowedHosts] of objects) {
    assert.equal(obj.verifiedOn, '2026-12-30', `${name}.verifiedOn must be 2026-12-30`);
    assert.equal(typeof obj.sourceUrl, 'string', `${name}.sourceUrl must be a string`);
    const parsed = new URL(obj.sourceUrl);
    assert.equal(parsed.protocol, 'https:', `${name}.sourceUrl must use https`);
    assert.ok(
      allowedHosts.some((h) => parsed.hostname === h || parsed.hostname.endsWith(`.${h}`)),
      `${name}.sourceUrl host ${parsed.hostname} must match official source`,
    );
  }
  assert.ok(new URL(ISRAEL_TAX_2026.btlSourceUrl).hostname.endsWith('btl.gov.il'));
});







