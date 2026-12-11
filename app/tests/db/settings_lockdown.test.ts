/* ==========================================================================
   Settings lockdown (owner controls phase 2, §0):
     20261211120000_settings_owner_writes

   Before: settings_staff_all let any staff login write any key, including
   owner_email / owner_phone (where urgent alerts go) and the pricing
   defaults. Proves, at the database:
   - staff can still READ settings (quotes and briefs use the defaults);
   - only an OWNER whose session meets their own MFA rule can insert, update
     or delete a setting;
   - staff, clients and anon write nothing;
   - nobody in a browser role can touch the scheduler heartbeat;
   - every owner change is audited with the database's actor; heartbeat ticks
     are not (they would bury the log).
   ========================================================================== */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool, type PoolClient } from 'pg';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

const OWNER_MFA = '88000000-0000-4000-8000-000000000001';
const OWNER_NO_MFA = '88000000-0000-4000-8000-000000000002';
const STAFF = '88000000-0000-4000-8000-000000000003';
const CLIENT_USER = '88000000-0000-4000-8000-000000000004';
const CLIENT = '89000000-0000-4000-8000-000000000001';
const USERS = [OWNER_MFA, OWNER_NO_MFA, STAFF, CLIENT_USER];
const KEY = 'owner_email';
const ORIGINAL = JSON.stringify('cameron@example.com');
const HIJACK = JSON.stringify('attacker@example.com');

