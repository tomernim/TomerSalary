/**
 * Pure employer payslip comparison, diff/tolerance/percentage engine,
 * plain-Hebrew likely-cause diagnostics, and Form 106 annual component rows.
 *
 * No DOM dependencies — safe to run directly under Node.
 */
import { formatCurrencyILS } from './israeliLaborLaw.js';

export const PAYSLIP_LINE_SPECS = Object.freeze([
  Object.freeze({
    key: 'totalHours',
    label: 'סה"כ שעות עבודה',
    unit: 'hours',
    kind: 'income',
    bold: false,
    tolerance: 0.15,
    warnTolerance: 0.5,
  }),
  Object.freeze({
    key: 'workPay',
    label: 'שכר עבודה (כולל נוספות ושבת)',
    unit: 'ils',
    kind: 'income',
    bold: false,
    tolerance: 10,
    warnTolerance: 50,
  }),
  Object.freeze({
    key: 'havraaPay',
    label: 'דמי הבראה חודשיים',
    unit: 'ils',
    kind: 'income',
    bold: false,
    tolerance: 10,
    warnTolerance: 50,
  }),
  Object.freeze({
    key: 'travelPay',
    label: 'דמי נסיעות',
    unit: 'ils',
    kind: 'income',
    bold: false,
    tolerance: 10,
    warnTolerance: 50,
  }),
  Object.freeze({
    key: 'grossTotal',
    label: 'סה"כ ברוטו בתלוש',
    unit: 'ils',
    kind: 'income',
    bold: true,
    tolerance: 10,
    warnTolerance: 50,
  }),
  Object.freeze({
    key: 'incomeTax',
    label: 'ניכוי מס הכנסה',
    unit: 'ils',
    kind: 'deduction',
    bold: false,
    tolerance: 10,
    warnTolerance: 50,
  }),
  Object.freeze({
    key: 'btlTotal',
    label: 'ניכוי ביטוח לאומי ובריאות',
    unit: 'ils',
    kind: 'deduction',
    bold: false,
    tolerance: 10,
    warnTolerance: 50,
  }),
  Object.freeze({
    key: 'pensionEmployee',
    label: 'ניכוי פנסיה (עובד)',
    unit: 'ils',
    kind: 'deduction',
    bold: false,
    tolerance: 10,
    warnTolerance: 50,
  }),
  Object.freeze({
    key: 'khEmployee',
    label: 'ניכוי קרן השתלמות (עובד)',
    unit: 'ils',
    kind: 'deduction',
    bold: false,
    tolerance: 10,
    warnTolerance: 50,
  }),
  Object.freeze({
    key: 'netSalary',
    label: 'נטו לתשלום בבנק',
    unit: 'ils',
    kind: 'income',
    bold: true,
    tolerance: 10,
    warnTolerance: 50,
  }),
]);

