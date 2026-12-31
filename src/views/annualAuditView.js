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
import { escapeHtml, safeHttpsUrl } from '../lib/escape.js';
import { formatDateDotIL } from '../lib/money.js';
import { buildForm106Rows, evaluatePayslipComparison } from '../lib/payslipDiff.js';

function addMonthsEndOfMonth(ymd, monthsToAdd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(String(ymd))) return null;
  const [y, m] = String(ymd).split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + monthsToAdd;
  const ny = Math.floor(totalMonths / 12);
  const nm = (totalMonths % 12) + 1;
  const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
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
  const form106Rows = buildForm106Rows(annual, months);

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
      soldierStatusText = `בתוקף עד ${formatDateDotIL(soldierExpiryYmd)} (נותרו כ-${monthsLeft} חודשים, שווי 484 ₪ לחודש)`;
    } else {
      soldierExpired = true;
      soldierStatusText = `פג תוקף ב-${formatDateDotIL(soldierExpiryYmd)} — ודא שעדכנת את נקודות הזיכוי בהגדרות`;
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
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
          <div class="month-nav" role="group" aria-label="בחירת שנת מס">
            <button type="button" class="icon-btn" data-action="step-annual-year" data-delta="-1" title="שנה קודמת" aria-label="שנה קודמת">
              <span class="icon">${ICONS.chevronRight}</span>
            </button>
            <span class="month-nav-label tabular">${annualYear}</span>
            <button type="button" class="icon-btn" data-action="step-annual-year" data-delta="1" title="שנה הבאה" aria-label="שנה הבאה">
              <span class="icon">${ICONS.chevronLeft}</span>
            </button>
          </div>
          <div class="no-print" style="display:flex;flex-wrap:wrap;gap:6px">
            <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="export-106-csv" title="ייצא טופס 106 לקובץ אקסל">
              <span class="icon">${ICONS.download}</span>
              <span>ייצוא 106 לאקסל</span>
            </button>
            <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="print-report" title="הדפס דוח טופס 106">
              <span class="icon">${ICONS.print}</span>
              <span>הדפס דוח</span>
            </button>
          </div>
        </div>
      </div>

      ${
        totalShifts === 0 && annual.activeMonths === 0
          ? `<div class="insight-banner info no-print" style="margin-bottom:14px">
              <span class="icon">${ICONS.info}</span>
              <div style="flex:1">
                <strong>אין נתוני שכר לשנת ${annualYear}</strong>
                <span>הוסף משמרות כדי לבנות סיכום שנתי (טופס 106) וחישוב החזר מס משוער.</span>
              </div>
              <div class="chip-row" style="align-items:center">
                <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" data-action="open-add-shift">הוסף משמרת</button>
                <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="set-tab" data-tab="dashboard">עבור למשמרות</button>
              </div>
            </div>`
          : ''
      }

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

      <div class="annual-chart tabular" role="group" aria-label="עמודות שכר לפי חודשים">
        ${months
          .map((m) => {
            const grossH = m.totals.grandTotalPay > 0 ? Math.max(6, Math.round((m.totals.grandTotalPay / maxGross) * 100)) : 0;
            const netH = m.netEstimate.netSalary > 0 ? Math.max(4, Math.round((m.netEstimate.netSalary / maxGross) * 100)) : 0;
            const barAria = `${HEBREW_MONTHS[m.month - 1]} ${annualYear}: ברוטו ${formatCurrencyILS(m.totals.grandTotalPay)}, נטו ${formatCurrencyILS(m.netEstimate.netSalary)}`;
            return `
            <button
              type="button"
              class="annual-bar-col ${m.totals.grandTotalPay > 0 ? 'has-data' : ''}"
              data-action="jump-to-month"
              data-year="${annualYear}"
              data-month="${m.month}"
              aria-label="${escapeHtml(barAria)}"
              title="${escapeHtml(barAria)}"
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

    <!-- Form 106 Annual Component Breakdown -->
    <section class="surface-card" style="margin-bottom:16px" aria-label="פירוט רכיבי טופס 106 שנתי">
      <div class="card-header">
        <h2>פירוט רכיבי טופס 106 שנתי (${annualYear})</h2>
        <span class="card-header-meta tabular">${annual.activeMonths} חודשים פעילים</span>
      </div>
      <div class="law-table-wrap">
        <table class="law-table audit-table tabular">
          <thead>
            <tr>
              <th>רכיב בטופס 106</th>
              <th>סוג</th>
              <th>סכום שנתי (₪)</th>
            </tr>
          </thead>
          <tbody>
            ${form106Rows
              .map((row) => {
                const groupLabel =
                  row.group === 'income'
                    ? 'הכנסה'
                    : row.group === 'deduction'
                      ? 'ניכוי עובד'
                      : row.group === 'employer'
                        ? 'הפרשת מעסיק'
                        : row.group === 'summary'
                          ? 'נטו'
                          : 'חישוב מס';
                return `
                  <tr class="${row.bold ? 'audit-row-bold' : ''}">
                    <td>${escapeHtml(row.label)}</td>
                    <td><span class="card-header-meta">${groupLabel}</span></td>
                    <td class="${row.key === 'netSalary' ? 'text-primary' : ''}"><strong>${formatCurrencyILS(row.amount)}</strong></td>
                  </tr>`;
              })
              .join('')}
          </tbody>
        </table>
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
  const comparison = evaluatePayslipComparison({ summary, settings: s, inputs });
  const { rows, filledCount, flaggedCount, actualGross, actualNet, hints: diagnostics } = comparison;

  const savedHistoryEntries = Object.entries(auditInputs || {})
    .filter(([mk, data]) => /^\d{4}-(0[1-9]|1[0-2])$/.test(mk) && data && typeof data === 'object' && Object.keys(data).length > 0)
    .sort(([a], [b]) => b.localeCompare(a));

  const renderAuditHistoryHtml = () => {
    if (savedHistoryEntries.length === 0) return '';
    return `
      <section class="surface-card" style="margin-top:16px" aria-label="היסטוריית בדיקות תלוש שמורות">
        <div class="card-header">
          <h2>היסטוריית בדיקות תלוש שמורות</h2>
          <span class="card-header-meta tabular">${savedHistoryEntries.length} חודשים</span>
        </div>
        <div class="audit-history-list">
          ${savedHistoryEntries
            .map(([mk, data]) => {
              const [hy, hm] = mk.split('-').map(Number);
              const fieldsCount = Object.values(data).filter((v) => v !== '' && v !== null && v !== undefined).length;
              const isCurrent = mk === monthKey;
              return `
                <div class="audit-history-row ${isCurrent ? 'is-current' : ''}">
                  <div>
                    <strong>${HEBREW_MONTHS[hm - 1]} ${hy}</strong>
                    <div class="payslip-deduction-meta tabular">${fieldsCount} סעיפים הוזנו${isCurrent ? ' · מוצג כעת' : ''}</div>
                  </div>
                  <div class="chip-row">
                    ${
                      !isCurrent
                        ? `<button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="audit-jump-month" data-year="${hy}" data-month="${hm}">פתח השוואה</button>`
                        : ''
                    }
                    <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="audit-clear-month" data-month-key="${mk}">נקה</button>
                  </div>
                </div>`;
            })
            .join('')}
        </div>
        <p class="constants-provenance">הערכים נשמרים מקומית ובקובץ הגיבוי (JSON v4).</p>
      </section>
    `;
  };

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
              <div style="flex:1">
                <strong>אין משמרות בחודש ${HEBREW_MONTHS[auditMonth - 1]} ${auditYear}</strong>
                <span>עבור לחודש עם משמרות או הוסף משמרות במסך משמרות כדי להשוות מול תלוש השכר.</span>
              </div>
              <div class="chip-row no-print" style="align-items:center">
                <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="jump-to-month" data-year="${auditYear}" data-month="${auditMonth}">עבור לחודש במשמרות</button>
                <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="open-add-shift">הוסף משמרת</button>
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
                const diff = r.diff;
                let statusHtml = `<span class="audit-status-empty" aria-label="ממתין להזנה">—</span>`;
                let diffText = '—';
                let diffPctHtml = '';
                let diffClass = '';

                if (diff !== null) {
                  const sign = diff > 0 ? '+' : '';
                  diffText =
                    r.unit === 'hours'
                      ? `${sign}${diff.toFixed(2)} ש׳`
                      : `${sign}${formatCurrencyILS(diff)}`;

                  if (r.diffPct !== null && Number.isFinite(r.diffPct)) {
                    const pctSign = r.diffPct > 0 ? '+' : '';
                    diffPctHtml = ` <span class="audit-diff-pct"><bdi class="ltr-inline">(${pctSign}${r.diffPct.toFixed(1)}%)</bdi></span>`;
                  }

                  if (r.status === 'ok') {
                    statusHtml = `<span class="audit-status-ok">תקין</span>`;
                    diffClass = 'audit-diff-ok';
                  } else if (r.status === 'unfavorable_major' || r.status === 'unfavorable_minor') {
                    statusHtml = `<span class="tag-pill error">${r.status === 'unfavorable_major' ? 'פער לבדיקה' : 'סטייה קלה'}</span>`;
                    diffClass = 'audit-diff-neg';
                  } else if (r.status === 'favorable') {
                    statusHtml = `<span class="audit-status-pos">${r.kind === 'deduction' ? 'ניכוי נמוך' : 'מעל הצפוי'}</span>`;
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
                  <td class="${diffClass}" data-audit-diff="${r.key}"><strong><bdi class="ltr-inline">${diffText}</bdi></strong>${diffPctHtml}</td>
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
    <div id="audit-history-slot">${renderAuditHistoryHtml()}</div>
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

  const liveHist = panel.querySelector('#audit-history-slot');
  const nextHist = nextDoc.querySelector('#audit-history-slot');
  if (liveHist && nextHist) {
    liveHist.innerHTML = nextHist.innerHTML;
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