d('settings: staff read, owner-only writes', () => {
    let pool: Pool;

    beforeAll(async () => {
        pool = new Pool({ connectionString: url });
        const run = (sql: string, params: unknown[] = []) => pool.query(sql, params);
        await run(`DELETE FROM auth.mfa_factors WHERE user_id = ANY($1::uuid[])`, [USERS]);
        await run(`DELETE FROM auth.users WHERE id = ANY($1::uuid[])`, [USERS]);
        await run(`DELETE FROM public.clients WHERE id = $1`, [CLIENT]);
        await run(`INSERT INTO public.clients (id, name, billing_email) VALUES ($1, 'Settings Lock Client', 'sl@example.com')`, [CLIENT]);
        await run(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
              ($1, 'sl-owner-mfa@example.com', '{"role":"owner"}'),
              ($2, 'sl-owner@example.com', '{"role":"owner"}'),
              ($3, 'sl-staff@example.com', '{"role":"staff"}'),
              ($4, 'sl-client@example.com', jsonb_build_object('role','client','client_id',$5::text))`,
            [OWNER_MFA, OWNER_NO_MFA, STAFF, CLIENT_USER, CLIENT]);
        await run(`INSERT INTO auth.mfa_factors (user_id, status) VALUES ($1, 'verified')`, [OWNER_MFA]);
        await run(`DELETE FROM public.settings WHERE key IN ($1, 'scheduler_heartbeat', 'default_deposit_pct')`, [KEY]);
        await run(`INSERT INTO public.settings (key, value) VALUES ($1, $2::jsonb), ('scheduler_heartbeat', '{"last_tick_at":"2026-12-11T00:00:00Z"}')`, [KEY, ORIGINAL]);
    });
    afterAll(async () => {
        await pool?.query(`DELETE FROM public.settings WHERE key IN ($1, 'scheduler_heartbeat', 'default_deposit_pct')`, [KEY]);
        await pool?.query(`DELETE FROM auth.users WHERE id = ANY($1::uuid[])`, [USERS]);
        await pool?.query(`DELETE FROM public.clients WHERE id = $1`, [CLIENT]);
        await pool?.end();
    });

    async function as(role: 'authenticated' | 'anon', userId: string | null, aal: 'aal1' | 'aal2', fn: (c: PoolClient) => Promise<void>) {
        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            await c.query(`SET LOCAL ROLE ${role}`);
            if (userId) {
                await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [userId]);
                await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, aal })]);
            }
            await fn(c);
        } finally {
            await c.query('ROLLBACK').catch(() => {});
            c.release();
        }
    }
    const update = (c: PoolClient, key: string, value: string) => c.query(`UPDATE public.settings SET value = $2::jsonb WHERE key = $1`, [key, value]);
    const insert = (c: PoolClient, key: string, value: string) => c.query(`INSERT INTO public.settings (key, value) VALUES ($1, $2::jsonb)`, [key, value]);

    it('staff can still read settings', async () => {
        await as('authenticated', STAFF, 'aal2', async (c) => {
            const { rows } = await c.query(`SELECT value FROM public.settings WHERE key = $1`, [KEY]);
            expect(rows).toEqual([{ value: 'cameron@example.com' }]);
        });
    });

    it('staff cannot redirect alerts or change pricing defaults', async () => {
        await as('authenticated', STAFF, 'aal2', async (c) => {
            expect((await update(c, KEY, HIJACK)).rowCount).toBe(0);
            expect((await c.query(`DELETE FROM public.settings WHERE key = $1`, [KEY])).rowCount).toBe(0);
            await expect(insert(c, 'default_deposit_pct', '"0"')).rejects.toThrow(/row-level security/);
        });
    });

    it('clients and anon cannot read or write settings', async () => {
        await as('authenticated', CLIENT_USER, 'aal2', async (c) => {
            expect((await c.query(`SELECT 1 FROM public.settings`)).rowCount).toBe(0);
            expect((await update(c, KEY, HIJACK)).rowCount).toBe(0);
        });
        await as('anon', null, 'aal1', async (c) => {
            await expect(c.query(`SELECT 1 FROM public.settings`)).rejects.toThrow(/permission denied/);
        });
    });

    it('an owner without an authenticator (Cameron) can insert, update and delete', async () => {
        await as('authenticated', OWNER_NO_MFA, 'aal1', async (c) => {
            expect((await update(c, KEY, JSON.stringify('dispatch@example.com'))).rowCount).toBe(1);
            expect((await insert(c, 'default_deposit_pct', '"25"')).rowCount).toBe(1);
            expect((await c.query(`DELETE FROM public.settings WHERE key = 'default_deposit_pct'`)).rowCount).toBe(1);
        });
    });

    it('an owner with an authenticator must be at aal2', async () => {
        await as('authenticated', OWNER_MFA, 'aal1', async (c) => {
            expect((await update(c, KEY, HIJACK)).rowCount).toBe(0);
        });
        await as('authenticated', OWNER_MFA, 'aal2', async (c) => {
            expect((await update(c, KEY, JSON.stringify('dispatch@example.com'))).rowCount).toBe(1);
        });
    });

    it('no browser role can touch the scheduler heartbeat, not even an owner', async () => {
        await as('authenticated', OWNER_NO_MFA, 'aal1', async (c) => {
            expect((await update(c, 'scheduler_heartbeat', '{}')).rowCount).toBe(0);
            expect((await c.query(`DELETE FROM public.settings WHERE key = 'scheduler_heartbeat'`)).rowCount).toBe(0);
        });
        // The service role (RLS bypass) still writes it.
        expect((await pool.query(`UPDATE public.settings SET value = '{"last_tick_at":"2026-12-11T01:00:00Z"}' WHERE key = 'scheduler_heartbeat'`)).rowCount).toBe(1);
    });

    it('an owner change is audited with the actor; heartbeat ticks are not', async () => {
        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            await c.query(`SET LOCAL ROLE authenticated`);
            await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [OWNER_NO_MFA]);
            await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: OWNER_NO_MFA, aal: 'aal1' })]);
            await update(c, KEY, JSON.stringify('audit@example.com'));
            await c.query('RESET ROLE');
            await pool.query('SELECT 1');
            const { rows } = await c.query(
                `SELECT actor_id, table_name, changes #>> '{value,new}' AS new_value FROM public.audit_log
                  WHERE table_name = 'settings' AND changes #>> '{value,new}' = 'audit@example.com'`);
            expect(rows).toEqual([{ actor_id: OWNER_NO_MFA, table_name: 'settings', new_value: 'audit@example.com' }]);
            await c.query(`UPDATE public.settings SET value = '{"last_tick_at":"2026-12-11T02:00:00Z"}' WHERE key = 'scheduler_heartbeat'`);
            const beats = await c.query(`SELECT 1 FROM public.audit_log WHERE table_name = 'settings' AND changes::text LIKE '%2026-12-11T02:00:00Z%'`);
            expect(beats.rowCount).toBe(0);
        } finally {
            await c.query('ROLLBACK').catch(() => {});
            c.release();
        }
    });
});
