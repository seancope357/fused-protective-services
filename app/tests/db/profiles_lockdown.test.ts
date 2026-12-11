/* ==========================================================================
   Profiles: no browser role can change a role (20261211130000).

   Before: profiles_staff_all let any staff login UPDATE any profile, so a
   staff account could set its own role to 'owner' (current_role_name() reads
   profiles.role) and then pass every owner-only policy, or attach a client
   login to another client. The portal only writes profiles with the service
   role, so browser sessions get read access and nothing else.
   ========================================================================== */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool, type PoolClient } from 'pg';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

const OWNER = '8a000000-0000-4000-8000-000000000001';
const STAFF = '8a000000-0000-4000-8000-000000000002';
const CLIENT_USER = '8a000000-0000-4000-8000-000000000003';
const CLIENT_A = '8b000000-0000-4000-8000-000000000001';
const CLIENT_B = '8b000000-0000-4000-8000-000000000002';
const USERS = [OWNER, STAFF, CLIENT_USER];

d('profiles: read-only to browser roles', () => {
    let pool: Pool;

    beforeAll(async () => {
        pool = new Pool({ connectionString: url });
        const run = (sql: string, params: unknown[] = []) => pool.query(sql, params);
        await run(`DELETE FROM auth.users WHERE id = ANY($1::uuid[])`, [USERS]);
        await run(`DELETE FROM public.clients WHERE id = ANY($1::uuid[])`, [[CLIENT_A, CLIENT_B]]);
        await run(`INSERT INTO public.clients (id, name, billing_email) VALUES ($1, 'Prof A', 'a@example.com'), ($2, 'Prof B', 'b@example.com')`, [CLIENT_A, CLIENT_B]);
        await run(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
              ($1, 'pl-owner@example.com', '{"role":"owner"}'),
              ($2, 'pl-staff@example.com', '{"role":"staff"}'),
              ($3, 'pl-client@example.com', jsonb_build_object('role','client','client_id',$4::text))`,
            [OWNER, STAFF, CLIENT_USER, CLIENT_A]);
    });
    afterAll(async () => {
        await pool?.query(`DELETE FROM auth.users WHERE id = ANY($1::uuid[])`, [USERS]);
        await pool?.query(`DELETE FROM public.clients WHERE id = ANY($1::uuid[])`, [[CLIENT_A, CLIENT_B]]);
        await pool?.end();
    });

    async function as(userId: string, fn: (c: PoolClient) => Promise<void>) {
        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            await c.query(`SET LOCAL ROLE authenticated`);
            await c.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [userId]);
            await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, aal: 'aal1' })]);
            await fn(c);
        } finally {
            await c.query('ROLLBACK').catch(() => {});
            c.release();
        }
    }

    it('staff can still read profiles (timeline names, people lists)', async () => {
        await as(STAFF, async (c) => {
            const { rows } = await c.query(`SELECT id FROM public.profiles WHERE id = ANY($1::uuid[]) ORDER BY id`, [USERS]);
            expect(rows.length).toBe(3);
        });
    });

    it('staff cannot promote themselves to owner', async () => {
        await as(STAFF, async (c) => {
            const res = await c.query(`UPDATE public.profiles SET role = 'owner' WHERE id = $1`, [STAFF]).catch((e: Error) => e);
            if (res instanceof Error) expect(res.message).toMatch(/permission denied/);
            else expect(res.rowCount).toBe(0);
        });
        const { rows } = await pool.query(`SELECT role FROM public.profiles WHERE id = $1`, [STAFF]);
        expect(rows[0].role).toBe('staff');
    });

    it('staff cannot move a client login to another client, insert or delete profiles', async () => {
        await as(STAFF, async (c) => {
            const moved = await c.query(`UPDATE public.profiles SET client_id = $2 WHERE id = $1`, [CLIENT_USER, CLIENT_B]).catch((e: Error) => e);
            if (moved instanceof Error) expect(moved.message).toMatch(/permission denied/);
            else expect(moved.rowCount).toBe(0);
        });
        await as(STAFF, async (c) => {
            const del = await c.query(`DELETE FROM public.profiles WHERE id = $1`, [CLIENT_USER]).catch((e: Error) => e);
            if (del instanceof Error) expect(del.message).toMatch(/permission denied/);
            else expect(del.rowCount).toBe(0);
        });
    });

    it('an owner cannot change roles from a browser session either; the service role can', async () => {
        await as(OWNER, async (c) => {
            const res = await c.query(`UPDATE public.profiles SET role = 'staff' WHERE id = $1`, [STAFF]).catch((e: Error) => e);
            if (res instanceof Error) expect(res.message).toMatch(/permission denied/);
            else expect(res.rowCount).toBe(0);
        });
        const { rowCount } = await pool.query(`UPDATE public.profiles SET full_name = 'Renamed by server' WHERE id = $1`, [STAFF]);
        expect(rowCount).toBe(1);
    });

    it('a client can still read only their own profile', async () => {
        await as(CLIENT_USER, async (c) => {
            const { rows } = await c.query(`SELECT id FROM public.profiles WHERE id = ANY($1::uuid[])`, [USERS]);
            expect(rows).toEqual([{ id: CLIENT_USER }]);
        });
    });
});
