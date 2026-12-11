/* ==========================================================================
   Owner controls (2026-12-10):
     20261210120000_dispatch_line        — the public dispatch number
     20261210130000_telegram_alert_chats — Telegram phones that get owner pages

   Proves, at the database (not just the portal action):
   - anyone can read the published number; only an OWNER can change it, and
     only when their session meets their own MFA rule (aal2 once a factor
     exists; Cameron's no-authenticator account at aal1 is allowed);
   - staff, clients, anon and a factor-holding owner at aal1 change nothing;
   - an invalid or reserved number is refused by the CHECK, so it can never be
     stored even by a server bug; there is never a second row or no row;
   - every change is audited with the database's own actor;
   - alert_chats: staff can see them, only an owner can mark one removed (the
     remover is stamped by the database), no browser role can create one, and
     the one-time link codes are invisible to every browser role.
   ========================================================================== */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool, type PoolClient } from 'pg';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

const OWNER_MFA = '86000000-0000-4000-8000-000000000001';
const OWNER_NO_MFA = '86000000-0000-4000-8000-000000000002';
const STAFF = '86000000-0000-4000-8000-000000000003';
const CLIENT_USER = '86000000-0000-4000-8000-000000000004';
const CLIENT = '87000000-0000-4000-8000-000000000001';
const USERS = [OWNER_MFA, OWNER_NO_MFA, STAFF, CLIENT_USER];
const CHAT = 424242424242;

