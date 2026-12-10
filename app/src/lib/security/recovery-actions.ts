'use server';

import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { appUrl } from '@/lib/shared';
import { requestIp } from '@/lib/http';
import { getEntryState } from '@/lib/auth';
import { resetGate } from './reset-gate';
import { passwordRecoveryEnabled } from './recovery-flag';
import { done } from '@/lib/actions/util';
import { linkCooldown, loginAllowed } from './login-gate';
import { EMAIL_LINK_LIFETIME_MINUTES, newPasswordProblem, passwordErrorMessage } from './policy';
import { RECOVERY_COOKIE, RESET_PATH } from './entry';
import type { AuthState } from '@/lib/auth-actions';

/* ==========================================================================
   COMMAND-STAFF PASSWORD RECOVERY (SPEC-022)

   Supabase's own recovery flow: it mints, mails and verifies the token, so
   none of that is written here. What this file adds is the policy around it:

     request   validate → per-address cooldown → the sign-in rate limits →
               only owner/staff accounts are mailed → one reply for every
               outcome, so the form cannot be used to find staff addresses.
     complete  only with the recovery marker from /auth/confirm, only for
               staff, and — when an authenticator is enrolled — only from an
               aal2 session. GoTrue enforces that last rule too
               (`insufficient_aal`); we check first so the person is sent to
               /login/mfa instead of shown an error. Recovery therefore never
               reaches staff data, or a new password, without the second
               factor.
   ========================================================================== */

const secret = (fd: FormData, key: string): string => String(fd.get(key) ?? '').slice(0, 200);

export async function requestPasswordReset(_prev: AuthState, formData: FormData): Promise<AuthState> {
    if (!passwordRecoveryEnabled()) return { error: 'Password reset is not available yet. Contact dispatch to reset your password.' };
    const parsed = z.object({ email: z.email() }).safeParse({ email: String(formData.get('email') || '').trim().toLowerCase() });
    if (!parsed.success) return { error: 'Enter a valid email address.' };
    const email = parsed.data.email;

    const cooldown = await linkCooldown('reset', email);
    if (!cooldown.allowed) {
        return { error: `A reset link was sent to this address moments ago. You can ask for another in ${cooldown.retryAfter} seconds.`, retryAfter: cooldown.retryAfter };
    }
    if (!(await loginAllowed(await requestIp(), email))) return { error: 'Too many requests. Wait 15 minutes and try again.' };

    const generic: AuthState = {
        message: `If ${email} belongs to command staff, a password reset link is on its way. It works once and expires in ${EMAIL_LINK_LIFETIME_MINUTES} minutes.`,
        sentTo: email,
        retryAfter: cooldown.retryAfter
    };

    const { data: profile } = await supabaseAdmin().from('profiles').select('role').eq('email', email).maybeSingle();
    if (!profile || (profile.role !== 'owner' && profile.role !== 'staff')) return generic;

    /* The cookie-bound client runs PKCE: it leaves a verifier cookie in this
       browser, which /auth/confirm needs if the default email template is in
       use. A token_hash template (RUNBOOK) works from any device. */
    const supabase = await createSupabaseServerClient();
    const redirectTo = `${appUrl()}/auth/confirm?type=recovery&next=${encodeURIComponent(RESET_PATH)}`;
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    /* Logged, not shown: a different reply for a staff address would tell a
       stranger which addresses are staff. */
    if (error) console.error('[auth] resetPasswordForEmail failed:', error.code ?? error.message);
    return generic;
}

export async function completePasswordReset(_prev: AuthState, formData: FormData): Promise<AuthState> {
    if (!passwordRecoveryEnabled()) return { error: 'Password reset is not available yet. Contact dispatch to reset your password.' };
    const gate = await resetGate();
    if (gate) redirect(gate);
    const state = await getEntryState();
    if (state.kind !== 'ready') redirect('/login');
    const { session } = state;

    const password = secret(formData, 'password');
    const problem = newPasswordProblem(password, secret(formData, 'confirm'));
    if (problem) return { error: problem };

    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return { error: passwordErrorMessage(error.code, error.message) };

    /* A chosen password satisfies a first-sign-in flag, as in Settings. */
    if (session.mustChangePassword) {
        await supabaseAdmin().auth.admin.updateUserById(session.userId, { app_metadata: { must_change_password: false } });
    }
    /* Whoever knew the old password loses any session they had. */
    await supabase.auth.signOut({ scope: 'others' });
    (await cookies()).delete(RECOVERY_COOKIE);

    const { error: refreshError } = await supabase.auth.refreshSession();
    if (refreshError) {
        await supabase.auth.signOut();
        redirect('/login?notice=password_set');
    }
    done('/portal/security', 'Your new password is saved. Any other device signed in to this account has been signed out.');
}
