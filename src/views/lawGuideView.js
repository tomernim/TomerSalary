/**
 * Lazy-loaded Israeli Labor Law, Security Sector & 9 Statutory Holidays Guide View.
 * Organized into 3 focused sub-tabs to eliminate long vertical scrolling.
 */
import {
  HEBREW_DAYS_FULL,
  SECURITY_ROLES,
  formatCurrencyILS,
  formatShortHebDate,
  getEffectiveHourlyRate,
  getMinimumWageForSettings,
  getSecurityMinimumWage,
  normalizeSettings,
} from '../lib/israeliLaborLaw.js';
import { getStatutoryHolidaysForYear } from '../lib/israeliHolidays.js';
import { getCityById, getEffectiveShabbatTimesForDate } from '../lib/israeliZmanim.js';
import { ICONS } from '../lib/icons.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderLawGuideView({ settings, holidayGuideYear, lawSubTab, refYmd }) {
  const s = normalizeSettings(settings);
  const isSecurity = s.employmentSector === 'security';
  const activeTab = lawSubTab || (isSecurity ? 'security' : 'general');
  const rate = getEffectiveHourlyRate(s);
  const activeMinWage = getMinimumWageForSettings(s, refYmd);

  let tabBodyHtml = '';

  if (activeTab === 'security') {
    const securityMinWageRows = SECURITY_ROLES.map((role) => {
      const w2026 = getSecurityMinimumWage(role.id, '2026-12-01');
      const w2027Jan = getSecurityMinimumWage(role.id, '2027-01-01');
      const w2027Apr = getSecurityMinimumWage(role.id, '2027-04-01');
      const isActive = isSecurity && (s.securityRole || 'guard') === role.id;
      return `
        <tr class="${isActive ? 'is-active-role' : ''}">
          <td>
            ${escapeHtml(role.name)}
            ${isActive ? ' <span class="tag-pill primary" style="margin-right:6px">הדרגה שלך</span>' : ''}
          </td>
          <td class="tabular"><strong>${w2026.hourly.toFixed(2)} ₪</strong> <span style="opacity:0.7">(${w2026.monthly.toLocaleString('he-IL')} ₪)</span></td>
          <td class="tabular"><strong>${w2027Jan.hourly.toFixed(2)} ₪</strong> <span style="opacity:0.7">(${w2027Jan.monthly.toLocaleString('he-IL')} ₪)</span></td>
          <td class="tabular">${escapeHtml(role.supplementLabel2027)} <span style="opacity:0.7">(${w2027Apr.hourly.toFixed(2)} ₪+)</span></td>
        </tr>
      `;
    }).join('');

    tabBodyHtml = `
      <section class="surface-card" style="margin-bottom:16px" aria-label="זכויות ענף השמירה והאבטחה 2026-2027">
        <div class="card-header">
          <div>
            <h2>שכר מינימום מדורג בענף השמירה והאבטחה (2026–2027)</h2>
            <div class="card-subtitle">צווי ההרחבה 2014 + 2022, חוזר ועדת המעקב מרץ 2026 ופעימות ינואר/אפריל 2027</div>
          </div>
          <span class="tag-pill primary">צו הרחבה 2014 + 2022</span>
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
            <li><strong>פנסיה על יסוד + הבראה:</strong> <strong>7% עובד</strong> · <strong>7.5% מעסיק</strong> · <strong>8.33% פיצויים</strong>.</li>
            <li><strong>פנסיה על נוספות, שבת וחג:</strong> <strong>7% עובד</strong> · <strong>7.5% מעסיק</strong> · <strong>6% פיצויים</strong>.</li>
            <li><strong>נסיעות:</strong> <strong>5% עובד</strong> + <strong>5% מעסיק</strong> לפנסיה.</li>
            <li><strong>קרן השתלמות חובה:</strong> <strong>2.5% עובד</strong> + <strong>7.5% מעסיק</strong> — בצו 2022 על מינימום (35.40 ₪) + הבראה, ובהסכם העבודה (סעיף 24) <strong>תנאי מיטיב על שכר היסוד בפועל + הבראה</strong> (רטרואקטיבית בתום חודשיים).</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>דמי הבראה חודשיים, שי לחג וחופשה</h3>
          <ul>
            <li><strong>הבראה חודשית:</strong> <strong>511.60 ₪/יום</strong> (1/12 יחסי מדי חודש): שנים 1–3: 7 ימים · 4–10: 9 · 11–15: 10 · 16–19: 11 · 20–24: 12 · 25+: 13.</li>
            <li><strong>שי לחג במזומן בלבד:</strong> <strong>300 ₪</strong> בראש השנה ו-<strong>300 ₪</strong> בפסח בתלוש — אסור להחליף בתווים.</li>
            <li><strong>חופשה שנתית מוגדלת:</strong> שנים 1–4: 12 ימים · שנה 5: 13 · שנה 6: 18 · שנים 7–8: 19 · שנה 9+: 23.</li>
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
    const baseYears = [2026, 2027, 2028];
    const holidayYearChoices = baseYears.includes(holidayGuideYear)
      ? baseYears
      : [holidayGuideYear - 1, holidayGuideYear, holidayGuideYear + 1];
    const isAutoTimes = s.shabbatTimeMode !== 'manual';
    const activeCity = getCityById(s.city);

    tabBodyHtml = `
      <section class="surface-card" aria-label="לוח 9 ימי החג הממלכתיים">
        <div class="card-header">
          <div>
            <h2>לוח 9 ימי החג המזכים ב-150%+ לשנת ${holidayGuideYear}</h2>
            <div class="card-subtitle">מזוהה אוטומטית לפי הלוח העברי ${
              isAutoTimes
                ? `וזמני כניסה/יציאה ב<strong>${escapeHtml(activeCity.name)}</strong>`
                : `(שעות ידניות: ${escapeHtml(s.shabbatStart)}–${escapeHtml(s.shabbatEnd)})`
            }</div>
          </div>
          <div class="holiday-year-controls">
            <div class="m3-btn-group" role="group" aria-label="בחירת שנת לוח חגים">
              <button type="button" class="m3-btn-group-item" data-action="step-holiday-year" data-delta="-1" title="שנה קודמת" aria-label="שנה קודמת">
                <span class="icon">${ICONS.chevronRight}</span>
              </button>
              ${holidayYearChoices
                .map(
                  (y) =>
                    `<button type="button" class="m3-btn-group-item tabular ${y === holidayGuideYear ? 'active' : ''}" data-action="set-holiday-year" data-year="${y}" id="btn-holiday-year-${y}">${y}</button>`,
                )
                .join('')}
              <button type="button" class="m3-btn-group-item" data-action="step-holiday-year" data-delta="1" title="שנה הבאה" aria-label="שנה הבאה">
                <span class="icon">${ICONS.chevronLeft}</span>
              </button>
            </div>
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
                metaLine = `ערב חג (${HEBREW_DAYS_FULL[h.eveDayOfWeek]} <bdi class="ltr-inline">${formatShortHebDate(h.eveDate)}</bdi>): כניסה <bdi class="ltr-inline">${eveTimes.entryTime}</bdi> · ${exitPart}`;
              } else {
                metaLine = `המשך רציף מיום א׳ · צאת חג <bdi class="ltr-inline">${holTimes.exitTime}</bdi>`;
              }
              return `
            <div class="holiday-year-item">
              <strong>${escapeHtml(h.name)}</strong>
              <span>יום ${HEBREW_DAYS_FULL[h.dayOfWeek]} · <bdi class="ltr-inline">${formatShortHebDate(h.date)}.${holidayGuideYear}</bdi></span>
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
    tabBodyHtml = `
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
          <h3>מדרגות מס הכנסה וביטוח לאומי (2026–2027)</h3>
          <ul>
            <li><strong>מס הכנסה (מוקפא ל-2027):</strong> 10% עד 7,010 ₪ · 14% עד 10,060 ₪ · <strong>20% עד 19,000 ₪</strong> · <strong>31% עד 25,100 ₪</strong> · 35% עד 46,690 ₪ · 47% עד 60,130 ₪ · 50% מעל.</li>
            <li><strong>נקודת זיכוי:</strong> <strong>242 ₪/חודש</strong> (2.25 לגבר · 2.75 לאישה · +2 חייל משוחרר).</li>
            <li><strong>ביטוח לאומי ובריאות:</strong> 4.27% עד <strong>7,703 ₪</strong>, ו-12.17% מעל עד תקרת <strong>51,910 ₪</strong>.</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>מנוחה שבועית, חגים וגמול מצטבר</h3>
          <ul>
            <li><strong>מנוחה/חג:</strong> 150% בסיס · 2 שעות נוספות ראשונות = <strong>175%</strong> · מהשעה ה-3 = <strong>200%</strong>.</li>
            <li><strong>עובד שעתי כללי בחג:</strong> שיבוץ כפוי (לאחר 3 ח׳ ותק) מזכה ב-150% + 100% דמי חג = <strong>250%</strong>.</li>
            <li><strong>היתר כללי במשק:</strong> עד 12 ש׳ ביום, עד 16 ש"נ בשבוע ועד 58 ש׳ בשבוע הכולל לילה.</li>
          </ul>
        </article>

        <article class="law-card">
          <h3>שכר מינימום, הבראה, פנסיה והפסקות</h3>
          <ul>
            <li><strong>מינימום כללי (04/2026):</strong> <strong>6,443.85 ₪</strong>/חודש · <strong>35.40 ₪</strong>/שעה (עדכון הבא: 04/2027).</li>
            <li><strong>הבראה (פרטי, 08/2026):</strong> <strong>451.50 ₪/יום</strong> · <strong>נסיעות:</strong> עד <strong>22.60 ₪/יום</strong>.</li>
            <li><strong>פנסיה כללית וקה"ש:</strong> 6% עובד (זיכוי 35% סעיף 45א עד 9,700 ₪) · 6.5% מעסיק · 6% פיצויים · תקרת קה"ש פטורה <strong>15,712 ₪</strong>.</li>
            <li><strong>הפסקות:</strong> עבודת כפיים מעל 6 ש׳ (45 דק׳); שאינה כפיים — מעל 9 ש׳ (5 ימים) או 8 ש׳ (6 ימים).</li>
          </ul>
        </article>
      </div>
    `;
  }

  return `
    <div class="law-rates-banner">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
        <h2 style="margin:0">התעריפים שלך (<span class="nowrap">${rate.toFixed(2)} ₪/ש׳</span> · מינימום <span class="nowrap">${activeMinWage.hourly.toFixed(2)} ₪</span>)</h2>
        <div class="m3-btn-group m3-btn-group-grid-3" role="tablist" aria-label="נושאי מדריך חוקי העבודה">
          <button type="button" role="tab" id="law-tab-security" aria-controls="law-tabpanel" aria-selected="${activeTab === 'security'}" class="m3-btn-group-item ${activeTab === 'security' ? 'active' : ''}" data-action="set-law-subtab" data-subtab="security">ענף האבטחה</button>
          <button type="button" role="tab" id="law-tab-holidays" aria-controls="law-tabpanel" aria-selected="${activeTab === 'holidays'}" class="m3-btn-group-item ${activeTab === 'holidays' ? 'active' : ''}" data-action="set-law-subtab" data-subtab="holidays">לוח 9 החגים</button>
          <button type="button" role="tab" id="law-tab-general" aria-controls="law-tabpanel" aria-selected="${activeTab === 'general'}" class="m3-btn-group-item ${activeTab === 'general' ? 'active' : ''}" data-action="set-law-subtab" data-subtab="general">חוק כללי ומסים</button>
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
