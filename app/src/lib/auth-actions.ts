'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendEmail, publicSender } from '@/lib/transports';
import { appUrl, site } from '@/lib/shared';
import { logNotification } from '@/lib/notifications/log';
import { cookies } from 'next/headers';
import { linkCooldown, loginAllowed } from '@/lib/security/login-gate';
import { EMAIL_LINK_LIFETIME_MINUTES } from '@/lib/security/policy';
import { safeNextPath, SESSION_COOKIES } from '@/lib/security/entry';
import { requestIp } from '@/lib/http';
import { routineStaffEmailLinkAllowed } from '@/lib/security/recovery-flag';
import { dispatchContactText, getDispatchPhone } from '@/lib/dispatch-line';

/** `sentTo` and `retryAfter` drive the "sent to … / Resend in N s" panel
    (SPEC-022). Both are identical whether or not the address has an account. */
export type AuthState = { error?: string; message?: string; sentTo?: string; retryAfter?: number };

const safeNext = (value: unknown): string => safeNextPath(value) ?? '/';

/** A fresh sign-in starts a fresh session clock (the proxy re-marks it). */
async function clearSessionMarks() {
    const jar = await cookies();
    for (const name of SESSION_COOKIES) jar.delete(name);
}

const cooldownError = (seconds: number): AuthState => ({
    error: `A link was sent to this address moments ago. You can ask for another in ${seconds} seconds.`,
    retryAfter: seconds
});

/** Owner and staff: email + password. */
export async function signInWithPassword(_prev: AuthState, formData: FormData): Promise<AuthState> {
    const parsed = z.object({ email: z.email(), password: z.string().min(1) }).safeParse({
        email: formData.get('email'),
        password: formData.get('password')
    });
    if (!parsed.success) return { error: 'Enter your email and password.' };
    if (!(await loginAllowed(await requestIp(), parsed.data.email))) {
        return { error: 'Too many sign-in attempts. Wait 15 minutes and try again.' };
    }

    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signInWithPassword(parsed.data);
    if (error) return { error: 'That email and password do not match.' };
    await clearSessionMarks();
    /* Staff with an authenticator go to the challenge; the proxy enforces the
       rest, this only makes the first hop direct. */
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const next = safeNextPath(formData.get('next')) ?? '/portal';
    if (factors?.totp?.some((f) => f.status === 'verified')) redirect(`/login/mfa?next=${encodeURIComponent(next)}`);
    redirect(next);
}

/**
 * Clients and officers: a magic link, minted server-side and sent through our
 * own verified sender so the email is branded and deliverable to anyone. The
 * response never reveals whether the address has an account.
 */
export async function requestMagicLink(_prev: AuthState, formData: FormData): Promise<AuthState> {
    const parsed = z.object({ email: z.email() }).safeParse({ email: String(formData.get('email') || '').trim().toLowerCase() });
    if (!parsed.success) return { error: 'Enter a valid email address.' };
    const email = parsed.data.email;

    const from = publicSender();
    if (!from) {
        console.error('[auth] DISPATCH_ALERT_FROM is not a verified sender; magic links cannot be delivered.');
        return { error: 'Sign-in email is not configured yet. Please contact dispatch.' };
    }
    /* Both limits run for every address before the account lookup, so neither
       refusal reveals whether the account exists. */
    const cooldown = await linkCooldown('link', email);
    if (!cooldown.allowed) return cooldownError(cooldown.retryAfter);
    if (!(await loginAllowed(await requestIp(), email))) return { error: 'Too many requests. Wait 15 minutes and try again.' };
    const generic: AuthState = { message: `If ${email} has portal access, a sign-in link is on its way. It works once and expires in ${EMAIL_LINK_LIFETIME_MINUTES} minutes.`, sentTo: email, retryAfter: cooldown.retryAfter };

    const admin = supabaseAdmin();
    const { data: profile } = await admin.from('profiles').select('id, role').eq('email', email).maybeSingle();
    if (!profile) return generic;
    if (profile.role === 'owner' || profile.role === 'staff') {
        if (!routineStaffEmailLinkAllowed(profile.role, profile.id)) {
            // Even after cutover, an unfinished account can resume its one-time setup.
            const { data, error } = await admin.auth.admin.getUserById(profile.id);
            if (error || data.user?.email !== email || data.user.app_metadata?.must_change_password !== true) return generic;
        }
    }

    const next = safeNext(formData.get('next'));
    const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    if (error || !data?.properties?.hashed_token) {
        console.error('[auth] generateLink failed:', error);
        return generic;
    }

    const link = `${appUrl()}/auth/confirm?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=magiclink&next=${encodeURIComponent(next)}`;
    const subject = `Your ${site.shortName} portal sign-in link`;
    const text = `Use this link to sign in to the ${site.name} portal:\n\n${link}\n\nIt expires in ${EMAIL_LINK_LIFETIME_MINUTES} minutes and works once. If you did not request it, ignore this email.\n\n${dispatchContactText(await getDispatchPhone())}`;
    const html = `<div style="font-family:Outfit,system-ui,sans-serif;background:#090a09;color:#f5f5f4;padding:32px 16px"><div style="max-width:520px;margin:0 auto;background:#111211;border:1px solid rgba(186,152,87,0.35);border-radius:14px;padding:28px"><p style="margin:0 0 6px;font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#c6a25c;font-weight:800">${site.name}</p><h1 style="margin:0 0 14px;font-size:20px;color:#fff">Sign in to your portal</h1><p style="margin:0 0 20px;color:#a8a29e;font-size:15px;line-height:1.6">This link expires in ${EMAIL_LINK_LIFETIME_MINUTES} minutes and works once.</p><p style="margin:0 0 20px"><a href="${link}" style="display:inline-block;background:#c6a25c;color:#050504;font-weight:800;padding:12px 22px;border-radius:8px;text-decoration:none">Open the portal</a></p><p style="margin:0;font-size:12px;color:#8f8a86">If you did not request this, ignore this email.</p></div></div>`;

    const result = await sendEmail({ from, to: email, subject, text, html });
    await logNotification({
        trigger: 'auth_magic_link',
        channel: 'email',
        recipient: email,
        recipientRole: profile.role === 'officer' ? 'officer' : profile.role === 'client' ? 'client' : 'owner',
        subject,
        result
    });
    if (!result.ok) return { error: 'We could not send the sign-in email right now. Please try again or call dispatch.' };
    return generic;
}

export async function signOut(): Promise<void> {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
    redirect('/login');
}
