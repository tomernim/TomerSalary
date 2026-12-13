/**
 * Israeli Net Salary Estimator (2026)
 *
 * Implements official 2026 Israeli payroll deductions for salaried/hourly employees:
 * - Income Tax brackets (after March 2026 widening law, retroactive from 01.01.2026)
 * - Tax Credit Points (242 ₪ / month per point in 2026)
 * - National Insurance (Bituach Leumi) & Health Tax (2026: 7,703 ₪ reduced threshold, 51,910 ₪ cap)
 * - Mandatory Pension employee deduction (default 6%) + Section 45a 35% tax credit (9,700 ₪ qualifying ceiling)
 * - Optional Keren Hishtalmut (2.5% employee / 7.5% employer, 15,712 ₪ tax-exempt ceiling)
 */

export const ISRAEL_TAX_2026 = {
  CREDIT_POINT_MONTHLY: 242.0,
  CREDIT_POINT_ANNUAL: 2904.0,
  // Monthly income tax brackets (Earned income — 2026 law)
  TAX_BRACKETS_MONTHLY: [
    { upTo: 7010, rate: 0.10 },
    { upTo: 10060, rate: 0.14 },
    { upTo: 19000, rate: 0.20 },
    { upTo: 25100, rate: 0.31 },
    { upTo: 46690, rate: 0.35 },
    { upTo: 60130, rate: 0.47 },
    { upTo: Infinity, rate: 0.50 }, // Includes 3% surtax (מס יסף)
  ],
  // National Insurance & Health Tax (Employee rates from 01.01.2026)
  BTL_REDUCED_LIMIT: 7703, // 60% of national average wage (2026)
  BTL_MAX_INCOME: 51910,   // Monthly ceiling (2026)
  BTL_EMP_REDUCED: 0.0104,
  BTL_EMP_FULL: 0.0700,
  HEALTH_EMP_REDUCED: 0.0323,
  HEALTH_EMP_FULL: 0.0517,
  // Section 45a pension tax credit (35% up to 7% of 9,700 ₪ qualifying monthly salary)
  PENSION_CREDIT_RATE: 0.35,
  PENSION_QUALIFYING_CAP: 9700,
  PENSION_CREDIT_MAX_PCT: 0.07,
  // Keren Hishtalmut tax-exempt salary ceiling
  KH_EXEMPT_CAP: 15712,
};

export const DEFAULT_TAX_SETTINGS = {
  creditPoints: 2.25,            // 2.25 (גבר תושב ישראל) | 2.75 (אישה תושבת ישראל)
  enablePension: true,           // הפרשת פנסיה חובה (עובד)
  pensionEmployeePct: 6.0,       // 6% (חובה) — ניתן לשנות עד 7%
  pensionEmployerPct: 6.5,       // 6.5% תגמולי מעסיק (אינפורמטיבי)
  severancePct: 6.0,             // 6% (חובה) או 8.33% (פיצויים מלאים)
  pensionBaseMode: 'regular_base', // 'regular_base' (לפי חוק: שעות רגילות ללא נוספות) | 'all_work' (כלל שכר עבודה)
  enableKerenHishtalmut: false,  // קרן השתלמות (אופציונלי)
  khEmployeePct: 2.5,            // 2.5% עובד
  khEmployerPct: 7.5,            // 7.5% מעסיק
  khCapToExempt: true,           // הגבלת הפרשה לתקרה פטורה (15,712 ₪)
};

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

/**
 * Calculate gross progressive monthly income tax before tax credits (2026 brackets).
 */
export function calculateGrossIncomeTax(taxableMonthly) {
  const income = Math.max(0, Number(taxableMonthly || 0));
  let remaining = income;
  let prevCap = 0;
  let totalTax = 0;
  let marginalRate = 0.10;
  const breakdown = [];

  for (const bracket of ISRAEL_TAX_2026.TAX_BRACKETS_MONTHLY) {
    if (remaining <= 0) break;
    const width = bracket.upTo === Infinity ? remaining : Math.max(0, bracket.upTo - prevCap);
    const slice = Math.min(remaining, width);
    if (slice > 0) {
      const sliceTax = slice * bracket.rate;
      totalTax += sliceTax;
      marginalRate = bracket.rate;
      breakdown.push({
        from: prevCap,
        to: bracket.upTo === Infinity ? income : Math.min(income, bracket.upTo),
        rate: bracket.rate,
        amount: round2(slice),
        tax: round2(sliceTax),
      });
      remaining -= slice;
    }
    prevCap = bracket.upTo;
  }

  return {
    grossTax: round2(totalTax),
    marginalRate,
    breakdown,
  };
}

/**
 * Calculate complete estimated monthly net salary and statutory deductions (Israel 2026).
 *
 * @param {Object} params
 * @param {number} params.grossTotal - Total gross pay (workPay + travelPay)
 * @param {number} params.workPay - Total work pay (base + overtime + Shabbat/holiday)
 * @param {number} params.regularBasePay - Base pay for non-overtime hours (statutory pension base)
 * @param {Object} params.settings - User tax & pension settings
 */
