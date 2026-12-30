/**
 * Israeli Net Salary Estimator (per-tax-year registry, integer agorot)
 *
 * Implements official Israeli payroll deductions for both General Employees and
 * Security & Guarding Sector Employees (צו ההרחבה בענף השמירה והאבטחה 2014 + 2022):
 * - Income Tax brackets selected by the computed month's tax year (2025, 2026, 2027 provisional)
 * - Tax Credit Points (242 ₪ / month per point)
 * - National Insurance (Bituach Leumi) & Health Tax (year-specific ceilings & rates)
 * - General Mandatory Pension: 6% employee / 6.5% employer / 6% severance on regular base + Section 45a 35% credit
 * - Security Sector Mandatory Pension (Section 9):
 *   - Base + Havraa: 7% employee / 7.5% employer / 8.33% severance
 *   - Overtime + Shabbat/Holiday: 7% employee / 7.5% employer / 6% severance
 *   - Travel allowance: 5% employee / 5% employer
 * - Keren Hishtalmut: 2.5% employee / 7.5% employer (15,712 ₪ tax-exempt ceiling;
 *   mandatory in security sector on general minimum wage + havraa per Section 7 of 2022 Order)
 *
 * All calculations execute in integer agorot via `money.js` (half away from zero per line,
 * totals equal exact sums of line agorot). Public shekel fields are derived from agorot via
 * `fromAgorot(...)`, and companion `*Agorot` fields are exposed alongside them.
 */
import {
  currentMonthJerusalem,
  fromAgorot,
  mulRateAgorot,
  roundHalfAwayFromZero,
  sumAgorot,
  toAgorot,
} from './money.js';
import {
  TAX_CONSTANTS_BY_YEAR,
  getConstantsForMonth,
  getConstantsForYear,
  resolveTaxConstants,
} from './taxConstants.js';

const C2026 = TAX_CONSTANTS_BY_YEAR[2026];

export const ISRAEL_TAX_2026 = {
  sourceUrl: C2026.sourceUrl,
  btlSourceUrl: C2026.btlSourceUrl,
  verifiedOn: C2026.verifiedOn,
  CREDIT_POINT_MONTHLY: C2026.creditPointMonthly,
  CREDIT_POINT_ANNUAL: C2026.creditPointAnnual,
  // Monthly income tax brackets (Earned income — 2026 law, frozen for 2027)
  TAX_BRACKETS_MONTHLY: C2026.brackets.map((b) => ({ upTo: b.upTo, rate: b.rate })),
  // National Insurance & Health Tax (Employee rates from 01.01.2026)
  BTL_REDUCED_LIMIT: C2026.niReducedCeiling,
  BTL_MAX_INCOME: C2026.niCeiling,
  BTL_EMP_REDUCED: C2026.niRates.reduced,
  BTL_EMP_FULL: C2026.niRates.full,
  HEALTH_EMP_REDUCED: C2026.healthRates.reduced,
  HEALTH_EMP_FULL: C2026.healthRates.full,
  // Section 45a pension tax credit (35% up to 7% of 9,700 ₪ qualifying monthly salary)
  PENSION_CREDIT_RATE: C2026.pensionCredit.rate,
  PENSION_QUALIFYING_CAP: C2026.pensionCredit.cap,
  PENSION_CREDIT_MAX_PCT: C2026.pensionCredit.maxPct,
  // Keren Hishtalmut tax-exempt salary ceiling & employer exempt rate
  KH_EXEMPT_CAP: C2026.khExemptCap,
  KH_EXEMPT_EMPLOYER_RATE: C2026.khExemptEmployerRate,
  // General minimum wage (used as statutory KH base in Security Sector Section 7 of 2022 Order)
  GENERAL_MIN_WAGE_HOURLY: C2026.minWage.hourly,
  GENERAL_MIN_WAGE_MONTHLY: C2026.minWage.monthly,
  FULL_TIME_MONTHLY_HOURS: C2026.minWage.hoursBase,
  // Security sector statutory rates (Extension Orders 2014 & 2022)
  SECURITY_PENSION_EMPLOYEE_PCT: 7.0,
  SECURITY_PENSION_EMPLOYER_PCT: 7.5,
  SECURITY_SEVERANCE_BASE_PCT: 8.33,
  SECURITY_SEVERANCE_OT_PCT: 6.0,
  SECURITY_PENSION_TRAVEL_EMPLOYEE_PCT: 5.0,
  SECURITY_PENSION_TRAVEL_EMPLOYER_PCT: 5.0,
};

export const DEFAULT_TAX_SETTINGS = {
  creditPoints: 2.25,            // 2.25 (גבר תושב ישראל) | 2.75 (אישה תושבת ישראל)
  enablePension: true,           // הפרשת פנסיה חובה (עובד)
  pensionEmployeePct: 7.0,       // 7% בענף האבטחה (סעיף 20) | 6% בחוק הכללי
  pensionEmployerPct: 7.5,       // 7.5% בענף האבטחה (סעיף 20) | 6.5% בחוק הכללי
  severancePct: 8.33,            // 8.33% בענף האבטחה (סעיף 19, סעיף 14) | 6% בחוק הכללי
  pensionBaseMode: 'regular_base', // רלוונטי למצב כללי: 'regular_base' | 'all_work'
  enableKerenHishtalmut: true,   // חובה בענף השמירה והאבטחה (סעיף 24, רטרו לאחר חודשיים)
  khEmployeePct: 2.5,            // 2.5% עובד
  khEmployerPct: 7.5,            // 7.5% מעסיק
  khCapToExempt: false,          // סעיף 24: ללא תקרה חוזית (מעבר לתקרה פטורה 15,712 ₪ — זקיפת שווי על העובד)
  securityKhBaseMode: 'actual_base', // 'actual_base' (סעיף 24 בהסכם: שכר יסוד בפועל + הבראה) | 'min_wage' (צו 2022: 35.40 ₪ + הבראה)
};

