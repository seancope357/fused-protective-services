import { isProduction } from '@/lib/env';
import { matchesPasswordOnlyOwner } from './policy';

/** Staff password reset (SPEC-022). Off in production until Supabase Auth can
    deliver the email (custom SMTP + redirect URL, RUNBOOK §6a); then set
    PASSWORD_RECOVERY_ENABLED=true on the portal project. On elsewhere, so the
    flow stays tested, unless explicitly set to false. */
export function passwordRecoveryEnabled(): boolean {
    const flag = String(process.env.PASSWORD_RECOVERY_ENABLED ?? '').trim().toLowerCase();
    if (flag === 'true') return true;
    if (flag === 'false') return false;
    return !isProduction();
}

/** Turn off routine staff email links only after recovery is enabled and tested. */
export function staffEmailLinksEnabled(): boolean {
    return String(process.env.STAFF_PASSWORD_ONLY ?? '').trim().toLowerCase() !== 'true' || !passwordRecoveryEnabled();
}

export function routineStaffEmailLinkAllowed(role: string, userId?: string): boolean {
    return staffEmailLinksEnabled() && (!passwordRecoveryEnabled() ||
        !matchesPasswordOnlyOwner(role, userId, process.env.PORTAL_PASSWORD_ONLY_OWNER_ID));
}
