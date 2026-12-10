/* ==========================================================================
   SESSION AND MFA POLICY — pure decisions
   The proxy asks these questions on every request. Keeping them pure makes
   the policy testable and the proxy small.
   ========================================================================== */

export const SESSION = {
    /** Sign out after this much inactivity. */
    idleMs: 8 * 60 * 60 * 1000,
    /** Sign out this long after sign-in regardless of activity. */
    absoluteMs: 72 * 60 * 60 * 1000
};

export type SessionMarks = { startedAt: number | null; lastSeenAt: number | null };

export type SessionVerdict = 'ok' | 'idle_expired' | 'absolute_expired' | 'fresh';

/** `fresh` means no marks yet (first request after sign-in): set them. */
export function evaluateSession(marks: SessionMarks, now: number): SessionVerdict {
    if (marks.startedAt === null || marks.lastSeenAt === null) return 'fresh';
    if (now - marks.startedAt > SESSION.absoluteMs) return 'absolute_expired';
    if (now - marks.lastSeenAt > SESSION.idleMs) return 'idle_expired';
    return 'ok';
}

export type MfaState = { role: string | null; userId?: string; hasVerifiedFactor: boolean | null; currentLevel: string | null; nextLevel: string | null };

export type MfaVerdict = 'ok' | 'challenge' | 'enroll';

/** Match at most two explicitly configured Auth user IDs, never an email or a role-wide switch. */
export function matchesPasswordOnlyOwner(role: string | null, userId: string | undefined, configuredIds?: string): boolean {
    if (role !== 'owner' || !userId || !configuredIds) return false;
    const ids = configuredIds.split(',').map(id => id.trim());
    return ids.length <= 2 && ids.includes(userId);
}

export function evaluateMfa(state: MfaState, passwordOnlyOwnerId?: string): MfaVerdict {
    const staff = state.role === 'owner' || state.role === 'staff';
    if (!staff) return 'ok';
    if (state.hasVerifiedFactor) {
        return state.currentLevel === 'aal2' ? 'ok' : 'challenge';
    }
    if (state.currentLevel === 'aal1' && state.hasVerifiedFactor === false && state.nextLevel !== 'aal2' &&
        matchesPasswordOnlyOwner(state.role, state.userId, passwordOnlyOwnerId)) return 'ok';
    return 'enroll';
}

/** Paths a signed-in user may reach regardless of MFA state. */
export const MFA_EXEMPT_PATHS = ['/login/mfa', '/portal/security', '/auth/signout', '/auth/confirm'];

export const isMfaExempt = (path: string): boolean => MFA_EXEMPT_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

/* ---------- Login rate limit ---------- */

export const LOGIN_LIMITS = {
    perIp: 10,
    perEmail: 5,
    windowSeconds: 15 * 60
};

/* ---------- Emailed links (SPEC-022) ---------- */

/** How long a sign-in or reset link works. Mirrors `otp_expiry` in
    supabase/config.toml (seconds); tests/entry.test.ts fails if they drift.
    The hosted project must match — see docs/RUNBOOK.md. */
export const EMAIL_LINK_LIFETIME_MINUTES = 60;

/** One emailed link per address per this many seconds, enforced server-side
    for every address before any account lookup, and shown as the Resend
    countdown. Equals Supabase's hosted default per-user email interval. */
export const EMAIL_LINK_COOLDOWN_SECONDS = 60;

/* ---------- Passwords ----------
   One rule for a new password, shared by "Change my password" and the
   first-sign-in welcome page (SPEC-012), so the two can never disagree. */

/** Shortest password the portal accepts. Stricter than Supabase's own minimum,
    which is configured per project and cannot be relied on to match. */
export const MIN_PASSWORD_LENGTH = 12;

/** Why a new password is refused, in words for the person typing it, or null
    when it is acceptable. Never echoes the password. */
export function newPasswordProblem(password: string, confirm: string): string | null {
    if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
    if (password !== confirm) return 'The two passwords do not match.';
    return null;
}

/** GoTrue refusals of a new password, reworded for the person at the form.
    The raw message is developer phrasing and, for weak_password, lists rule
    names. Shared by Settings, the welcome page and password recovery. */
export function passwordErrorMessage(code: string | undefined, fallback: string): string {
    if (code === 'same_password') return 'Choose a password different from the one you have now.';
    if (code === 'weak_password') return 'That password is too easy to guess. Try a longer one.';
    if (code === 'reauthentication_needed' || code === 'insufficient_aal') return 'For your security, sign out, sign in again, then set your password.';
    return `Could not change the password: ${fallback}`;
}

/* ---------- First sign-in ---------- */

/** True when an account still on a temporary password must be sent to
    /portal/welcome (SPEC-012). Enforced in the proxy, which runs on every
    request including client-side navigations — a shared layout does not
    re-render on those, so a layout-only check could be skipped by tapping a
    nav link. MFA-exempt paths are left alone so two-factor enrolment and
    sign-out always work. */
export function needsInitialPassword(appMetadata: Record<string, unknown> | null | undefined, path: string): boolean {
    if (appMetadata?.must_change_password !== true) return false;
    if (path !== '/portal' && !path.startsWith('/portal/')) return false;
    return path !== '/portal/welcome' && !isMfaExempt(path);
}