function toFiniteNonNeg(val, fallback) {
  if (val === '' || val === null || val === undefined) return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(0, n) : fallback;
}

function resolveInputAgorot(agorotVal, shekelVal) {
  if (agorotVal !== null && agorotVal !== undefined && agorotVal !== '') {
    const n = Number(agorotVal);
    if (Number.isFinite(n)) return Math.max(0, roundHalfAwayFromZero(n));
  }
  return Math.max(0, toAgorot(shekelVal));
}

function buildConstantsMeta(constants) {
  return {
    year: constants.year,
    requestedYear: constants.requestedYear ?? constants.year,
    verifiedOn: constants.verifiedOn,
    sourceUrl: constants.sourceUrl,
    btlSourceUrl: constants.btlSourceUrl,
    sourceLabel: constants.sourceLabel || 'רשות המסים וביטוח לאומי',
    provisional: Boolean(constants.provisional),
    provisionalWarning: constants.provisionalWarning || null,
    fallback: Boolean(constants.fallback),
    note: constants.note || '',
  };
}

/**
 * Calculate gross progressive income tax in integer agorot before tax credits.
 */
export function calculateGrossIncomeTaxAgorot(
  taxableAgorot,
  monthsMultiplier = 1,
  constantsOrYear = null,
) {
  const constants = resolveTaxConstants(constantsOrYear);
  const mult = Math.max(1, Math.trunc(Number(monthsMultiplier || 1)));
  let remainingAgorot = Math.max(0, roundHalfAwayFromZero(taxableAgorot));
  let prevCapAgorot = 0;
  let marginalRate = constants.brackets[0]?.rate ?? 0.10;
  const breakdown = [];

  for (const bracket of constants.brackets) {
    if (remainingAgorot <= 0) break;
    const scaledCapAgorot =
      bracket.upToAgorot === Infinity ? Infinity : bracket.upToAgorot * mult;
    const widthAgorot =
      scaledCapAgorot === Infinity ? remainingAgorot : Math.max(0, scaledCapAgorot - prevCapAgorot);
    const sliceAgorot = Math.min(remainingAgorot, widthAgorot);
    if (sliceAgorot > 0) {
      const sliceTaxAgorot = mulRateAgorot(sliceAgorot, bracket.rate);
      marginalRate = bracket.rate;
      const toCapAgorot =
        scaledCapAgorot === Infinity
          ? Math.max(0, roundHalfAwayFromZero(taxableAgorot))
          : Math.min(Math.max(0, roundHalfAwayFromZero(taxableAgorot)), scaledCapAgorot);
      breakdown.push({
        from: fromAgorot(prevCapAgorot),
        to: fromAgorot(toCapAgorot),
        fromAgorot: prevCapAgorot,
        toAgorot: toCapAgorot,
        rate: bracket.rate,
        amount: fromAgorot(sliceAgorot),
        amountAgorot: sliceAgorot,
        tax: fromAgorot(sliceTaxAgorot),
        taxAgorot: sliceTaxAgorot,
      });
      remainingAgorot -= sliceAgorot;
    }
    prevCapAgorot = scaledCapAgorot;
  }

  const grossTaxAgorot = sumAgorot(breakdown.map((b) => b.taxAgorot));

  return {
    grossTaxAgorot,
    grossTax: fromAgorot(grossTaxAgorot),
    marginalRate,
    breakdown,
    taxYear: constants.year,
  };
}

/**
 * Calculate gross progressive monthly income tax before tax credits.
 */
export function calculateGrossIncomeTax(
  taxableMonthly,
  monthsMultiplier = 1,
  constantsOrYear = null,
) {
  return calculateGrossIncomeTaxAgorot(
    toAgorot(Math.max(0, Number(taxableMonthly || 0))),
    monthsMultiplier,
    constantsOrYear,
  );
}

/**
 * Calculate complete estimated monthly net salary and statutory deductions in integer agorot.
 *
 * @param {Object} params
 * @param {number} [params.grossTotal=0]
 * @param {number} [params.grossTotalAgorot]
 * @param {number} [params.workPay=0]
 * @param {number} [params.workPayAgorot]
 * @param {number} [params.regularBasePay=0]
 * @param {number} [params.regularBasePayAgorot]
 * @param {number|null} [params.weekdayRegularPay=null]
 * @param {number|null} [params.weekdayRegularPayAgorot=null]
 * @param {number|null} [params.otAndRestPay=null]
 * @param {number|null} [params.otAndRestPayAgorot=null]
 * @param {number} [params.travelPay=0]
 * @param {number} [params.travelPayAgorot]
 * @param {number} [params.havraaPay=0]
 * @param {number} [params.havraaPayAgorot]
 * @param {number|null} [params.totalRegularMinutes=null]
 * @param {number|null} [params.taxYear=null]
 * @param {string|null} [params.monthKey=null]
 * @param {string|null} [params.referenceYmd=null]
 * @param {Object|null} [params.constants=null]
 * @param {Object} [params.settings={}]
 */
