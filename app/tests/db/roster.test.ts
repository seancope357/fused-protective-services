/* ==========================================================================
   SPEC-014 — the officer roster and shift assignments against real Postgres.

   RLS on `officers` and `shift_assignments` predates this spec; nothing wrote
   to either table, so nothing had proved it. This suite proves who can read
   and write each one, that every change is audited with an actor and a diff
   (20261007010000), that the UNIQUE (shift_id, officer_id) duplicate rule
   holds in the database and not only in the action, and that deactivating an
   officer leaves their assignments standing (Acceptance 2).

   It also pins what an officer can read for SPEC-021's "My shifts": their
   own assignments, shifts and jobs — and NOT sites or clients.
   ========================================================================== */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool, type PoolClient } from 'pg';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

const OWNER = '71000000-0000-4000-8000-000000000001';
const STAFF = '71000000-0000-4000-8000-000000000002';
const CLIENT_USER = '71000000-0000-4000-8000-000000000003';
const OFFICER_USER = '71000000-0000-4000-8000-000000000004';
const CLIENT = '72000000-0000-4000-8000-000000000001';
const SITE = '72000000-0000-4000-8000-000000000002';
const JOB = '73000000-0000-4000-8000-000000000001';
const SHIFT_A = '74000000-0000-4000-8000-000000000001';
const SHIFT_B = '74000000-0000-4000-8000-000000000002';
const OFF_1 = '75000000-0000-4000-8000-000000000001';
const OFF_2 = '75000000-0000-4000-8000-000000000002';
const USERS = [OWNER, STAFF, CLIENT_USER, OFFICER_USER];

