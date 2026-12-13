/**
 * Generates realistic Israeli workweek sample shifts for the requested month (YYYY-MM),
 * showcasing standard days, shortened day (Thu), overtime, night shift, and Friday-into-Shabbat.
 */
export function createSampleShiftsForMonth(year, month) {
  const ym = `${year}-${String(month).padStart(2, '0')}`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  // Find the first Sunday in the month to build a realistic Israeli workweek
  let firstSunday = 1;
  for (let d = 1; d <= 7; d++) {
    if (new Date(Date.UTC(year, month - 1, d)).getUTCDay() === 0) {
      firstSunday = d;
      break;
    }
  }

  const fmt = (day) => `${ym}-${String(Math.min(day, daysInMonth)).padStart(2, '0')}`;

  const shifts = [
    {
      id: `sample-${ym}-1`,
      date: fmt(firstSunday),
      startTime: '08:00',
      endTime: '17:06',
      breakMinutes: 30,
      breakPaid: false,
      dayType: 'regular',
      note: 'יום ראשון מלא (8.6 שעות נטו)',
    },
    {
      id: `sample-${ym}-2`,
      date: fmt(firstSunday + 1),
      startTime: '08:00',
      endTime: '20:06',
      breakMinutes: 30,
      breakPaid: false,
      dayType: 'regular',
      note: 'יום עמוס עם 3 שעות נוספות (125% ו-150%)',
    },
    {
      id: `sample-${ym}-3`,
      date: fmt(firstSunday + 2),
      startTime: '08:30',
      endTime: '17:36',
      breakMinutes: 30,
      breakPaid: false,
      dayType: 'regular',
      note: 'משמרת בוקר רגילה',
    },
    {
      id: `sample-${ym}-4`,
      date: fmt(firstSunday + 3),
      startTime: '21:30',
      endTime: '06:30',
      breakMinutes: 30,
      breakPaid: false,
      dayType: 'regular',
      note: 'משמרת לילה (תקן 7 שעות + 1.5 ש׳ נוספות)',
    },
    {
      id: `sample-${ym}-5`,
      date: fmt(firstSunday + 4),
      startTime: '08:30',
      endTime: '17:36',
      breakMinutes: 30,
      breakPaid: false,
      dayType: 'regular',
      note: 'יום חמישי — יום מקוצר (7.6 ש׳ + שעה נוספת)',
    },
    {
      id: `sample-${ym}-6`,
      date: fmt(firstSunday + 5),
      startTime: '13:00',
      endTime: '20:00',
      breakMinutes: 0,
      breakPaid: true,
      dayType: 'regular',
      note: 'משמרת שישי שנכנסת לשבת (לפי שעת הכניסה בעירך)',
    },
  ];

  // Add a second week if room in month
  if (firstSunday + 9 <= daysInMonth) {
    shifts.push(
      {
        id: `sample-${ym}-7`,
        date: fmt(firstSunday + 7),
        startTime: '08:00',
        endTime: '17:06',
        breakMinutes: 30,
        breakPaid: false,
        dayType: 'regular',
        note: 'משמרת בוקר',
      },
      {
        id: `sample-${ym}-8`,
        date: fmt(firstSunday + 8),
        startTime: '08:00',
        endTime: '18:36',
        breakMinutes: 30,
        breakPaid: false,
        dayType: 'regular',
        note: 'יום עבודה + 1.5 ש׳ נוספות',
      },
      {
        id: `sample-${ym}-9`,
        date: fmt(firstSunday + 13),
        startTime: '09:00',
        endTime: '17:00',
        breakMinutes: 0,
        breakPaid: true,
        dayType: 'shabbat',
        note: 'כוננות שבת (150%)',
      },
    );
  }

  return shifts;
}