export function calculateIsraeliNetSalary({
  grossTotal = 0,
  grossTotalAgorot = null,
  workPay = 0,
  workPayAgorot = null,
  regularBasePay = 0,
  regularBasePayAgorot = null,
  weekdayRegularPay = null,
  weekdayRegularPayAgorot = null,
  otAndRestPay = null,
  otAndRestPayAgorot = null,
  travelPay = 0,
  travelPayAgorot = null,
  havraaPay = 0,
  havraaPayAgorot = null,
  totalRegularMinutes = null,
  taxYear = null,
  monthKey = null,
  referenceYmd = null,
  constants = null,
  settings = {},
} = {}) {
  const resolvedConstants = constants
    ? resolveTaxConstants(constants)
    : monthKey
      ? getConstantsForMonth(monthKey)
      : referenceYmd
        ? getConstantsForMonth(referenceYmd)
        : taxYear !== null && taxYear !== undefined
          ? getConstantsForYear(taxYear)
          : getConstantsForMonth(currentMonthJerusalem());

  const constantsMeta = buildConstantsMeta(resolvedConstants);

  const isSecurity = settings.employmentSector === 'security';
  const sectorDefaults = isSecurity
    ? DEFAULT_TAX_SETTINGS
    : {
        ...DEFAULT_TAX_SETTINGS,
        pensionEmployeePct: 6.0,
        pensionEmployerPct: 6.5,
        severancePct: 6.0,
        enableKerenHishtalmut: false,
      };
  const s = { ...sectorDefaults, ...settings };

  const grossAgorot = resolveInputAgorot(grossTotalAgorot, grossTotal);
  const safeWorkPayAgorot = resolveInputAgorot(workPayAgorot, workPay);
  const safeRegularBasePayAgorot = resolveInputAgorot(regularBasePayAgorot, regularBasePay);
  const safeTravelPayAgorot = resolveInputAgorot(travelPayAgorot, travelPay);
  const safeHavraaPayAgorot = resolveInputAgorot(havraaPayAgorot, havraaPay);
  const safeCreditPoints = toFiniteNonNeg(s.creditPoints, sectorDefaults.creditPoints);
  const creditPointsValueAgorot = mulRateAgorot(
    resolvedConstants.creditPointMonthlyAgorot,
    safeCreditPoints,
  );

  if (grossAgorot <= 0) {
    return {
      taxYear: resolvedConstants.year,
      constantsMeta,
      isSecurityMode: isSecurity,
      grossTotal: 0,
      grossTotalAgorot: 0,
      taxableGross: 0,
      taxableGrossAgorot: 0,
      netSalary: 0,
      netSalaryAgorot: 0,
      totalDeductions: 0,
      totalDeductionsAgorot: 0,
      effectiveDeductionPct: 0,
      incomeTax: 0,
      incomeTaxAgorot: 0,
      grossIncomeTax: 0,
      grossIncomeTaxAgorot: 0,
      creditPointsValue: fromAgorot(creditPointsValueAgorot),
      creditPointsValueAgorot,
      pensionTaxCredit45a: 0,
      pensionTaxCredit45aAgorot: 0,
      marginalTaxRate: resolvedConstants.brackets[0]?.rate ?? 0.10,
      taxBracketsUsed: [],
      nationalInsurance: 0,
      nationalInsuranceAgorot: 0,
      healthTax: 0,
      healthTaxAgorot: 0,
      btlTotal: 0,
      btlTotalAgorot: 0,
      pensionBase: 0,
      pensionBaseAgorot: 0,
      pensionEmployee: 0,
      pensionEmployeeAgorot: 0,
      pensionTravelEmployee: 0,
      pensionTravelEmployeeAgorot: 0,
      khBase: 0,
      khBaseAgorot: 0,
      khEmployee: 0,
      khEmployeeAgorot: 0,
      khTaxableBenefit: 0,
      khTaxableBenefitAgorot: 0,
      employerPension: 0,
      employerPensionAgorot: 0,
      employerPensionTravel: 0,
      employerPensionTravelAgorot: 0,
      employerSeverance: 0,
      employerSeveranceAgorot: 0,
      employerKH: 0,
      employerKHAgorot: 0,
      totalEmployerBenefits: 0,
      totalEmployerBenefitsAgorot: 0,
    };
  }

  // 1. Pension Base, Employee Pension & Employer Pension/Severance (integer agorot)
  let pensionBaseAgorot = 0;
  let pensionEmployeeAgorot = 0;
  let pensionTravelEmployeeAgorot = 0;
  let employerPensionAgorot = 0;
  let employerPensionTravelAgorot = 0;
  let employerSeveranceAgorot = 0;

  if (isSecurity) {
    // Security Sector Extension Order 2014 Section 9:
    // - Base + Havraa: 7% emp / 7.5% er / 8.33% severance
    // - Overtime + Shabbat/Holiday supplements: 7% emp / 7.5% er / 6% severance
    // - Travel allowance: 5% emp / 5% er
    const empRate = toFiniteNonNeg(s.pensionEmployeePct, ISRAEL_TAX_2026.SECURITY_PENSION_EMPLOYEE_PCT) / 100;
    const erRate = toFiniteNonNeg(s.pensionEmployerPct, ISRAEL_TAX_2026.SECURITY_PENSION_EMPLOYER_PCT) / 100;
    const sevBaseRate = toFiniteNonNeg(s.severancePct, ISRAEL_TAX_2026.SECURITY_SEVERANCE_BASE_PCT) / 100;
    const sevOtRate = ISRAEL_TAX_2026.SECURITY_SEVERANCE_OT_PCT / 100;
    const travelEmpRate = ISRAEL_TAX_2026.SECURITY_PENSION_TRAVEL_EMPLOYEE_PCT / 100;
    const travelErRate = ISRAEL_TAX_2026.SECURITY_PENSION_TRAVEL_EMPLOYER_PCT / 100;

    const workAndHavraaBaseAgorot = sumAgorot(safeWorkPayAgorot, safeHavraaPayAgorot);
    pensionBaseAgorot = sumAgorot(workAndHavraaBaseAgorot, safeTravelPayAgorot);

    if (s.enablePension) {
      const workPensionEmpAgorot = mulRateAgorot(workAndHavraaBaseAgorot, empRate);
      pensionTravelEmployeeAgorot = mulRateAgorot(safeTravelPayAgorot, travelEmpRate);
      pensionEmployeeAgorot = sumAgorot(workPensionEmpAgorot, pensionTravelEmployeeAgorot);

      const workPensionErAgorot = mulRateAgorot(workAndHavraaBaseAgorot, erRate);
      employerPensionTravelAgorot = mulRateAgorot(safeTravelPayAgorot, travelErRate);
      employerPensionAgorot = sumAgorot(workPensionErAgorot, employerPensionTravelAgorot);

      const hasExplicitWeekday =
        (weekdayRegularPayAgorot !== null && weekdayRegularPayAgorot !== undefined) ||
        (weekdayRegularPay !== null && weekdayRegularPay !== undefined);
      const baseSevSubjectAgorot = hasExplicitWeekday
        ? sumAgorot(resolveInputAgorot(weekdayRegularPayAgorot, weekdayRegularPay), safeHavraaPayAgorot)
        : sumAgorot(safeRegularBasePayAgorot, safeHavraaPayAgorot);

      const hasExplicitOtRest =
        (otAndRestPayAgorot !== null && otAndRestPayAgorot !== undefined) ||
        (otAndRestPay !== null && otAndRestPay !== undefined);
      const otRestSevSubjectAgorot = hasExplicitOtRest
        ? resolveInputAgorot(otAndRestPayAgorot, otAndRestPay)
        : Math.max(0, safeWorkPayAgorot - safeRegularBasePayAgorot);

      employerSeveranceAgorot = sumAgorot(
        mulRateAgorot(baseSevSubjectAgorot, sevBaseRate),
        mulRateAgorot(otRestSevSubjectAgorot, sevOtRate),
      );
    }
  } else {
    // General Israeli Labor Law: pension on regular non-OT base (or all_work if chosen)
    pensionBaseAgorot =
      s.pensionBaseMode === 'all_work'
        ? sumAgorot(safeWorkPayAgorot, safeHavraaPayAgorot)
        : sumAgorot(safeRegularBasePayAgorot, safeHavraaPayAgorot);

    if (s.enablePension) {
      const pensionEmpRate = toFiniteNonNeg(s.pensionEmployeePct, 6.0) / 100;
      const pensionErRate = toFiniteNonNeg(s.pensionEmployerPct, 6.5) / 100;
      const sevRate = toFiniteNonNeg(s.severancePct, 6.0) / 100;
      pensionEmployeeAgorot = mulRateAgorot(pensionBaseAgorot, pensionEmpRate);
      employerPensionAgorot = mulRateAgorot(pensionBaseAgorot, pensionErRate);
      employerSeveranceAgorot = mulRateAgorot(pensionBaseAgorot, sevRate);
    }
  }

  // Section 45a tax credit: 35% on employee pension deposit up to 7% of qualifying cap
  const qualifyingDepositCapAgorot = mulRateAgorot(
    Math.min(pensionBaseAgorot, resolvedConstants.pensionCredit.capAgorot),
    resolvedConstants.pensionCredit.maxPct,
  );
  const pensionTaxCredit45aAgorot = s.enablePension
    ? mulRateAgorot(
        Math.min(pensionEmployeeAgorot, qualifyingDepositCapAgorot),
        resolvedConstants.pensionCredit.rate,
      )
    : 0;

  // 2. Keren Hishtalmut (Mandatory in Security Sector; optional in General Sector)
  let rawKhBaseAgorot = 0;
  if (s.enableKerenHishtalmut) {
    if (isSecurity && (s.securityKhBaseMode || 'actual_base') === 'min_wage') {
      let minWageWorkBaseAgorot;
      if (totalRegularMinutes === null || totalRegularMinutes === undefined) {
        minWageWorkBaseAgorot = Math.min(
          safeRegularBasePayAgorot,
          resolvedConstants.minWage.monthlyAgorot,
        );
      } else {
        const regHours = toFiniteNonNeg(totalRegularMinutes, 0) / 60;
        if (regHours >= resolvedConstants.minWage.hoursBase) {
          minWageWorkBaseAgorot = resolvedConstants.minWage.monthlyAgorot;
        } else {
          minWageWorkBaseAgorot = mulRateAgorot(resolvedConstants.minWage.hourlyAgorot, regHours);
        }
      }
      rawKhBaseAgorot = sumAgorot(minWageWorkBaseAgorot, safeHavraaPayAgorot);
    } else if (isSecurity) {
      // Employment Contract Clause 24: KH on actual monthly base salary + Havraa
      rawKhBaseAgorot = sumAgorot(safeRegularBasePayAgorot, safeHavraaPayAgorot);
    } else {
      rawKhBaseAgorot = pensionBaseAgorot;
    }
  }

  const khBaseAgorot = s.enableKerenHishtalmut
    ? s.khCapToExempt
      ? Math.min(rawKhBaseAgorot, resolvedConstants.khExemptCapAgorot)
      : rawKhBaseAgorot
    : 0;
  const khEmpRate = toFiniteNonNeg(s.khEmployeePct, 2.5) / 100;
  const khErRate = toFiniteNonNeg(s.khEmployerPct, 7.5) / 100;
  const khEmployeeAgorot = s.enableKerenHishtalmut ? mulRateAgorot(khBaseAgorot, khEmpRate) : 0;
  const employerKHAgorot = s.enableKerenHishtalmut ? mulRateAgorot(khBaseAgorot, khErRate) : 0;

  // Taxable benefit (זקיפת שווי קרן השתלמות) if employer deposit exceeds tax-exempt ceiling
  const khExemptEmployerMaxAgorot = mulRateAgorot(
    Math.min(khBaseAgorot, resolvedConstants.khExemptCapAgorot),
    resolvedConstants.khExemptEmployerRate,
  );
  const khTaxableBenefitAgorot = s.enableKerenHishtalmut
    ? Math.max(0, employerKHAgorot - khExemptEmployerMaxAgorot)
    : 0;

  const taxableGrossAgorot = sumAgorot(grossAgorot, khTaxableBenefitAgorot);

  // 3. Income Tax (year brackets - credit points - section 45a pension credit)
  const { grossTaxAgorot, marginalRate, breakdown } = calculateGrossIncomeTaxAgorot(
    taxableGrossAgorot,
    1,
    resolvedConstants,
  );
  const incomeTaxAgorot = Math.max(
    0,
    grossTaxAgorot - creditPointsValueAgorot - pensionTaxCredit45aAgorot,
  );

  // 4. National Insurance (Bituach Leumi) & Health Tax (year ceilings & rates)
  const btlCappedAgorot = Math.min(taxableGrossAgorot, resolvedConstants.niCeilingAgorot);
  const reducedSliceAgorot = Math.min(btlCappedAgorot, resolvedConstants.niReducedCeilingAgorot);
  const fullSliceAgorot = Math.max(0, btlCappedAgorot - resolvedConstants.niReducedCeilingAgorot);

  const nationalInsuranceAgorot = sumAgorot(
    mulRateAgorot(reducedSliceAgorot, resolvedConstants.niRates.reduced),
    mulRateAgorot(fullSliceAgorot, resolvedConstants.niRates.full),
  );
  const healthTaxAgorot = sumAgorot(
    mulRateAgorot(reducedSliceAgorot, resolvedConstants.healthRates.reduced),
    mulRateAgorot(fullSliceAgorot, resolvedConstants.healthRates.full),
  );
  const btlTotalAgorot = sumAgorot(nationalInsuranceAgorot, healthTaxAgorot);

  // 5. Estimated Net Take-Home Pay (exact sum of line agorot)
  const totalDeductionsAgorot = sumAgorot(
    incomeTaxAgorot,
    nationalInsuranceAgorot,
    healthTaxAgorot,
    pensionEmployeeAgorot,
    khEmployeeAgorot,
  );
  const netSalaryAgorot = Math.max(0, grossAgorot - totalDeductionsAgorot);
  const effectiveDeductionPct =
    grossAgorot > 0 ? roundHalfAwayFromZero((totalDeductionsAgorot / grossAgorot) * 10000) / 100 : 0;

  // 6. Informational Employer Contributions (do NOT reduce net salary)
  const totalEmployerBenefitsAgorot = sumAgorot(
    employerPensionAgorot,
    employerSeveranceAgorot,
    employerKHAgorot,
  );

  return {
    taxYear: resolvedConstants.year,
    constantsMeta,
    isSecurityMode: isSecurity,
    grossTotal: fromAgorot(grossAgorot),
    grossTotalAgorot: grossAgorot,
    taxableGross: fromAgorot(taxableGrossAgorot),
    taxableGrossAgorot,
    netSalary: fromAgorot(netSalaryAgorot),
    netSalaryAgorot,
    totalDeductions: fromAgorot(totalDeductionsAgorot),
    totalDeductionsAgorot,
    effectiveDeductionPct,
    incomeTax: fromAgorot(incomeTaxAgorot),
    incomeTaxAgorot,
    grossIncomeTax: fromAgorot(grossTaxAgorot),
    grossIncomeTaxAgorot: grossTaxAgorot,
    creditPointsValue: fromAgorot(creditPointsValueAgorot),
    creditPointsValueAgorot,
    pensionTaxCredit45a: fromAgorot(pensionTaxCredit45aAgorot),
    pensionTaxCredit45aAgorot,
    marginalTaxRate: marginalRate,
    taxBracketsUsed: breakdown,
    nationalInsurance: fromAgorot(nationalInsuranceAgorot),
    nationalInsuranceAgorot,
    healthTax: fromAgorot(healthTaxAgorot),
    healthTaxAgorot,
    btlTotal: fromAgorot(btlTotalAgorot),
    btlTotalAgorot,
    pensionBase: fromAgorot(pensionBaseAgorot),
    pensionBaseAgorot,
    pensionEmployee: fromAgorot(pensionEmployeeAgorot),
    pensionEmployeeAgorot,
    pensionTravelEmployee: fromAgorot(pensionTravelEmployeeAgorot),
    pensionTravelEmployeeAgorot,
    khBase: fromAgorot(khBaseAgorot),
    khBaseAgorot,
    khEmployee: fromAgorot(khEmployeeAgorot),
    khEmployeeAgorot,
    khTaxableBenefit: fromAgorot(khTaxableBenefitAgorot),
    khTaxableBenefitAgorot,
    employerPension: fromAgorot(employerPensionAgorot),
    employerPensionAgorot,
    employerPensionTravel: fromAgorot(employerPensionTravelAgorot),
    employerPensionTravelAgorot,
    employerSeverance: fromAgorot(employerSeveranceAgorot),
    employerSeveranceAgorot,
    employerKH: fromAgorot(employerKHAgorot),
    employerKHAgorot,
    totalEmployerBenefits: fromAgorot(totalEmployerBenefitsAgorot),
    totalEmployerBenefitsAgorot,
  };
}

