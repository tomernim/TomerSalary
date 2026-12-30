/**
 * Lazy-loaded Preferred Work Grant (מענק עבודה מועדפת / נדרשת — 2026) full view.
 */
import { HEBREW_MONTHS, formatCurrencyILS } from '../lib/israeliLaborLaw.js';
import {
  PREFERRED_SERVICE_TYPES,
  PREFERRED_WORK_2026,
  PREFERRED_WORK_INDUSTRIES,
} from '../lib/preferredWorkGrant.js';
import { ICONS } from '../lib/icons.js';
import { escapeHtml } from '../lib/escape.js';
import { formatDateDotIL, formatNumberIL } from '../lib/money.js';

function formatHebrewMonthKey(monthKey) {
  const [yr, mo] = String(monthKey || '').split('-').map(Number);
  if (!yr || !mo || mo < 1 || mo > 12) return String(monthKey || '');
  return `${HEBREW_MONTHS[mo - 1]} ${yr}`;
}

function getPreferredStatusTone(overallStatus) {
  if (overallStatus === 'eligible_full' || overallStatus === 'eligible_partial') return 'primary';
  if (overallStatus === 'in_progress') return 'secondary';
  if (overallStatus === 'warning' || overallStatus === 'needs_setup') return 'tertiary';
  return 'error';
}

