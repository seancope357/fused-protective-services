/* ==========================================================================
   SPEC-020 amendment — officer pay is staff-only (20261126120000_shift_pay).

   shifts.pay_rate_cents is readable by the client being billed and by every
   officer on the shift, because RLS limits rows, not columns. Pay therefore
   lives in public.shift_pay, whose only policy is staff. This suite proves a
   client and an officer read ZERO pay rows even for their own job and shift,
   that anon reads nothing, that staff can read and write, that pay changes
   are audited on the job, and that pay goes with its shift.
   ========================================================================== */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool, type PoolClient } from 'pg';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

const OWNER = '81000000-0000-4000-8000-000000000001';
const CLIENT_USER = '81000000-0000-4000-8000-000000000003';
const OFFICER_USER = '81000000-0000-4000-8000-000000000004';
const CLIENT = '82000000-0000-4000-8000-000000000001';
const JOB = '83000000-0000-4000-8000-000000000001';
const SHIFT = '84000000-0000-4000-8000-000000000001';
const SHIFT_2 = '84000000-0000-4000-8000-000000000002';
const OFFICER = '85000000-0000-4000-8000-000000000001';
const USERS = [OWNER, CLIENT_USER, OFFICER_USER];

d('SPEC-020 shift_pay is staff-only', () => {
    let pool: Pool;

    beforeAll(async () => {
        pool = new Pool({ connectionString: url });
        const run = (sql: string, params: unknown[] = []) => pool.query(sql, params);
        await run(`DELETE FROM auth.mfa_factors WHERE user_id = ANY($1::uuid[])`, [USERS]);
        await run(`DELETE FROM auth.users WHERE id = ANY($1::uuid[])`, [USERS]);
        await run(`DELETE FROM public.jobs WHERE id = $1`, [JOB]);
        await run(`DELETE FROM public.clients WHERE id = $1`, [CLIENT]);
        await run(`DELETE FROM public.officers WHERE id = $1`, [OFFICER]);

        await run(`INSERT INTO public.clients (id, name, billing_email) VALUES ($1, 'Pay Client', 'pay@example.com')`, [CLIENT]);
        await run(`INSERT INTO public.officers (id, full_name) VALUES ($1, 'Pay Officer')`, [OFFICER]);
        await run(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
              ($1, 'pay-owner@example.com', '{"role":"owner"}'),
              ($2, 'pay-client@example.com', jsonb_build_object('role','client','client_id',$4::text)),
              ($3, 'pay-officer@example.com', jsonb_build_object('role','officer','officer_id',$5::text))`,
            [OWNER, CLIENT_USER, OFFICER_USER, CLIENT, OFFICER]);
        await run(`INSERT INTO public.jobs (id, client_id, division_quote_value, title, starts_at, ends_at) VALUES
              ($1, $2, 'x', 'Pay Job', now() + interval '1 day', now() + interval '1 day 6 hours')`, [JOB, CLIENT]);
        await run(`INSERT INTO public.shifts (id, job_id, starts_at, ends_at, officers_required, bill_rate_cents) VALUES
              ($1, $3, now() + interval '1 day', now() + interval '1 day 6 hours', 1, 6500),
              ($2, $3, now() + interval '2 day', now() + interval '2 day 6 hours', 1, 6500)`, [SHIFT, SHIFT_2, JOB]);
        await run(`INSERT INTO public.shift_assignments (shift_id, officer_id) VALUES ($1, $2)`, [SHIFT, OFFICER]);
        await run(`INSERT INTO public.shift_pay (shift_id, pay_rate_cents) VALUES ($1, 3200), ($2, 2800)`, [SHIFT, SHIFT_2]);
    });
    afterAll(async () => {
        await pool?.query(`DELETE FROM public.jobs WHERE id = $1`, [JOB]);
        await pool?.query(`DELETE FROM auth.users WHERE id = ANY($1::uuid[])`, [USERS]);
        await pool?.query(`DELETE FROM public.clients WHERE id = $1`, [CLIENT]);
        await pool?.query(`DELETE FROM public.officers WHERE id = $1`, [OFFICER]);
        await pool?.end();
    });

    async function as(role: 'authenticated' | 'anon', userId: string | null, fn: (c: PoolClient) => Promise<void>) {
        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            await c.query(`SET LOCAL ROLE ${role}`);
            if (userId) {
                await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [userId]);
                await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, aal: 'aal2' })]);
            }
            await fn(c);
        } finally {
            await c.query('ROLLBACK').catch(() => {});
            c.release();
        }
    }

    it('a client reads zero pay rows, even for the shifts on their own job', async () => {
        await as('authenticated', CLIENT_USER, async (c) => {
            // Sanity: the client CAN see the shift itself, which is why pay cannot live there.
            expect((await c.query(`SELECT id FROM public.shifts WHERE job_id = $1`, [JOB])).rowCount).toBe(2);
            expect((await c.query(`SELECT * FROM public.shift_pay`)).rowCount).toBe(0);
        });
    });

    it('an officer reads zero pay rows, even for the shift they are assigned to', async () => {
        await as('authenticated', OFFICER_USER, async (c) => {
            expect((await c.query(`SELECT id FROM public.shifts WHERE id = $1`, [SHIFT])).rowCount).toBe(1);
            expect((await c.query(`SELECT * FROM public.shift_pay WHERE shift_id = $1`, [SHIFT])).rowCount).toBe(0);
        });
    });

    it('a client and an officer cannot write pay', async () => {
        for (const user of [CLIENT_USER, OFFICER_USER]) {
            await as('authenticated', user, async (c) => {
                await expect(c.query(`INSERT INTO public.shift_pay (shift_id, pay_rate_cents) VALUES ($1, 1)
                                      ON CONFLICT (shift_id) DO UPDATE SET pay_rate_cents = 1`, [SHIFT])).rejects.toThrow();
            });
        }
        expect((await pool.query(`SELECT pay_rate_cents FROM public.shift_pay WHERE shift_id = $1`, [SHIFT])).rows[0].pay_rate_cents).toBe(3200);
    });

    it('anon reads nothing', async () => {
        await as('anon', null, async (c) => {
            await expect(c.query(`SELECT * FROM public.shift_pay`)).rejects.toThrow(/permission denied/);
        }).catch(async () => {
            // If anon has table grants, RLS must still return zero rows.
            await as('anon', null, async (c) => {
                expect((await c.query(`SELECT * FROM public.shift_pay`)).rowCount).toBe(0);
            });
        });
    });

    it('staff read and write pay, and the change is audited on the job', async () => {
        await as('authenticated', OWNER, async (c) => {
            expect((await c.query(`SELECT * FROM public.shift_pay WHERE shift_id = ANY($1::uuid[])`, [[SHIFT, SHIFT_2]])).rowCount).toBe(2);
            await c.query(`UPDATE public.shift_pay SET pay_rate_cents = 3500 WHERE shift_id = $1`, [SHIFT]);
            const audit = await c.query(`SELECT entity_type, parent_type, parent_id, summary FROM public.audit_log
                                         WHERE table_name = 'shift_pay' AND record_id = $1 ORDER BY id DESC LIMIT 1`, [SHIFT]);
            expect(audit.rows[0]).toMatchObject({ entity_type: 'shift_pay', parent_type: 'job', parent_id: JOB, summary: 'Changed officer pay on a shift' });
        });
    });

    it('rejects a negative rate', async () => {
        await expect(pool.query(`UPDATE public.shift_pay SET pay_rate_cents = -1 WHERE shift_id = $1`, [SHIFT])).rejects.toThrow(/check/i);
    });

    it('pay goes with its shift', async () => {
        await pool.query(`DELETE FROM public.shifts WHERE id = $1`, [SHIFT_2]);
        expect((await pool.query(`SELECT 1 FROM public.shift_pay WHERE shift_id = $1`, [SHIFT_2])).rowCount).toBe(0);
    });
});
