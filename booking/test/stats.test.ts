import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { adminCall, adminCookie, daysAhead, HOTEL, hotelBody, postJson, RESTAURANT, ROOM_B, ROOM_C, setStatus, url } from './helpers';

/*
 * Hotel statistics rows (GET /:slug/api/admin/stats): the confirmed stays
 * touching a date range, with dates and figures only.
 */

type StatsRow = { id: number; check_in: string; check_out: string; room_type: string; quoted_total: number | null; paid_amount: number | null; payment_status: string; first_name?: string; email?: string; guest_token?: string };

async function statsRows(cookie: string, from: string, to: string): Promise<{ status: number; items: StatsRow[] }> {
    const response = await adminCall('GET', `/api/admin/stats?from=${from}&to=${to}`, cookie);
    const body = (await response.json()) as { items?: StatsRow[] };
    return { status: response.status, items: body.items ?? [] };
}

/** A confirmed direct hotel booking from `checkIn` to `checkOut`, with the given agreed total. */
async function confirmedStay(cookie: string, checkIn: string, checkOut: string, total: number, overrides: Record<string, unknown> = {}): Promise<number> {
    const created = await adminCall('POST', '/api/admin/bookings', cookie, { ...hotelBody({ check_in: checkIn, check_out: checkOut, ...overrides }), total });
    const body = (await created.json()) as { id: number; error?: string };
    if (created.status !== 201) throw new Error(`booking ${checkIn} → ${checkOut} failed: ${created.status} ${JSON.stringify(body)}`);
    return body.id;
}

describe('hotel statistics rows', () => {
    it('lists the confirmed stays touching the range, figures only', async () => {
        const cookie = await adminCookie();
        const inside = await confirmedStay(cookie, daysAhead(300), daysAhead(302), 300);
        await confirmedStay(cookie, daysAhead(298), daysAhead(300), 100);
        const onTo = await confirmedStay(cookie, daysAhead(305), daysAhead(307), 100, { room_type: ROOM_B.name });
        await confirmedStay(cookie, daysAhead(307), daysAhead(309), 100, { room_type: ROOM_B.name });
        const cancelled = await confirmedStay(cookie, daysAhead(301), daysAhead(303), 150, { room_type: ROOM_B.name });
        await setStatus(cancelled, 'cancelled');
        const pendingResponse = await postJson('/api/requests', hotelBody({ check_in: daysAhead(301), check_out: daysAhead(302), room_type: ROOM_C.name }));
        expect(pendingResponse.status).toBe(201);
        expect((await adminCall('POST', `/api/admin/requests/${inside}/deposit`, cookie, { amount: 120 })).status).toBe(200);

        const { status, items } = await statsRows(cookie, daysAhead(300), daysAhead(305));
        expect(status).toBe(200);
        expect(items.map((row) => row.id)).toEqual([inside, onTo]);
        expect(items[0]).toEqual({ id: inside, check_in: daysAhead(300), check_out: daysAhead(302), room_type: hotelBody().room_type, quoted_total: 300, paid_amount: 120, payment_status: 'deposit' });
        expect(items[0].first_name).toBeUndefined();
        expect(items[0].email).toBeUndefined();
        expect(items[0].guest_token).toBeUndefined();
    });

    it('validates the range and answers only for the hotel', async () => {
        const cookie = await adminCookie();
        expect((await statsRows(cookie, '', '')).status).toBe(400);
        expect((await statsRows(cookie, '2026-13-01', '2026-13-02')).status).toBe(400);
        const reversed = await adminCall('GET', `/api/admin/stats?from=${daysAhead(10)}&to=${daysAhead(9)}`, cookie);
        expect(reversed.status).toBe(400);
        expect(((await reversed.json()) as { error: string }).error).toBe('period_reversed');

        const anonymous = await app.request(url(HOTEL, `/api/admin/stats?from=${daysAhead(10)}&to=${daysAhead(11)}`), {}, env);
        expect(anonymous.status).toBe(401);
        const restaurant = await adminCall('GET', `/api/admin/stats?from=${daysAhead(10)}&to=${daysAhead(11)}`, await adminCookie(RESTAURANT), undefined, RESTAURANT);
        expect(restaurant.status).toBe(404);
    });
});
