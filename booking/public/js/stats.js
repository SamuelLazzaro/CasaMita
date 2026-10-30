/*
 * stats.js — pure arithmetic of the Statistics section (hotel): no DOM, no
 * state. The section shows one period at a time (a week, a month or a
 * year) split into buckets (one per day, or one per month in the year
 * view), and every figure comes from the confirmed stays touching the
 * period as GET /api/admin/stats returns them.
 *
 * Attribution rule (owner's decision): the money of a stay is spread
 * evenly over its nights, so a ten-night stay paid on its first day does
 * not make a spike on that day. For every night of a stay inside the period:
 *   - "paid" grows by paid_amount / nights (what the guest has actually paid,
 *     deposit or full payment);
 *   - "due" grows by (quoted_total - paid_amount) / nights, never below zero
 *     (the balance still expected);
 *   - the room type of the stay counts one occupied room on that night.
 * A stay without a total contributes nothing to the money figures (its
 * paid amount, if any, still counts) but still occupies its room.
 *
 * The year view shows months: the occupied rooms of a month are the average
 * per night (room-nights / nights of the month), so the unit of the rooms
 * chart ("rooms occupied per night") is the same in every view.
 */
import { addDays, addMonths, nightsBetween, mondayOf } from './utils.js';

/** @type {number} slots the month view always lays out, whatever the month length (owner's decision) */
export const MONTH_SLOTS = 31;

/**
 * @typedef {object} Bucket
 * @property {string} from - first night, 'YYYY-MM-DD'
 * @property {string} to - last night (included), 'YYYY-MM-DD'
 * @property {number} nights - nights the bucket spans
 */

/**
 * @typedef {object} Period
 * @property {'week'|'month'|'year'} view
 * @property {string} from - first night of the period
 * @property {string} to - last night of the period (included)
 * @property {Bucket[]} buckets - in order, one per day or per month
 * @property {number} slots - bars the chart lays out (>= buckets.length)
 */

/**
 * @typedef {object} StayRow - a row of GET /api/admin/stats
 * @property {number} id
 * @property {string} check_in
 * @property {string} check_out
 * @property {string} room_type
 * @property {number|null} quoted_total
 * @property {number|null} paid_amount
 * @property {string} payment_status
 */

/**
 * @typedef {object} MoneyBucket
 * @property {number} paid - euro received for the nights of the bucket
 * @property {number} due - euro still expected for those nights
 */

/**
 * @typedef {object} StatsTotals
 * @property {number} paid - euro received over the period
 * @property {number} due - euro still expected over the period
 * @property {number} roomNights - nights sold over the period (one per room per night)
 * @property {number} pricedRoomNights - of which with a known total (for the average price)
 * @property {number} quoted - total price of the priced room-nights
 * @property {number} arrivals - stays checking in inside the period
 */

/**
 * @typedef {object} Aggregation
 * @property {MoneyBucket[]} money - one entry per bucket
 * @property {Map<string, number[]>} rooms - room type → occupied rooms per bucket (average per night)
 * @property {StatsTotals} totals
 */

/**
 * The period of a view anchored on a date, with its buckets.
 * @param {'week'|'month'|'year'} view
 * @param {string} date - any day inside the period, 'YYYY-MM-DD'
 * @returns {Period}
 */
export function statsPeriod(view, date) {
    if (view === 'week') {
        const monday = mondayOf(date);
        return { view, from: monday, to: addDays(monday, 6), buckets: dayBuckets(monday, 7), slots: 7 };
    }
    if (view === 'month') {
        const first = `${date.slice(0, 7)}-01`;
        const length = nightsBetween(first, addMonths(first, 1));
        return { view, from: first, to: addDays(first, length - 1), buckets: dayBuckets(first, length), slots: MONTH_SLOTS };
    }
    const january = `${date.slice(0, 4)}-01-01`;
    const buckets = [];
    for (let month = 0; month < 12; month += 1) {
        const from = addMonths(january, month);
        const to = addDays(addMonths(from, 1), -1);
        buckets.push({ from, to, nights: nightsBetween(from, to) + 1 });
    }
    return { view, from: january, to: `${date.slice(0, 4)}-12-31`, buckets, slots: 12 };
}

/**
 * @param {string} first - 'YYYY-MM-DD'
 * @param {number} count
 * @returns {Bucket[]} one-night buckets from `first` on
 */
function dayBuckets(first, count) {
    return Array.from({ length: count }, (_, index) => {
        const day = addDays(first, index);
        return { from: day, to: day, nights: 1 };
    });
}

