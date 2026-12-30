/**
 * Lazy-loaded Annual Summary (Form 106 / Cumulative Tax Refund) & Payslip Audit Diff Engine.
 * Sub-tab 1: Full-year Form 106 breakdown, 12-month bar chart, estimated annual tax refund,
 *            vacation balance tracker, discharged-soldier credit expiry, and holiday gifts.
 * Sub-tab 2: Side-by-side Employer Payslip Audit Diff Engine with legal diagnostics.
 */
import {
  HEBREW_MONTHS,
  SECURITY_SECTOR_LAW_2026,
  calculatePayroll,
  formatCurrencyILS,
  formatMinutesToHM,
  getAnnualVacationDaysEntitlement,
  normalizeSettings,
  summarizePayrollSubset,
} from '../lib/israeliLaborLaw.js';
import { calculateAnnualTaxSummary } from '../lib/israeliNetSalary.js';
import { getLocalTodayYMD } from '../lib/israeliHolidays.js';
import { ICONS } from '../lib/icons.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function addMonthsEndOfMonth(ymd, monthsToAdd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(String(ymd))) return null;
  const [y, m] = String(ymd).split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + monthsToAdd;
  const ny = Math.floor(totalMonths / 12);
  const nm = (totalMonths % 12) + 1;
  const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

function formatYMDDisplay(ymd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(String(ymd))) return '—';
  const [y, m, d] = String(ymd).split('-');
  return `${d}.${m}.${y}`;
}

function buildYearMonthlySummaries(shifts, settings, year) {
  const refYmd = `${year}-06-01`;
  const payrollAll = calculatePayroll(shifts, settings, { referenceYmd: refYmd });
  const months = [];

  for (let m = 1; m <= 12; m++) {
    const prefix = `${year}-${String(m).padStart(2, '0')}-`;
    const monthRefYmd = `${year}-${String(m).padStart(2, '0')}-01`;
    const monthShifts = payrollAll.shifts.filter((sh) => String(sh.date || '').startsWith(prefix));
    const weekKeys = new Set(monthShifts.map((sh) => sh.weekKey));
    const weeks = payrollAll.weeks.filter((w) => weekKeys.has(w.weekKey));

    const summary = summarizePayrollSubset({
      calculatedShifts: monthShifts,
      weeks,
      weeklyInsights: payrollAll.weeklyInsights,
      settings: payrollAll.settings,
      baseHourlyRate: payrollAll.baseHourlyRate,
      referenceYmd: monthRefYmd,
    });

    months.push({
      month: m,
      monthKey: `${year}-${String(m).padStart(2, '0')}`,
      shiftCount: monthShifts.length,
      workShiftCount: monthShifts.filter((sh) => (sh.entryType || 'work') === 'work').length,
      shifts: monthShifts,
      totals: summary.totals,
      netEstimate: summary.netEstimate,
      leaveSummary: summary.leaveSummary,
      insights: summary.insights,
    });
  }

  return { payrollAll, months };
}

function safeHttpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' ? parsed.href : '';
  } catch {
    return '';
  }
}

