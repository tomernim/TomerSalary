/**
 * Israeli Net Salary Estimator (2026–2027)
 *
 * Implements official Israeli payroll deductions for both General Employees and
 * Security & Guarding Sector Employees (צו ההרחבה בענף השמירה והאבטחה 2014 + 2022):
 * - Income Tax brackets (after March 2026 widening law, retroactive from 01.01.2026; frozen for 2027)
 * - Tax Credit Points (242 ₪ / month per point in 2026–2027)
 * - National Insurance (Bituach Leumi) & Health Tax (2026: 7,703 ₪ reduced threshold, 51,910 ₪ cap)
 * - General Mandatory Pension: 6% employee / 6.5% employer / 6% severance on regular base + Section 45a 35% credit (9,700 ₪ cap)
 * - Security Sector Mandatory Pension (Section 9):
 *   - Base + Havraa: 7% employee / 7.5% employer / 8.33% severance
 *   - Overtime + Shabbat/Holiday: 7% employee / 7.5% employer / 6% severance
 *   - Travel allowance: 5% employee / 5% employer
 * - Keren Hishtalmut: 2.5% employee / 7.5% employer (15,712 ₪ tax-exempt ceiling;
 *   mandatory in security sector on general minimum wage 35.40 ₪/h + havraa per Section 7 of 2022 Order)
 */

