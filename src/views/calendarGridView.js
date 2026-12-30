/**
 * Monthly Calendar Grid View (לוח שנה חודשי — א׳–ש׳) for TomerSalary.
 * Displays shifts, paid leave entries, statutory holidays, daily earnings,
 * and weekly shift totals with direct click-to-add and click-to-edit actions.
 */
import {
  ENTRY_TYPE_MAP,
  HEBREW_DAYS_SHORT,
  HEBREW_MONTHS,
  formatCurrencyILS,
  formatMinutesToHM,
  normalizeSettings,
} from '../lib/israeliLaborLaw.js';
import { getIsraeliHolidayInfo } from '../lib/israeliHolidays.js';
import { ICONS } from '../lib/icons.js';
import { escapeHtml } from '../lib/escape.js';
import { formatNumberIL } from '../lib/money.js';

function formatYMD(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getChipToneClass(shift) {
  const et = shift.entryType || 'work';
  if (et === 'vacation') return 'chip-vacation';
  if (et === 'sick') return 'chip-sick';
  if (et === 'holiday_pay') return 'chip-holiday-pay';
  if (et === 'miluim') return 'chip-miluim';
  if (
    shift.restMinutesCount > 0 ||
    shift.statutoryHolidayMinutesCount > 0 ||
    shift.dayType === 'holiday' ||
    shift.dayType === 'shabbat'
  ) {
    return 'chip-rest';
  }
  if (shift.isNightShift) return 'chip-night';
  return 'chip-work';
}

function formatChipLabel(shift) {
  const et = shift.entryType || 'work';
  if (et === 'work') {
    const startShort = String(shift.startTime || '').slice(0, 5);
    const endShort = String(shift.endTime || '').slice(0, 5);
    const cues = [];
    if (shift.restMinutesCount > 0 || shift.statutoryHolidayMinutesCount > 0 || shift.dayType === 'holiday' || shift.dayType === 'shabbat') {
      cues.push('שבת/חג');
    } else if (shift.isNightShift) {
      cues.push('לילה');
    }
    if (shift.otMinutes > 0) cues.push('ש״נ');
    const cueHtml = cues.length > 0 ? ` <span class="sr-only">(${cues.join(', ')})</span>` : '';
    const badge = cues.length > 0 ? `<span class="cal-chip-cue" aria-hidden="true">${cues[0] === 'שבת/חג' ? '★' : cues[0] === 'לילה' ? '☾' : '+'}</span>` : '';
    return `${badge}<bdi class="ltr-inline">${escapeHtml(startShort)}–${escapeHtml(endShort)}</bdi>${cueHtml}`;
  }
  const meta = ENTRY_TYPE_MAP[et];
  if (et === 'sick' && Number.isFinite(shift.sickPayRate)) {
    return `${escapeHtml(meta?.shortLabel || 'מחלה')} ${Math.round(shift.sickPayRate * 100)}%`;
  }
  return escapeHtml(meta?.shortLabel || et);
}

function formatShiftAriaLabel(shift, ymd) {
  const et = shift.entryType || 'work';
  const payText = et === 'miluim' ? 'מילואים' : formatCurrencyILS(shift.totalPay);
  if (et === 'work') {
    const tags = [];
    if (shift.restMinutesCount > 0 || shift.statutoryHolidayMinutesCount > 0 || shift.dayType === 'holiday' || shift.dayType === 'shabbat') tags.push('שבת/חג');
    if (shift.isNightShift) tags.push('לילה');
    if (shift.otMinutes > 0) tags.push('שעות נוספות');
    const tagStr = tags.length > 0 ? `, ${tags.join(', ')}` : '';
    return `משמרת ${ymd}, ${shift.startTime}–${shift.endTime}, ${formatMinutesToHM(shift.netMinutes)} שעות, ${payText}${tagStr}`;
  }
  const label = ENTRY_TYPE_MAP[et]?.label || et;
  return `${label} ${ymd}, ${formatMinutesToHM(shift.netMinutes)} שעות, ${payText}`;
}

function formatChipCompactLabel(shift) {
  const et = shift.entryType || 'work';
  if (et === 'work') {
    const hrs = Math.round((Number(shift.netMinutes || 0) / 60) * 10) / 10;
    return `${hrs}ש׳`;
  }
  if (et === 'vacation') return 'חופ׳';
  if (et === 'sick') return `מח׳${Number.isFinite(shift.sickPayRate) ? Math.round(shift.sickPayRate * 100) + '%' : ''}`;
  if (et === 'holiday_pay') return 'חג';
  if (et === 'miluim') return 'מיל׳';
  return escapeHtml(ENTRY_TYPE_MAP[et]?.shortLabel || et);
}

function formatCompactShekel(amount) {
  const rounded = Math.round(Number(amount || 0));
  if (rounded >= 10000) return `${(rounded / 1000).toFixed(1)}k₪`;
  return `₪${formatNumberIL(rounded, { maxFractionDigits: 0 })}`;
}

export function renderCalendarGridView({ viewYear, viewMonth, shifts, settings, todayYmd }) {
  const s = normalizeSettings(settings);
  const isSecurity = s.employmentSector === 'security';
  const minWeekly = Number(s.minWeeklyShifts ?? 0);

  const firstDayDow = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
  const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();

  // Group shifts by YYYY-MM-DD
  const byDate = new Map();
  for (const sh of shifts) {
    const key = String(sh.date || '');
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(sh);
  }

  // Build week rows (each row is 7 slots Sun..Sat)
  const totalSlots = Math.ceil((firstDayDow + daysInMonth) / 7) * 7;
  const rows = [];
  for (let i = 0; i < totalSlots; i += 7) {
    const cells = [];
    let weekWorkCount = 0;
    let weekNetMin = 0;
    let weekPay = 0;

    for (let dow = 0; dow < 7; dow++) {
      const dayNum = i + dow - firstDayDow + 1;
      if (dayNum < 1 || dayNum > daysInMonth) {
        cells.push({ empty: true, dow });
        continue;
      }
      const ymd = formatYMD(viewYear, viewMonth, dayNum);
      const dayShifts = byDate.get(ymd) || [];
      const holiday = s.autoDetectHolidays !== false ? getIsraeliHolidayInfo(ymd) : null;
      const dayPay = dayShifts.reduce((acc, sh) => acc + Number(sh.totalPay || 0), 0);

      for (const sh of dayShifts) {
        if ((sh.entryType || 'work') === 'work') weekWorkCount += 1;
        weekNetMin += Number(sh.netMinutes || 0);
        weekPay += Number(sh.totalPay || 0);
      }

      cells.push({
        empty: false,
        dow,
        dayNum,
        ymd,
        dayShifts,
        holiday,
        dayPay,
        isToday: ymd === todayYmd,
        isShabbat: dow === 6,
      });
    }
    rows.push({ cells, weekWorkCount, weekNetMin, weekPay });
  }

  return `
    <div class="cal-card" role="region" aria-label="לוח משמרות חודשי ${HEBREW_MONTHS[viewMonth - 1]} ${viewYear}">
      <div class="cal-weekdays" aria-hidden="true">
        ${HEBREW_DAYS_SHORT.map(
          (lbl, idx) => `<div class="cal-weekday-head ${idx === 6 ? 'is-shabbat' : ''}">יום ${lbl}</div>`,
        ).join('')}
      </div>

      <div class="cal-weeks">
        ${rows
          .map(
            (row, rowIdx) => `
          <div class="cal-week-block">
            <div class="cal-grid">
              ${row.cells
                .map((cell) => {
                  if (cell.empty) {
                    return `<div class="cal-cell is-outside" aria-hidden="true"></div>`;
                  }
                  const classes = [
                    'cal-cell',
                    cell.isToday ? 'is-today' : '',
                    cell.isShabbat ? 'is-shabbat' : '',
                    cell.holiday?.kind === 'holiday' ? 'is-holiday' : '',
                    cell.holiday?.kind === 'holiday_eve' ? 'is-eve' : '',
                    cell.dayShifts.length > 0 ? 'has-shifts' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  const holidayBadge =
                    cell.holiday && (cell.holiday.kind === 'holiday' || cell.holiday.kind === 'holiday_eve')
                      ? `<span class="cal-holiday-tag ${cell.holiday.kind === 'holiday' ? 'statutory' : 'eve'}" title="${escapeHtml(cell.holiday.name)}">${escapeHtml(cell.holiday.name)}</span>`
                      : '';

                  return `
                  <div class="${classes}" data-date="${cell.ymd}">
                    <div class="cal-cell-head">
                      <button
                        type="button"
                        class="cal-day-num tabular"
                        data-action="open-add-shift-date"
                        data-date="${cell.ymd}"
                        title="הוסף משמרת ב-${cell.dayNum}.${viewMonth}"
                        aria-label="הוסף משמרת בתאריך ${cell.ymd}"
                      >${cell.dayNum}</button>
                      <button
                        type="button"
                        class="cal-add-btn"
                        data-action="open-add-shift-date"
                        data-date="${cell.ymd}"
                        title="הוסף משמרת ב-${cell.dayNum}.${viewMonth}"
                        aria-label="הוסף משמרת בתאריך ${cell.ymd}"
                      >
                        <span class="icon">${ICONS.add}</span>
                      </button>
                    </div>
                    ${holidayBadge}
                    <div class="cal-chips">
                      ${cell.dayShifts
                        .map(
                          (sh) => `
                        <button
                          type="button"
                          class="cal-chip ${getChipToneClass(sh)} tabular"
                          data-action="edit-shift"
                          data-id="${escapeHtml(sh.id)}"
                          aria-label="${escapeHtml(formatShiftAriaLabel(sh, cell.ymd))}"
                          title="${escapeHtml(sh.note || formatCurrencyILS(sh.totalPay))}"
                        >
                          <span class="cal-chip-label cal-chip-label-full">${formatChipLabel(sh)}</span>
                          <span class="cal-chip-label cal-chip-label-compact">${formatChipCompactLabel(sh)}</span>
                          <span class="cal-chip-hrs">${formatMinutesToHM(sh.netMinutes)}</span>
                        </button>`,
                        )
                        .join('')}
                    </div>
                    ${
                      cell.dayPay > 0
                        ? `<div class="cal-cell-pay tabular">
                             <span class="cal-cell-pay-full">${formatCurrencyILS(cell.dayPay)}</span>
                             <span class="cal-cell-pay-compact"><bdi class="ltr-inline">${formatCompactShekel(cell.dayPay)}</bdi></span>
                           </div>`
                        : ''
                    }
                  </div>`;
                })
                .join('')}
            </div>
            ${
              row.weekNetMin > 0 || row.weekPay > 0
                ? `<div class="cal-week-summary tabular">
                    <span>שבוע ${rowIdx + 1}: <strong>${formatMinutesToHM(row.weekNetMin)} ש׳</strong></span>
                    ${
                      isSecurity && minWeekly > 0
                        ? `<span class="${row.weekWorkCount >= minWeekly ? 'text-primary' : ''}">${row.weekWorkCount}/${minWeekly} משמ׳</span>`
                        : `<span>${row.weekWorkCount} משמ׳</span>`
                    }
                    <strong>${formatCurrencyILS(row.weekPay)}</strong>
                  </div>`
                : ''
            }
          </div>`,
          )
          .join('')}
      </div>

      <div class="cal-legend" aria-label="מקרא צבעי לוח השנה">
        <span class="cal-legend-item"><span class="cal-dot chip-work"></span>משמרת רגילה</span>
        <span class="cal-legend-item"><span class="cal-dot chip-night"></span>לילה</span>
        <span class="cal-legend-item"><span class="cal-dot chip-rest"></span>שבת / חג</span>
        <span class="cal-legend-item"><span class="cal-dot chip-vacation"></span>חופשה</span>
        <span class="cal-legend-item"><span class="cal-dot chip-sick"></span>מחלה</span>
        <span class="cal-legend-item"><span class="cal-dot chip-holiday-pay"></span>דמי חג</span>
        <span class="cal-legend-item"><span class="cal-dot chip-miluim"></span>מילואים</span>
      </div>
    </div>
  `;
}
