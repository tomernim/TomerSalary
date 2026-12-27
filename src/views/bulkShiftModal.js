/**
 * Smart Shift Templates & Multi-Day Bulk Shift Creation Modal (הזנה מהירה למספר ימים).
 * Supports built-in sector presets + user-saved customTemplates, multi-date mini calendar,
 * paid leave entries (vacation / sick / holiday_pay / miluim), and live batch preview.
 */
import {
  ENTRY_TYPES,
  ENTRY_TYPE_MAP,
  HEBREW_DAYS_SHORT,
  HEBREW_MONTHS,
  formatCurrencyILS,
  getDefaultLeaveDayHours,
  getEffectiveHourlyRate,
  normalizeSettings,
  parseTimeHM,
} from '../lib/israeliLaborLaw.js';
import { getIsraeliHolidayInfo } from '../lib/israeliHolidays.js';
import { ICONS } from '../lib/icons.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatYMD(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getBuiltInShiftTemplates(settings) {
  const s = normalizeSettings(settings);
  if (s.employmentSector === 'security') {
    return [
      { id: 'builtin-sec-morning', name: 'בוקר 9ש׳', startTime: '07:00', endTime: '16:00', breakMinutes: 0, breakPaid: true, dayType: 'regular', entryType: 'work' },
      { id: 'builtin-sec-noon', name: 'צהריים 9ש׳', startTime: '15:00', endTime: '00:00', breakMinutes: 0, breakPaid: true, dayType: 'regular', entryType: 'work' },
      { id: 'builtin-sec-night', name: 'לילה 9ש׳', startTime: '22:00', endTime: '07:00', breakMinutes: 0, breakPaid: true, dayType: 'regular', entryType: 'work' },
      { id: 'builtin-sec-8h', name: 'משמרת 8ש׳', startTime: '07:00', endTime: '15:00', breakMinutes: 0, breakPaid: true, dayType: 'regular', entryType: 'work' },
      { id: 'builtin-sec-12h', name: '12 שעות', startTime: '07:00', endTime: '19:00', breakMinutes: 0, breakPaid: true, dayType: 'regular', entryType: 'work' },
    ];
  }
  return [
    { id: 'builtin-gen-morning', name: 'בוקר 8.6ש׳', startTime: '08:00', endTime: '17:06', breakMinutes: 30, breakPaid: false, dayType: 'regular', entryType: 'work' },
    { id: 'builtin-gen-evening', name: 'ערב 8ש׳', startTime: '14:00', endTime: '22:30', breakMinutes: 30, breakPaid: false, dayType: 'regular', entryType: 'work' },
    { id: 'builtin-gen-night', name: 'לילה 8ש׳', startTime: '22:00', endTime: '06:30', breakMinutes: 30, breakPaid: false, dayType: 'regular', entryType: 'work' },
    { id: 'builtin-gen-friday', name: 'שישי 7ש׳', startTime: '08:00', endTime: '15:00', breakMinutes: 0, breakPaid: true, dayType: 'regular', entryType: 'work' },
  ];
}

function estimateSingleDayHours(bulk, settings) {
  const et = bulk.entryType || 'work';
  if (et === 'miluim') return 0;
  if (et !== 'work') {
    const ph = Number(bulk.paidHours);
    return Number.isFinite(ph) && ph > 0 ? Math.min(24, ph) : getDefaultLeaveDayHours(settings);
  }
  const sMin = parseTimeHM(bulk.startTime);
  let eMin = parseTimeHM(bulk.endTime);
  if (eMin <= sMin) eMin += 1440;
  const grossMin = eMin - sMin;
  const breakMin = bulk.breakPaid ? 0 : Math.min(grossMin, Math.max(0, Number(bulk.breakMinutes || 0)));
  return Math.max(0, (grossMin - breakMin) / 60);
}

