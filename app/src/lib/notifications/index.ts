import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendEmail, sendSms, sendPush, publicSender, internalSender, ownerSmsRecipients } from '@/lib/transports';
import { ownerChatTargets } from '@/lib/telegram';
import { getDispatchPhone, withDispatchPhone } from '@/lib/dispatch-line';
import { logNotification } from './log';
import { dispatchWith, type EngineDeps, type DispatchOptions } from './engine';
import type { Ctx } from './templates';

/* Production wiring of the engine: real transports, real log, owner contacts
   from settings with the environment as fallback, STOP list from Postgres. */
export async function ownerContacts(): Promise<{ emails: string[]; phones: string[]; chats: string[] }> {
    const { data } = await supabaseAdmin().from('settings').select('key, value').in('key', ['owner_email', 'owner_phone']);
    const get = (k: string) => data?.find((r) => r.key === k)?.value as string | undefined;
    const emails = (get('owner_email') || process.env.DISPATCH_ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
    const phones = get('owner_phone') ? [get('owner_phone')!] : ownerSmsRecipients();
    /* Chats: the env list plus phones connected in Settings, and none at all
       without the bot token (a chat id the token cannot reach pages nobody). */
    return { emails, phones, chats: await ownerChatTargets() };
}

const deps: EngineDeps = {
    sendEmail: (m) => sendEmail(m),
    sendSms: (m) => sendSms(m),
    sendPush: (m) => sendPush(m),
    publicSender,
    internalSender,
    ownerContacts,
    isOptedOut: async (phone) => {
        const { data } = await supabaseAdmin().from('sms_opt_outs').select('phone').eq('phone', phone).maybeSingle();
        return Boolean(data);
    },
    log: (row) => logNotification({ ...row, recipientRole: row.recipientRole })
};

/* Every message in one send shows the same, current public dispatch number. */
export const dispatch = async (trigger: string, ctx: Ctx, opts?: DispatchOptions) =>
    withDispatchPhone(await getDispatchPhone(), () => dispatchWith(deps, trigger, ctx, opts));

/** True when this idempotent (trigger, entity, suffix) has already been sent to anyone. */
export async function alreadySent(trigger: string, entityType: string, entityId: string, suffix?: string): Promise<boolean> {
    const prefix = `${trigger}:${entityType}:${entityId}:`;
    const { data } = await supabaseAdmin()
        .from('notifications')
        .select('dedupe_key')
        .like('dedupe_key', `${prefix}%${suffix ? `:${suffix}` : ''}`)
        .eq('status', 'sent')
        .limit(1);
    return Boolean(data && data.length);
}