/**
 * The anchor date of the period before the one shown (for the comparison
 * of the figures): the same weekday a week earlier, the first of the month
 * before, the first of January of the year before.
 * @param {'week'|'month'|'year'} view
 * @param {string} date - anchor of the period on screen
 * @returns {string}
 */
export function previousPeriodDate(view, date) {
    if (view === 'week') return addDays(date, -7);
    if (view === 'month') return addMonths(date, -1);
    return addMonths(`${date.slice(0, 4)}-01-01`, -12);
}

/**
 * Index of the bucket a night falls in, or -1 when the night is outside the period.
 * @param {Period} period
 * @param {string} night - 'YYYY-MM-DD'
 * @returns {number}
 */
function bucketIndex(period, night) {
    if (night < period.from || night > period.to) return -1;
    if (period.view === 'year') return Number(night.slice(5, 7)) - 1;
    return nightsBetween(period.from, night);
}

/**
 * Spreads the stays over the nights of the period and sums them per bucket.
 * @param {StayRow[]} stays - confirmed stays touching the period (others are ignored)
 * @param {Period} period
 * @returns {Aggregation}
 */
export function aggregateStays(stays, period) {
    const money = period.buckets.map(() => ({ paid: 0, due: 0 }));
    /** @type {Map<string, number[]>} room-nights per bucket, averaged at the end */
    const roomNights = new Map();
    const totals = { paid: 0, due: 0, roomNights: 0, pricedRoomNights: 0, quoted: 0, arrivals: 0 };

    for (const stay of stays) {
        const nights = nightsBetween(stay.check_in, stay.check_out);
        if (nights < 1) continue;
        const paidPerNight = (stay.paid_amount ?? 0) / nights;
        const totalPerNight = stay.quoted_total === null ? null : stay.quoted_total / nights;
        const duePerNight = totalPerNight === null ? 0 : Math.max(totalPerNight - paidPerNight, 0);
        if (stay.check_in >= period.from && stay.check_in <= period.to) totals.arrivals += 1;
        if (!roomNights.has(stay.room_type)) roomNights.set(stay.room_type, period.buckets.map(() => 0));
        const perBucket = roomNights.get(stay.room_type);

        // One pass over the nights of the stay; the ones outside the period are skipped.
        for (let night = stay.check_in; night < stay.check_out; night = addDays(night, 1)) {
            const index = bucketIndex(period, night);
            if (index === -1) continue;
            money[index].paid += paidPerNight;
            money[index].due += duePerNight;
            perBucket[index] += 1;
            totals.paid += paidPerNight;
            totals.due += duePerNight;
            totals.roomNights += 1;
            if (totalPerNight !== null) {
                totals.pricedRoomNights += 1;
                totals.quoted += totalPerNight;
            }
        }
    }

    const rooms = new Map();
    for (const [roomType, counts] of roomNights) rooms.set(roomType, counts.map((count, index) => count / period.buckets[index].nights));
    return { money, rooms, totals };
}

/**
 * The top of a chart axis: the smallest "clean" value at or above the
 * maximum of the data, so the bars use the whole height (the chart is
 * scaled on the data, owner's decision) and the ticks are round numbers.
 * The tick step is 1, 2 or 5 times a power of ten, chosen so that at most
 * `maxTicks` steps cover the maximum; the top is the first multiple of the
 * step at or above the maximum. A maximum of zero (or less) gives a one-step
 * axis, so an empty chart still has a frame.
 * @param {number} maximum
 * @param {number} [maxTicks]
 * @returns {{top: number, step: number}}
 */
export function niceScale(maximum, maxTicks = 4) {
    if (!(maximum > 0)) return { top: 1, step: 1 };
    const roughStep = maximum / maxTicks;
    const magnitude = 10 ** Math.floor(Math.log10(roughStep));
    const candidates = [1, 2, 5, 10].map((factor) => factor * magnitude);
    const step = candidates.find((candidate) => candidate >= roughStep) ?? candidates[candidates.length - 1];
    return { top: Math.ceil(maximum / step) * step, step };
}

/**
 * Relative change between two figures, for the "vs previous period" line of
 * a tile: null when the previous figure is zero (nothing to compare with).
 * @param {number} current
 * @param {number} previous
 * @returns {number|null} e.g. 0.125 for +12.5%
 */
export function relativeChange(current, previous) {
    if (previous === 0) return null;
    return (current - previous) / previous;
}
