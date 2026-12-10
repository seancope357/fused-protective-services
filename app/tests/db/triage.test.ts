/* ==========================================================================
   Triage: only an emergency division is an emergency.

   Executive & VIP Close Protection (Level IV PPO) is a planned engagement:
   advance work, itineraries, escorts. Filing it as an emergency told every
   such client to call 911 first and paged the owner with "EMERGENCY — call
   now". It is now `priority`: still ahead of routine work, but not a page.
   Emergency Tactical Dispatch, and notes naming an urgent or immediate
   threat, keep their existing routing.
   ========================================================================== */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
const PREFIX = 'TRIAGE-TEST-';

d('client_quotes triage trigger', () => {
    let pool: Pool;
    let n = 0;

    const triage = async (service_division: string, notes = '') => {
        const { rows } = await pool.query(
            `INSERT INTO public.client_quotes
                 (ref_code, full_name, phone, email, service_division, armed_preference,
                  deployment_location, schedule, notes)
             VALUES ($1, 'Triage Test', '0000000000', 'triage@example.invalid', $2, 'Command Recommendation Based on Assessment',
                     'Test location', 'Test schedule', $3)
             RETURNING priority`,
            [`${PREFIX}${++n}`, service_division, notes]
        );
        return rows[0].priority;
    };

    beforeAll(async () => {
        pool = new Pool({ connectionString: url });
        await pool.query(`DELETE FROM public.client_quotes WHERE ref_code LIKE $1`, [`${PREFIX}%`]);
    });

    afterAll(async () => {
        await pool?.query(`DELETE FROM public.client_quotes WHERE ref_code LIKE $1`, [`${PREFIX}%`]);
        await pool?.end();
    });

    it('files close protection as priority, not emergency', async () => {
        expect(await triage('Executive & VIP Close Protection (Level IV PPO)')).toBe('priority');
    });

    it('keeps emergency dispatch an emergency', async () => {
        expect(await triage('Emergency Tactical Dispatch')).toBe('emergency');
    });

    it('still escalates close protection whose notes name a threat... to priority, never lower', async () => {
        expect(await triage('Executive & VIP Close Protection (Level IV PPO)', 'immediate threat')).toBe('priority');
    });

    it('leaves routine work standard and threat notes priority', async () => {
        expect(await triage('Commercial & Property Patrol')).toBe('standard');
        expect(await triage('Commercial & Property Patrol', 'Urgent: break-ins this week')).toBe('priority');
    });
});