d('SPEC-014 roster and assignments', () => {
    let pool: Pool;

    beforeAll(async () => {
        pool = new Pool({ connectionString: url });
        const run = (sql: string, params: unknown[] = []) => pool.query(sql, params);
        await run(`DELETE FROM auth.mfa_factors WHERE user_id = ANY($1::uuid[])`, [USERS]);
        await run(`DELETE FROM auth.users WHERE id = ANY($1::uuid[])`, [USERS]);
        await run(`DELETE FROM public.jobs WHERE id = $1`, [JOB]);
        await run(`DELETE FROM public.clients WHERE id = $1`, [CLIENT]);
        await run(`DELETE FROM public.officers WHERE id = ANY($1::uuid[])`, [[OFF_1, OFF_2]]);

        await run(`INSERT INTO public.clients (id, name, billing_email) VALUES ($1, 'Roster Client', 'roster@example.com')`, [CLIENT]);
        await run(`INSERT INTO public.sites (id, client_id, name, address_line1, city, state) VALUES ($1, $2, 'Roster Site', '1 Main St', 'Austin', 'TX')`, [SITE, CLIENT]);
        await run(`INSERT INTO public.officers (id, full_name) VALUES ($1, 'Officer One'), ($2, 'Officer Two')`, [OFF_1, OFF_2]);
        await run(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
              ($1, 'roster-owner@example.com', '{"role":"owner"}'),
              ($2, 'roster-staff@example.com', '{"role":"staff"}'),
              ($3, 'roster-client@example.com', jsonb_build_object('role','client','client_id',$5::text)),
              ($4, 'roster-officer@example.com', jsonb_build_object('role','officer','officer_id',$6::text))`,
            [OWNER, STAFF, CLIENT_USER, OFFICER_USER, CLIENT, OFF_1]);
        await run(`INSERT INTO public.jobs (id, client_id, site_id, division_quote_value, title, starts_at, ends_at, post_orders) VALUES
              ($1, $2, $3, 'x', 'Roster Job', now() + interval '1 day', now() + interval '1 day 6 hours', 'Hold the door.')`, [JOB, CLIENT, SITE]);
        await run(`INSERT INTO public.shifts (id, job_id, starts_at, ends_at, officers_required, bill_rate_cents) VALUES
              ($1, $3, now() + interval '1 day', now() + interval '1 day 6 hours', 2, 6500),
              ($2, $3, now() + interval '2 day', now() + interval '2 day 6 hours', 1, 6500)`, [SHIFT_A, SHIFT_B, JOB]);
        // Officer One is on shift A only; Officer Two on shift B only.
        await run(`INSERT INTO public.shift_assignments (shift_id, officer_id) VALUES ($1, $2), ($3, $4)`, [SHIFT_A, OFF_1, SHIFT_B, OFF_2]);
    });
    afterAll(async () => {
        await pool?.query(`DELETE FROM public.jobs WHERE id = $1`, [JOB]);
        await pool?.end();
    });

    /** Runs fn as `userId` inside a transaction that is always rolled back. */
    async function as(userId: string, fn: (c: PoolClient) => Promise<void>, aal: 'aal1' | 'aal2' = 'aal2') {
        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            await c.query('SET LOCAL ROLE authenticated');
            await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [userId]);
            await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, aal })]);
            await fn(c);
        } finally {
            await c.query('ROLLBACK').catch(() => {});
            c.release();
        }
    }

    it('a client session can read neither officers nor assignments, and cannot write either', async () => {
        await as(CLIENT_USER, async (c) => {
            expect((await c.query('SELECT id FROM public.officers')).rowCount).toBe(0);
            expect((await c.query('SELECT id FROM public.shift_assignments')).rowCount).toBe(0);
            await c.query('SAVEPOINT sp');
            await expect(c.query(`INSERT INTO public.officers (full_name) VALUES ('Mallory')`)).rejects.toThrow(/row-level security/);
            await c.query('ROLLBACK TO SAVEPOINT sp');
            await expect(c.query(`INSERT INTO public.shift_assignments (shift_id, officer_id) VALUES ($1, $2)`, [SHIFT_B, OFF_1])).rejects.toThrow(/row-level security/);
        });
    });

    it('staff with a verified factor is refused at aal1 and allowed at aal2 (20260910000008)', async () => {
        await pool.query(`INSERT INTO auth.mfa_factors (user_id, status) VALUES ($1, 'verified')`, [STAFF]);
        try {
            await as(STAFF, async (c) => {
                expect((await c.query('SELECT id FROM public.officers WHERE id = ANY($1::uuid[])', [[OFF_1, OFF_2]])).rowCount).toBe(0);
                expect((await c.query('SELECT id FROM public.shift_assignments WHERE shift_id = $1', [SHIFT_A])).rowCount).toBe(0);
                await expect(c.query(`INSERT INTO public.shift_assignments (shift_id, officer_id) VALUES ($1, $2)`, [SHIFT_B, OFF_1])).rejects.toThrow(/row-level security/);
            }, 'aal1');
            await as(STAFF, async (c) => {
                expect((await c.query('SELECT id FROM public.officers WHERE id = ANY($1::uuid[])', [[OFF_1, OFF_2]])).rowCount).toBe(2);
                expect((await c.query('SELECT id FROM public.shift_assignments WHERE shift_id = ANY($1::uuid[])', [[SHIFT_A, SHIFT_B]])).rowCount).toBe(2);
            }, 'aal2');
        } finally {
            await pool.query(`DELETE FROM auth.mfa_factors WHERE user_id = $1`, [STAFF]);
        }
    });

    it('creating, editing and deactivating an officer is audited with the actor and the diff', async () => {
        await as(OWNER, async (c) => {
            const { rows: [o] } = await c.query(`INSERT INTO public.officers (full_name, phone) VALUES ('Audit Officer', '512-555-0100') RETURNING id`);
            await c.query(`UPDATE public.officers SET phone = '512-555-0199' WHERE id = $1`, [o.id]);
            await c.query(`UPDATE public.officers SET active = false WHERE id = $1`, [o.id]);
            const { rows } = await c.query(`SELECT action, entity_type, actor_id, actor_role, summary, changes FROM public.audit_log WHERE record_id = $1 ORDER BY id`, [o.id]);
            expect(rows.map((r) => r.action)).toEqual(['insert', 'update', 'update']);
            expect(rows.every((r) => r.entity_type === 'officer' && r.actor_id === OWNER && r.actor_role === 'owner')).toBe(true);
            expect(rows[0].summary).toBe('Created officer Audit Officer');
            expect(rows[1].changes.phone).toEqual({ old: '512-555-0100', new: '512-555-0199' });
            expect(rows[2].changes.active).toEqual({ old: true, new: false });
        });
    });

    it('assigning and removing is audited on the job\'s timeline, by officer name', async () => {
        await as(OWNER, async (c) => {
            const { rows: [a] } = await c.query(`INSERT INTO public.shift_assignments (shift_id, officer_id) VALUES ($1, $2) RETURNING id`, [SHIFT_A, OFF_2]);
            await c.query(`DELETE FROM public.shift_assignments WHERE id = $1`, [a.id]);
            const { rows } = await c.query(`SELECT action, entity_type, parent_type, parent_id, actor_id, summary FROM public.audit_log WHERE record_id = $1 ORDER BY id`, [a.id]);
            expect(rows).toEqual([
                { action: 'insert', entity_type: 'shift_assignment', parent_type: 'job', parent_id: JOB, actor_id: OWNER, summary: 'Assigned Officer Two to a shift' },
                { action: 'delete', entity_type: 'shift_assignment', parent_type: 'job', parent_id: JOB, actor_id: OWNER, summary: 'Removed Officer Two from a shift' }
            ]);
        });
    });

    it('the same officer cannot be assigned twice to one shift (23505, mapped to wording in the action)', async () => {
        await as(OWNER, async (c) => {
            await expect(c.query(`INSERT INTO public.shift_assignments (shift_id, officer_id) VALUES ($1, $2)`, [SHIFT_A, OFF_1])).rejects.toMatchObject({ code: '23505' });
        });
    });

    it('deactivating an officer leaves their existing assignments intact (Acceptance 2)', async () => {
        await as(OWNER, async (c) => {
            await c.query(`UPDATE public.officers SET active = false WHERE id = $1`, [OFF_1]);
            const { rows } = await c.query(`SELECT a.shift_id, o.active FROM public.shift_assignments a JOIN public.officers o ON o.id = a.officer_id WHERE a.officer_id = $1`, [OFF_1]);
            expect(rows).toEqual([{ shift_id: SHIFT_A, active: false }]);
        });
    });

    it('an officer reads only their own officer row, assignments, shifts and job', async () => {
        await as(OFFICER_USER, async (c) => {
            expect((await c.query('SELECT id FROM public.officers')).rows.map((r) => r.id)).toEqual([OFF_1]);
            expect((await c.query('SELECT shift_id FROM public.shift_assignments')).rows.map((r) => r.shift_id)).toEqual([SHIFT_A]);
            expect((await c.query('SELECT id FROM public.shifts WHERE job_id = $1', [JOB])).rows.map((r) => r.id)).toEqual([SHIFT_A]);
            const job = await c.query('SELECT title, post_orders, site_id FROM public.jobs WHERE id = $1', [JOB]);
            expect(job.rows).toEqual([{ title: 'Roster Job', post_orders: 'Hold the door.', site_id: SITE }]);
        }, 'aal1');
    });

    /* SPEC-021 is built on this: the site address is NOT readable by an
       officer under current RLS, so "My shifts" must not promise one. If a
       later migration grants it, this test is the one to update. */
    it('an officer cannot read sites or clients, even for a job they are on', async () => {
        await as(OFFICER_USER, async (c) => {
            expect((await c.query('SELECT id FROM public.sites WHERE id = $1', [SITE])).rowCount).toBe(0);
            expect((await c.query('SELECT id FROM public.clients WHERE id = $1', [CLIENT])).rowCount).toBe(0);
        }, 'aal1');
    });

    it('an officer cannot assign, unassign or reassign themselves', async () => {
        await as(OFFICER_USER, async (c) => {
            await c.query('SAVEPOINT sp');
            await expect(c.query(`INSERT INTO public.shift_assignments (shift_id, officer_id) VALUES ($1, $2)`, [SHIFT_B, OFF_1])).rejects.toThrow(/row-level security/);
            await c.query('ROLLBACK TO SAVEPOINT sp');
            expect((await c.query(`DELETE FROM public.shift_assignments WHERE officer_id = $1`, [OFF_1])).rowCount).toBe(0);
            await c.query('SAVEPOINT sp2');
            // assignments_officer_clock allows UPDATE of their own row, but never onto another officer.
            await expect(c.query(`UPDATE public.shift_assignments SET officer_id = $1 WHERE officer_id = $2`, [OFF_2, OFF_1])).rejects.toThrow(/row-level security/);
            await c.query('ROLLBACK TO SAVEPOINT sp2');
            expect((await c.query(`UPDATE public.shift_assignments SET status = 'confirmed' WHERE officer_id = $1`, [OFF_2])).rowCount).toBe(0);
        }, 'aal1');
    });
});
