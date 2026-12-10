'use server';

import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { getEntryState } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { publicSender, emailConfigured, sendEmail } from '@/lib/transports';
import { appUrl, site } from '@/lib/shared';
import { logNotification } from '@/lib/notifications/log';
import { inviteConfirmationAllowed, linkCooldown } from '@/lib/security/login-gate';
import { confirmOwnPassword } from '@/lib/security/confirm-password';
import { EMAIL_LINK_LIFETIME_MINUTES } from '@/lib/security/policy';
import { requestIp } from '@/lib/http';
import { done, str } from './util';

const SETTINGS = '/portal/settings';
const fields = z.object({ email: z.email(), fullName: z.string().min(1).max(200) });
const role = 'staff' as const;

/** An owner must confirm their password for each invitation. This form cannot
 * create another owner or change an existing account's role. */
export async function inviteStaff(formData: FormData): Promise<void> {
    const state = await getEntryState();
    if (state.kind !== 'ready' || state.session.role !== 'owner' || state.mfa !== 'ok' || state.session.mustChangePassword || !state.session.email) {
        done(SETTINGS, 'Only a signed-in owner with completed account setup can invite staff.', 'bad');
    }
    if (formData.getAll('role').some(value => value !== role)) done(SETTINGS, 'This form invites staff only.', 'bad');
    const input = fields.safeParse({ email: str(formData, 'email', 254).toLowerCase(), fullName: str(formData, 'full_name', 200) });
    if (!input.success) done(SETTINGS, 'Enter a name and email address.', 'bad');
    const { email, fullName } = input.data;
    const password = formData.get('owner_password');
    if (typeof password !== 'string' || !password.length || password.length > 200) done(SETTINGS, 'Enter your current portal password.', 'bad');
    if (!(await inviteConfirmationAllowed(await requestIp(), state.session.userId))) {
        done(SETTINGS, 'Too many password confirmation attempts. Wait 15 minutes and try again.', 'warn');
    }
    if (!(await confirmOwnPassword(state.session.userId, state.session.email, password))) {
        done(SETTINGS, 'Could not confirm your password. No invitation was sent.', 'bad');
    }
    const from = publicSender();
    if (!from || !emailConfigured()) done(SETTINGS, 'Invite email is not available. Nothing was sent or changed.', 'bad');
    const cooldown = await linkCooldown('invite', email);
    if (!cooldown.allowed) done(SETTINGS, `Wait ${cooldown.retryAfter} seconds before sending another invite to this address.`, 'warn');

    const admin = supabaseAdmin();
    const { data: profile, error: readError } = await admin.from('profiles').select('id, role').eq('email', email).maybeSingle();
    if (readError) done(SETTINGS, 'Could not check that email address. No invitation was sent.', 'bad');
    let expectedId: string;
    if (profile) {
        const { data, error } = await admin.auth.admin.getUserById(profile.id);
        if (error || profile.role !== role || data.user?.email !== email || data.user.app_metadata?.staff_invited !== true || data.user.app_metadata?.must_change_password !== true) {
            done(SETTINGS, 'That address already has an account. Its role and access were not changed.', 'bad');
        }
        expectedId = profile.id;
    } else {
        const { data, error } = await admin.auth.admin.createUser({
            email,
            password: `Aa9!${randomBytes(32).toString('base64url')}`,
            email_confirm: true,
            user_metadata: { role, full_name: fullName },
            app_metadata: { must_change_password: true, staff_invited: true }
        });
        if (error || !data.user) done(SETTINGS, 'Could not create the account. No invitation was sent.', 'bad');
        expectedId = data.user.id;
    }

    const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    if (error || data.user?.id !== expectedId || !data.properties?.hashed_token) {
        done(SETTINGS, 'The account is pending, but its invite link could not be created. Submit again to resend.', 'bad');
    }
    const url = new URL('/auth/confirm', appUrl());
    url.search = new URLSearchParams({ token_hash: data.properties.hashed_token, type: 'magiclink', next: '/portal/welcome' }).toString();
    const subject = `Set up your ${site.shortName} portal account`;
    const result = await sendEmail({
        from, to: email, subject,
        text: `You’ve been invited to the ${site.name} portal. Open this one-time link to set up your authenticator and choose your password:\n\n${url.href}\n\nThis link expires in ${EMAIL_LINK_LIFETIME_MINUTES} minutes. If you weren’t expecting this, ignore the email.`
    });
    // The notification ledger groups all command recipients under its existing owner audience.
    await logNotification({ trigger: 'auth_staff_invite', channel: 'email', recipient: email, recipientRole: 'owner', subject, result });
    if (!result.ok) done(SETTINGS, 'The account is pending, but the invite could not be sent. Submit again to resend.', 'bad');
    done(SETTINGS, `Setup link sent to ${email}.`);
}
