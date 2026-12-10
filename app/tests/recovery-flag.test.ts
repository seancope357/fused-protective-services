/* Staff password reset ships dark in production until Supabase Auth can send
   the email (RUNBOOK §6a). Local and preview keep it on so the flow stays tested. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { passwordRecoveryEnabled, routineStaffEmailLinkAllowed, staffEmailLinksEnabled } from '@/lib/security/recovery-flag';

afterEach(() => vi.unstubAllEnvs());

describe('passwordRecoveryEnabled', () => {
    it('is off in production unless explicitly enabled', () => {
        vi.stubEnv('VERCEL_ENV', 'production');
        vi.stubEnv('PASSWORD_RECOVERY_ENABLED', '');
        expect(passwordRecoveryEnabled()).toBe(false);
        vi.stubEnv('PASSWORD_RECOVERY_ENABLED', 'true');
        expect(passwordRecoveryEnabled()).toBe(true);
    });
    it('is on outside production unless explicitly disabled', () => {
        vi.stubEnv('VERCEL_ENV', 'preview');
        vi.stubEnv('PASSWORD_RECOVERY_ENABLED', '');
        expect(passwordRecoveryEnabled()).toBe(true);
        vi.stubEnv('PASSWORD_RECOVERY_ENABLED', 'false');
        expect(passwordRecoveryEnabled()).toBe(false);
    });
});

describe('staffEmailLinksEnabled', () => {
    it('retains the fallback unless password-only is enabled together with recovery', () => {
        vi.stubEnv('VERCEL_ENV', 'production');
        vi.stubEnv('STAFF_PASSWORD_ONLY', 'true');
        vi.stubEnv('PASSWORD_RECOVERY_ENABLED', '');
        expect(staffEmailLinksEnabled()).toBe(true);
        vi.stubEnv('PASSWORD_RECOVERY_ENABLED', 'true');
        expect(staffEmailLinksEnabled()).toBe(false);
        vi.stubEnv('STAFF_PASSWORD_ONLY', 'false');
        expect(staffEmailLinksEnabled()).toBe(true);
    });
    it('retires routine links only for the selected owner when hosted reset is available', () => {
        vi.stubEnv('VERCEL_ENV', 'production');
        vi.stubEnv('STAFF_PASSWORD_ONLY', 'false');
        vi.stubEnv('PORTAL_PASSWORD_ONLY_OWNER_ID', 'selected-id');
        vi.stubEnv('PASSWORD_RECOVERY_ENABLED', 'false');
        expect(routineStaffEmailLinkAllowed('owner', 'selected-id')).toBe(true);
        vi.stubEnv('PASSWORD_RECOVERY_ENABLED', 'true');
        expect(routineStaffEmailLinkAllowed('owner', 'selected-id')).toBe(false);
        expect(routineStaffEmailLinkAllowed('owner', 'other-id')).toBe(true);
        expect(routineStaffEmailLinkAllowed('staff', 'selected-id')).toBe(true);
    });
});