export function calculateIsraeliNetSalary({
  grossTotal = 0,
  workPay = 0,
  regularBasePay = 0,
  settings = {},
}) {
  const s = { ...DEFAULT_TAX_SETTINGS, ...settings };
  const gross = Math.max(0, Number(grossTotal || 0));

  if (gross <= 0) {
    return {
      grossTotal: 0,
      netSalary: 0,
      totalDeductions: 0,
      effectiveDeductionPct: 0,
      incomeTax: 0,
      grossIncomeTax: 0,
      creditPointsValue: round2(Math.max(0, Number(s.creditPoints || 0)) * ISRAEL_TAX_2026.CREDIT_POINT_MONTHLY),
      pensionTaxCredit45a: 0,
      marginalTaxRate: 0.10,
      taxBracketsUsed: [],
      nationalInsurance: 0,
      healthTax: 0,
      btlTotal: 0,
      pensionBase: 0,
      pensionEmployee: 0,
      khEmployee: 0,
      employerPension: 0,
      employerSeverance: 0,
      employerKH: 0,
      totalEmployerBenefits: 0,
    };
  }

  // 1. Pension Base & Employee Pension Deduction
  const pensionBase =
    s.pensionBaseMode === 'all_work'
      ? Math.max(0, Number(workPay || 0))
      : Math.max(0, Number(regularBasePay || 0));

  const pensionEmpRate = s.enablePension ? Math.max(0, Number(s.pensionEmployeePct || 0)) / 100 : 0;
  const pensionEmployee = round2(pensionBase * pensionEmpRate);

  // Section 45a tax credit: 35% on employee pension deposit up to 7% of 9,700 ₪ qualifying salary
  const qualifyingDepositCap = Math.min(pensionBase, ISRAEL_TAX_2026.PENSION_QUALIFYING_CAP) * ISRAEL_TAX_2026.PENSION_CREDIT_MAX_PCT;
  const pensionTaxCredit45a = s.enablePension
    ? round2(Math.min(pensionEmployee, qualifyingDepositCap) * ISRAEL_TAX_2026.PENSION_CREDIT_RATE)
    : 0;

  // 2. Optional Keren Hishtalmut
  const khBase = s.enableKerenHishtalmut
    ? s.khCapToExempt
      ? Math.min(pensionBase, ISRAEL_TAX_2026.KH_EXEMPT_CAP)
      : pensionBase
    : 0;
  const khEmployee = s.enableKerenHishtalmut
    ? round2(khBase * (Math.max(0, Number(s.khEmployeePct || 0)) / 100))
    : 0;

  // 3. Income Tax (2026 brackets - credit points - section 45a pension credit)
  const { grossTax, marginalRate, breakdown } = calculateGrossIncomeTax(gross);
  const creditPointsValue = round2(Math.max(0, Number(s.creditPoints || 0)) * ISRAEL_TAX_2026.CREDIT_POINT_MONTHLY);
  const incomeTax = round2(Math.max(0, grossTax - creditPointsValue - pensionTaxCredit45a));

  // 4. National Insurance (Bituach Leumi) & Health Tax (2026 thresholds)
  const btlCappedGross = Math.min(gross, ISRAEL_TAX_2026.BTL_MAX_INCOME);
  const reducedSlice = Math.min(btlCappedGross, ISRAEL_TAX_2026.BTL_REDUCED_LIMIT);
  const fullSlice = Math.max(0, btlCappedGross - ISRAEL_TAX_2026.BTL_REDUCED_LIMIT);

  const nationalInsurance = round2(
    reducedSlice * ISRAEL_TAX_2026.BTL_EMP_REDUCED + fullSlice * ISRAEL_TAX_2026.BTL_EMP_FULL,
  );
  const healthTax = round2(
    reducedSlice * ISRAEL_TAX_2026.HEALTH_EMP_REDUCED + fullSlice * ISRAEL_TAX_2026.HEALTH_EMP_FULL,
  );
  const btlTotal = round2(nationalInsurance + healthTax);

  // 5. Estimated Net Take-Home Pay
  const totalDeductions = round2(incomeTax + nationalInsurance + healthTax + pensionEmployee + khEmployee);
  const netSalary = round2(Math.max(0, gross - totalDeductions));
  const effectiveDeductionPct = gross > 0 ? round2((totalDeductions / gross) * 100) : 0;

  // 6. Informational Employer Contributions (do NOT reduce net salary)
  const employerPension = s.enablePension ? round2(pensionBase * (Math.max(0, Number(s.pensionEmployerPct || 6.5)) / 100)) : 0;
  const employerSeverance = s.enablePension ? round2(pensionBase * (Math.max(0, Number(s.severancePct || 6.0)) / 100)) : 0;
  const employerKH = s.enableKerenHishtalmut ? round2(khBase * (Math.max(0, Number(s.khEmployerPct || 7.5)) / 100)) : 0;
  const totalEmployerBenefits = round2(employerPension + employerSeverance + employerKH);

  return {
    grossTotal: round2(gross),
    netSalary,
    totalDeductions,
    effectiveDeductionPct,
    incomeTax,
    grossIncomeTax: grossTax,
    creditPointsValue,
    pensionTaxCredit45a,
    marginalTaxRate: marginalRate,
    taxBracketsUsed: breakdown,
    nationalInsurance,
    healthTax,
    btlTotal,
    pensionBase: round2(pensionBase),
    pensionEmployee,
    khEmployee,
    employerPension,
    employerSeverance,
    employerKH,
    totalEmployerBenefits,
  };
}
