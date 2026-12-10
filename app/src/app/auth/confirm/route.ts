import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { safeNextPath, RESET_PATH, RECOVERY_COOKIE, RECOVERY_WINDOW_S, SESSION_COOKIES } from '@/lib/security/entry';
import { routineStaffEmailLinkAllowed, staffEmailLinksEnabled } from '@/lib/security/recovery-flag';

/** A redirect with a relative Location: the browser resolves it against the
    URL it actually used, so the target can never be another origin and the
    session cookies set here stay on the host that receives them. */
function go(path: string): NextResponse {
    return new NextResponse(null, { status: 307, headers: { Location: path } });
}

const OTP_TYPES: readonly EmailOtpType[] = ['magiclink', 'recovery', 'invite', 'email', 'signup', 'email_change'];

/**
 * Email-link landing (SPEC-022). Two shapes reach it:
 *   token_hash + type   our own magic links, and a custom Supabase template
 *   code (+ type)       Supabase's default template under PKCE: the code is
 *                       exchanged with the verifier cookie the request left
 *                       in this browser, so it only works where it was asked
 * A recovery link always ends on the reset screen, whatever `next` says; the
 * reset screen itself requires two-factor before a new password is accepted.
 */
export async function GET(request: NextRequest) {
    const url = new URL(request.url);
    const tokenHash = url.searchParams.get('token_hash');
    const code = url.searchParams.get('code');
    const rawType = url.searchParams.get('type');
    const type = OTP_TYPES.includes(rawType as EmailOtpType) ? (rawType as EmailOtpType) : null;
    const recovery = type === 'recovery';
    const target = recovery ? RESET_PATH : (safeNextPath(url.searchParams.get('next')) ?? '/');
    /* A failed reset link lands where a new one can be requested. */
    const toLogin = (error: string) => go(`${recovery ? '/login/forgot' : '/login'}?error=${error}`);

    if (rawType !== null && type === null) return toLogin('invalid_link');
    /* Supabase's verify endpoint reports a used or expired link this way. */
    if (url.searchParams.get('error_code') || url.searchParams.get('error')) return toLogin('expired_link');
    const supabase = await createSupabaseServerClient();
    if (tokenHash && type) {
        const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
        if (error) {
            console.error('[auth] verifyOtp failed:', error.message);
            return toLogin('expired_link');
        }
    } else if (code) {
        const hasVerifier = request.cookies.getAll().some((c) => c.name.endsWith('-code-verifier'));
        if (!hasVerifier) return toLogin('link_other_device');
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) {
            console.error('[auth] code exchange failed:', error.message);
            return toLogin('expired_link');
        }
    } else {
        return toLogin('invalid_link');
    }

    /* The cutover also refuses previously issued routine staff links. An
       unfinished invitation and the dedicated reset flow remain valid. */
    if (!recovery && (!staffEmailLinksEnabled() || process.env.PORTAL_PASSWORD_ONLY_OWNER_ID)) {
        const { getSession } = await import('@/lib/auth');
        const session = await getSession();
        if ((session?.role === 'owner' || session?.role === 'staff') && !session.mustChangePassword &&
            !routineStaffEmailLinkAllowed(session.role, session.userId)) {
            await supabase.auth.signOut({ scope: 'local' });
            return toLogin('staff_password_required');
        }
    }

    const response = go(target);
    /* A new session starts a new lifetime clock and a new MFA check. */
    for (const name of SESSION_COOKIES) response.cookies.delete(name);
    if (recovery) {
        response.cookies.set(RECOVERY_COOKIE, '1', {
            httpOnly: true,
            sameSite: 'lax',
            secure: url.protocol === 'https:',
            path: '/',
            maxAge: RECOVERY_WINDOW_S
        });
    }
    return response;
}