export function renderBulkShiftModal({ bulk, settings, existingShifts, customTemplates: providedTemplates = [] }) {
  const s = normalizeSettings(settings);
  const year = bulk.year;
  const month = bulk.month;
  const firstDayDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const selectedSet = new Set(bulk.selectedDates || []);

  const existingDateSet = new Set(
    (existingShifts || [])
      .filter((sh) => String(sh.date || '').startsWith(`${year}-${String(month).padStart(2, '0')}-`))
      .map((sh) => sh.date),
  );

  const builtInTemplates = getBuiltInShiftTemplates(s);
  const customTemplates = Array.isArray(providedTemplates) ? providedTemplates : [];

  const entryType = bulk.entryType || 'work';
  const isWork = entryType === 'work';
  const isMiluim = entryType === 'miluim';

  const effRate =
    bulk.useCustomRate && Number(bulk.customHourlyRate) > 0
      ? Number(bulk.customHourlyRate)
      : getEffectiveHourlyRate(s);
  const hoursPerDay = estimateSingleDayHours(bulk, s);
  const selectedCount = selectedSet.size;
  const totalEstHours = hoursPerDay * selectedCount;
  const estGross = isMiluim ? 0 : totalEstHours * effRate;

  const shuttleMode =
    bulk.usedCompanyShuttle === true ? 'true' : bulk.usedCompanyShuttle === false ? 'false' : 'default';

  const slots = [];
  for (let i = 0; i < firstDayDow; i++) slots.push({ empty: true });
  for (let d = 1; d <= daysInMonth; d++) {
    const ymd = formatYMD(year, month, d);
    const dow = (firstDayDow + d - 1) % 7;
    const holiday = s.autoDetectHolidays !== false ? getIsraeliHolidayInfo(ymd) : null;
    slots.push({
      empty: false,
      day: d,
      ymd,
      dow,
      selected: selectedSet.has(ymd),
      hasExisting: existingDateSet.has(ymd),
      isHoliday: holiday?.kind === 'holiday',
      holidayName: holiday?.kind === 'holiday' ? holiday.name : '',
    });
  }

  return `
    <div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal-sheet modal-sheet-wide" role="dialog" aria-modal="true" aria-labelledby="bulk-modal-title">
        <div class="modal-header">
          <div>
            <h2 id="bulk-modal-title">הזנה מהירה למספר ימים</h2>
            <div class="card-subtitle">בחר תבנית או סוג יום, סמן ימים בלוח ושמור את כולם בלחיצה אחת</div>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="סגור">
            <span class="icon">${ICONS.close}</span>
          </button>
        </div>

        <form id="bulk-shift-form">
          ${bulk.error ? `<div class="error-box" role="alert">${escapeHtml(bulk.error)}</div>` : ''}

          <!-- Entry Type Selector -->
          <div class="field-group">
            <span class="field-label">סוג רישום</span>
            <div class="m3-btn-group m3-btn-group-grid-5" role="group" aria-label="סוג רישום להזנה מרובה">
              ${Object.values(ENTRY_TYPES)
                .map(
                  (et) => `
                <button
                  type="button"
                  class="m3-btn-group-item ${entryType === et.id ? 'active' : ''}"
                  data-action="bulk-entry-type"
                  data-val="${et.id}"
                >${escapeHtml(et.shortLabel)}</button>`,
                )
                .join('')}
            </div>
          </div>

          ${
            isWork
              ? `
          <!-- Built-in + Custom Saved Templates -->
          <div class="field-group">
            <span class="field-label">תבניות משמרת (קבועות + אישיות)</span>
            <div class="chip-row">
              ${builtInTemplates
                .map(
                  (tpl) => `
                <button
                  type="button"
                  class="m3-chip"
                  data-action="bulk-apply-template"
                  data-start="${tpl.startTime}"
                  data-end="${tpl.endTime}"
                  data-break="${tpl.breakMinutes}"
                  data-break-paid="${tpl.breakPaid ? 'true' : 'false'}"
                >${escapeHtml(tpl.name)} <bdi class="ltr-inline">${tpl.startTime}–${tpl.endTime}</bdi></button>`,
                )
                .join('')}
              ${customTemplates
                .map(
                  (tpl) => `
                <span class="template-chip-wrap">
                  <button
                    type="button"
                    class="m3-chip active"
                    data-action="bulk-apply-custom-template"
                    data-id="${escapeHtml(tpl.id)}"
                  >
                    <span class="icon" style="width:14px;height:14px">${ICONS.bookmark}</span>
                    <span>${escapeHtml(tpl.name)}</span>
                    <bdi class="ltr-inline">${escapeHtml(tpl.startTime)}–${escapeHtml(tpl.endTime)}</bdi>
                  </button>
                  <button
                    type="button"
                    class="template-chip-del"
                    data-action="delete-custom-template"
                    data-id="${escapeHtml(tpl.id)}"
                    title="מחק תבנית אישית"
                    aria-label="מחק תבנית ${escapeHtml(tpl.name)}"
                  >×</button>
                </span>`,
                )
                .join('')}
            </div>
          </div>

          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="bulk-start">שעת התחלה</label>
              <input id="bulk-start" class="m3-input tabular" type="time" required value="${escapeHtml(bulk.startTime)}" data-bulk-field="startTime" />
            </div>
            <div class="field-group">
              <label class="field-label" for="bulk-end">שעת סיום</label>
              <input id="bulk-end" class="m3-input tabular" type="time" required value="${escapeHtml(bulk.endTime)}" data-bulk-field="endTime" />
            </div>
          </div>

          <div class="field-row-2">
            <div class="field-group">
              <label class="field-label" for="bulk-break">הפסקה (דקות)</label>
              <input id="bulk-break" class="m3-input tabular" type="number" min="0" max="240" step="1" inputmode="numeric" value="${Number(bulk.breakMinutes || 0)}" data-bulk-field="breakMinutes" />
            </div>
            <div class="field-group">
              <label class="field-label">סוג הפסקה</label>
              <div class="m3-btn-group">
                <button type="button" class="m3-btn-group-item ${!bulk.breakPaid ? 'active' : ''}" data-action="bulk-break-paid" data-val="false">לא בתשלום</button>
                <button type="button" class="m3-btn-group-item ${bulk.breakPaid ? 'active' : ''}" data-action="bulk-break-paid" data-val="true">בתשלום</button>
              </div>
            </div>
          </div>

          <div class="field-group">
            <label class="field-label">הגעה למשמרות (דמי נסיעות)</label>
            <div class="m3-btn-group m3-btn-group-grid-3" role="group" aria-label="אופן הגעה למשמרות">
              <button type="button" class="m3-btn-group-item ${shuttleMode === 'default' ? 'active' : ''}" data-action="bulk-shuttle" data-val="default">ברירת מחדל (${s.useCompanyShuttle ? 'הסעה' : 'נסיעות'})</button>
              <button type="button" class="m3-btn-group-item ${shuttleMode === 'true' ? 'active' : ''}" data-action="bulk-shuttle" data-val="true">הסעת חברה (0 ₪)</button>
              <button type="button" class="m3-btn-group-item ${shuttleMode === 'false' ? 'active' : ''}" data-action="bulk-shuttle" data-val="false">הגעה עצמאית</button>
            </div>
          </div>
          `
              : `
          <div class="insight-banner info" style="margin-bottom:12px">
            <span class="icon">${ICONS.info}</span>
            <div>
              <strong>${escapeHtml(ENTRY_TYPE_MAP[entryType]?.label || entryType)}</strong>
              <span>${
                entryType === 'sick'
                  ? 'דמי מחלה לפי חוק: יום 1 (0%), ימים 2–3 (50%), יום 4 ואילך ברצף (100%). ימים עוקבים מחושבים אוטומטית!'
                  : entryType === 'miluim'
                    ? 'תגמול מילואים משולם דרך ביטוח לאומי. ימי המילואים יאריכו אוטומטית את חלון ה-24 חודשים למענק עבודה מועדפת!'
                    : entryType === 'holiday_pay'
                      ? 'דמי חג בתשלום (100%) ללא עבודה בפועל. לעובד שעתי נדרש ותק 3 חודשים ועבודה בסמוך לחג.'
                      : 'יום חופשה שנתית בתשלום (100% שכר רגיל, ללא דמי נסיעות) — נספר גם במעקב יתרת החופשה השנתית.'
              }</span>
            </div>
          </div>
          ${
            !isMiluim
              ? `<div class="field-group">
                  <label class="field-label" for="bulk-paid-hours">שעות משולמות ליום (תקן יום עבודה)</label>
                  <input id="bulk-paid-hours" class="m3-input tabular" type="number" min="0.5" max="24" step="any" inputmode="decimal" value="${escapeHtml(bulk.paidHours ?? getDefaultLeaveDayHours(s))}" data-bulk-field="paidHours" />
                  <span class="field-hint">ברירת מחדל לפי מתכונת שבוע העבודה שלך: ${getDefaultLeaveDayHours(s)} שעות ליום.</span>
                </div>`
              : ''
          }
          `
          }

          <div class="field-group">
            <label class="field-label" for="bulk-note">הערה משותפת (אופציונלי)</label>
            <input id="bulk-note" class="m3-input" type="text" maxlength="1000" placeholder="למשל: משמרת שער ראשי / חופשה שנתית / צו מילואים..." value="${escapeHtml(bulk.note || '')}" data-bulk-field="note" />
          </div>

          <!-- Multi-Date Picker Mini Calendar -->
          <div class="field-group">
            <div class="bulk-cal-header">
              <div class="bulk-cal-nav">
                <button type="button" class="icon-btn" data-action="bulk-prev-month" aria-label="חודש קודם">
                  <span class="icon">${ICONS.chevronRight}</span>
                </button>
                <strong class="tabular">${HEBREW_MONTHS[month - 1]} ${year}</strong>
                <button type="button" class="icon-btn" data-action="bulk-next-month" aria-label="חודש הבא">
                  <span class="icon">${ICONS.chevronLeft}</span>
                </button>
              </div>
              <div class="chip-row">
                <button type="button" class="m3-chip" data-action="bulk-select-weekdays">כל א׳–ה׳ החודש</button>
                <button type="button" class="m3-chip" data-action="bulk-select-week">שבוע נוכחי</button>
                ${selectedCount > 0 ? `<button type="button" class="m3-chip" data-action="bulk-clear-dates">נקה (${selectedCount})</button>` : ''}
              </div>
            </div>

            <div class="bulk-cal-weekdays" aria-hidden="true">
              ${HEBREW_DAYS_SHORT.map((d) => `<span>${d}</span>`).join('')}
            </div>

            <div class="bulk-cal-grid tabular">
              ${slots
                .map((slot) => {
                  if (slot.empty) return `<span class="bulk-cal-empty"></span>`;
                  return `
                  <button
                    type="button"
                    class="bulk-cal-day ${slot.selected ? 'selected' : ''} ${slot.dow === 6 ? 'is-shabbat' : ''} ${slot.isHoliday ? 'is-holiday' : ''}"
                    data-action="bulk-toggle-date"
                    data-date="${slot.ymd}"
                    aria-pressed="${slot.selected ? 'true' : 'false'}"
                    title="${escapeHtml(slot.holidayName || slot.ymd)}${slot.hasExisting ? ' (קיימת משמרת ביום זה)' : ''}"
                  >
                    <span>${slot.day}</span>
                    ${slot.hasExisting ? `<span class="bulk-existing-dot" aria-hidden="true"></span>` : ''}
                  </button>`;
                })
                .join('')}
            </div>
            <span class="field-hint">נקודה קטנה מסמנת יום שכבר קיימת בו משמרת (ניתן להוסיף גם משמרת מפוצלת).</span>
          </div>

          ${
            isWork
              ? `
          <div class="bulk-save-template-row">
            <input
              id="bulk-template-name"
              class="m3-input"
              type="text"
              maxlength="40"
              placeholder="שם לתבנית אישית (למשל: בוקר שער צפוני)"
              value="${escapeHtml(bulk.templateName || '')}"
              data-bulk-field="templateName"
            />
            <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" data-action="bulk-save-template">
              <span class="icon">${ICONS.bookmark}</span>
              <span>שמור כתבנית</span>
            </button>
          </div>`
              : ''
          }

          <!-- Live Batch Summary -->
          <div class="modal-preview-box tabular">
            <div class="modal-preview-top">
              <div>
                <div style="font-size:0.8rem;font-weight:700;opacity:0.82">סיכום הזנה מרובה</div>
                <div style="font-size:0.88rem;font-weight:600">
                  ${
                    selectedCount === 0
                      ? 'סמן תאריך אחד או יותר בלוח למעלה'
                      : isMiluim
                        ? `${selectedCount} ימי מילואים נבחרו (+${selectedCount} ימים הארכת חלון מועדפת)`
                        : `${selectedCount} ימים נבחרו · כ-${totalEstHours.toFixed(1)} שעות`
                  }
                </div>
              </div>
              <div class="modal-preview-pay">${isMiluim ? `${selectedCount} ימ׳` : `~${formatCurrencyILS(estGross)}`}</div>
            </div>
          </div>

          <div class="modal-actions modal-actions-sticky">
            <button type="button" class="m3-btn m3-btn-outlined" data-action="close-modal">ביטול</button>
            <button type="submit" class="m3-btn m3-btn-filled" id="btn-save-bulk" ${selectedCount === 0 || bulk.saving ? 'disabled' : ''}>
              <span class="icon">${ICONS.check}</span>
              <span>${bulk.saving ? 'שומר...' : `שמור ${selectedCount > 0 ? selectedCount : ''} רישומים`}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
}
