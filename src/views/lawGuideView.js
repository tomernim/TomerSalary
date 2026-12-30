/**
 * Lazy-loaded Israeli Labor Law, Security Sector, 9 Statutory Holidays Guide
 * & Per-Tax-Year Constants + Retroactive Delta Tool View.
 */
import {
  HEBREW_DAYS_FULL,
  HEBREW_MONTHS,
  SECURITY_ROLES,
  calculatePayroll,
  formatCurrencyILS,
  formatShortHebDate,
  getEffectiveHourlyRate,
  getMinimumWageForSettings,
  getSecurityMinimumWage,
  normalizeSettings,
  summarizePayrollSubset,
} from '../lib/israeliLaborLaw.js';
import { getStatutoryHolidaysForYear } from '../lib/israeliHolidays.js';
import { getCityById, getEffectiveShabbatTimesForDate } from '../lib/israeliZmanim.js';
import { compareMonthWithConstants } from '../lib/israeliNetSalary.js';
import { formatAgorot, formatNumberIL, toAgorot } from '../lib/money.js';
import { escapeHtml, safeHttpsUrl } from '../lib/escape.js';
import {
  ANNUAL_CONSTANTS_CHECKLIST,
  SUPPORTED_TAX_YEARS,
  TAX_CONSTANTS_BY_YEAR,
  getConstantsForMonth,
  getConstantsForYear,
} from '../lib/taxConstants.js';
import { ICONS } from '../lib/icons.js';

