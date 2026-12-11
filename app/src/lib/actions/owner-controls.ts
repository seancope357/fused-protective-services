'use server';

import { redirect } from 'next/navigation';
import { getEntryState, type Session } from '@/lib/auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { appUrl, site } from '@/lib/shared';
import { requestIp } from '@/lib/http';
import { confirmOwnPassword } from '@/lib/security/confirm-password';
import { inviteConfirmationAllowed } from '@/lib/security/login-gate';
import { logNotification } from '@/lib/notifications/log';
import { sendPush } from '@/lib/transports';
import { botUsername, ensureWebhook, hashCode, LINK_LIFETIME_MINUTES, newLinkCode, ownerChatTargets, telegramConfigured } from '@/lib/telegram';
import { normalizeUsPhone, displayFromE164 } from '../../../shared/src/lib/dispatch-phone.mjs';
import { done } from './util';

const SETTINGS = '/portal/settings';

/** A signed-in owner who has finished setup and met their own MFA rule. */
async function requireReadyOwner(what: string): Promise<Session> {
    const state = await getEntryState();
    if (state.kind !== 'ready' || state.session.role !== 'owner' || state.mfa !== 'ok' || state.session.mustChangePassword || !state.session.email) {
        done(SETTINGS, `Only a signed-in owner with completed account setup can ${what}.`, 'bad');
    }
    return state.session;
}

/* ---------- Public dispatch number ---------- */

/** Calls the marketing project's deploy hook so the website republishes the number. */
async function republishWebsite(): Promise<boolean> {
    const hook = process.env.MARKETING_DEPLOY_HOOK_URL;
    if (!hook) return false;
    try {
        const res = await fetch(hook, { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000) });
        if (!res.ok) console.error('[dispatch-line] deploy hook refused:', res.status);
        return res.ok;
    } catch (err) {
        // Name only: the hook URL is a credential.
        console.error('[dispatch-line] deploy hook unreachable:', (err as Error)?.name ?? 'Error');
        return false;
    }
}

/**
 * Changes the public dispatch number. Owner only, password confirmed, and the
 * write goes through the owner's own session so the database policy (owner +
 * MFA rule) and CHECK (valid US number, never 555-01xx) decide as well.
 */
export async function saveDispatchLine(formData: FormData): Promise<void> {
    const session = await requireReadyOwner('change the dispatch number');
    const e164 = normalizeUsPhone(formData.get('dispatch_phone'));
    if (!e164) done(SETTINGS, 'Enter a full US phone number with area code, e.g. (210) 555-0123. Nothing was changed.', 'bad');
    const password = formData.get('owner_password');
    if (typeof password !== 'string' || !password.length || password.length > 200) done(SETTINGS, 'Enter your current portal password. Nothing was changed.', 'bad');
    if (!(await inviteConfirmationAllowed(await requestIp(), session.userId))) {
        done(SETTINGS, 'Too many password confirmation attempts. Wait 15 minutes and try again.', 'warn');
    }
    if (!(await confirmOwnPassword(session.userId, session.email!, password))) {
        done(SETTINGS, 'Could not confirm your password. The dispatch number was not changed.', 'bad');
    }

    const supabase = await createSupabaseServerClient();
    const { data: current } = await supabase.from('dispatch_line').select('phone_e164').maybeSingle();
    if (current?.phone_e164 === e164) done(SETTINGS, `The dispatch number is already ${displayFromE164(e164)}.`, 'warn');

    const { data, error } = await supabase.from('dispatch_line').update({ phone_e164: e164 }).not('id', 'is', null).select('phone_e164');
    if (error || data?.length !== 1 || data[0].phone_e164 !== e164) {
        console.error('[dispatch-line] save refused:', error?.code ?? `rows=${data?.length ?? 0}`);
        done(SETTINGS, 'The dispatch number could not be saved. Nothing was changed.', 'bad');
    }

    const display = displayFromE164(e164);
    const republished = await republishWebsite();
    done(SETTINGS, republished
        ? `Saved. The portal and new emails now show ${display}. The website updates in about 2 minutes.`
        : `Saved. The portal and new emails now show ${display}. The website could not be told to update — ask Sean to redeploy it.`,
        republished ? 'good' : 'warn');
}

/* ---------- Telegram alert phones ---------- */

/** Opens Telegram with a one-time code; pressing Start there connects this phone. */
export async function connectTelegram(): Promise<void> {
    const session = await requireReadyOwner('connect a phone to alerts');
    if (!telegramConfigured()) done(SETTINGS, 'Telegram alerts are not set up yet. Sean needs to add the bot first.', 'bad');
    const [username, hooked] = await Promise.all([botUsername(), ensureWebhook(appUrl())]);
    if (!username || !hooked) done(SETTINGS, 'Could not reach Telegram just now. Try again in a minute.', 'bad');

    const code = newLinkCode();
    const label = `${session.fullName || session.email}`.slice(0, 120);
    const { error } = await supabaseAdmin().from('telegram_link_codes').insert({
        code_hash: hashCode(code),
        user_id: session.userId,
        label,
        expires_at: new Date(Date.now() + LINK_LIFETIME_MINUTES * 60_000).toISOString()
    });
    if (error) {
        console.error('[telegram] could not store a link code:', error.code);
        done(SETTINGS, 'Could not start the connection. Nothing was changed.', 'bad');
    }
    redirect(`https://t.me/${username}?start=${code}`);
}

/** Sends one test page to every connected phone and the env list, and logs each send. */
export async function sendTestAlert(): Promise<void> {
    await requireReadyOwner('send a test alert');
    const targets = await ownerChatTargets();
    if (!targets.length) done(SETTINGS, 'No phone is connected yet. Tap “Connect my phone” first.', 'warn');
    const body = `FUSED test alert: this phone will get urgent alerts from ${site.shortName}. No action needed.`;
    const results = await Promise.all(targets.map(async (to) => {
        const result = await sendPush({ to, body });
        await logNotification({ trigger: 'telegram_test', channel: 'push', recipient: to, recipientRole: 'owner', result });
        return result.ok;
    }));
    const sent = results.filter(Boolean).length;
    done(SETTINGS, sent === targets.length
        ? `Test alert sent to ${sent} phone${sent === 1 ? '' : 's'}. Check that it rang.`
        : `Test alert reached ${sent} of ${targets.length} phones. See the Message log for the one that failed.`,
        sent === targets.length ? 'good' : 'warn');
}

/** Stops paging one connected phone. Through the owner's session, so RLS decides too. */
export async function removeAlertPhone(formData: FormData): Promise<void> {
    await requireReadyOwner('remove an alert phone');
    const id = formData.get('id');
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) done(SETTINGS, 'That phone could not be found.', 'bad');
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.from('alert_chats').update({ removed_at: new Date().toISOString() }).eq('id', id).is('removed_at', null).select('label');
    if (error || data?.length !== 1) done(SETTINGS, 'That phone could not be removed. Nothing was changed.', 'bad');
    done(SETTINGS, `${data![0].label} will no longer get alerts.`);
}