function renderConstantsProvenance(meta) {
  if (!meta) return '';
  const url = safeHttpsUrl(meta.sourceUrl);
  const label = escapeHtml(meta.sourceLabel || 'רשות המסים וביטוח לאומי');
  const sourceHtml = url
    ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`
    : label;
  return `<p class="constants-provenance">נתונים מעודכנים ל־${escapeHtml(meta.verifiedOn || '2026-12-30')} לפי ${sourceHtml} (שנת מס ${meta.year})</p>`;
}

function renderAnnualSummarySubTab({ shifts, settings, annualYear }) {
  const s = normalizeSettings(settings);
  const isSecurity = s.employmentSector === 'security';
  const { months } = buildYearMonthlySummaries(shifts, s, annualYear);
  const annual = calculateAnnualTaxSummary(months, s, annualYear);

  const maxGross = Math.max(1000, ...months.map((m) => m.totals.grandTotalPay));
  const totalShifts = months.reduce((acc, m) => acc + m.workShiftCount, 0);
  const totalNetMin = months.reduce((acc, m) => acc + m.totals.totalNetMinutes, 0);
  const totalHavraa = months.reduce((acc, m) => acc + m.totals.havraaPay, 0);
  const totalTravel = months.reduce((acc, m) => acc + m.totals.travelPay, 0);

  // Leave / Vacation tracking across the year
  const vacationUsed = months.reduce((acc, m) => acc + (m.leaveSummary?.vacationDays || 0), 0);
  const sickUsed = months.reduce((acc, m) => acc + (m.leaveSummary?.sickDays || 0), 0);
  const holidayPayDays = months.reduce((acc, m) => acc + (m.leaveSummary?.holidayPayDays || 0), 0);
  const miluimDays = months.reduce((acc, m) => acc + (m.leaveSummary?.miluimDays || 0), 0);
  const vacationEntitlement = getAnnualVacationDaysEntitlement(
    s.securitySeniorityYears || 1,
    s.employmentSector,
    s.workweekType,
  );
  const vacationRemaining = Math.max(0, vacationEntitlement - vacationUsed);
  const vacationPct = Math.min(100, Math.round((vacationUsed / Math.max(1, vacationEntitlement)) * 100));

  // Discharged soldier +2 credit points (36 months from end of discharge month)
  const todayYmd = getLocalTodayYMD();
  const soldierExpiryYmd = s.preferredDischargeDate
    ? addMonthsEndOfMonth(s.preferredDischargeDate, 36)
    : null;
  let soldierStatusText = 'הזן תאריך שחרור בלשונית מועדפת לחישוב תום ההטבה';
  let soldierActive = false;
  let soldierExpired = false;
  if (soldierExpiryYmd) {
    if (todayYmd <= soldierExpiryYmd) {
      soldierActive = true;
      const [ty, tm] = todayYmd.split('-').map(Number);
      const [ey, em] = soldierExpiryYmd.split('-').map(Number);
      const monthsLeft = Math.max(0, (ey - ty) * 12 + (em - tm));
      soldierStatusText = `בתוקף עד ${formatYMDDisplay(soldierExpiryYmd)} (נותרו כ-${monthsLeft} חודשים, שווי 484 ₪ לחודש)`;
    } else {
      soldierExpired = true;
      soldierStatusText = `פג תוקף ב-${formatYMDDisplay(soldierExpiryYmd)} — ודא שעדכנת את נקודות הזיכוי בהגדרות`;
    }
  }

  return `
    <!-- Year Selector & Form 106 Hero -->
    <section class="surface-card" style="margin-bottom:16px" aria-label="סיכום שנתי וטופס 106">
      <div class="card-header">
        <div class="inline-meta tabular">
          <h2>טופס 106 לשנת ${annualYear}</h2>
          <span class="card-header-meta">${annual.activeMonths} חודשים פעילים</span>
          <span class="card-header-meta">${totalShifts} משמרות</span>
          <span class="card-header-meta">${formatMinutesToHM(totalNetMin)} שעות</span>
        </div>
        <div class="month-nav" role="group" aria-label="בחירת שנת מס">
          <button type="button" class="icon-btn" data-action="step-annual-year" data-delta="-1" title="שנה קודמת" aria-label="שנה קודמת">
            <span class="icon">${ICONS.chevronRight}</span>
          </button>
          <span class="month-nav-label tabular">${annualYear}</span>
          <button type="button" class="icon-btn" data-action="step-annual-year" data-delta="1" title="שנה הבאה" aria-label="שנה הבאה">
            <span class="icon">${ICONS.chevronLeft}</span>
          </button>
        </div>
      </div>

      <div class="kpi-grid annual-kpi-grid tabular">
        <div class="kpi-card">
          <span class="kpi-label">ברוטו שנתי (106)</span>
          <span class="kpi-value">${formatCurrencyILS(annual.grossTotal)}</span>
          <span class="kpi-meta inline-meta"><span>נסיעות ${formatCurrencyILS(totalTravel)}</span><span>הבראה ${formatCurrencyILS(totalHavraa)}</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">נטו מצטבר בבנק</span>
          <span class="kpi-value text-primary">${formatCurrencyILS(annual.netSalary)}</span>
          <span class="kpi-meta inline-meta"><span>מס ${formatCurrencyILS(annual.incomeTaxMonthlySum)}</span><span>ב"ל ${formatCurrencyILS(annual.btlTotal)}</span></span>
        </div>
        <div class="kpi-card tone-secondary">
          <span class="kpi-label">הפרשות מעסיק שנתיות</span>
          <span class="kpi-value">${formatCurrencyILS(annual.totalEmployerBenefits)}</span>
          <span class="kpi-meta">פנסיה, פיצויים וקה"ש</span>
        </div>
        <div class="kpi-card ${annual.estimatedTaxRefund > 20 ? 'tone-primary-highlight' : 'tone-tertiary'}">
          <span class="kpi-label">החזר מס שנתי משוער</span>
          <span class="kpi-value">${formatCurrencyILS(annual.estimatedTaxRefund)}</span>
          <span class="kpi-meta">חבות ${formatCurrencyILS(annual.annualIncomeTaxDue)} מול ניכוי ${formatCurrencyILS(annual.incomeTaxMonthlySum)}</span>
        </div>
      </div>

      ${
        annual.constantsMeta?.provisional && annual.constantsMeta.provisionalWarning
          ? `<div class="insight-banner warning" style="margin-top:14px;margin-bottom:0">
              <span class="icon">${ICONS.warning}</span>
              <div>
                <strong>${escapeHtml(annual.constantsMeta.provisionalWarning)}</strong>
                <span>${escapeHtml(annual.constantsMeta.note || '')}</span>
              </div>
            </div>`
          : ''
      }
      ${
        annual.estimatedTaxRefund > 20
          ? `<div class="insight-banner info" style="margin-top:14px;margin-bottom:0">
              <span class="icon">${ICONS.receipt}</span>
              <div>
                <strong>פוטנציאל להחזר מס שנתי של כ-${formatCurrencyILS(annual.estimatedTaxRefund)}</strong>
                <span>מס הכנסה מחושב על בסיס שנתי מצטבר, ולכן חודשים עם שכר משתנה או עבודה בחלק מהשנה יוצרים לרוב עודף ניכוי. שמור את טופס 106 מהמעסיק להגשת טופס 135.</span>
              </div>
            </div>`
          : ''
      }
      ${renderConstantsProvenance(annual.constantsMeta)}
    </section>

    <!-- 12-Month Visual Chart -->
    <section class="surface-card" style="margin-bottom:16px" aria-label="גרף הכנסות חודשי שנתי">
      <div class="card-header">
        <h2>התפלגות חודשית (${annualYear})</h2>
        <div class="cal-legend" style="margin:0;padding:0;border:0">
          <span class="cal-legend-item"><span class="legend-swatch" style="background:var(--md-primary-container)"></span>ברוטו</span>
          <span class="cal-legend-item"><span class="legend-swatch" style="background:var(--md-primary)"></span>נטו</span>
        </div>
      </div>

      <div class="annual-chart tabular" role="list" aria-label="עמודות שכר לפי חודשים">
        ${months
          .map((m) => {
            const grossH = m.totals.grandTotalPay > 0 ? Math.max(6, Math.round((m.totals.grandTotalPay / maxGross) * 100)) : 0;
            const netH = m.netEstimate.netSalary > 0 ? Math.max(4, Math.round((m.netEstimate.netSalary / maxGross) * 100)) : 0;
            return `
            <button
              type="button"
              class="annual-bar-col ${m.totals.grandTotalPay > 0 ? 'has-data' : ''}"
              data-action="jump-to-month"
              data-year="${annualYear}"
              data-month="${m.month}"
              title="${HEBREW_MONTHS[m.month - 1]} ${annualYear}: ברוטו ${formatCurrencyILS(m.totals.grandTotalPay)}, נטו ${formatCurrencyILS(m.netEstimate.netSalary)}"
            >
              <span class="annual-bar-val">${m.totals.grandTotalPay > 0 ? `${Math.round((m.totals.grandTotalPay / 1000) * 10) / 10}k` : ''}</span>
              <span class="annual-bar-track">
                ${grossH > 0 ? `<span class="annual-bar-gross" style="height:${grossH}%"></span>` : ''}
                ${netH > 0 ? `<span class="annual-bar-net" style="height:${netH}%"></span>` : ''}
              </span>
              <span class="annual-bar-lbl">${HEBREW_MONTHS[m.month - 1].slice(0, 3)}</span>
            </button>`;
          })
          .join('')}
      </div>
    </section>

    <!-- Annual Entitlements: Vacation, Sick/Miluim, Soldier Credit Points & Holiday Gifts -->
    <section class="section-grid" style="margin-bottom:16px" aria-label="זכויות שנתיות וחופשה">
      <div class="surface-card">
        <div class="card-header">
          <h2>חופשה שנתית והיעדרויות (${annualYear})</h2>
          <span class="card-header-meta tabular">${vacationRemaining} ימים נותרו</span>
        </div>

        <div class="pw-bar-box" style="margin-bottom:12px">
          <div class="pw-bar-head tabular">
            <span>ניצול חופשה שנתית (${vacationUsed} מתוך ${vacationEntitlement} ימים)</span>
            <span><strong>${vacationPct}%</strong></span>
          </div>
          <div class="pw-bar-track" role="progressbar" aria-valuenow="${vacationPct}" aria-valuemin="0" aria-valuemax="100" aria-label="ניצול חופשה שנתית">
            <div class="pw-bar-fill" style="width:${vacationPct}%"></div>
          </div>
        </div>

        <div class="pw-hero-stats tabular" style="margin-top:0">
          <div class="pw-mini-stat">
            <span>ימי חופשה</span>
            <strong>${vacationUsed} / ${vacationEntitlement}</strong>
          </div>
          <div class="pw-mini-stat">
            <span>ימי מחלה</span>
            <strong>${sickUsed} ימ׳</strong>
          </div>
          <div class="pw-mini-stat">
            <span>דמי חג</span>
            <strong>${holidayPayDays} ימ׳</strong>
          </div>
          <div class="pw-mini-stat">
            <span>מילואים</span>
            <strong>${miluimDays} ימ׳</strong>
          </div>
        </div>
      </div>

      <div class="surface-card">
        <div class="card-header">
          <h2>הטבות מס וזכויות שנתיות</h2>
        </div>

        <div class="bucket-list">
          <div class="payslip-deduction-row">
            <div>
              <div style="font-weight:700">הטבת +2 נק׳ זיכוי לחייל משוחרר (36 ח׳)</div>
              <div class="payslip-deduction-meta">${escapeHtml(soldierStatusText)}</div>
            </div>
            ${
              soldierExpired
                ? `<span class="tag-pill error">פג תוקף</span>`
                : `<span class="card-header-meta">${soldierActive ? 'פעיל' : '—'}</span>`
            }
          </div>

          ${
            isSecurity
              ? `<div class="payslip-deduction-row">
                  <div>
                    <div style="font-weight:700">שי לחג במזומן (סעיף 13 בצו האבטחה)</div>
                    <div class="payslip-deduction-meta">300 ₪ בראש השנה ו-300 ₪ בפסח בתלוש</div>
                  </div>
                  <strong class="tabular">${formatCurrencyILS(SECURITY_SECTOR_LAW_2026.HOLIDAY_GIFT_CASH_PER_HOLIDAY * 2)}/שנה</strong>
                </div>`
              : ''
          }

          ${
            annual.khTaxableBenefit > 0
              ? `<div class="payslip-deduction-row">
                  <div>
                    <div style="font-weight:700">זקיפת שווי קה"ש שנתית (מעל תקרה פטורה)</div>
                    <div class="payslip-deduction-meta">נכללת בהכנסה החייבת במס לחישוב 106</div>
                  </div>
                  <strong class="tabular">${formatCurrencyILS(annual.khTaxableBenefit)}</strong>
                </div>`
              : ''
          }
        </div>
      </div>
    </section>

    <!-- Monthly Table -->
    <section class="surface-card" aria-label="טבלת חודשים שנתית">
      <div class="card-header">
        <h2>פירוט לפי חודשים (${annualYear})</h2>
      </div>

      <div class="law-table-wrap">
        <table class="law-table tabular">
          <thead>
            <tr>
              <th>חודש</th>
              <th>משמרות</th>
              <th>שעות נטו</th>
              <th>ברוטו</th>
              <th>מס הכנסה</th>
              <th>ב"ל + בריאות</th>
              <th>פנסיה + קה"ש</th>
              <th>נטו בבנק</th>
              <th>הפרשות מעסיק</th>
              <th aria-hidden="true"></th>
            </tr>
          </thead>
          <tbody>
            ${months
              .map(
                (m) => `
              <tr class="clickable-row" tabindex="0" role="button" data-action="jump-to-month" data-year="${annualYear}" data-month="${m.month}" aria-label="פתח משמרות לחודש ${HEBREW_MONTHS[m.month - 1]} ${annualYear}">
                <td><strong>${HEBREW_MONTHS[m.month - 1]}</strong></td>
                <td>${m.workShiftCount}${m.shiftCount > m.workShiftCount ? ` (+${m.shiftCount - m.workShiftCount})` : ''}</td>
                <td>${formatMinutesToHM(m.totals.totalNetMinutes)}</td>
                <td><strong>${formatCurrencyILS(m.totals.grandTotalPay)}</strong></td>
                <td>${formatCurrencyILS(m.netEstimate.incomeTax)}</td>
                <td>${formatCurrencyILS(m.netEstimate.btlTotal)}</td>
                <td>${formatCurrencyILS(m.netEstimate.pensionEmployee + m.netEstimate.khEmployee)}</td>
                <td class="text-primary"><strong>${formatCurrencyILS(m.netEstimate.netSalary)}</strong></td>
                <td>${formatCurrencyILS(m.netEstimate.totalEmployerBenefits)}</td>
                <td class="row-cue-cell"><span class="row-cue icon" aria-hidden="true">${ICONS.chevronLeft}</span></td>
              </tr>`,
              )
              .join('')}
            <tr style="font-weight:800;background:var(--md-surface-container)">
              <td>סה"כ ${annualYear}</td>
              <td>${totalShifts}</td>
              <td>${formatMinutesToHM(totalNetMin)}</td>
              <td>${formatCurrencyILS(annual.grossTotal)}</td>
              <td>${formatCurrencyILS(annual.incomeTaxMonthlySum)}</td>
              <td>${formatCurrencyILS(annual.btlTotal)}</td>
              <td>${formatCurrencyILS(annual.pensionEmployee + annual.khEmployee)}</td>
              <td class="text-primary">${formatCurrencyILS(annual.netSalary)}</td>
              <td>${formatCurrencyILS(annual.totalEmployerBenefits)}</td>
              <td></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderPayslipAuditSubTab({ shifts, settings, auditYear, auditMonth, auditInputs }) {
  const s = normalizeSettings(settings);
  const isSecurity = s.employmentSector === 'security';
  const monthKey = `${auditYear}-${String(auditMonth).padStart(2, '0')}`;
  const monthRefYmd = `${monthKey}-01`;

  const payrollAll = calculatePayroll(shifts, s, { referenceYmd: monthRefYmd });
  const monthShifts = payrollAll.shifts.filter((sh) => String(sh.date || '').startsWith(`${monthKey}-`));
  const weekKeys = new Set(monthShifts.map((sh) => sh.weekKey));
  const weeks = payrollAll.weeks.filter((w) => weekKeys.has(w.weekKey));
  const summary = summarizePayrollSubset({
    calculatedShifts: monthShifts,
    weeks,
    weeklyInsights: payrollAll.weeklyInsights,
    settings: payrollAll.settings,
    baseHourlyRate: payrollAll.baseHourlyRate,
    referenceYmd: monthRefYmd,
  });

  const t = summary.totals;
  const net = summary.netEstimate;
  const inputs = auditInputs[monthKey] || {};

  const rows = [
    { key: 'totalHours', label: 'סה"כ שעות עבודה', expected: Number(t.totalNetHours.toFixed(2)), unit: 'hours', kind: 'income' },
    { key: 'workPay', label: 'שכר עבודה (כולל נוספות ושבת)', expected: t.workPay, unit: 'ils', kind: 'income' },
    { key: 'havraaPay', label: 'דמי הבראה חודשיים', expected: t.havraaPay, unit: 'ils', kind: 'income' },
    { key: 'travelPay', label: 'דמי נסיעות', expected: t.travelPay, unit: 'ils', kind: 'income' },
    { key: 'grossTotal', label: 'סה"כ ברוטו בתלוש', expected: t.grandTotalPay, unit: 'ils', kind: 'income', bold: true },
    { key: 'incomeTax', label: 'ניכוי מס הכנסה', expected: net.incomeTax, unit: 'ils', kind: 'deduction' },
    { key: 'btlTotal', label: 'ניכוי ביטוח לאומי ובריאות', expected: net.btlTotal, unit: 'ils', kind: 'deduction' },
    { key: 'pensionEmployee', label: 'ניכוי פנסיה (עובד)', expected: net.pensionEmployee, unit: 'ils', kind: 'deduction' },
    { key: 'khEmployee', label: 'ניכוי קרן השתלמות (עובד)', expected: net.khEmployee, unit: 'ils', kind: 'deduction' },
    { key: 'netSalary', label: 'נטו לתשלום בבנק', expected: net.netSalary, unit: 'ils', kind: 'income', bold: true },
  ];

  // Evaluate diagnostics based on entered discrepancies
  const diagnostics = [];
  const getActual = (k) => {
    const raw = inputs[k];
    if (raw === '' || raw === undefined || raw === null) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };

  const actualNet = getActual('netSalary');
  const actualGross = getActual('grossTotal');
  const actualWork = getActual('workPay');
  const actualHavraa = getActual('havraaPay');
  const actualTravel = getActual('travelPay');
  const actualPension = getActual('pensionEmployee');
  const actualKH = getActual('khEmployee');
  const actualHours = getActual('totalHours');

  if (actualHours !== null && actualHours < t.totalNetHours - 0.5) {
    diagnostics.push({
      severity: 'warning',
      title: `חוסר של ${(t.totalNetHours - actualHours).toFixed(2)} שעות בתלוש המעסיק`,
      detail: isSecurity
        ? 'בדוק האם המעסיק ניכה הפסקות למרות שנשארת בעמדה (אסור בצו האבטחה) או שלא דווחה משמרת / מטווח.'
        : 'השווה את דוח הנוכחות מול רשימת המשמרות שלך כדי לאתר משמרת חסרה או עיגול שעות.',
    });
  }
  if (actualWork !== null && actualWork < t.workPay - 25) {
    const gap = t.workPay - actualWork;
    diagnostics.push({
      severity: 'warning',
      title: `פער של ${formatCurrencyILS(gap)} בשכר העבודה`,
      detail:
        t.totalRestMinutes > 0 && isSecurity
          ? 'בדוק שהמעסיק חישב את כל חלון השבת הקבוע באבטחה (שישי 16:00 עד ראשון 04:00 ב-150%+) וכן שעות נוספות מעל 42 שעות שבועיות.'
          : 'בדוק תעריפי שעות נוספות (125%/150%), תקן משמרת לילה (7 שעות) ותוספת שבת/חג.',
    });
  }
  if (isSecurity && t.havraaPay > 10 && actualHavraa !== null && actualHavraa === 0) {
    diagnostics.push({
      severity: 'warning',
      title: 'חסרים דמי הבראה חודשיים בתלוש (צו הרחבה אבטחה)',
      detail: `בענף השמירה והאבטחה דמי ההבראה משולמים מדי חודש (${formatCurrencyILS(t.havraaPay)} צפוי החודש) — ללא צורך בהמתנה של שנת ותק.`,
    });
  }
  if (t.travelPay > 10 && actualTravel !== null && actualTravel < t.travelPay - 15) {
    diagnostics.push({
      severity: 'warning',
      title: `חוסר בדמי נסיעות (${formatCurrencyILS(t.travelPay - actualTravel)})`,
      detail: 'בדוק שקיבלת החזר נסיעות עבור כל יום עבודה שבו הגעת עצמאית (עד 22.60 ₪/יום או חופשי חודשי).',
    });
  }
  if (net.pensionEmployee > 10 && actualPension !== null && actualPension === 0) {
    diagnostics.push({
      severity: 'info',
      title: 'לא נוכתה פנסיה בתלוש זה',
      detail: isSecurity
        ? 'לפי סעיף 18 בהסכם, ההפקדה לפנסיה מתחילה בתום חודש עבודה אחד (רטרואקטיבית מיום 1). אם עבר חודש — פנה למדור שכר.'
        : 'אם יש לך קופת פנסיה פעילה קודמת, ההפקדה חייבת להתחיל רטרואקטיבית לאחר 3 חודשים.',
    });
  }
  if (isSecurity && net.khEmployee > 10 && actualKH !== null && actualKH === 0) {
    diagnostics.push({
      severity: 'info',
      title: 'לא נוכתה קרן השתלמות בתלוש זה',
      detail: 'לפי סעיף 24 בהסכם, קרן ההשתלמות (2.5% עובד + 7.5% מעסיק) מופקדת לאחר חודשיים עבודה רטרואקטיבית מיום 1.',
    });
  }

  let filledCount = 0;
  let flaggedCount = 0;
  for (const r of rows) {
    const act = getActual(r.key);
    if (act === null) continue;
    filledCount += 1;
    const tol = r.unit === 'hours' ? 0.15 : 10;
    if (Math.abs(act - r.expected) > tol) flaggedCount += 1;
  }

  return `
    <section class="surface-card" style="margin-bottom:16px" aria-label="בדיקת תלוש שכר מול המעסיק">
      <div class="card-header">
        <h2>בדיקת תלוש שכר</h2>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
          <div class="month-nav" role="group" aria-label="בחירת חודש לבדיקת תלוש">
            <button type="button" class="icon-btn" data-action="audit-prev-month" aria-label="חודש קודם">
              <span class="icon">${ICONS.chevronRight}</span>
            </button>
            <span class="month-nav-label">${HEBREW_MONTHS[auditMonth - 1]} ${auditYear}</span>
            <button type="button" class="icon-btn" data-action="audit-next-month" aria-label="חודש הבא">
              <span class="icon">${ICONS.chevronLeft}</span>
            </button>
          </div>
          <span id="audit-clear-slot" style="display:contents">${
            filledCount > 0
              ? `<button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="audit-clear-month" data-month-key="${monthKey}">נקה שדות</button>`
              : ''
          }</span>
        </div>
      </div>

      ${
        net.constantsMeta?.provisional && net.constantsMeta.provisionalWarning
          ? `<div class="insight-banner warning" style="margin-bottom:14px">
              <span class="icon">${ICONS.warning}</span>
              <div>
                <strong>${escapeHtml(net.constantsMeta.provisionalWarning)}</strong>
                <span>${escapeHtml(net.constantsMeta.note || '')}</span>
              </div>
            </div>`
          : ''
      }

      ${
        monthShifts.length === 0
          ? `<div class="insight-banner info" style="margin-bottom:14px">
              <span class="icon">${ICONS.info}</span>
              <div>
                <strong>אין משמרות בחודש ${HEBREW_MONTHS[auditMonth - 1]} ${auditYear}</strong>
                <span>עבור לחודש עם משמרות או הוסף משמרות במסך משמרות כדי להשוות מול תלוש השכר.</span>
              </div>
            </div>`
          : ''
      }

      <div id="audit-summary-slot">${
        filledCount > 0
          ? `<div class="audit-summary-strip tabular">
              <span>נבדקו <strong>${filledCount}</strong> סעיפים</span>
              ${
                flaggedCount === 0
                  ? `<span class="text-primary"><strong>כל הסעיפים תואמים</strong></span>`
                  : `<span class="tag-pill error">נמצאו ${flaggedCount} פערים לבדיקה</span>`
              }
              ${
                actualGross !== null
                  ? `<span>פער ברוטו: <strong class="${actualGross - t.grandTotalPay < -10 ? 'text-error' : 'text-primary'}"><bdi class="ltr-inline">${actualGross - t.grandTotalPay >= 0 ? '+' : ''}${formatCurrencyILS(actualGross - t.grandTotalPay)}</bdi></strong></span>`
                  : ''
              }
              ${
                actualNet !== null
                  ? `<span>פער נטו: <strong class="${actualNet - net.netSalary < -10 ? 'text-error' : 'text-primary'}"><bdi class="ltr-inline">${actualNet - net.netSalary >= 0 ? '+' : ''}${formatCurrencyILS(actualNet - net.netSalary)}</bdi></strong></span>`
                  : ''
              }
            </div>`
          : ''
      }</div>

      <div class="law-table-wrap">
        <table class="law-table audit-table tabular">
          <thead>
            <tr>
              <th>סעיף בתלוש</th>
              <th>חישוב צפוי</th>
              <th>סכום בתלוש המעסיק</th>
              <th>הפרש</th>
              <th>סטטוס</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map((r, idx) => {
                const rawVal = inputs[r.key] ?? '';
                const actual = getActual(r.key);
                const diff = actual !== null ? Math.round((actual - r.expected) * 100) / 100 : null;
                const tol = r.unit === 'hours' ? 0.15 : 10;
                const warnTol = r.unit === 'hours' ? 0.5 : 50;

                let statusHtml = `<span class="audit-status-empty" aria-label="ממתין להזנה">—</span>`;
                let diffText = '—';
                let diffClass = '';

                if (diff !== null) {
                  const sign = diff > 0 ? '+' : '';
                  diffText =
                    r.unit === 'hours'
                      ? `${sign}${diff.toFixed(2)} ש׳`
                      : `${sign}${formatCurrencyILS(diff)}`;

                  // For income: negative diff is bad (employer paid less).
                  // For deduction: positive diff is bad (employer deducted more than expected).
                  const isUnfavorable = r.kind === 'income' ? diff < -tol : diff > tol;
                  const isFavorable = r.kind === 'income' ? diff > tol : diff < -tol;

                  if (Math.abs(diff) <= tol) {
                    statusHtml = `<span class="audit-status-ok">תקין</span>`;
                    diffClass = 'audit-diff-ok';
                  } else if (isUnfavorable) {
                    statusHtml = `<span class="tag-pill error">${Math.abs(diff) > warnTol ? 'פער לבדיקה' : 'סטייה קלה'}</span>`;
                    diffClass = 'audit-diff-neg';
                  } else if (isFavorable) {
                    statusHtml = `<span class="audit-status-pos">${r.kind === 'income' ? 'מעל הצפוי' : 'ניכוי נמוך'}</span>`;
                    diffClass = 'audit-diff-pos';
                  }
                }

                const expFormatted =
                  r.unit === 'hours' ? `${r.expected.toFixed(2)} ש׳` : formatCurrencyILS(r.expected);

                return `
                <tr class="${r.bold ? 'audit-row-bold' : ''}">
                  <td>${escapeHtml(r.label)}</td>
                  <td><strong>${expFormatted}</strong></td>
                  <td>
                    <input
                      type="number"
                      step="any"
                      inputmode="decimal"
                      enterkeyhint="${idx === rows.length - 1 ? 'done' : 'next'}"
                      class="m3-input audit-input tabular" dir="ltr"
                      placeholder="${r.unit === 'hours' ? 'שעות' : '₪'}"
                      aria-label="${escapeHtml(r.label)} בתלוש המעסיק"
                      value="${escapeHtml(rawVal)}"
                      data-audit-input="${r.key}"
                      data-month-key="${monthKey}"
                    />
                  </td>
                  <td class="${diffClass}" data-audit-diff="${r.key}"><strong><bdi class="ltr-inline">${diffText}</bdi></strong></td>
                  <td data-audit-status="${r.key}">${statusHtml}</td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>

      <div id="audit-diagnostics-slot">${
        diagnostics.length > 0
          ? `<div class="insights-stack" style="margin-top:16px;margin-bottom:0">
              ${diagnostics
                .map(
                  (d) => `
                <div class="insight-banner ${d.severity}">
                  <span class="icon">${d.severity === 'warning' ? ICONS.warning : ICONS.info}</span>
                  <div>
                    <strong>${escapeHtml(d.title)}</strong>
                    <span>${escapeHtml(d.detail)}</span>
                  </div>
                </div>`,
                )
                .join('')}
            </div>`
          : ''
      }</div>
      ${renderConstantsProvenance(net.constantsMeta)}
    </section>
  `;
}

/**
 * Updates only the calculated diff, status, summary, clear-button, and diagnostic slots
 * inside `#panel-annual-content` so active `<input type="number">` fields are never replaced
 * mid-keystroke (preserving native focus, caret position, and decimal entry).
 */
export function patchPayslipAuditDom(panel, viewArgs) {
  const doc = panel?.ownerDocument;
  if (!panel || !doc) return false;

  const tmp = doc.createElement('template');
  tmp.innerHTML = renderAnnualAuditView({ ...viewArgs, annualSubTab: 'audit' });
  const nextDoc = tmp.content;

  for (const slotId of ['audit-clear-slot', 'audit-summary-slot', 'audit-diagnostics-slot']) {
    const liveSlot = panel.querySelector(`#${slotId}`);
    const nextSlot = nextDoc.querySelector(`#${slotId}`);
    if (!liveSlot || !nextSlot) return false;
    liveSlot.innerHTML = nextSlot.innerHTML;
  }

  for (const nextDiff of nextDoc.querySelectorAll('[data-audit-diff]')) {
    const key = nextDiff.getAttribute('data-audit-diff');
    const liveDiff = panel.querySelector(`[data-audit-diff="${key}"]`);
    if (liveDiff) {
      liveDiff.className = nextDiff.className;
      liveDiff.innerHTML = nextDiff.innerHTML;
    }
  }

  for (const nextStatus of nextDoc.querySelectorAll('[data-audit-status]')) {
    const key = nextStatus.getAttribute('data-audit-status');
    const liveStatus = panel.querySelector(`[data-audit-status="${key}"]`);
    if (liveStatus) {
      liveStatus.innerHTML = nextStatus.innerHTML;
    }
  }

  return true;
}

export function renderAnnualAuditView({
  shifts,
  settings,
  annualYear,
  annualSubTab,
  auditYear,
  auditMonth,
  auditInputs,
}) {
  const activeTab = annualSubTab === 'audit' ? 'audit' : 'summary';

  return `
    <div class="subtab-bar">
      <div class="m3-btn-group" role="tablist" aria-label="תצוגת שנתי ובדיקת תלוש">
        <button
          type="button"
          role="tab"
          id="tab-annual-summary"
          aria-selected="${activeTab === 'summary'}"
          aria-controls="panel-annual-content"
          class="m3-btn-group-item ${activeTab === 'summary' ? 'active' : ''}"
          data-action="set-annual-subtab"
          data-subtab="summary"
        >
          <span class="icon" style="width:16px;height:16px">${ICONS.chart}</span>
          <span>סיכום שנתי (106)</span>
        </button>
        <button
          type="button"
          role="tab"
          id="tab-annual-audit"
          aria-selected="${activeTab === 'audit'}"
          aria-controls="panel-annual-content"
          class="m3-btn-group-item ${activeTab === 'audit' ? 'active' : ''}"
          data-action="set-annual-subtab"
          data-subtab="audit"
        >
          <span class="icon" style="width:16px;height:16px">${ICONS.receipt}</span>
          <span>בדיקת תלוש מעסיק</span>
        </button>
      </div>
    </div>

    <div id="panel-annual-content" role="tabpanel" aria-labelledby="${activeTab === 'summary' ? 'tab-annual-summary' : 'tab-annual-audit'}">
      ${
        activeTab === 'audit'
          ? renderPayslipAuditSubTab({ shifts, settings, auditYear, auditMonth, auditInputs })
          : renderAnnualSummarySubTab({ shifts, settings, annualYear })
      }
    </div>
  `;
}

renderAnnualAuditView.patchDom = patchPayslipAuditDom;