function formatMonthKeyLabel(monthKey) {
  const m = String(monthKey || '').match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!m) return monthKey;
  return `${HEBREW_MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

function formatSignedDeltaAgorot(agorot) {
  return formatAgorot(agorot, { signed: true });
}

function renderConstantsSubTab({
  settings,
  shifts = [],
  deltaMonthKey = '',
  deltaYearA = 2025,
  deltaYearB = 2026,
  deltaManualGross = '20000',
  refYmd,
}) {
  const s = normalizeSettings(settings);
  const yearRows = SUPPORTED_TAX_YEARS.map((yr) => {
    const c = TAX_CONSTANTS_BY_YEAR[yr];
    const b20 = c.brackets.find((b) => Math.abs(b.rate - 0.2) < 0.001);
    const b31 = c.brackets.find((b) => Math.abs(b.rate - 0.31) < 0.001);
    const taxUrl = safeHttpsUrl(c.sourceUrl);
    const btlUrl = safeHttpsUrl(c.btlSourceUrl);
    return `
      <tr class="${c.provisional ? 'is-active-role' : ''}">
        <td>
          <strong>${yr}</strong>
          <div>
            ${
              c.provisional
                ? `<span class="tag-pill warning">משוער (ערכי 2026)</span>`
                : `<span class="audit-status-ok">מאומת</span>`
            }
          </div>
          ${c.note ? `<div class="payslip-deduction-meta">${escapeHtml(c.note)}</div>` : ''}
        </td>
        <td class="tabular">
          <div>20% עד <strong>${formatNumberIL(b20.upTo, { maxFractionDigits: 0 })} ₪</strong></div>
          <div>31% עד <strong>${formatNumberIL(b31.upTo, { maxFractionDigits: 0 })} ₪</strong></div>
          <div class="payslip-deduction-meta">נק׳ זיכוי: ${formatAgorot(c.creditPointMonthlyAgorot)}</div>
        </td>
        <td class="tabular">
          <div>מופחת עד <strong>${formatNumberIL(c.niReducedCeiling, { maxFractionDigits: 0 })} ₪</strong></div>
          <div>תקרה <strong>${formatNumberIL(c.niCeiling, { maxFractionDigits: 0 })} ₪</strong></div>
          <div class="payslip-deduction-meta">ב״ל ${(c.niRates.reduced * 100).toFixed(2)}%/${(c.niRates.full * 100).toFixed(0)}% · בריאות ${(c.healthRates.reduced * 100).toFixed(2)}%/${(c.healthRates.full * 100).toFixed(2)}%</div>
        </td>
        <td class="tabular">
          <div>מינימום ${formatAgorot(c.minWage.monthlyAgorot)} (${c.minWage.hourly.toFixed(2)} ₪/ש׳)</div>
          <div class="payslip-deduction-meta">הבראה ${formatAgorot(c.havraaPrivateDailyAgorot)}/יום${c.provisionalFields.length ? ' · חלקי משוער' : ''}</div>
        </td>
        <td class="tabular">
          <div>${escapeHtml(c.verifiedOn)}</div>
          <div class="constants-source-links">
            ${taxUrl ? `<a href="${taxUrl}" target="_blank" rel="noopener noreferrer">רשות המסים</a>` : ''}
            ${btlUrl ? `<a href="${btlUrl}" target="_blank" rel="noopener noreferrer">ביטוח לאומי</a>` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');

  // Saved months from shifts + current view month
  const savedMonthKeys = Array.from(
    new Set(
      (Array.isArray(shifts) ? shifts : [])
        .filter((sh) => sh && !sh.deletedAt && typeof sh.date === 'string' && /^\d{4}-\d{2}/.test(sh.date))
        .map((sh) => sh.date.slice(0, 7)),
    ),
  ).sort((a, b) => b.localeCompare(a));

  const validYearA = SUPPORTED_TAX_YEARS.includes(Number(deltaYearA)) ? Number(deltaYearA) : 2025;
  const validYearB = SUPPORTED_TAX_YEARS.includes(Number(deltaYearB)) ? Number(deltaYearB) : 2026;
  const defaultMonthChoice = deltaMonthKey || (savedMonthKeys.length > 0 ? savedMonthKeys[0] : 'custom');
  const activeMonthChoice =
    defaultMonthChoice === 'custom' || savedMonthKeys.includes(defaultMonthChoice)
      ? defaultMonthChoice
      : 'custom';

  let monthInput;
  let monthInputLabel;
  let isCustomGross = activeMonthChoice === 'custom';

  if (!isCustomGross) {
    const monthRefYmd = `${activeMonthChoice}-01`;
    const payrollAll = calculatePayroll(
      shifts.filter((sh) => sh && !sh.deletedAt),
      s,
      { referenceYmd: monthRefYmd },
    );
    const monthShifts = payrollAll.shifts.filter((sh) => String(sh.date || '').startsWith(`${activeMonthChoice}-`));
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
    if (monthShifts.length > 0 && summary.totals.grandTotalPayAgorot > 0) {
      monthInput = {
        grossTotalAgorot: summary.totals.grandTotalPayAgorot,
        workPayAgorot: summary.totals.workPayAgorot + summary.totals.globalOvertimePayAgorot,
        regularBasePayAgorot: summary.totals.regularBasePayAgorot,
        weekdayRegularPayAgorot: summary.totals.regularBasePayAgorot,
        otAndRestPayAgorot: summary.totals.otAndRestPayAgorot,
        travelPayAgorot: summary.totals.travelPayAgorot,
        havraaPayAgorot: summary.totals.havraaPayAgorot,
        totalRegularMinutes: summary.totals.totalRegularMinutes,
        settings: s,
      };
      monthInputLabel = `${formatMonthKeyLabel(activeMonthChoice)} · ברוטו ${formatAgorot(summary.totals.grandTotalPayAgorot)} (${monthShifts.length} משמרות)`;
    } else {
      isCustomGross = true;
    }
  }

  if (isCustomGross) {
    const parsedGross = Number(deltaManualGross);
    const safeGrossAgorot = Number.isFinite(parsedGross) && parsedGross >= 0 ? toAgorot(parsedGross) : toAgorot(20000);
    monthInput = {
      grossTotalAgorot: safeGrossAgorot,
      workPayAgorot: safeGrossAgorot,
      regularBasePayAgorot: safeGrossAgorot,
      travelPayAgorot: 0,
      havraaPayAgorot: 0,
      settings: s,
    };
    monthInputLabel = `סכום ידני · ברוטו ${formatAgorot(safeGrossAgorot)}`;
  }

  const cA = getConstantsForYear(validYearA);
  const cB = getConstantsForYear(validYearB);
  const deltaResult = compareMonthWithConstants(monthInput, cA, cB);
  const hasProvisionalInComparison = Boolean(cA.provisional || cB.provisional);
  const c2027 = getConstantsForYear(2027);

  const deltaRowsHtml = deltaResult.lines
    .map((line) => {
      const isHighlight = line.key === 'netSalary' || line.key === 'incomeTax' || line.key === 'totalDeductions';
      let deltaClass = '';
      if (line.deltaAgorot !== 0) {
        if (line.key === 'netSalary') {
          deltaClass = line.deltaAgorot > 0 ? 'audit-diff-pos' : 'audit-diff-neg';
        } else if (line.key === 'incomeTax' || line.key === 'btlTotal' || line.key === 'totalDeductions') {
          deltaClass = line.deltaAgorot < 0 ? 'audit-diff-pos' : 'audit-diff-neg';
        }
      }
      return `
        <tr class="${isHighlight ? 'audit-row-bold' : ''}">
          <td>${escapeHtml(line.label)}</td>
          <td>${formatAgorot(line.oldAgorot)}</td>
          <td>${formatAgorot(line.newAgorot)}</td>
          <td class="${deltaClass}"><strong><bdi class="ltr-inline">${formatSignedDeltaAgorot(line.deltaAgorot)}</bdi></strong></td>
        </tr>
      `;
    })
    .join('');

  return `
    <section class="surface-card" style="margin-bottom:16px" aria-label="קבועי שכר לפי שנת מס">
      <div class="card-header">
        <h2>קבועי שכר לפי שנת מס</h2>
        <span class="card-header-meta tabular">אומתו ל־2026-12-30</span>
      </div>

      ${
        c2027.provisional && c2027.provisionalWarning
          ? `<div class="insight-banner warning" style="margin-bottom:14px">
               <span class="icon">${ICONS.warning}</span>
               <div>
                 <strong>${escapeHtml(c2027.provisionalWarning)}</strong>
                 <span>${escapeHtml(c2027.note)}</span>
               </div>
             </div>`
          : ''
      }

      <div class="law-table-wrap">
        <table class="law-table">
          <thead>
            <tr>
              <th>שנת מס</th>
              <th>מדרגות מס ונק׳ זיכוי</th>
              <th>ביטוח לאומי ובריאות</th>
              <th>שכר מינימום והבראה</th>
              <th>אימות ומקורות</th>
            </tr>
          </thead>
          <tbody>${yearRows}</tbody>
        </table>
      </div>
    </section>

    <section class="surface-card" style="margin-bottom:16px" aria-label="השוואת שנות מס וחישוב הפרשים רטרואקטיבי">
      <div class="card-header">
        <h2>השוואת שנות מס וחישוב הפרשים רטרואקטיבי</h2>
        <span class="card-header-meta tabular">${escapeHtml(monthInputLabel)}</span>
      </div>

      <div class="delta-controls-grid">
        <div class="field-group">
          <label class="field-label" for="delta-month-select">חודש להשוואה</label>
          <select id="delta-month-select" class="m3-select" data-delta-control="month">
            ${savedMonthKeys
              .map(
                (mk) =>
                  `<option value="${escapeHtml(mk)}" ${activeMonthChoice === mk ? 'selected' : ''}>${escapeHtml(formatMonthKeyLabel(mk))} (שמור)</option>`,
              )
              .join('')}
            <option value="custom" ${isCustomGross ? 'selected' : ''}>סכום ברוטו ידני</option>
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="delta-year-a">שנת בסיס</label>
          <select id="delta-year-a" class="m3-select tabular" data-delta-control="yearA">
            ${SUPPORTED_TAX_YEARS.map(
              (yr) => `<option value="${yr}" ${validYearA === yr ? 'selected' : ''}>${yr}${TAX_CONSTANTS_BY_YEAR[yr].provisional ? ' (משוער)' : ''}</option>`,
            ).join('')}
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="delta-year-b">שנת השוואה</label>
          <select id="delta-year-b" class="m3-select tabular" data-delta-control="yearB">
            ${SUPPORTED_TAX_YEARS.map(
              (yr) => `<option value="${yr}" ${validYearB === yr ? 'selected' : ''}>${yr}${TAX_CONSTANTS_BY_YEAR[yr].provisional ? ' (משוער)' : ''}</option>`,
            ).join('')}
          </select>
        </div>
      </div>

      ${
        isCustomGross
          ? `<div class="field-group" style="max-width:260px;margin-bottom:14px">
               <label class="field-label" for="delta-manual-gross">שכר ברוטו חודשי להשוואה (₪)</label>
               <input id="delta-manual-gross" type="number" step="any" min="0" inputmode="decimal" enterkeyhint="done" class="m3-input tabular" dir="ltr" value="${escapeHtml(deltaManualGross)}" data-delta-control="manualGross" />
             </div>`
          : ''
      }
      ${
        savedMonthKeys.length === 0
          ? `<div class="insight-banner info no-print" style="margin-bottom:12px">
               <span class="icon">${ICONS.info}</span>
               <div style="flex:1">
                 <strong>מצב סכום ידני פעיל</strong>
                 <span>לא נמצאו משמרות שמורות עדיין. הוסף משמרות כדי להשוות חודש אמיתי מהיומן.</span>
               </div>
               <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="open-add-shift">הוסף משמרת</button>
             </div>`
          : ''
      }

      ${
        hasProvisionalInComparison
          ? `<div class="insight-banner warning" style="margin-bottom:12px">
               <span class="icon">${ICONS.warning}</span>
               <div>
                 <strong>${escapeHtml(c2027.provisionalWarning)}</strong>
                 <span>ההשוואה כוללת שנה שטרם אומתה במלואה מול פרסומים רשמיים.</span>
               </div>
             </div>`
          : ''
      }

      <div class="audit-summary-strip tabular">
        <span>הפרש נטו (${validYearA} → ${validYearB}): <strong class="${deltaResult.netDeltaAgorot >= 0 ? 'text-primary' : 'text-error'}"><bdi class="ltr-inline">${formatSignedDeltaAgorot(deltaResult.netDeltaAgorot)}</bdi></strong></span>
        <span>מס הכנסה: <strong class="${deltaResult.incomeTaxDeltaAgorot <= 0 ? 'text-primary' : 'text-error'}"><bdi class="ltr-inline">${formatSignedDeltaAgorot(deltaResult.incomeTaxDeltaAgorot)}</bdi></strong></span>
        <span>ב״ל ובריאות: <strong><bdi class="ltr-inline">${formatSignedDeltaAgorot(deltaResult.btlDeltaAgorot)}</bdi></strong></span>
      </div>

      <div class="law-table-wrap">
        <table class="law-table audit-table tabular">
          <thead>
            <tr>
              <th>סעיף</th>
              <th>שנת ${validYearA}</th>
              <th>שנת ${validYearB}</th>
              <th>הפרש (${validYearB} − ${validYearA})</th>
            </tr>
          </thead>
          <tbody>${deltaRowsHtml}</tbody>
        </table>
      </div>
    </section>

    <section class="surface-card" aria-label="צ׳קליסט עדכון שנתי של קבועי שכר">
      <div class="card-header">
        <h2>צ׳קליסט עדכון שנתי של קבועי שכר</h2>
      </div>
      <div class="bucket-list">
        ${ANNUAL_CONSTANTS_CHECKLIST.map((item) => {
          const safeUrl = safeHttpsUrl(item.url);
          return `
            <div class="payslip-deduction-row">
              <div>
                <div style="font-weight:700">${escapeHtml(item.title)} <span class="card-header-meta" style="margin-inline-start:6px">${escapeHtml(item.period)}</span></div>
                <div class="payslip-deduction-meta">${escapeHtml(item.detail)}</div>
              </div>
              ${safeUrl ? `<a class="m3-btn m3-btn-outlined m3-btn-sm" href="${safeUrl}" target="_blank" rel="noopener noreferrer">מקור רשמי</a>` : `<span class="card-header-meta">npm test</span>`}
            </div>
          `;
        }).join('')}
      </div>
    </section>
  `;
}