d('owner controls: dispatch_line and alert_chats', () => {
    let pool: Pool;

    beforeAll(async () => {
        pool = new Pool({ connectionString: url });
        const run = (sql: string, params: unknown[] = []) => pool.query(sql, params);
        await run(`DELETE FROM public.alert_chats WHERE chat_id = $1`, [CHAT]);
        await run(`DELETE FROM auth.mfa_factors WHERE user_id = ANY($1::uuid[])`, [USERS]);
        await run(`DELETE FROM auth.users WHERE id = ANY($1::uuid[])`, [USERS]);
        await run(`DELETE FROM public.clients WHERE id = $1`, [CLIENT]);
        await run(`INSERT INTO public.clients (id, name, billing_email) VALUES ($1, 'Owner Ctl Client', 'oc@example.com')`, [CLIENT]);
        await run(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
              ($1, 'oc-owner-mfa@example.com', '{"role":"owner"}'),
              ($2, 'oc-owner@example.com', '{"role":"owner"}'),
              ($3, 'oc-staff@example.com', '{"role":"staff"}'),
              ($4, 'oc-client@example.com', jsonb_build_object('role','client','client_id',$5::text))`,
            [OWNER_MFA, OWNER_NO_MFA, STAFF, CLIENT_USER, CLIENT]);
        await run(`INSERT INTO auth.mfa_factors (user_id, status) VALUES ($1, 'verified')`, [OWNER_MFA]);
        await run(`INSERT INTO public.alert_chats (chat_id, label, user_id) VALUES ($1, 'Test phone', $2)`, [CHAT, OWNER_NO_MFA]);
    });
    afterAll(async () => {
        await pool?.query(`UPDATE public.dispatch_line SET phone_e164 = '+12104229994'`);
        await pool?.query(`DELETE FROM public.alert_chats WHERE chat_id = $1`, [CHAT]);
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
    const change = (c: PoolClient, phone: string) => c.query(`UPDATE public.dispatch_line SET phone_e164 = $1 RETURNING phone_e164, updated_by`, [phone]);

    it('is seeded with the published number, exactly one row, readable by anyone', async () => {
        await as('anon', null, 'aal1', async (c) => {
            const { rows } = await c.query(`SELECT phone_e164 FROM public.dispatch_line`);
            expect(rows).toEqual([{ phone_e164: '+12104229994' }]);
        });
    });

    it('an owner without an authenticator (Cameron) can change it; the database records who', async () => {
        await as('authenticated', OWNER_NO_MFA, 'aal1', async (c) => {
            const { rows } = await change(c, '+15125550234');
            expect(rows).toEqual([{ phone_e164: '+15125550234', updated_by: OWNER_NO_MFA }]);
        });
    });

    it('an owner with an authenticator must be at aal2', async () => {
        await as('authenticated', OWNER_MFA, 'aal1', async (c) => {
            expect((await change(c, '+15125550234')).rowCount).toBe(0);
        });
        await as('authenticated', OWNER_MFA, 'aal2', async (c) => {
            expect((await change(c, '+15125550234')).rowCount).toBe(1);
        });
    });

    it('staff and clients change nothing; anon is refused outright', async () => {
        await as('authenticated', STAFF, 'aal2', async (c) => {
            expect((await change(c, '+15125550234')).rowCount).toBe(0);
        });
        await as('authenticated', CLIENT_USER, 'aal2', async (c) => {
            expect((await change(c, '+15125550234')).rowCount).toBe(0);
        });
        await as('anon', null, 'aal1', async (c) => {
            await expect(change(c, '+15125550234')).rejects.toThrow(/permission denied/);
        });
    });

    it('an invalid or reserved number is refused by the database itself', async () => {
        for (const bad of ['+15125550199', '+1210422999', '2104229994', '+11104229994', '+12101229994', '+442079460958']) {
            await expect(pool.query(`UPDATE public.dispatch_line SET phone_e164 = $1`, [bad])).rejects.toThrow(/dispatch_line_phone_publishable/);
        }
    });

    it('nobody in a browser role can add a second row, delete it, or forge updated_by', async () => {
        await as('authenticated', OWNER_NO_MFA, 'aal1', async (c) => {
            await expect(c.query(`INSERT INTO public.dispatch_line (phone_e164) VALUES ('+15125550234')`)).rejects.toThrow(/permission denied/);
        });
        await as('authenticated', OWNER_NO_MFA, 'aal1', async (c) => {
            await expect(c.query(`DELETE FROM public.dispatch_line`)).rejects.toThrow(/permission denied/);
        });
        await as('authenticated', OWNER_NO_MFA, 'aal1', async (c) => {
            await expect(c.query(`UPDATE public.dispatch_line SET updated_by = $1`, [STAFF])).rejects.toThrow(/permission denied/);
        });
        await expect(pool.query(`INSERT INTO public.dispatch_line (id, phone_e164) VALUES ('00000000-0000-4000-8000-000000000001', '+15125550234')`))
            .rejects.toThrow(/dispatch_line_single_row/);
    });

    it('a change is audited with the actor and the old and new number', async () => {
        await as('authenticated', OWNER_NO_MFA, 'aal1', async (c) => {
            await change(c, '+15125550234');
            const { rows } = await c.query(`SELECT 1`); // stay in the same transaction
            expect(rows.length).toBe(1);
        });
        // Committed change, read from the log.
        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            await c.query(`SET LOCAL ROLE authenticated`);
            await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [OWNER_NO_MFA]);
            await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: OWNER_NO_MFA, aal: 'aal1' })]);
            await change(c, '+15125550235');
            await c.query('COMMIT');
        } finally {
            c.release();
        }
        const { rows } = await pool.query(
            `SELECT actor_id, actor_role, changes FROM public.audit_log WHERE table_name = 'dispatch_line' ORDER BY at DESC LIMIT 1`);
        expect(rows[0].actor_id).toBe(OWNER_NO_MFA);
        expect(rows[0].actor_role).toBe('owner');
        expect(rows[0].changes.phone_e164).toEqual({ old: '+12104229994', new: '+15125550235' });
    });

    it('alert phones: staff see them, clients and anon do not', async () => {
        await as('authenticated', STAFF, 'aal2', async (c) => {
            const { rows } = await c.query(`SELECT label FROM public.alert_chats WHERE chat_id = $1`, [CHAT]);
            expect(rows).toEqual([{ label: 'Test phone' }]);
        });
        await as('authenticated', CLIENT_USER, 'aal2', async (c) => {
            expect((await c.query(`SELECT 1 FROM public.alert_chats`)).rowCount).toBe(0);
        });
        await as('anon', null, 'aal1', async (c) => {
            await expect(c.query(`SELECT 1 FROM public.alert_chats`)).rejects.toThrow(/permission denied/);
        });
    });

    it('only an owner can remove an alert phone, and the database stamps who', async () => {
        await as('authenticated', STAFF, 'aal2', async (c) => {
            expect((await c.query(`UPDATE public.alert_chats SET removed_at = now() WHERE chat_id = $1`, [CHAT])).rowCount).toBe(0);
        });
        await as('authenticated', OWNER_MFA, 'aal2', async (c) => {
            const { rows } = await c.query(`UPDATE public.alert_chats SET removed_at = now(), removed_by = $2 WHERE chat_id = $1 RETURNING removed_by`, [CHAT, STAFF]);
            expect(rows).toEqual([{ removed_by: OWNER_MFA }]);
        });
    });

    it('no browser role can create an alert phone or touch the link codes', async () => {
        await as('authenticated', OWNER_NO_MFA, 'aal1', async (c) => {
            await expect(c.query(`INSERT INTO public.alert_chats (chat_id, label) VALUES (1, 'x')`)).rejects.toThrow(/permission denied/);
        });
        await as('authenticated', OWNER_NO_MFA, 'aal1', async (c) => {
            await expect(c.query(`SELECT 1 FROM public.telegram_link_codes`)).rejects.toThrow(/permission denied/);
        });
        await as('authenticated', OWNER_NO_MFA, 'aal1', async (c) => {
            await expect(c.query(`UPDATE public.alert_chats SET chat_id = 7 WHERE chat_id = $1`, [CHAT])).rejects.toThrow(/permission denied/);
        });
    });
});