export const ISRAEL_TAX_2026 = {
  CREDIT_POINT_MONTHLY: 242.0,
  CREDIT_POINT_ANNUAL: 2904.0,
  // Monthly income tax brackets (Earned income — 2026 law, frozen for 2027)
  TAX_BRACKETS_MONTHLY: [
    { upTo: 7010, rate: 0.10 },
    { upTo: 10060, rate: 0.14 },
    { upTo: 19000, rate: 0.20 },
    { upTo: 25100, rate: 0.31 },
    { upTo: 46690, rate: 0.35 },
    { upTo: 60130, rate: 0.47 },
    { upTo: Infinity, rate: 0.50 }, // Includes 3% earned-income surtax (מס יסף)
  ],
  // National Insurance & Health Tax (Employee rates from 01.01.2026; 1.04% extended for 2027 pending Knesset approval)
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
  // Keren Hishtalmut tax-exempt salary ceiling & employer exempt rate
  KH_EXEMPT_CAP: 15712,
  KH_EXEMPT_EMPLOYER_RATE: 0.075,
  // General minimum wage (used as statutory KH base in Security Sector Section 7 of 2022 Order)
  GENERAL_MIN_WAGE_HOURLY: 35.4,
  GENERAL_MIN_WAGE_MONTHLY: 6443.85,
  FULL_TIME_MONTHLY_HOURS: 182,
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

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

/**
 * Calculate gross progressive monthly income tax before tax credits (2026–2027 brackets).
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
 * Calculate complete estimated monthly net salary and statutory deductions (Israel 2026–2027).
 *
 * @param {Object} params
 * @param {number} params.grossTotal - Total gross pay (workPay + travelPay + havraaPay)
 * @param {number} params.workPay - Total work pay (base + overtime + Shabbat/holiday)
 * @param {number} params.regularBasePay - Base 100% pay for non-overtime hours
 * @param {number} [params.weekdayRegularPay] - Pay for regular weekday 100% hours (for security severance split)
 * @param {number} [params.otAndRestPay] - Pay for overtime + Shabbat/holiday hours (for security 6% severance)
 * @param {number} [params.travelPay=0] - Total travel allowance (5% pension in security sector)
 * @param {number} [params.havraaPay=0] - Monthly convalescence pay (included in security pension & KH base)
 * @param {number} [params.totalRegularMinutes=0] - Non-overtime minutes worked (for security KH min-wage base)
 * @param {Object} [params.settings={}] - User tax, pension & sector settings
 */
export function calculateIsraeliNetSalary({
  grossTotal = 0,
  workPay = 0,
  regularBasePay = 0,
  weekdayRegularPay = null,
  otAndRestPay = null,
  travelPay = 0,
  havraaPay = 0,
  totalRegularMinutes = null,
  settings = {},
}) {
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
  const gross = Math.max(0, Number(grossTotal || 0));
  const safeWorkPay = Math.max(0, Number(workPay || 0));
  const safeRegularBasePay = Math.max(0, Number(regularBasePay || 0));
  const safeTravelPay = Math.max(0, Number(travelPay || 0));
  const safeHavraaPay = Math.max(0, Number(havraaPay || 0));

  if (gross <= 0) {
    return {
      isSecurityMode: isSecurity,
      grossTotal: 0,
      taxableGross: 0,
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
      pensionTravelEmployee: 0,
      khBase: 0,
      khEmployee: 0,
      khTaxableBenefit: 0,
      employerPension: 0,
      employerPensionTravel: 0,
      employerSeverance: 0,
      employerKH: 0,
      totalEmployerBenefits: 0,
    };
  }

  // 1. Pension Base, Employee Pension & Employer Pension/Severance
  let pensionBase = 0;
  let pensionEmployee = 0;
  let pensionTravelEmployee = 0;
  let employerPension = 0;
  let employerPensionTravel = 0;
  let employerSeverance = 0;

  if (isSecurity) {
    // Security Sector Extension Order 2014 Section 9 (aligned with civil service from 01.07.2015):
    // - Base + Havraa: 7% emp / 7.5% er / 8.33% severance
    // - Overtime + Shabbat/Holiday: 7% emp / 7.5% er / 6% severance (13.5% employer total)
    // - Travel allowance: 5% emp / 5% er
    const empRate = Math.max(0, Number(s.pensionEmployeePct ?? ISRAEL_TAX_2026.SECURITY_PENSION_EMPLOYEE_PCT)) / 100;
    const erRate = Math.max(0, Number(s.pensionEmployerPct ?? ISRAEL_TAX_2026.SECURITY_PENSION_EMPLOYER_PCT)) / 100;
    const sevBaseRate = Math.max(0, Number(s.severancePct ?? ISRAEL_TAX_2026.SECURITY_SEVERANCE_BASE_PCT)) / 100;
    const sevOtRate = ISRAEL_TAX_2026.SECURITY_SEVERANCE_OT_PCT / 100;
    const travelEmpRate = ISRAEL_TAX_2026.SECURITY_PENSION_TRAVEL_EMPLOYEE_PCT / 100;
    const travelErRate = ISRAEL_TAX_2026.SECURITY_PENSION_TRAVEL_EMPLOYER_PCT / 100;

    const workAndHavraaBase = safeWorkPay + safeHavraaPay;
    pensionBase = round2(workAndHavraaBase + safeTravelPay);

    if (s.enablePension) {
      const workPensionEmp = workAndHavraaBase * empRate;
      pensionTravelEmployee = round2(safeTravelPay * travelEmpRate);
      pensionEmployee = round2(workPensionEmp + safeTravelPay * travelEmpRate);

      const workPensionEr = workAndHavraaBase * erRate;
      employerPensionTravel = round2(safeTravelPay * travelErRate);
      employerPension = round2(workPensionEr + safeTravelPay * travelErRate);

      // Severance split: 8.33% on weekday base + havraa, 6% on overtime & weekly rest/holiday pay
      const baseSevSubject =
        weekdayRegularPay !== null && weekdayRegularPay !== undefined
          ? Math.max(0, Number(weekdayRegularPay)) + safeHavraaPay
          : safeRegularBasePay + safeHavraaPay;
      const otRestSevSubject =
        otAndRestPay !== null && otAndRestPay !== undefined
          ? Math.max(0, Number(otAndRestPay))
          : Math.max(0, safeWorkPay - safeRegularBasePay);

      employerSeverance = round2(baseSevSubject * sevBaseRate + otRestSevSubject * sevOtRate);
    }
  } else {
    // General Israeli Labor Law: pension on regular non-OT base (or all_work if chosen)
    pensionBase =
      s.pensionBaseMode === 'all_work'
        ? safeWorkPay + safeHavraaPay
        : safeRegularBasePay + safeHavraaPay;

    const pensionEmpRate = s.enablePension ? Math.max(0, Number(s.pensionEmployeePct || 0)) / 100 : 0;
    pensionEmployee = round2(pensionBase * pensionEmpRate);
    employerPension = s.enablePension
      ? round2(pensionBase * (Math.max(0, Number(s.pensionEmployerPct ?? 6.5)) / 100))
      : 0;
    employerSeverance = s.enablePension
      ? round2(pensionBase * (Math.max(0, Number(s.severancePct ?? 6.0)) / 100))
      : 0;
  }

  // Section 45a tax credit: 35% on employee pension deposit up to 7% of 9,700 ₪ qualifying insured salary
  const qualifyingDepositCap =
    Math.min(pensionBase, ISRAEL_TAX_2026.PENSION_QUALIFYING_CAP) * ISRAEL_TAX_2026.PENSION_CREDIT_MAX_PCT;
  const pensionTaxCredit45a = s.enablePension
    ? round2(Math.min(pensionEmployee, qualifyingDepositCap) * ISRAEL_TAX_2026.PENSION_CREDIT_RATE)
    : 0;

  // 2. Keren Hishtalmut (Mandatory in Security Sector; optional in General Sector)
  let rawKhBase = 0;
  if (s.enableKerenHishtalmut) {
    if (isSecurity && (s.securityKhBaseMode || 'actual_base') === 'min_wage') {
      // Section 7 of 2022 Security Extension Order:
      // KH is calculated on general minimum wage (35.40 ₪/h, capped at 182h / 6,443.85 ₪) + monthly havraa
      let minWageWorkBase;
      if (totalRegularMinutes === null || totalRegularMinutes === undefined) {
        minWageWorkBase = Math.min(safeRegularBasePay, ISRAEL_TAX_2026.GENERAL_MIN_WAGE_MONTHLY);
      } else {
        const regHours = Math.max(0, Number(totalRegularMinutes || 0)) / 60;
        if (regHours >= ISRAEL_TAX_2026.FULL_TIME_MONTHLY_HOURS) {
          minWageWorkBase = ISRAEL_TAX_2026.GENERAL_MIN_WAGE_MONTHLY;
        } else {
          minWageWorkBase = round2(regHours * ISRAEL_TAX_2026.GENERAL_MIN_WAGE_HOURLY);
        }
      }
      rawKhBase = round2(minWageWorkBase + safeHavraaPay);
    } else if (isSecurity) {
      // Employment Contract Clause 24: KH on actual monthly base salary + Havraa
      rawKhBase = round2(safeRegularBasePay + safeHavraaPay);
    } else {
      rawKhBase = round2(pensionBase);
    }
  }

  const khBase = s.enableKerenHishtalmut
    ? s.khCapToExempt
      ? Math.min(rawKhBase, ISRAEL_TAX_2026.KH_EXEMPT_CAP)
      : rawKhBase
    : 0;
  const khEmpRate = Math.max(0, Number(s.khEmployeePct ?? 2.5)) / 100;
  const khErRate = Math.max(0, Number(s.khEmployerPct ?? 7.5)) / 100;
  const khEmployee = s.enableKerenHishtalmut ? round2(khBase * khEmpRate) : 0;
  const employerKH = s.enableKerenHishtalmut ? round2(khBase * khErRate) : 0;

  // Taxable benefit (זקיפת שווי קרן השתלמות) if employer deposit exceeds tax-exempt ceiling (7.5% of 15,712 ₪)
  const khExemptEmployerMax = round2(
    Math.min(khBase, ISRAEL_TAX_2026.KH_EXEMPT_CAP) * ISRAEL_TAX_2026.KH_EXEMPT_EMPLOYER_RATE,
  );
  const khTaxableBenefit = s.enableKerenHishtalmut
    ? round2(Math.max(0, employerKH - khExemptEmployerMax))
    : 0;

  const taxableGross = round2(gross + khTaxableBenefit);

  // 3. Income Tax (2026–2027 brackets - credit points - section 45a pension credit)
  const { grossTax, marginalRate, breakdown } = calculateGrossIncomeTax(taxableGross);
  const creditPointsValue = round2(Math.max(0, Number(s.creditPoints || 0)) * ISRAEL_TAX_2026.CREDIT_POINT_MONTHLY);
  const incomeTax = round2(Math.max(0, grossTax - creditPointsValue - pensionTaxCredit45a));

  // 4. National Insurance (Bituach Leumi) & Health Tax (2026 thresholds)
  const btlCappedGross = Math.min(taxableGross, ISRAEL_TAX_2026.BTL_MAX_INCOME);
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
  const totalEmployerBenefits = round2(employerPension + employerSeverance + employerKH);

  return {
    isSecurityMode: isSecurity,
    grossTotal: round2(gross),
    taxableGross,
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
    pensionTravelEmployee,
    khBase: round2(khBase),
    khEmployee,
    khTaxableBenefit,
    employerPension,
    employerPensionTravel,
    employerSeverance,
    employerKH,
    totalEmployerBenefits,
  };
}