export function renderLawGuideView({
  settings,
  holidayGuideYear,
  lawSubTab,
  refYmd,
  shifts = [],
  deltaMonthKey = '',
  deltaYearA = 2025,
  deltaYearB = 2026,
  deltaManualGross = '20000',
}) {
  const s = normalizeSettings(settings);
  const isSecurity = s.employmentSector === 'security';
  const activeTab = lawSubTab || (isSecurity ? 'security' : 'general');
  const rate = getEffectiveHourlyRate(s);
  const activeMinWage = getMinimumWageForSettings(s, refYmd);
  const activeConstants = getConstantsForMonth(refYmd);

  let tabBodyHtml = '';

  if (activeTab === 'constants') {
    tabBodyHtml = renderConstantsSubTab({
      settings: s,
      shifts,
      deltaMonthKey,
      deltaYearA,
      deltaYearB,
      deltaManualGross,
      refYmd,
    });
  } else if (activeTab === 'security') {
    const securityMinWageRows = SECURITY_ROLES.map((role) => {
      const w2026 = getSecurityMinimumWage(role.id, '2026-12-01');
      const w2027Jan = getSecurityMinimumWage(role.id, '2027-01-01');
      const w2027Apr = getSecurityMinimumWage(role.id, '2027-04-01');
      const isActive = isSecurity && (s.securityRole || 'guard') === role.id;
      return `
        <tr class="${isActive ? 'is-active-role' : ''}">
          <td>
            ${escapeHtml(role.name)}${isActive ? ' (הדרגה שלך)' : ''}
          </td>
          <td class="tabular"><strong>${w2026.hourly.toFixed(2)} ₪</strong> <span style="opacity:0.7">(${formatNumberIL(w2026.monthly, { maxFractionDigits: 0 })} ₪)</span></td>
          <td class="tabular"><strong>${w2027Jan.hourly.toFixed(2)} ₪</strong> <span style="opacity:0.7">(${formatNumberIL(w2027Jan.monthly, { maxFractionDigits: 0 })} ₪)</span></td>
          <td class="tabular">${escapeHtml(role.supplementLabel2027)} <span style="opacity:0.7">(${w2027Apr.hourly.toFixed(2)} ₪+)</span></td>
        </tr>
      `;
    }).join('');

    tabBodyHtml = `
      <section class="surface-card" style="margin-bottom:16px" aria-label="זכויות ענף השמירה והאבטחה 2026-2027">
        <div class="card-header">
          <h2>שכר מינימום מדורג בענף השמירה והאבטחה (2026–2027)</h2>
        </div>

        <div class="law-table-wrap">
          <table class="law-table">
            <thead>
              <tr>
                <th>דרגת הכשרה / תפקיד</th>
                <th>01.04.2026 – 31.12.2026</th>
                <th>החל מ-01.01.2027</th>
                <th>פעימת 01.04.2027</th>
              </tr>
            </thead>
            <tbody>${securityMinWageRows}</tbody>
          </table>
        </div>
      </section>

      <div class="law-grid">
        <article class="law-card">
          <h3>חלון שבת 36 שעות והיתר שעות נוספות</h3>
          <ul>
            <li><strong>שבת אבטחה קבועה (צו 2022):</strong> <strong>שישי 16:00 עד ראשון 04:00</strong> (36 שעות ב-150%/175%/200%, ללא תלות בשקיעה; חריג: מאבטחי טיולים).</li>
            <li><strong>היתר שעות נוספות שגרתי:</strong> עד <strong>4 ש"נ ביום רגיל</strong>, <strong>5 ש"נ בערב מנוחה</strong>, <strong>37 ש"נ בשבוע</strong> ו-<strong>74 ש"נ ב-4 שבועות</strong>.</li>
            <li><strong>היתרי חירום:</strong> עד 14 שעות ביום בהסכמת העובד רק כשקיים היתר חירום תקף.</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>פנסיה מוגדלת וקרן השתלמות חובה</h3>
          <ul>
            <li><strong>פנסיה על יסוד + הבראה:</strong> <strong>7% עובד</strong>, <strong>7.5% מעסיק</strong>, <strong>8.33% פיצויים</strong>.</li>
            <li><strong>פנסיה על נוספות, שבת וחג:</strong> <strong>7% עובד</strong>, <strong>7.5% מעסיק</strong>, <strong>6% פיצויים</strong>.</li>
            <li><strong>נסיעות:</strong> <strong>5% עובד</strong> + <strong>5% מעסיק</strong> לפנסיה.</li>
            <li><strong>קרן השתלמות חובה:</strong> <strong>2.5% עובד</strong> + <strong>7.5% מעסיק</strong> — בצו 2022 על מינימום (35.40 ₪) + הבראה, ובהסכם העבודה (סעיף 24) <strong>תנאי מיטיב על שכר היסוד בפועל + הבראה</strong> (רטרואקטיבית בתום חודשיים).</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>דמי הבראה חודשיים, שי לחג וחופשה</h3>
          <ul>
            <li><strong>הבראה חודשית:</strong> <strong>511.60 ₪/יום</strong> (1/12 יחסי מדי חודש): שנים 1–3: 7 ימים, 4–10: 9, 11–15: 10, 16–19: 11, 20–24: 12, 25+: 13.</li>
            <li><strong>שי לחג במזומן בלבד:</strong> <strong>300 ₪</strong> בראש השנה ו-<strong>300 ₪</strong> בפסח בתלוש — אסור להחליף בתווים.</li>
            <li><strong>חופשה שנתית מוגדלת:</strong> שנים 1–4: 12 ימים, שנה 5: 13, שנה 6: 18, שנים 7–8: 19, שנה 9+: 23.</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>הפסקות בעמדה, חגים, מטווחים ואיסור ניכויים</h3>
          <ul>
            <li><strong>הפסקה בעמדה:</strong> אסור לנכות הפסקה אם המאבטח נדרש להישאר באתר/בעמדה — תשלום מלא (100%).</li>
            <li><strong>עבודה בחג באבטחה:</strong> <strong>150%</strong> (+175%/200% נוספות) + יום מנוחה חלופי ללא תשלום.</li>
            <li><strong>מטווחים ורענונים:</strong> זמן עבודה מלא בשכר + נסיעות, עלות ההכשרה על המעסיק בלבד.</li>
            <li><strong>איסור ניכויים:</strong> אסור לגבות פיקדון או לנכות שכר על מדים, נשק, קשר או הכשרה.</li>
          </ul>
        </article>
      </div>
    `;
  } else if (activeTab === 'holidays') {
    const yearHolidays = getStatutoryHolidaysForYear(holidayGuideYear);
    const isAutoTimes = s.shabbatTimeMode !== 'manual';
    const activeCity = getCityById(s.city);
    const timesContext = isAutoTimes
      ? activeCity.name
      : `${s.shabbatStart}–${s.shabbatEnd}`;

    tabBodyHtml = `
      <section class="surface-card" aria-label="לוח 9 ימי החג הממלכתיים">
        <div class="card-header">
          <div class="inline-meta">
            <h2>9 ימי החג הממלכתיים (${holidayGuideYear})</h2>
            <span class="card-header-meta">${escapeHtml(timesContext)}</span>
          </div>
          <div class="month-nav" role="group" aria-label="בחירת שנת לוח חגים">
            <button type="button" class="icon-btn" data-action="step-holiday-year" data-delta="-1" title="שנה קודמת" aria-label="שנה קודמת">
              <span class="icon">${ICONS.chevronRight}</span>
            </button>
            <span class="month-nav-label tabular">${holidayGuideYear}</span>
            <button type="button" class="icon-btn" data-action="step-holiday-year" data-delta="1" title="שנה הבאה" aria-label="שנה הבאה">
              <span class="icon">${ICONS.chevronLeft}</span>
            </button>
          </div>
        </div>

        <div class="holiday-year-grid tabular">
          ${yearHolidays
            .map((h) => {
              const holTimes = getEffectiveShabbatTimesForDate(h.date, s);
              const eveTimes = h.eveDate ? getEffectiveShabbatTimesForDate(h.eveDate, s) : null;
              const isRosh1 = h.id === 'rosh_hashanah_1';
              let metaLine;
              if (h.eveDate && eveTimes) {
                const exitPart = isRosh1
                  ? 'ממשיך ליום ב׳'
                  : `צאת חג <bdi class="ltr-inline">${holTimes.exitTime}</bdi>`;
                metaLine = `ערב חג (${HEBREW_DAYS_FULL[h.eveDayOfWeek]} <bdi class="ltr-inline">${formatShortHebDate(h.eveDate)}</bdi>): כניסה <bdi class="ltr-inline">${eveTimes.entryTime}</bdi>, ${exitPart}`;
              } else {
                metaLine = `המשך רציף מיום א׳, צאת חג <bdi class="ltr-inline">${holTimes.exitTime}</bdi>`;
              }
              return `
            <div class="holiday-year-item">
              <strong>${escapeHtml(h.name)}</strong>
              <span class="inline-meta"><span>יום ${HEBREW_DAYS_FULL[h.dayOfWeek]}</span><span><bdi class="ltr-inline">${formatShortHebDate(h.date)}.${holidayGuideYear}</bdi></span></span>
              <span class="holiday-eve-meta">${metaLine}</span>
            </div>`;
            })
            .join('')}
        </div>

        <div class="holiday-callout non-statutory" style="margin-top:14px;margin-bottom:0">
          <span class="icon">${ICONS.info}</span>
          <span>חול המועד, חנוכה, פורים, ל"ג בעומר, ט"ו בשבט ותשעה באב <strong>אינם</strong> ימי שבתון בחוק ומחושבים ב-100%.</span>
        </div>
      </section>
    `;
  } else {
    const bSummary = activeConstants.brackets
      .map((b) =>
        b.upTo === Infinity
          ? `${Math.round(b.rate * 100)}% מעל`
          : `${Math.round(b.rate * 100)}% עד ${formatNumberIL(b.upTo, { maxFractionDigits: 0 })} ₪`,
      )
      .join(', ');
    const reducedTotalPct = ((activeConstants.niRates.reduced + activeConstants.healthRates.reduced) * 100).toFixed(2);
    const fullTotalPct = ((activeConstants.niRates.full + activeConstants.healthRates.full) * 100).toFixed(2);

    tabBodyHtml = `
      ${
        activeConstants.provisional && activeConstants.provisionalWarning
          ? `<div class="insight-banner warning" style="margin-bottom:14px">
               <span class="icon">${ICONS.warning}</span>
               <div>
                 <strong>${escapeHtml(activeConstants.provisionalWarning)}</strong>
                 <span>${escapeHtml(activeConstants.note)}</span>
               </div>
             </div>`
          : ''
      }
      <div class="law-grid">
        <article class="law-card">
          <h3>תקן יום ושבוע עבודה (חוק כללי)</h3>
          <ul>
            <li><strong>5 ימים פרטי (42 ש׳):</strong> תקן משמרת <strong>9 ש׳/יום</strong> (נוספות מהשעה ה-10 + שבועיות מעל 42 ש׳, פסיקת גאנם והסכם האבטחה) או 4 ימים בני 8.6 ש׳ + יום מקוצר 7.6 ש׳ = 182 ש׳ חודשיות.</li>
            <li><strong>5 ימים ציבורי (40 ש׳):</strong> 5 ימים בני 8 ש׳ = 173.33 ש׳ חודשיות.</li>
            <li><strong>שישי / ערב חג (סעיף 2):</strong> עד <strong>7 שעות</strong>; ב<strong>ערב יום כיפור</strong> (ב-5 ימים) — <strong>6 שעות</strong> בלבד.</li>
            <li><strong>משמרת לילה (סעיף 22):</strong> שעתיים+ בין 22:00–06:00 ← תקן <strong>7 ש׳</strong>; הגבלת רצף שבוע אחד מתוך שבועיים.</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>מדרגות מס הכנסה וביטוח לאומי (שנת מס ${activeConstants.year}${activeConstants.provisional ? ' · משוער' : ''})</h3>
          <ul>
            <li><strong>מס הכנסה:</strong> ${escapeHtml(bSummary)}.</li>
            <li><strong>נקודת זיכוי:</strong> <strong>${formatNumberIL(activeConstants.creditPointMonthly)} ₪/חודש</strong> (2.25 לגבר, 2.75 לאישה, +2 חייל משוחרר).</li>
            <li><strong>ביטוח לאומי ובריאות:</strong> ${reducedTotalPct}% עד <strong>${formatNumberIL(activeConstants.niReducedCeiling, { maxFractionDigits: 0 })} ₪</strong>, ו-${fullTotalPct}% מעל עד תקרת <strong>${formatNumberIL(activeConstants.niCeiling, { maxFractionDigits: 0 })} ₪</strong>.</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>מנוחה שבועית, חגים וגמול מצטבר</h3>
          <ul>
            <li><strong>מנוחה/חג:</strong> 150% בסיס, 2 שעות נוספות ראשונות <strong>175%</strong>, מהשעה ה-3 <strong>200%</strong>.</li>
            <li><strong>עובד שעתי כללי בחג:</strong> שיבוץ כפוי (לאחר 3 ח׳ ותק) מזכה ב-150% + 100% דמי חג = <strong>250%</strong>.</li>
            <li><strong>היתר כללי במשק:</strong> עד 12 ש׳ ביום, עד 16 ש"נ בשבוע ועד 58 ש׳ בשבוע הכולל לילה.</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>שכר מינימום, הבראה, פנסיה והפסקות</h3>
          <ul>
            <li><strong>מינימום כללי (${escapeHtml(activeConstants.minWage.effectiveFrom)}):</strong> <strong>${formatNumberIL(activeConstants.minWage.monthly)} ₪</strong> לחודש, <strong>${activeConstants.minWage.hourly.toFixed(2)} ₪</strong> לשעה.</li>
            <li><strong>הבראה ונסיעות (פרטי):</strong> הבראה <strong>${activeConstants.havraaPrivateDaily.toFixed(2)} ₪/יום</strong>, נסיעות עד <strong>${activeConstants.travelDailyCap.toFixed(2)} ₪/יום</strong>.</li>
            <li><strong>פנסיה כללית וקה"ש:</strong> 6% עובד (זיכוי 35% סעיף 45א עד ${formatNumberIL(activeConstants.pensionCredit.cap, { maxFractionDigits: 0 })} ₪), 6.5% מעסיק, 6% פיצויים, תקרת קה"ש פטורה <strong>${formatNumberIL(activeConstants.khExemptCap, { maxFractionDigits: 0 })} ₪</strong>.</li>
            <li><strong>הפסקות:</strong> עבודת כפיים מעל 6 ש׳ (45 דק׳); שאינה כפיים — מעל 9 ש׳ (5 ימים) או 8 ש׳ (6 ימים).</li>
          </ul>
        </article>
      </div>
    `;
  }

  return `
    <div class="law-rates-banner">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px">
        <div class="inline-meta tabular">
          <h2 style="margin:0">התעריפים שלך</h2>
          <span class="nowrap">${rate.toFixed(2)} ₪/ש׳</span>
          <span class="nowrap" style="opacity:0.8">מינימום ${activeMinWage.hourly.toFixed(2)} ₪</span>
        </div>
        <div class="m3-btn-group m3-btn-group-grid-4" role="tablist" aria-label="נושאי מדריך חוקי העבודה">
          <button type="button" role="tab" id="law-tab-security" aria-controls="law-tabpanel" aria-selected="${activeTab === 'security'}" class="m3-btn-group-item ${activeTab === 'security' ? 'active' : ''}" data-action="set-law-subtab" data-subtab="security">ענף האבטחה</button>
          <button type="button" role="tab" id="law-tab-holidays" aria-controls="law-tabpanel" aria-selected="${activeTab === 'holidays'}" class="m3-btn-group-item ${activeTab === 'holidays' ? 'active' : ''}" data-action="set-law-subtab" data-subtab="holidays">לוח 9 החגים</button>
          <button type="button" role="tab" id="law-tab-general" aria-controls="law-tabpanel" aria-selected="${activeTab === 'general'}" class="m3-btn-group-item ${activeTab === 'general' ? 'active' : ''}" data-action="set-law-subtab" data-subtab="general">חוק כללי ומסים</button>
          <button type="button" role="tab" id="law-tab-constants" aria-controls="law-tabpanel" aria-selected="${activeTab === 'constants'}" class="m3-btn-group-item ${activeTab === 'constants' ? 'active' : ''}" data-action="set-law-subtab" data-subtab="constants">קבועי מס</button>
        </div>
      </div>
      <div class="law-rate-pills tabular">
        <div class="law-rate-pill"><span>100% רגילה</span><strong>${formatCurrencyILS(rate)}</strong></div>
        <div class="law-rate-pill"><span>125% נוספות</span><strong>${formatCurrencyILS(rate * 1.25)}</strong></div>
        <div class="law-rate-pill"><span>150% נוספות/חג</span><strong>${formatCurrencyILS(rate * 1.5)}</strong></div>
        <div class="law-rate-pill"><span>175% שבת נוס׳</span><strong>${formatCurrencyILS(rate * 1.75)}</strong></div>
        <div class="law-rate-pill"><span>200% שבת נוס׳</span><strong>${formatCurrencyILS(rate * 2.0)}</strong></div>
      </div>
    </div>

    <div id="law-tabpanel" role="tabpanel" aria-labelledby="law-tab-${activeTab}">
      ${tabBodyHtml}
    </div>
  `;
}
