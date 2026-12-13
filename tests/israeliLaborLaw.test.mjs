import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePayroll,
  DEFAULT_SETTINGS,
  ISRAEL_LABOR_LAW_2026,
} from '../src/lib/israeliLaborLaw.js';
import {
  getIsraeliHolidayInfo,
  getStatutoryHolidaysForYear,
} from '../src/lib/israeliHolidays.js';
import {
  calculateIsraeliNetSalary,
  ISRAEL_TAX_2026,
} from '../src/lib/israeliNetSalary.js';
import {
  ISRAEL_CITIES,
  getSolarZmanimForDate,
} from '../src/lib/israeliZmanim.js';

const baseSettings = {
  ...DEFAULT_SETTINGS,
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
  autoBreakOver6h: false,
  autoDetectHolidays: true,
  enforce8hRestRule: true,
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