/**
 * Compare a single month's payroll input under two tax-year constants registries
 * (retroactive recompute / delta view). All line deltas are exact integer agorot.
 */
export function compareMonthWithConstants(monthInput = {}, constantsA, constantsB) {
  const cA = resolveTaxConstants(constantsA);
  const cB = resolveTaxConstants(constantsB);

  const resultA = calculateIsraeliNetSalary({ ...monthInput, constants: cA });
  const resultB = calculateIsraeliNetSalary({ ...monthInput, constants: cB });

  const defs = [
    { key: 'grossIncomeTax', label: 'מס הכנסה גולמי (לפני זיכויים)' },
    { key: 'creditPointsValue', label: 'שווי נקודות זיכוי' },
    { key: 'pensionTaxCredit45a', label: 'זיכוי פנסיה (סעיף 45א)' },
    { key: 'incomeTax', label: 'מס הכנסה לתשלום' },
    { key: 'nationalInsurance', label: 'ביטוח לאומי (עובד)' },
    { key: 'healthTax', label: 'מס בריאות (עובד)' },
    { key: 'btlTotal', label: 'סה"כ ב״ל ומס בריאות' },
    { key: 'pensionEmployee', label: 'פנסיה (עובד)' },
    { key: 'khEmployee', label: 'קרן השתלמות (עובד)' },
    { key: 'khTaxableBenefit', label: 'זקיפת שווי קה"ש' },
    { key: 'totalDeductions', label: 'סה"כ ניכויים' },
    { key: 'netSalary', label: 'נטו לתשלום' },
  ];

  const lines = defs.map(({ key, label }) => {
    const oldAgorot = resultA[`${key}Agorot`] ?? 0;
    const newAgorot = resultB[`${key}Agorot`] ?? 0;
    const deltaAgorot = newAgorot - oldAgorot;
    return {
      key,
      label,
      oldAgorot,
      newAgorot,
      deltaAgorot,
      old: fromAgorot(oldAgorot),
      new: fromAgorot(newAgorot),
      delta: fromAgorot(deltaAgorot),
    };
  });

  const netDeltaAgorot = resultB.netSalaryAgorot - resultA.netSalaryAgorot;
  const incomeTaxDeltaAgorot = resultB.incomeTaxAgorot - resultA.incomeTaxAgorot;
  const btlDeltaAgorot = resultB.btlTotalAgorot - resultA.btlTotalAgorot;
  const totalDeductionsDeltaAgorot =
    resultB.totalDeductionsAgorot - resultA.totalDeductionsAgorot;

  return {
    fromYear: cA.year,
    toYear: cB.year,
    constantsA: cA,
    constantsB: cB,
    resultA,
    resultB,
    lines,
    netDeltaAgorot,
    netDelta: fromAgorot(netDeltaAgorot),
    incomeTaxDeltaAgorot,
    incomeTaxDelta: fromAgorot(incomeTaxDeltaAgorot),
    btlDeltaAgorot,
    btlDelta: fromAgorot(btlDeltaAgorot),
    totalDeductionsDeltaAgorot,
    totalDeductionsDelta: fromAgorot(totalDeductionsDeltaAgorot),
  };
}