function parseNumericInput(raw) {
  if (raw === '' || raw === undefined || raw === null || typeof raw === 'boolean') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Evaluate a single payslip line comparing expected vs actual values with rounding tolerance and %.
 */
export function evaluatePayslipLine({
  key,
  label,
  expected,
  actual,
  unit = 'ils',
  kind = 'income',
  tolerance,
  warnTolerance,
  bold = false,
}) {
  const safeExpected = Number.isFinite(Number(expected)) ? Number(expected) : 0;
  const safeActual = parseNumericInput(actual);
  const tol = Number.isFinite(Number(tolerance))
    ? Number(tolerance)
    : unit === 'hours'
      ? 0.15
      : 10;
  const warnTol = Number.isFinite(Number(warnTolerance))
    ? Number(warnTolerance)
    : unit === 'hours'
      ? 0.5
      : 50;

  if (safeActual === null) {
    return {
      key,
      label,
      expected: safeExpected,
      actual: null,
      unit,
      kind,
      bold,
      tolerance: tol,
      warnTolerance: warnTol,
      diff: null,
      diffPct: null,
      status: 'empty',
    };
  }

  const diff = Math.round((safeActual - safeExpected) * 100) / 100;
  let diffPct = null;
  if (Math.abs(safeExpected) > 0.001) {
    diffPct = Math.round(((safeActual - safeExpected) / Math.abs(safeExpected)) * 1000) / 10;
  } else if (Math.abs(safeActual) <= 0.001) {
    diffPct = 0;
  }

  const isUnfavorable = kind === 'income' ? diff < -tol : diff > tol;
  const isFavorable = kind === 'income' ? diff > tol : diff < -tol;

  let status = 'ok';
  if (Math.abs(diff) <= tol) {
    status = 'ok';
  } else if (isUnfavorable) {
    status = Math.abs(diff) > warnTol ? 'unfavorable_major' : 'unfavorable_minor';
  } else if (isFavorable) {
    status = 'favorable';
  }

  return {
    key,
    label,
    expected: safeExpected,
    actual: safeActual,
    unit,
    kind,
    bold,
    tolerance: tol,
    warnTolerance: warnTol,
    diff,
    diffPct,
    status,
  };
}

/**
 * Select plain-Hebrew likely-cause diagnostic hints based on payslip comparison lines.
 */
export function selectPayslipHints({ summary, settings = {}, inputs = {}, rows = [] }) {
  const isSecurity = (settings?.employmentSector || 'security') === 'security';
  const t = summary?.totals || {};
  const net = summary?.netEstimate || {};

  const getActual = (key) => {
    const fromRow = rows.find((r) => r.key === key);
    if (fromRow) return fromRow.actual;
    return parseNumericInput(inputs?.[key]);
  };

  const actualHours = getActual('totalHours');
  const actualWork = getActual('workPay');
  const actualHavraa = getActual('havraaPay');
  const actualTravel = getActual('travelPay');
  const actualGross = getActual('grossTotal');
  const actualIncomeTax = getActual('incomeTax');
  const actualPension = getActual('pensionEmployee');
  const actualKH = getActual('khEmployee');

  const expectedHours = Number(t.totalNetHours || 0);
  const expectedWork = Number(t.workPay || 0);
  const expectedHavraa = Number(t.havraaPay || 0);
  const expectedTravel = Number(t.travelPay || 0);
  const expectedGross = Number(t.grandTotalPay || 0);
  const expectedTax = Number(net.incomeTax || 0);
  const expectedPension = Number(net.pensionEmployee || 0);
  const expectedKH = Number(net.khEmployee || 0);

  const hints = [];

  // 1. Missing hours
  if (actualHours !== null && actualHours < expectedHours - 0.5) {
    hints.push({
      id: 'missing_hours',
      severity: 'warning',
      title: `חוסר של ${(expectedHours - actualHours).toFixed(2)} שעות בתלוש המעסיק`,
      detail: isSecurity
        ? 'בדוק האם המעסיק ניכה הפסקות למרות שנשארת בעמדה (אסור בצו האבטחה) או שלא דווחה משמרת / מטווח.'
        : 'השווה את דוח הנוכחות מול רשימת המשמרות שלך כדי לאתר משמרת חסרה או עיגול שעות.',
    });
  }

  // 2. Overtime tier / weekend window / night shift threshold
  if (actualWork !== null && actualWork < expectedWork - 25) {
    const gap = expectedWork - actualWork;
    hints.push({
      id: 'overtime_tier',
      severity: 'warning',
      title: `פער של ${formatCurrencyILS(gap)} בשכר העבודה`,
      detail:
        Number(t.totalRestMinutes || 0) > 0 && isSecurity
          ? 'בדוק שהמעסיק חישב את כל מדרגות השעות הנוספות (125%/150%), את חלון השבת הקבוע באבטחה (שישי 16:00 עד ראשון 04:00 ב-150%+) ונוספות מעל 42 שעות שבועיות.'
          : 'בדוק את מדרגות השעות הנוספות (125%/150%), תקן משמרת לילה (7 שעות) ותוספת שבת/חג.',
    });
  }

  // 3. Havraa missing or seniority/rate mismatch
  if (expectedHavraa > 10 && actualHavraa !== null && actualHavraa === 0) {
    hints.push({
      id: 'havraa_seniority',
      severity: 'warning',
      title: 'חסרים דמי הבראה חודשיים בתלוש (צו הרחבה אבטחה)',
      detail: `בענף השמירה והאבטחה דמי ההבראה משולמים מדי חודש (${formatCurrencyILS(expectedHavraa)} צפוי החודש) — ללא צורך בהמתנה של שנת ותק.`,
    });
  } else if (
    actualHavraa !== null &&
    actualHavraa > 0 &&
    Math.abs(actualHavraa - expectedHavraa) > 10
  ) {
    hints.push({
      id: 'havraa_seniority',
      severity: 'info',
      title: 'פער בדמי הבראה — בדוק מדרגת ותק והיקף שעות',
      detail: `בתלוש הופיעו ${formatCurrencyILS(actualHavraa)} מול ${formatCurrencyILS(expectedHavraa)} צפויים. בדוק את מדרגת הוותק (7–13 ימים בשנה באבטחה), תעריף יום הבראה (511.60 ₪ באבטחה) וחישוב יחסי להיקף המשרה.`,
    });
  }

  // 4. Travel allowance cap / shuttle days
  if (expectedTravel > 10 && actualTravel !== null && actualTravel < expectedTravel - 15) {
    hints.push({
      id: 'travel_cap',
      severity: 'warning',
      title: `חוסר בדמי נסיעות (${formatCurrencyILS(expectedTravel - actualTravel)})`,
      detail:
        'בדוק שקיבלת החזר נסיעות עבור כל יום שבו הגעת עצמאית, ואם קיימת תקרה חודשית (חופשי חודשי) או ניכוי ימי הסעות חברה.',
    });
  } else if (
    actualTravel !== null &&
    actualTravel > 0 &&
    Math.abs(actualTravel - expectedTravel) > 15
  ) {
    hints.push({
      id: 'travel_cap',
      severity: 'info',
      title: 'פער בדמי נסיעות — בדוק תקרה יומית / חופשי חודשי',
      detail: `בתלוש הופיעו ${formatCurrencyILS(actualTravel)} מול ${formatCurrencyILS(expectedTravel)} צפויים. ודא את התקרה היומית (22.60 ₪/יום), מחיר חופשי חודשי והגדרת ימי הסעה.`,
    });
  }

  // 5. Missing tax coordination (תיאום מס / הצהרת עבודה יחידה בטופס 101)
  const baseGross = actualGross !== null && actualGross > 0 ? actualGross : expectedGross;
  const taxRatio = baseGross > 0 && actualIncomeTax !== null ? actualIncomeTax / baseGross : 0;
  const isMissingTaxCoord =
    actualIncomeTax !== null &&
    ((taxRatio >= 0.35 && actualIncomeTax > expectedTax + 300) ||
      (actualIncomeTax > expectedTax + 500 && taxRatio >= 0.25));

  if (isMissingTaxCoord) {
    hints.push({
      id: 'missing_tax_coordination',
      severity: 'warning',
      title: 'חשד לחוסר תיאום מס או טופס 101 לא מעודכן',
      detail: `ניכוי מס הכנסה (${formatCurrencyILS(actualIncomeTax)}) גבוה משמעותית מהצפוי (${formatCurrencyILS(expectedTax)}) ומהווה כ-${Math.round(taxRatio * 100)}% מהברוטו. בדוק אם סומן בטופס 101 שזו הכנסה יחידה או שנדרש תיאום מס (אחרת מנכים מס מרבי של כ-47%).`,
    });
  }

  // 6. Credit points mismatch
  const taxGap = actualIncomeTax !== null ? actualIncomeTax - expectedTax : 0;
  const grossClose = actualGross === null || Math.abs(actualGross - expectedGross) <= 500;
  if (
    actualIncomeTax !== null &&
    taxGap > 10 &&
    (!isMissingTaxCoord || (grossClose && taxGap >= 100 && taxGap <= 900))
  ) {
    hints.push({
      id: 'credit_points',
      severity: 'warning',
      title: 'ניכוי מס הכנסה גבוה מהצפוי — בדוק נקודות זיכוי',
      detail: `המס בתלוש גבוה ב-${formatCurrencyILS(taxGap)} מהחישוב הצפוי. ודא שמספר נקודות הזיכוי בטופס 101 נכון (למשל 2.25 לגבר, 2.75 לאישה, +2 נק׳ לחייל משוחרר בשווי כ-484 ₪/חודש).`,
    });
  }

  // 7. Pension waiting period or base mismatch
  if (expectedPension > 10 && actualPension !== null && actualPension === 0) {
    hints.push({
      id: 'pension_base',
      severity: 'info',
      title: 'לא נוכתה פנסיה בתלוש זה',
      detail: isSecurity
        ? 'לפי סעיף 18 בהסכם, ההפקדה לפנסיה מתחילה בתום חודש עבודה אחד (רטרואקטיבית מיום 1). אם עבר חודש — פנה למדור שכר.'
        : 'אם יש לך קופת פנסיה פעילה קודמת, ההפקדה חייבת להתחיל רטרואקטיבית לאחר 3 חודשים.',
    });
  } else if (
    actualPension !== null &&
    actualPension > 0 &&
    Math.abs(actualPension - expectedPension) > 10
  ) {
    hints.push({
      id: 'pension_base',
      severity: 'info',
      title: 'פער בהפרשת פנסיה — בדוק שכר קובע ואחוז ניכוי',
      detail: `בתלוש נוכו ${formatCurrencyILS(actualPension)} מול ${formatCurrencyILS(expectedPension)} צפויים. בדוק את בסיס הפנסיה (שעות רגילות בלבד מול כלל השכר, הבראה ונסיעות באבטחה) ואת שיעור הניכוי (6% כללי לעומת 7% באבטחה).`,
    });
  }

  // 8. Keren Hishtalmut waiting period or base mismatch
  if (isSecurity && expectedKH > 10 && actualKH !== null && actualKH === 0) {
    hints.push({
      id: 'missing_kh',
      severity: 'info',
      title: 'לא נוכתה קרן השתלמות בתלוש זה',
      detail:
        'לפי סעיף 24 בהסכם, קרן ההשתלמות (2.5% עובד + 7.5% מעסיק) מופקדת לאחר חודשיים עבודה רטרואקטיבית מיום 1.',
    });
  } else if (actualKH !== null && actualKH > 0 && Math.abs(actualKH - expectedKH) > 10) {
    hints.push({
      id: 'missing_kh',
      severity: 'info',
      title: 'פער בקרן השתלמות — בדוק בסיס הפקדה ותקרה פטורה',
      detail: `בתלוש נוכו ${formatCurrencyILS(actualKH)} מול ${formatCurrencyILS(expectedKH)} צפויים. בדוק האם הקרן מחושבת על שכר יסוד בפועל + הבראה (הסכם) או שכר מינימום + הבראה (צו 2022), והאם הוגבלה לתקרה הפטורה (15,712 ₪).`,
    });
  }

  return hints;
}

/**
 * Evaluate the complete employer payslip comparison for a single month.
 */
export function evaluatePayslipComparison({ summary, settings = {}, inputs = {} }) {
  const t = summary?.totals || {};
  const net = summary?.netEstimate || {};

  const expectedByKey = {
    totalHours: Number(Number(t.totalNetHours || 0).toFixed(2)),
    workPay: Number(t.workPay || 0),
    havraaPay: Number(t.havraaPay || 0),
    travelPay: Number(t.travelPay || 0),
    grossTotal: Number(t.grandTotalPay || 0),
    incomeTax: Number(net.incomeTax || 0),
    btlTotal: Number(net.btlTotal || 0),
    pensionEmployee: Number(net.pensionEmployee || 0),
    khEmployee: Number(net.khEmployee || 0),
    netSalary: Number(net.netSalary || 0),
  };

  const rows = PAYSLIP_LINE_SPECS.map((spec) =>
    evaluatePayslipLine({
      ...spec,
      expected: expectedByKey[spec.key],
      actual: inputs?.[spec.key],
    }),
  );

  let filledCount = 0;
  let flaggedCount = 0;
  for (const r of rows) {
    if (r.actual === null) continue;
    filledCount += 1;
    if (r.status !== 'ok') flaggedCount += 1;
  }

  const grossRow = rows.find((r) => r.key === 'grossTotal');
  const netRow = rows.find((r) => r.key === 'netSalary');
  const hints = selectPayslipHints({ summary, settings, inputs, rows });

  return {
    rows,
    filledCount,
    flaggedCount,
    actualGross: grossRow?.actual ?? null,
    actualNet: netRow?.actual ?? null,
    grossDiff: grossRow?.diff ?? null,
    netDiff: netRow?.diff ?? null,
    hints,
  };
}

/**
 * Build structured annual Form 106 component rows for UI display and CSV export.
 */
export function buildForm106Rows(annual = {}, _months = []) {
  const rows = [
    { key: 'workPay', label: 'שכר עבודה שנתי (כולל נוספות, שבת והיעדרויות)', group: 'income', amount: Number(annual.workPay || 0) },
  ];
  if (Number(annual.globalOvertimePay || 0) > 0) {
    rows.push({ key: 'globalOvertimePay', label: 'גמול שעות נוספות גלובלי', group: 'income', amount: Number(annual.globalOvertimePay || 0) });
  }
  rows.push(
    { key: 'havraaPay', label: 'דמי הבראה', group: 'income', amount: Number(annual.havraaPay || 0) },
    { key: 'travelPay', label: 'דמי נסיעות', group: 'income', amount: Number(annual.travelPay || 0) },
    { key: 'grossTotal', label: 'סה"כ שכר ברוטו שנתי (טופס 106)', group: 'income', amount: Number(annual.grossTotal || 0), bold: true },
    { key: 'incomeTaxMonthlySum', label: 'מס הכנסה שנוכה בתלושים', group: 'deduction', amount: Number(annual.incomeTaxMonthlySum || 0) },
    { key: 'annualIncomeTaxDue', label: 'חבות מס הכנסה שנתית מחושבת', group: 'info', amount: Number(annual.annualIncomeTaxDue || 0) },
    { key: 'estimatedTaxRefund', label: 'החזר מס שנתי משוער', group: 'info', amount: Number(annual.estimatedTaxRefund || 0) },
    { key: 'nationalInsurance', label: 'ביטוח לאומי (עובד)', group: 'deduction', amount: Number(annual.nationalInsurance || 0) },
    { key: 'healthTax', label: 'ביטוח בריאות (עובד)', group: 'deduction', amount: Number(annual.healthTax || 0) },
    { key: 'pensionEmployee', label: 'פנסיה (חלק עובד)', group: 'deduction', amount: Number(annual.pensionEmployee || 0) },
    { key: 'khEmployee', label: 'קרן השתלמות (חלק עובד)', group: 'deduction', amount: Number(annual.khEmployee || 0) },
    { key: 'netSalary', label: 'סה"כ שכר נטו מצטבר בבנק', group: 'summary', amount: Number(annual.netSalary || 0), bold: true },
    { key: 'employerPension', label: 'תגמולי פנסיה (מעסיק)', group: 'employer', amount: Number(annual.employerPension || 0) },
    { key: 'employerSeverance', label: 'הפרשות פיצויים (מעסיק)', group: 'employer', amount: Number(annual.employerSeverance || 0) },
    { key: 'employerKH', label: 'קרן השתלמות (מעסיק)', group: 'employer', amount: Number(annual.employerKH || 0) },
    { key: 'totalEmployerBenefits', label: 'סה"כ הפרשות מעסיק שנתיות', group: 'employer', amount: Number(annual.totalEmployerBenefits || 0), bold: true },
  );
  return rows;
}
