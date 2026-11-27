import { isProduction } from '@/lib/env';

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
