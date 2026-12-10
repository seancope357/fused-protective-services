/* ==========================================================================
   PORTAL ENTRY — pure decisions (SPEC-022)
   Where a person goes after they prove who they are, which notice the entry
   screens show, and the one rule for redirect targets. No I/O, so every
   branch is unit-tested and the pages stay thin.
   ========================================================================== */

import { SESSION } from './policy';

export type EntryRole = 'owner' | 'staff' | 'client' | 'officer';

const BASE = 'http://entry.invalid';

/**
 * A same-origin path safe to redirect to, or null. Untrusted input: it arrives
 * in a query string or a form. Browsers treat `\` like `/` and strip tabs and
 * newlines from URLs, so `/\evil` and `/\t/evil` are protocol-relative in
 * practice; percent-encoded slashes are refused too because some routers
 * decode them before matching. Final check: resolving against a dummy origin
 * must not leave it.
 */
export function safeNextPath(value: unknown): string | null {
    if (typeof value !== 'string' || value.length === 0 || value.length > 2000) return null;
    if (!value.startsWith('/') || value.startsWith('//')) return null;
    if (/[\\\u0000-\u0020\u007f]/.test(value)) return null;
    if (/%(2f|5c)/i.test(value)) return null;
    try {
        const u = new URL(value, BASE);
        return u.origin === BASE ? value : null;
    } catch {
        return null;
    }
}

export const homeFor = (role: EntryRole): string =>
    role === 'owner' || role === 'staff' ? '/portal' : role === 'client' ? '/client' : '/officer';

const inArea = (path: string, area: string) => {
    const bare = path.split(/[?#]/, 1)[0];
    return bare === area || bare.startsWith(`${area}/`);
};

/** Where a signed-in person goes: `next` when it is safe and inside their own
    area, otherwise home. A client is never sent to a staff URL only to be
    bounced from it. */
export function destinationFor(role: EntryRole, next: unknown): string {
    const home = homeFor(role);
    const safe = safeNextPath(next);
    return safe && inArea(safe, home) ? safe : home;
}

/* ---------- Notices on the entry screens ----------
   Coded only. A public page that echoed `?msg=` would let anyone send a link
   that shows "call this number to verify your account" under our logo. */

export type EntryNotice = { tone: 'good' | 'warn' | 'bad'; text: string };
export type EntryParams = { reason?: string; error?: string; notice?: string; unscoped?: string };

const hours = (ms: number) => `${ms / 3_600_000} hours`;

const NOTICES: Record<string, EntryNotice> = {
    'reason:idle_expired': { tone: 'warn', text: `You were signed out after ${hours(SESSION.idleMs)} without activity. Sign in again to continue.` },
    'reason:absolute_expired': { tone: 'warn', text: `Sessions last ${hours(SESSION.absoluteMs)} at most, so you were signed out. Sign in again to continue.` },
    'error:expired_link': { tone: 'warn', text: 'That link has expired or was already used. Links work once. Request a new one below.' },
    'error:invalid_link': { tone: 'bad', text: 'That link is incomplete. Open it straight from the email, or request a new one below.' },
    'error:link_other_device': { tone: 'warn', text: 'Open the reset link in the same browser you requested it from, or request a new one here.' },
    'error:reset_expired': { tone: 'warn', text: 'Your password reset window has ended. Request a new reset link.' },
    'error:staff_password_required': { tone: 'warn', text: 'Sign in with your password and authenticator. If you don’t remember your password, use Forgot password.' },
    'notice:password_set': { tone: 'good', text: 'Your password is set. Sign in again with your new password.' },
    'notice:signed_out': { tone: 'good', text: 'You are signed out.' }
};

export function entryNotice(params: EntryParams): EntryNotice | null {
    if (params.unscoped) return { tone: 'warn', text: 'Your account is not linked to a client yet, so there is nothing to show. Contact dispatch and we will link it.' };
    for (const key of ['reason', 'error', 'notice'] as const) {
        const value = params[key];
        if (value && NOTICES[`${key}:${value}`]) return NOTICES[`${key}:${value}`];
    }
    return null;
}

/* ---------- Sign-in method ---------- */

/** Where the recovery email and invite flows send someone after they sign in. */
export type LoginMethod = 'link' | 'staff';
export const parseLoginMethod = (v: unknown): LoginMethod | null => (v === 'staff' || v === 'link' ? v : null);

/** The screen the recovery flow ends on. */
export const RESET_PATH = '/login/reset';
/** httpOnly marker set by /auth/confirm for a recovery link; only opens the
    reset screen, which still requires an aal2 session when a factor exists. */
export const RECOVERY_COOKIE = 'fps_recovery';
export const RECOVERY_WINDOW_S = 15 * 60;
/** Cookies a sign-out or a new sign-in clears so no state leaks between sessions. */
export const SESSION_COOKIES = ['fps_session_start', 'fps_last_seen', 'fps_mfa_ok'] as const;