export function renderPreferredWorkView(pw, openAccordions = new Set()) {
  const s = pw.settings;
  const statusTone = getPreferredStatusTone(pw.overallStatus);
  const ringRadius = 56;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - pw.overallProgressPct / 100);
  const roundedPct = Math.round(pw.overallProgressPct);
  const agriDaysMarkPct = ((pw.targetDaysAgriculture / pw.targetDays) * 100).toFixed(2);
  const agriMonthsMarkPct = ((pw.targetMonthsAgriculture / pw.targetMonths) * 100).toFixed(2);

  const criterionDotSymbol = {
    pass: '✓',
    progress: '…',
    warning: '!',
    fail: '✕',
    pending: '—',
  };

  const formatCountdown = (daysDiff) => {
    if (daysDiff === null) return 'הזן תאריך שחרור';
    if (daysDiff > 0) return `נותרו ${daysDiff} ימים`;
    if (daysDiff === 0) return 'חל היום';
    return `חלף לפני ${Math.abs(daysDiff)} ימים`;
  };

  const totalLoggedNetHours = pw.monthlyBreakdown.reduce((acc, m) => acc + m.totalNetHours, 0);
  const hasAdvancedValues =
    Number(s.preferredPriorDays || 0) > 0 ||
    Number(s.preferredPriorMonths || 0) > 0 ||
    Boolean(s.preferredPriorStartDate) ||
    Number(s.preferredUnemploymentDays || 0) > 0;
  const advancedOpen = openAccordions.has('pw-advanced') || (hasAdvancedValues && !openAccordions.has('!pw-advanced'));
  const guideOpen = openAccordions.has('pw-guide');
  const isExceptionStatus = pw.overallStatus === 'warning' || pw.overallStatus === 'needs_setup' || statusTone === 'error';
  const miluimTooltip =
    pw.loggedMiluimDays > 0
      ? `מתווספים אוטומטית +${pw.loggedMiluimDays} ימי מילואים מיומן המשמרות (סה״כ ${pw.miluimDays} ימי הארכה).`
      : 'כל יום מילואים מאריך את המועד ביום אחד.';

  return `
    <!-- Compact Hero Ring & Dual Progress Card -->
    <section class="pw-hero-card" aria-label="סיכום התקדמות למענק עבודה מועדפת" id="pw-hero-card">
      <div class="hero-shape-decor" aria-hidden="true"><svg viewBox="0 0 200 200" fill="currentColor" focusable="false" aria-hidden="true"><path d="M100,6 C110.3,6 111.3,26.4 119.2,28.5 C127,30.6 138,13.4 147,18.6 C156,23.8 146.6,41.9 152.3,47.7 C158.1,53.4 176.2,44 181.4,53 C186.6,62 169.4,73 171.5,80.8 C173.6,88.7 194,89.7 194,100 C194,110.3 173.6,111.3 171.5,119.2 C169.4,127 186.6,138 181.4,147 C176.2,156 158.1,146.6 152.3,152.3 C146.6,158.1 156,176.2 147,181.4 C138,186.6 127,169.4 119.2,171.5 C111.3,173.6 110.3,194 100,194 C89.7,194 88.7,173.6 80.8,171.5 C73,169.4 62,186.6 53,181.4 C44,176.2 53.4,158.1 47.7,152.3 C41.9,146.6 23.8,156 18.6,147 C13.4,138 30.6,127 28.5,119.2 C26.4,111.3 6,110.3 6,100 C6,89.7 26.4,88.7 28.5,80.8 C30.6,73 13.4,62 18.6,53 C23.8,44 41.9,53.4 47.7,47.7 C53.4,41.9 44,23.8 53,18.6 C62,13.4 73,30.6 80.8,28.5 C88.7,26.4 89.7,6 100,6Z" /></svg></div>
      <div class="pw-hero-grid">
        <div class="pw-ring-wrap" role="img" aria-label="התקדמות כוללת למענק: ${roundedPct} אחוזים">
          <svg class="pw-ring-svg" viewBox="0 0 144 144">
            <circle class="pw-ring-bg" cx="72" cy="72" r="${ringRadius}"></circle>
            <circle
              class="pw-ring-fill"
              cx="72"
              cy="72"
              r="${ringRadius}"
              stroke-dasharray="${ringCircumference.toFixed(2)}"
              stroke-dashoffset="${ringOffset.toFixed(2)}"
            ></circle>
          </svg>
          <div class="pw-ring-center tabular">
            <span class="pw-ring-pct">${roundedPct}%</span>
            <span class="pw-ring-sub">השלמה כוללת</span>
          </div>
        </div>

        <div style="min-width:0;width:100%">
          <div class="inline-meta" style="margin-bottom:8px">
            ${
              isExceptionStatus
                ? `<span class="tag-pill ${statusTone}">${escapeHtml(pw.statusLabel)}</span>`
                : `<span class="pw-status-text">${escapeHtml(pw.statusLabel)}</span>`
            }
            ${
              pw.supportsAgriculturePartial
                ? `<span class="pw-status-text">חקלאות: 4 ח׳ / 100 י׳ (${formatCurrencyILS(pw.estimatedAgricultureGrant)})</span>`
                : ''
            }
          </div>

          <div class="tabular" style="display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 12px;margin-bottom:10px">
            <span style="font-size:0.84rem;font-weight:700;opacity:0.84">מענק מלא צפוי (2026):</span>
            <strong style="font-family:var(--md-font-display);font-size:clamp(1.6rem,3.2vw,2.2rem);font-weight:900;line-height:1">${formatCurrencyILS(pw.estimatedFullGrant)}</strong>
            ${
              pw.unemploymentDeductionILS > 0
                ? `<span style="font-size:0.78rem;font-weight:700;opacity:0.82">(קוזזו ${formatCurrencyILS(pw.unemploymentDeductionILS)} בגין ${pw.unemploymentDays} ימי אבטלה)</span>`
                : ''
            }
          </div>

          <div class="pw-dash-bars tabular" style="margin-top:0">
            <div class="pw-bar-box">
              <div class="pw-bar-head">
                <span>1. ימים מוכרים (${pw.loggedActualFullDays}${pw.fiveToSixBonusDays > 0 ? `+${pw.fiveToSixBonusDays} המרת 5→6` : ''}${pw.priorDays > 0 ? `+${pw.priorDays} קודם` : ''})</span>
                <span><strong>${pw.totalCreditedDays}</strong> / ${pw.targetDays} (${pw.daysProgressPct}%)</span>
              </div>
              <div class="pw-bar-track" role="progressbar" aria-valuenow="${Math.round(pw.daysProgressPct)}" aria-valuemin="0" aria-valuemax="100" aria-label="התקדמות ימים מוכרים">
                <div class="pw-bar-fill" style="width:${pw.daysProgressPct}%"></div>
                ${
                  pw.supportsAgriculturePartial
                    ? `<div class="pw-bar-milestone" style="inset-inline-start:${agriDaysMarkPct}%" title="מענק חלקי בחקלאות: 100 ימים"></div>`
                    : ''
                }
              </div>
            </div>

            <div class="pw-bar-box">
              <div class="pw-bar-head">
                <span>2. חודשים מלאים (תנאי מצטבר)</span>
                <span><strong>${pw.totalFullMonths.toFixed(1)}</strong> / ${pw.targetMonths} ח׳ (${pw.monthsProgressPct}%)</span>
              </div>
              <div class="pw-bar-track" role="progressbar" aria-valuenow="${Math.round(pw.monthsProgressPct)}" aria-valuemin="0" aria-valuemax="100" aria-label="התקדמות חודשים מלאים">
                <div class="pw-bar-fill tone-secondary" style="width:${pw.monthsProgressPct}%"></div>
                ${
                  pw.supportsAgriculturePartial
                    ? `<div class="pw-bar-milestone" style="inset-inline-start:${agriMonthsMarkPct}%" title="מענק חלקי בחקלאות: 4 חודשים"></div>`
                    : ''
                }
              </div>
            </div>
          </div>

          <div class="pw-hero-stats tabular">
            <div class="pw-mini-stat">
              <span>נותרו להשלמה</span>
              <strong>${pw.remainingDaysFull} ימים, ${pw.remainingMonthsFull.toFixed(1)} ח׳</strong>
            </div>
            <div class="pw-mini-stat">
              <span>שווי נצבר עד כה</span>
              <strong class="text-primary">${formatCurrencyILS(pw.accruedValueILS)}</strong>
            </div>
            <div class="pw-mini-stat">
              <span>סיום משוער</span>
              <strong>${pw.projectedCompletionDate ? `<bdi class="ltr-inline">${formatDateDotIL(pw.projectedCompletionDate)}</bdi>` : 'הזן משמרות'}</strong>
            </div>
            <div class="pw-mini-stat">
              <span>מועד גג 24 ח׳${pw.miluimDays > 0 ? ` (+${pw.miluimDays} מיל׳)` : ''}</span>
              <strong>${pw.completionDeadline ? `<bdi class="ltr-inline">${formatDateDotIL(pw.completionDeadline)}</bdi>` : 'הזן שחרור'}</strong>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Smart Context Alerts -->
    ${
      pw.alerts.length > 0
        ? `
      <section class="insights-stack no-print" aria-label="התראות למענק עבודה מועדפת">
        ${pw.alerts
          .slice(0, 3)
          .map(
            (ins) => `
          <div class="insight-banner ${ins.severity}">
            <span class="icon">${ins.severity === 'warning' ? ICONS.warning : ICONS.info}</span>
            <div>
              <strong>${escapeHtml(ins.title)}</strong>
              <span>${escapeHtml(ins.detail)}</span>
            </div>
          </div>`,
          )
          .join('')}
      </section>`
        : ''
    }

    <!-- Configuration & Live 5-Criterion Checklist -->
    <section class="section-grid no-print" aria-label="הגדרות ובדיקת תנאי זכאות">
      <!-- Card A: Core Eligibility Inputs + Collapsible Advanced -->
      <div class="surface-card">
        <div class="card-header">
          <h2>נתוני הזכאות שלך</h2>
          ${
            !(pw.industryEligible && pw.serviceEligible)
              ? `<span class="tag-pill error">נדרשת בדיקה</span>`
              : ''
          }
        </div>

        <div class="field-row-2">
          <div class="field-group">
            <label class="field-label" for="pw-service-type">סטטוס שירות</label>
            <select id="pw-service-type" class="m3-select" data-setting-input="preferredServiceType">
              ${PREFERRED_SERVICE_TYPES.map(
                (t) => `<option value="${t.id}" ${s.preferredServiceType === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`,
              ).join('')}
            </select>
          </div>

          <div class="field-group">
            <label class="field-label" for="pw-discharge-date">תאריך שחרור</label>
            <input id="pw-discharge-date" class="m3-input tabular" type="date" value="${escapeHtml(s.preferredDischargeDate || '')}" data-setting-input="preferredDischargeDate" />
          </div>
        </div>

        <div class="field-row-2">
          <div class="field-group">
            <label class="field-label" for="pw-industry">ענף / אתר עבודה</label>
            <select id="pw-industry" class="m3-select" data-setting-input="preferredIndustry">
              ${PREFERRED_WORK_INDUSTRIES.map(
                (ind) => `<option value="${ind.id}" ${s.preferredIndustry === ind.id ? 'selected' : ''}>${escapeHtml(ind.name)}</option>`,
              ).join('')}
            </select>
          </div>

          <div class="field-group">
            <label class="field-label" for="pw-miluim-days" title="${escapeHtml(miluimTooltip)}">ימי מילואים נוספים</label>
            <input id="pw-miluim-days" class="m3-input tabular" dir="ltr" type="number" min="0" max="1500" step="1" inputmode="numeric" enterkeyhint="done" title="${escapeHtml(miluimTooltip)}" value="${Number(s.preferredMiluimDays || 0)}" data-setting-input="preferredMiluimDays" />
          </div>
        </div>

        <div class="m3-switch-row" title="קבלה, מזכירות, הנה״ח ומוקדנות אינם מוכרים באף ענף">
          <div class="field-label">תפקיד פקידותי / משרדי</div>
          <button type="button" class="m3-switch" role="switch" aria-checked="${s.preferredIsClerical ? 'true' : 'false'}" data-action="toggle-setting" data-key="preferredIsClerical" aria-label="תפקיד פקידותי"></button>
        </div>

        ${
          pw.startedWithinFirstYear === false
            ? `
          <div class="m3-switch-row" style="background:color-mix(in srgb, var(--md-tertiary-container) 45%, transparent)" title="חובה רק בהתחלה מעל שנה מהשחרור — נספרים עד 6 ח׳ שירות חובה, מילואים ועבודה כשכיר">
            <div class="field-label">צברת 12 חודשי עבודה/שירות מתוך 18 לפני ההתחלה</div>
            <button type="button" class="m3-switch" role="switch" aria-checked="${s.preferredYear2UnemploymentEligible ? 'true' : 'false'}" data-action="toggle-setting" data-key="preferredYear2UnemploymentEligible" aria-label="אימות תקופת אכשרה בשנה השנייה"></button>
          </div>`
            : ''
        }

        <details class="m3-accordion" data-accordion-id="pw-advanced" ${advancedOpen ? 'open' : ''}>
          <summary>צבירה קודמת, קיזוז אבטלה והגדרות מתקדמות</summary>
          <div class="m3-accordion-body">
            <div class="field-row-2">
              <div class="field-group">
                <label class="field-label" for="pw-prior-days">ימים מוכרים קודמים</label>
                <input id="pw-prior-days" class="m3-input tabular" dir="ltr" type="number" min="0" max="365" step="1" inputmode="numeric" enterkeyhint="next" value="${Number(s.preferredPriorDays || 0)}" data-setting-input="preferredPriorDays" />
              </div>
              <div class="field-group">
                <label class="field-label" for="pw-prior-months">חודשים מלאים קודמים</label>
                <input id="pw-prior-months" class="m3-input tabular" dir="ltr" type="number" min="0" max="24" step="any" inputmode="decimal" enterkeyhint="next" value="${Number(s.preferredPriorMonths || 0)}" data-setting-input="preferredPriorMonths" />
              </div>
            </div>

            <div class="field-row-2">
              <div class="field-group">
                <label class="field-label" for="pw-prior-start">תאריך התחלה קודם</label>
                <input id="pw-prior-start" class="m3-input tabular" type="date" value="${escapeHtml(s.preferredPriorStartDate || '')}" data-setting-input="preferredPriorStartDate" />
              </div>
              <div class="field-group">
                <label class="field-label" for="pw-unemp-days">ימי אבטלה ב-11 ח׳ לפני התחלה</label>
                <input id="pw-unemp-days" class="m3-input tabular" dir="ltr" type="number" min="0" max="365" step="1" inputmode="numeric" enterkeyhint="done" value="${Number(s.preferredUnemploymentDays || 0)}" data-setting-input="preferredUnemploymentDays" />
              </div>
            </div>

            ${
              s.workweekType !== '6_days'
                ? `<div class="m3-switch-row" title="כלל ביטוח לאומי למקום של 5 ימי עבודה בשבוע">
                    <div class="field-label">המרת שבוע 5 ימים = 6 ימים מוכרים</div>
                    <button type="button" class="m3-switch" role="switch" aria-checked="${s.preferredCount5As6 !== false ? 'true' : 'false'}" data-action="toggle-setting" data-key="preferredCount5As6" aria-label="כלל 5 ימים שווים 6"></button>
                  </div>`
                : ''
            }

            <div class="m3-switch-row" style="margin-bottom:0">
              <div class="field-label">הצג פס מעקב במסך משמרות</div>
              <button type="button" class="m3-switch" role="switch" aria-checked="${s.preferredWorkEnabled !== false ? 'true' : 'false'}" data-action="toggle-setting" data-key="preferredWorkEnabled" aria-label="הצג פס מועדפת במסך משמרות"></button>
            </div>
          </div>
        </details>
      </div>

      <!-- Card B: Live 5 Criteria Checklist + Statutory Deadlines -->
      <div class="surface-card">
        <div class="card-header">
          <h2>5 תנאי הזכאות ולוח מועדים</h2>
          <span class="card-header-meta tabular">${pw.criteria.filter((c) => c.status === 'pass').length} מתוך ${pw.criteria.length} הושלמו</span>
        </div>

        <div class="pw-criteria-list">
          ${pw.criteria
            .map((c) => {
              const isErr = c.status === 'fail' || c.status === 'warning';
              const summaryHtml = isErr
                ? `<span class="tag-pill ${c.status === 'fail' ? 'error' : 'tertiary'} tabular">${escapeHtml(c.summary)}</span>`
                : `<span class="pw-criterion-summary tabular">${escapeHtml(c.summary)}</span>`;
              return `
            <div class="pw-criterion-item">
              <span class="pw-criterion-dot ${c.status}" aria-hidden="true">${criterionDotSymbol[c.status] || '—'}</span>
              <div style="min-width:0">
                <div class="pw-criterion-title">${escapeHtml(c.title)}</div>
                <div class="pw-criterion-detail">${escapeHtml(c.detail)}</div>
              </div>
              ${summaryHtml}
            </div>`;
            })
            .join('')}
        </div>

        <div class="pw-timeline-grid tabular" style="margin-top:14px">
          <div class="pw-timeline-box">
            <span>תום שנה 1 (12 ח׳)</span>
            <strong><bdi class="ltr-inline">${formatDateDotIL(pw.year1Deadline)}</bdi></strong>
            <small>${pw.startedWithinFirstYear === true ? 'פטור מאבטלה' : formatCountdown(pw.daysUntilYear1Deadline)}</small>
          </div>
          <div class="pw-timeline-box">
            <span>יעד השלמה (24 ח׳${pw.miluimDays > 0 ? `+${pw.miluimDays}` : ''})</span>
            <strong><bdi class="ltr-inline">${formatDateDotIL(pw.completionDeadline)}</bdi></strong>
            <small>${formatCountdown(pw.daysUntilCompletionDeadline)}</small>
          </div>
          <div class="pw-timeline-box">
            <span>מועד הגשת תביעה (42 ח׳)</span>
            <strong><bdi class="ltr-inline">${formatDateDotIL(pw.claimDeadline)}</bdi></strong>
            <small>${formatCountdown(pw.daysUntilClaimDeadline)}</small>
          </div>
        </div>
      </div>
    </section>

    <!-- Monthly Form 1520 Table -->
    ${
      pw.monthlyBreakdown.length === 0
        ? `<section class="surface-card no-print" style="margin-bottom:16px" aria-label="אין משמרות מועדפת">
            <div class="insight-banner info" style="margin-bottom:0">
              <span class="icon">${ICONS.info}</span>
              <div style="flex:1">
                <strong>עדיין לא נרשמו משמרות המוכרות למענק עבודה מועדפת</strong>
                <span>הוסף משמרות מלאות כדי לעקוב אחר 150 הימים ו-6 החודשים הנדרשים ולבנות פירוט לטופס בל/1520.</span>
              </div>
              <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" data-action="open-add-shift">הוסף משמרת ראשונה</button>
            </div>
          </section>`
        : `
      <section class="surface-card" style="margin-bottom:16px" aria-label="פירוט חודשי לטופס אישור מעסיק 1520">
        <div class="card-header">
          <h2>פירוט חודשי לאישור מעסיק (טופס בל/1520)</h2>
          <div class="no-print" style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
            <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="export-1520-csv" title="ייצא טבלת בל/1520 לקובץ אקסל">
              <span class="icon">${ICONS.download}</span>
              <span>ייצוא בל/1520 לאקסל</span>
            </button>
            <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" data-action="print-report" title="הדפס דוח בל/1520">
              <span class="icon">${ICONS.print}</span>
              <span>הדפס דוח</span>
            </button>
          </div>
        </div>

        <div class="law-table-wrap">
          <table class="law-table tabular">
            <thead>
              <tr>
                <th>חודש</th>
                <th>ימים מלאים</th>
                <th>בונוס 5→6</th>
                <th>סה"כ מוכרים</th>
                <th>מתחת ל-7ש׳</th>
                <th>שעות נטו</th>
                <th>חלק מחודש</th>
              </tr>
            </thead>
            <tbody>
              ${pw.monthlyBreakdown
                .map(
                  (m) => `
                <tr>
                  <td><strong>${escapeHtml(formatHebrewMonthKey(m.monthKey))}</strong></td>
                  <td>${m.actualFullDays}</td>
                  <td>${m.bonus5To6Days > 0 ? `+${m.bonus5To6Days}` : '0'}</td>
                  <td><strong>${m.creditedDays}</strong></td>
                  <td>${m.partialShortDays > 0 ? `<span class="text-error">${m.partialShortDays}</span>` : '0'}</td>
                  <td>${m.totalNetHours.toFixed(1)} ש׳</td>
                  <td><strong>${m.monthFraction.toFixed(2)}</strong> ח׳</td>
                </tr>`,
                )
                .join('')}
              <tr style="font-weight:800;background:var(--md-surface-container)">
                <td>סה"כ מהיומן</td>
                <td>${pw.loggedActualFullDays}</td>
                <td>${pw.fiveToSixBonusDays > 0 ? `+${pw.fiveToSixBonusDays}` : '0'}</td>
                <td>${pw.loggedCreditedDays}</td>
                <td>${pw.partialShortDaysCount}</td>
                <td>${totalLoggedNetHours.toFixed(1)} ש׳</td>
                <td>${pw.loggedFullMonths.toFixed(2)} ח׳</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>`
    }

    <!-- Collapsible Full Legal Guide -->
    <details class="m3-accordion m3-accordion-card no-print" data-accordion-id="pw-guide" ${guideOpen ? 'open' : ''}>
      <summary>מדריך מלא למענק עבודה מועדפת (2026) — 6 ענפים, כללי אבטחה, חקלאות ומס הכנסה</summary>
      <div class="m3-accordion-body">
        <div class="law-grid">
          <section class="law-card">
            <h3>6 הענפים המוכרים וכללי אבטחה</h3>
            <ul>
              <li><strong>6 הענפים:</strong> אתרי בנייה, מפעלי תעשייה, תחנות דלק, בתי מלון וספינות, אתרי גידול חקלאיים ובתי אריזה, טיפול באנשים עם מוגבלות.</li>
              <li><strong>אבטחה ושמירה:</strong> מוכרות <strong>רק</strong> ב-6 האתרים: בנייה, תעשייה, תחנות דלק, מלונות, אתרי גידול חקלאיים ובתי אריזה (ולא בקניונים, בתי ספר, בתי חולים, בנקים, משרדים או יישובים).</li>
              <li><strong>חברת שמירה:</strong> ודא שטופס <code>בל/1520</code> מציין את האתר הפיזי שבו הוצבת. פקידות פסולה בכל ענף.</li>
            </ul>
          </section>

          <section class="law-card">
            <h3>150 ימים + 6 חודשים, מענק חלקי ומס הכנסה</h3>
            <ul>
              <li><strong>תנאי כפול מצטבר:</strong> חובה להשלים גם <strong>150 ימים</strong> (שבוע 5 ימים מלאים = 6 ימים) וגם <strong>6 חודשים מלאים</strong>. חופשה, מחלה ומילואים לא נספרים.</li>
              <li><strong>סכומי 2026:</strong> מענק מלא <strong>${formatNumberIL(PREFERRED_WORK_2026.FULL_GRANT_ILS, { maxFractionDigits: 0 })} ₪</strong>, חלקי בחקלאות (4 ח׳ / 100 ימים) <strong>${formatNumberIL(PREFERRED_WORK_2026.AGRICULTURE_PARTIAL_GRANT_ILS, { maxFractionDigits: 0 })} ₪</strong>, קיזוז אבטלה (11 ח׳ לפני התחלה): <code>ימים / 138</code>.</li>
              <li><strong>תביעה ומס הכנסה:</strong> טופס <code>בל/1502</code> + <code>1520</code> עד 42 ח׳ מהשחרור. המענק <strong>חייב במס הכנסה</strong> ללא ניכוי במקור — בצע תיאום מס או נצל נקודות זיכוי לחייל משוחרר.</li>
            </ul>
          </section>
        </div>
      </div>
    </details>
  `;
}
