/* ==========================================================================
   The notifications log accepts the Telegram channel (SPEC-013).

   The migration widens a CHECK constraint. Proves the widening took, that it
   replaced the old constraint rather than adding a second one beside it (a
   leftover `IN ('email', 'sms')` check would still reject every push row),
   and that an unknown channel is still refused.
   ========================================================================== */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

const TRIGGER = 'spec013_channel_test';

d('notifications.channel', () => {
    let pool: Pool;

    const insert = (channel: string, provider: string) =>
        pool.query(
            `INSERT INTO public.notifications (trigger, channel, recipient, recipient_role, provider, status, error)
             VALUES ($1, $2, '(none)', 'owner', $3, 'skipped', 'no_telegram_recipient')
             RETURNING channel, provider`,
            [TRIGGER, channel, provider]
        );

    beforeAll(async () => {
        pool = new Pool({ connectionString: url });
        await pool.query(`DELETE FROM public.notifications WHERE trigger = $1`, [TRIGGER]);
    });

    afterAll(async () => {
        await pool?.query(`DELETE FROM public.notifications WHERE trigger = $1`, [TRIGGER]);
        await pool?.end();
    });

    it('accepts a push row from Telegram', async () => {
        const { rows } = await insert('push', 'telegram');
        expect(rows[0]).toEqual({ channel: 'push', provider: 'telegram' });
    });

    it('still accepts email and sms', async () => {
        await expect(insert('email', 'resend')).resolves.toBeTruthy();
        await expect(insert('sms', 'twilio')).resolves.toBeTruthy();
    });

    it('still rejects an unknown channel', async () => {
        await expect(insert('carrier_pigeon', 'none')).rejects.toThrow(/notifications_channel_check/);
    });

    it('has exactly one channel CHECK constraint', async () => {
        const { rows } = await pool.query(
            `SELECT conname FROM pg_constraint
              WHERE conrelid = 'public.notifications'::regclass AND contype = 'c'
                AND pg_get_constraintdef(oid) ILIKE '%channel%'`
        );
        expect(rows.map((r) => r.conname)).toEqual(['notifications_channel_check']);
    });
});