/**
 * Compute Form 106 (טופס 106) Annual Summary & Cumulative Annual Income Tax Refund Estimate.
 * Compares the sum of standalone monthly income tax deductions against Israel's true
 * 12-month cumulative annual tax calculation in integer agorot.
 *
 * @param {Array<{ month?: number, monthKey?: string, totals: Object, netEstimate: Object }>} monthlySummaries
 * @param {Object} settings
 * @param {number|string|Object|null} [taxYearOrConstants=null]
 */
export function calculateAnnualTaxSummary(
  monthlySummaries = [],
  settings = {},
  taxYearOrConstants = null,
) {
  const inferredMonthKey = monthlySummaries.find((m) => m?.monthKey)?.monthKey || null;
  const resolvedConstants =
    taxYearOrConstants !== null && taxYearOrConstants !== undefined
      ? resolveTaxConstants(taxYearOrConstants)
      : inferredMonthKey
        ? getConstantsForMonth(inferredMonthKey)
        : getConstantsForMonth(currentMonthJerusalem());

  const constantsMeta = buildConstantsMeta(resolvedConstants);
  const safeCreditPoints = toFiniteNonNeg(settings.creditPoints, DEFAULT_TAX_SETTINGS.creditPoints);

  const acc = {
    activeMonths: 0,
    grossTotalAgorot: 0,
    taxableGrossAgorot: 0,
    workPayAgorot: 0,
    travelPayAgorot: 0,
    havraaPayAgorot: 0,
    globalOvertimePayAgorot: 0,
    incomeTaxMonthlySumAgorot: 0,
    nationalInsuranceAgorot: 0,
    healthTaxAgorot: 0,
    pensionEmployeeAgorot: 0,
    pensionBaseSumAgorot: 0,
    khEmployeeAgorot: 0,
    khTaxableBenefitAgorot: 0,
    netSalaryAgorot: 0,
    employerPensionAgorot: 0,
    employerSeveranceAgorot: 0,
    employerKHAgorot: 0,
    totalEmployerBenefitsAgorot: 0,
    totalNetMinutes: 0,
    totalOtMinutes: 0,
    shiftCount: 0,
    vacationDays: 0,
    sickDays: 0,
    holidayPayDays: 0,
    miluimDays: 0,
  };

  for (const m of monthlySummaries) {
    const t = m?.totals;
    const n = m?.netEstimate;
    if (!t || !n) continue;
    const monthGrossAg = resolveInputAgorot(n.grossTotalAgorot, n.grossTotal);
    const hasActivity = t.shiftCount > 0 || monthGrossAg > 0;
    if (hasActivity) acc.activeMonths += 1;

    acc.grossTotalAgorot = sumAgorot(acc.grossTotalAgorot, monthGrossAg);
    acc.taxableGrossAgorot = sumAgorot(
      acc.taxableGrossAgorot,
      resolveInputAgorot(n.taxableGrossAgorot, n.taxableGross),
    );
    acc.workPayAgorot = sumAgorot(
      acc.workPayAgorot,
      resolveInputAgorot(t.workPayAgorot, t.workPay),
    );
    acc.travelPayAgorot = sumAgorot(
      acc.travelPayAgorot,
      resolveInputAgorot(t.travelPayAgorot, t.travelPay),
    );
    acc.havraaPayAgorot = sumAgorot(
      acc.havraaPayAgorot,
      resolveInputAgorot(t.havraaPayAgorot, t.havraaPay),
    );
    acc.globalOvertimePayAgorot = sumAgorot(
      acc.globalOvertimePayAgorot,
      resolveInputAgorot(t.globalOvertimePayAgorot, t.globalOvertimePay),
    );
    acc.incomeTaxMonthlySumAgorot = sumAgorot(
      acc.incomeTaxMonthlySumAgorot,
      resolveInputAgorot(n.incomeTaxAgorot, n.incomeTax),
    );
    acc.nationalInsuranceAgorot = sumAgorot(
      acc.nationalInsuranceAgorot,
      resolveInputAgorot(n.nationalInsuranceAgorot, n.nationalInsurance),
    );
    acc.healthTaxAgorot = sumAgorot(
      acc.healthTaxAgorot,
      resolveInputAgorot(n.healthTaxAgorot, n.healthTax),
    );
    acc.pensionEmployeeAgorot = sumAgorot(
      acc.pensionEmployeeAgorot,
      resolveInputAgorot(n.pensionEmployeeAgorot, n.pensionEmployee),
    );
    acc.pensionBaseSumAgorot = sumAgorot(
      acc.pensionBaseSumAgorot,
      resolveInputAgorot(n.pensionBaseAgorot, n.pensionBase),
    );
    acc.khEmployeeAgorot = sumAgorot(
      acc.khEmployeeAgorot,
      resolveInputAgorot(n.khEmployeeAgorot, n.khEmployee),
    );
    acc.khTaxableBenefitAgorot = sumAgorot(
      acc.khTaxableBenefitAgorot,
      resolveInputAgorot(n.khTaxableBenefitAgorot, n.khTaxableBenefit),
    );
    acc.netSalaryAgorot = sumAgorot(
      acc.netSalaryAgorot,
      resolveInputAgorot(n.netSalaryAgorot, n.netSalary),
    );
    acc.employerPensionAgorot = sumAgorot(
      acc.employerPensionAgorot,
      resolveInputAgorot(n.employerPensionAgorot, n.employerPension),
    );
    acc.employerSeveranceAgorot = sumAgorot(
      acc.employerSeveranceAgorot,
      resolveInputAgorot(n.employerSeveranceAgorot, n.employerSeverance),
    );
    acc.employerKHAgorot = sumAgorot(
      acc.employerKHAgorot,
      resolveInputAgorot(n.employerKHAgorot, n.employerKH),
    );
    acc.totalEmployerBenefitsAgorot = sumAgorot(
      acc.totalEmployerBenefitsAgorot,
      resolveInputAgorot(n.totalEmployerBenefitsAgorot, n.totalEmployerBenefits),
    );
    acc.totalNetMinutes += Number(t.totalNetMinutes || 0);
    acc.totalOtMinutes += Number(t.totalOtMinutes || 0);
    acc.shiftCount += Number(t.shiftCount || 0);
    if (t.leaveSummary) {
      acc.vacationDays += Number(t.leaveSummary.vacationDays || 0);
      acc.sickDays += Number(t.leaveSummary.sickDays || 0);
      acc.holidayPayDays += Number(t.leaveSummary.holidayPayDays || 0);
      acc.miluimDays += Number(t.leaveSummary.miluimDays || 0);
    }
  }

  // Annual cumulative Israeli income tax (12x monthly brackets & 12x credit points) in integer agorot
  const annualGrossTaxInfo = calculateGrossIncomeTaxAgorot(
    acc.taxableGrossAgorot,
    12,
    resolvedConstants,
  );
  const annualCreditPointsValueAgorot = mulRateAgorot(
    resolvedConstants.creditPointAnnualAgorot,
    safeCreditPoints,
  );
  const annualPensionCapAgorot = mulRateAgorot(
    Math.min(acc.pensionBaseSumAgorot, resolvedConstants.pensionCredit.capAgorot * 12),
    resolvedConstants.pensionCredit.maxPct,
  );
  const annualPensionCredit45aAgorot =
    settings.enablePension !== false
      ? mulRateAgorot(
          Math.min(acc.pensionEmployeeAgorot, annualPensionCapAgorot),
          resolvedConstants.pensionCredit.rate,
        )
      : 0;
  const annualIncomeTaxDueAgorot = Math.max(
    0,
    annualGrossTaxInfo.grossTaxAgorot - annualCreditPointsValueAgorot - annualPensionCredit45aAgorot,
  );
  const estimatedTaxRefundAgorot = Math.max(
    0,
    acc.incomeTaxMonthlySumAgorot - annualIncomeTaxDueAgorot,
  );
  const btlTotalAgorot = sumAgorot(acc.nationalInsuranceAgorot, acc.healthTaxAgorot);

  return {
    taxYear: resolvedConstants.year,
    constantsMeta,
    activeMonths: acc.activeMonths,
    grossTotal: fromAgorot(acc.grossTotalAgorot),
    grossTotalAgorot: acc.grossTotalAgorot,
    taxableGross: fromAgorot(acc.taxableGrossAgorot),
    taxableGrossAgorot: acc.taxableGrossAgorot,
    workPay: fromAgorot(acc.workPayAgorot),
    workPayAgorot: acc.workPayAgorot,
    travelPay: fromAgorot(acc.travelPayAgorot),
    travelPayAgorot: acc.travelPayAgorot,
    havraaPay: fromAgorot(acc.havraaPayAgorot),
    havraaPayAgorot: acc.havraaPayAgorot,
    globalOvertimePay: fromAgorot(acc.globalOvertimePayAgorot),
    globalOvertimePayAgorot: acc.globalOvertimePayAgorot,
    incomeTaxMonthlySum: fromAgorot(acc.incomeTaxMonthlySumAgorot),
    incomeTaxMonthlySumAgorot: acc.incomeTaxMonthlySumAgorot,
    annualIncomeTaxDue: fromAgorot(annualIncomeTaxDueAgorot),
    annualIncomeTaxDueAgorot,
    annualCreditPointsValue: fromAgorot(annualCreditPointsValueAgorot),
    annualCreditPointsValueAgorot,
    annualPensionCredit45a: fromAgorot(annualPensionCredit45aAgorot),
    annualPensionCredit45aAgorot,
    annualMarginalTaxRate: annualGrossTaxInfo.marginalRate,
    estimatedTaxRefund: fromAgorot(estimatedTaxRefundAgorot),
    estimatedTaxRefundAgorot,
    nationalInsurance: fromAgorot(acc.nationalInsuranceAgorot),
    nationalInsuranceAgorot: acc.nationalInsuranceAgorot,
    healthTax: fromAgorot(acc.healthTaxAgorot),
    healthTaxAgorot: acc.healthTaxAgorot,
    btlTotal: fromAgorot(btlTotalAgorot),
    btlTotalAgorot,
    pensionEmployee: fromAgorot(acc.pensionEmployeeAgorot),
    pensionEmployeeAgorot: acc.pensionEmployeeAgorot,
    khEmployee: fromAgorot(acc.khEmployeeAgorot),
    khEmployeeAgorot: acc.khEmployeeAgorot,
    khTaxableBenefit: fromAgorot(acc.khTaxableBenefitAgorot),
    khTaxableBenefitAgorot: acc.khTaxableBenefitAgorot,
    netSalary: fromAgorot(acc.netSalaryAgorot),
    netSalaryAgorot: acc.netSalaryAgorot,
    employerPension: fromAgorot(acc.employerPensionAgorot),
    employerPensionAgorot: acc.employerPensionAgorot,
    employerSeverance: fromAgorot(acc.employerSeveranceAgorot),
    employerSeveranceAgorot: acc.employerSeveranceAgorot,
    employerKH: fromAgorot(acc.employerKHAgorot),
    employerKHAgorot: acc.employerKHAgorot,
    totalEmployerBenefits: fromAgorot(acc.totalEmployerBenefitsAgorot),
    totalEmployerBenefitsAgorot: acc.totalEmployerBenefitsAgorot,
    totalNetMinutes: acc.totalNetMinutes,
    totalNetHours: Math.round((acc.totalNetMinutes / 60) * 100) / 100,
    totalOtMinutes: acc.totalOtMinutes,
    totalOtHours: Math.round((acc.totalOtMinutes / 60) * 100) / 100,
    shiftCount: acc.shiftCount,
    vacationDays: acc.vacationDays,
    sickDays: acc.sickDays,
    holidayPayDays: acc.holidayPayDays,
    miluimDays: acc.miluimDays,
  };
}
