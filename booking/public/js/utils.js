/* utils.js — pure helpers: no DOM, no state, no side effects. */

/**
 * @returns {string} today's date in the venue's time zone, 'YYYY-MM-DD'
 */
export function todayInRome() {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/**
 * @returns {{date: string, minutes: number}} the current civil date and time in the venue's time zone (minutes from midnight)
 */
export function nowInRome() {
    const formatted = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    const [date, time] = formatted.split(' ');
    return { date, minutes: minutesFromTime(time) };
}

/**
 * @param {string} date - 'YYYY-MM-DD'
 * @param {number} days - may be negative
 * @returns {string} 'YYYY-MM-DD'
 */
export function addDays(date, days) {
    const [year, month, day] = date.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * @param {string} from - 'YYYY-MM-DD'
 * @param {string} to - 'YYYY-MM-DD'
 * @returns {number} nights between the two dates, negative when reversed
 */
export function nightsBetween(from, to) {
    const [fromYear, fromMonth, fromDay] = from.split('-').map(Number);
    const [toYear, toMonth, toDay] = to.split('-').map(Number);
    const millisPerDay = 24 * 60 * 60 * 1000;
    return Math.round((Date.UTC(toYear, toMonth - 1, toDay) - Date.UTC(fromYear, fromMonth - 1, fromDay)) / millisPerDay);
}

/**
 * @param {string} time - 'HH:MM'
 * @returns {number} minutes from midnight
 */
export function minutesFromTime(time) {
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
}

/**
 * @param {number} minutes - minutes from midnight
 * @returns {string} 'HH:MM'
 */
export function timeFromMinutes(minutes) {
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * Seating times of a service window: from the opening time, every `stepMinutes`,
 * strictly before the closing time (the server applies the same rule).
 * @param {{open: string, close: string}} window - 'HH:MM' bounds
 * @param {number} stepMinutes
 * @returns {string[]} 'HH:MM' options
 */
export function seatingTimes(window, stepMinutes) {
    const times = [];
    for (let minutes = minutesFromTime(window.open); minutes < minutesFromTime(window.close); minutes += stepMinutes) {
        times.push(timeFromMinutes(minutes));
    }
    return times;
}

/**
 * @param {string} date - 'YYYY-MM-DD'
 * @param {string} lang - 'it' | 'en'
 * @returns {string} long human date in that language, e.g. "lunedì 19 ottobre 2026"
 */
export function formatLongDate(date, lang) {
    const [year, month, day] = date.split('-').map(Number);
    return new Intl.DateTimeFormat(lang === 'it' ? 'it-IT' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)));
}

/**
 * @param {string} utcTimestamp - SQLite 'YYYY-MM-DD HH:MM:SS' in UTC
 * @param {string} lang - 'it' | 'en'
 * @returns {string} date and time in the venue's time zone
 */
export function formatTimestamp(utcTimestamp, lang) {
    const instant = new Date(`${utcTimestamp.replace(' ', 'T')}Z`);
    return new Intl.DateTimeFormat(lang === 'it' ? 'it-IT' : 'en-GB', { timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'short' }).format(instant);
}

/**
 * @param {string} date - 'YYYY-MM-DD'
 * @returns {number} weekday, 0 = Monday .. 6 = Sunday (project-wide convention)
 */
export function weekday(date) {
    const [year, month, day] = date.split('-').map(Number);
    return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
}

/**
 * @param {string} date - 'YYYY-MM-DD'
 * @returns {string} Monday of that week
 */
export function mondayOf(date) {
    return addDays(date, -weekday(date));
}

/**
 * @param {string} date - 'YYYY-MM-DD'
 * @param {number} months - may be negative
 * @returns {string} the first day of the month `months` away
 */
export function addMonths(date, months) {
    const [year, month] = date.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 10);
}

/**
 * Days of the grid that shows the month of `date`: whole weeks, Monday first,
 * from the week of the 1st to the week of the last day (4 to 6 rows).
 * @param {string} date - any day of the month
 * @returns {string[]} 'YYYY-MM-DD' of every cell
 */
export function monthGridDays(date) {
    const first = `${date.slice(0, 7)}-01`;
    const lastOfMonth = addDays(addMonths(first, 1), -1);
    const days = [];
    for (let day = mondayOf(first); day <= addDays(mondayOf(lastOfMonth), 6); day = addDays(day, 1)) days.push(day);
    return days;
}

/**
 * @param {string} monday - 'YYYY-MM-DD'
 * @returns {string[]} the seven days of the week
 */
export function weekDays(monday) {
    return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/**
 * @param {string} date - 'YYYY-MM-DD'
 * @param {string} lang - 'it' | 'en'
 * @param {Intl.DateTimeFormatOptions} options
 * @returns {string}
 */
function formatCivilDate(date, lang, options) {
    const [year, month, day] = date.split('-').map(Number);
    return new Intl.DateTimeFormat(lang === 'it' ? 'it-IT' : 'en-GB', { ...options, timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)));
}

/**
 * @param {string} date
 * @param {string} lang
 * @returns {string} short weekday and day number, e.g. "lun 19"
 */
export function formatDayHeader(date, lang) {
    return formatCivilDate(date, lang, { weekday: 'short', day: 'numeric' });
}

/**
 * @param {string} date
 * @param {string} lang
 * @returns {string} e.g. "19/10/2026" or "19/10/2026" (en-GB)
 */
export function formatShortDate(date, lang) {
    return formatCivilDate(date, lang, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/**
 * @param {string} date - any day of the month
 * @param {string} lang
 * @returns {string} e.g. "ottobre 2026"
 */
export function formatMonthTitle(date, lang) {
    return formatCivilDate(date, lang, { month: 'long', year: 'numeric' });
}

/**
 * @param {string} date - any day of the month
 * @param {string} lang
 * @returns {string} short month name, e.g. "ott"
 */
export function formatMonthShort(date, lang) {
    return formatCivilDate(date, lang, { month: 'short' });
}

/**
 * Figure of a chart axis: whole numbers compact from a thousand up
 * (1200 → "1,2K" / "1.2K"), decimals kept short (0.5 → "0,5" / "0.5").
 * @param {number} value
 * @param {string} lang - 'it' | 'en'
 * @returns {string}
 */
export function compactFigure(value, lang) {
    const locale = lang === 'it' ? 'it-IT' : 'en-GB';
    if (Math.abs(value) >= 1000) return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value / 1000)}K`;
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
}

/**
 * @param {number} ratio - e.g. 0.125
 * @param {string} lang - 'it' | 'en'
 * @param {boolean} [signed] - true to keep the plus sign ("+12,5%")
 * @returns {string} the ratio as a percentage with at most one decimal
 */
export function formatPercent(ratio, lang, signed = false) {
    return new Intl.NumberFormat(lang === 'it' ? 'it-IT' : 'en-GB', { style: 'percent', maximumFractionDigits: 1, signDisplay: signed ? 'exceptZero' : 'auto' }).format(ratio);
}

/**
 * @param {number} value
 * @param {string} lang - 'it' | 'en'
 * @returns {string} a count or an average with at most one decimal, e.g. "2,5"
 */
export function formatCount(value, lang) {
    return new Intl.NumberFormat(lang === 'it' ? 'it-IT' : 'en-GB', { maximumFractionDigits: 1 }).format(value);
}

/**
 * @param {string} monday
 * @param {string} lang
 * @returns {string} e.g. "19 – 25 ott 2026"
 */
export function formatWeekTitle(monday, lang) {
    const sunday = addDays(monday, 6);
    const start = formatCivilDate(monday, lang, { day: 'numeric', month: monday.slice(0, 7) === sunday.slice(0, 7) ? undefined : 'short' });
    const end = formatCivilDate(sunday, lang, { day: 'numeric', month: 'short', year: 'numeric' });
    return `${start} – ${end}`;
}

/**
 * @param {number} amount - euro
 * @param {string} lang - 'it' | 'en'
 * @returns {string} e.g. "1.234,50 €" or "€1,234.50"
 */
export function formatEuro(amount, lang) {
    return new Intl.NumberFormat(lang === 'it' ? 'it-IT' : 'en-GB', { style: 'currency', currency: 'EUR' }).format(amount);
}

/**
 * Value of a price input: always two decimals ("160.00"), empty when there is no price.
 * @param {number|null|undefined} amount - euro
 * @returns {string}
 */
export function priceInputValue(amount) {
    if (amount === null || amount === undefined || !Number.isFinite(amount)) return '';
    return amount.toFixed(2);
}

/**
 * Cuts the decimals of a typed price text beyond the second one, leaving
 * everything else untouched ("12.345" → "12.34", "12" → "12").
 * @param {string} text - raw value of a number input
 * @returns {string}
 */
export function limitToCents(text) {
    const decimalsStart = text.search(/[.,]/);
    if (decimalsStart === -1) return text;
    return text.slice(0, decimalsStart + 3);
}

/*
 * CSV for Excel in Italian locale: semicolon separator, CRLF line ends and a
 * UTF-8 BOM so accented letters open correctly. A cell holding the
 * separator, a quote or a line break is quoted (quotes doubled). A cell that
 * starts with =, +, -, @, tab or CR would be run as a formula by a
 * spreadsheet (CSV injection: names and emails come from the public form),
 * so it gets a leading apostrophe, as the OWASP CSV Injection cheat sheet
 * prescribes; the apostrophe stays visible in the sheet.
 */
const CSV_SEPARATOR = ';';
const CSV_FORMULA_START = /^[=+\-@\t\r]/;
const CSV_NEEDS_QUOTES = /["\r\n;]/;

/**
 * @param {string|number|null|undefined} value - null and undefined give an empty cell
 * @returns {string} the cell as written in the file
 */
export function csvCell(value) {
    const text = value === null || value === undefined ? '' : String(value);
    const neutralised = CSV_FORMULA_START.test(text) ? `'${text}` : text;
    if (CSV_NEEDS_QUOTES.test(neutralised)) return `"${neutralised.replace(/"/g, '""')}"`;
    return neutralised;
}

/**
 * @param {(string|number|null|undefined)[][]} rows - header first, one array per line
 * @returns {string} the whole file, BOM included
 */
export function csvDocument(rows) {
    const lines = rows.map((row) => row.map(csvCell).join(CSV_SEPARATOR));
    return `﻿${lines.join('\r\n')}\r\n`;
}

/**
 * Amount for a CSV cell: two decimals with a comma ("1234,50", Italian
 * locale, no thousands separator), empty when there is no amount.
 * @param {number|null|undefined} amount - euro
 * @returns {string}
 */
export function csvAmount(amount) {
    return priceInputValue(amount).replace('.', ',');
}

/**
 * The state a booking is shown with. A confirmed hotel stay with a payment
 * recorded shows the payment ('deposit', 'paid') in place of the plain
 * 'approved'; every other booking shows its status as it is.
 * @param {{status: string, payment_status?: string}} item
 * @returns {string} 'pending' | 'approved' | 'deposit' | 'paid' | 'rejected' | 'cancelled'
 */
export function displayStatus(item) {
    const paymentRecorded = item.payment_status === 'deposit' || item.payment_status === 'paid';
    if (item.status === 'approved' && paymentRecorded) return item.payment_status;
    return item.status;
}
