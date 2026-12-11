import 'server-only';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { ownerPushTargets, pushConfigured } from '@/lib/transports';

/* ==========================================================================
   TELEGRAM: "CONNECT MY PHONE" (owner alerts, SPEC-013 follow-up 2026-12-10)

   Sean creates the bot once in @BotFather and puts its token in Vercel
   (TELEGRAM_BOT_TOKEN, both projects). After that nobody copies chat ids:

     Settings → Connect my phone
       → portal stores sha256(code) for 15 minutes, registers the webhook,
         and opens t.me/<bot>?start=<code>
     Telegram → Start
       → POST /api/telegram/webhook ("/start <code>") with our secret header
       → code redeemed once → chat stored in public.alert_chats → bot confirms

   The token never leaves the server. Error logs carry codes, never URLs
   (a Telegram API URL contains the token).
   ========================================================================== */

const API = 'https://api.telegram.org';
export const LINK_LIFETIME_MINUTES = 15;

const token = () => process.env.TELEGRAM_BOT_TOKEN || '';
export const telegramConfigured = () => pushConfigured();

/** Secret Telegram echoes in X-Telegram-Bot-Api-Secret-Token. Derived from the
 *  bot token, so there is no second variable to keep in step. */
export const webhookSecret = () => createHmac('sha256', token()).update('fps-telegram-webhook-v1').digest('hex');

export function secretMatches(header: string | null): boolean {
    if (!telegramConfigured() || !header) return false;
    const a = Buffer.from(webhookSecret());
    const b = Buffer.from(header);
    return a.length === b.length && timingSafeEqual(a, b);
}

export const hashCode = (code: string) => createHash('sha256').update(code, 'utf8').digest('hex');
/** 32 characters of [A-Za-z0-9_-]: valid as a Telegram /start parameter (max 64). */
export const newLinkCode = () => randomBytes(24).toString('base64url');

async function call<T>(method: string, body: Record<string, unknown>): Promise<{ ok: true; result: T } | { ok: false; code: number | string }> {
    try {
        const res = await fetch(`${API}/bot${token()}/${method}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            cache: 'no-store'
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; error_code?: number };
        if (!res.ok || data.ok !== true) return { ok: false, code: Number.isInteger(data.error_code) ? data.error_code! : res.status };
        return { ok: true, result: data.result as T };
    } catch (err) {
        return { ok: false, code: (err as Error)?.name || 'unreachable' };
    }
}

let username: { forToken: string; value: string } | null = null;
/** The bot's @username, for the t.me link. Cached per token. */
export async function botUsername(): Promise<string | null> {
    if (username?.forToken === webhookSecret()) return username.value;
    const r = await call<{ username?: string }>('getMe', {});
    if (!r.ok || !r.result.username) {
        console.error('[telegram] getMe failed:', r.ok ? 'no username' : r.code);
        return null;
    }
    username = { forToken: webhookSecret(), value: r.result.username };
    return username.value;
}

/** Points the bot at this portal. Idempotent; cheap enough to call on every connect. */
export async function ensureWebhook(appBaseUrl: string): Promise<boolean> {
    const r = await call<boolean>('setWebhook', {
        url: `${appBaseUrl.replace(/\/$/, '')}/api/telegram/webhook`,
        secret_token: webhookSecret(),
        allowed_updates: ['message'],
        max_connections: 5
    });
    if (!r.ok) console.error('[telegram] setWebhook failed:', r.code);
    return r.ok;
}

/** Plain-text reply in a private chat. Never throws. */
export async function reply(chatId: number, text: string): Promise<void> {
    const r = await call('sendMessage', { chat_id: chatId, text, disable_web_page_preview: true });
    if (!r.ok) console.error('[telegram] reply failed:', r.code);
}

export type AlertChat = { id: string; chat_id: number; label: string; connected_at: string };

/** Phones connected from the portal and not removed. Bounded: a hung database
 *  must never hold an owner page; the env list is then paged alone. */
export async function connectedChats(): Promise<AlertChat[]> {
    const { data, error } = await supabaseAdmin().from('alert_chats').select('id, chat_id, label, connected_at').is('removed_at', null).order('connected_at').abortSignal(AbortSignal.timeout(2000));
    if (error) {
        console.error('[telegram] could not read alert_chats:', error.code);
        return [];
    }
    return (data ?? []) as AlertChat[];
}

/** Every chat an owner page goes to: the env list plus connected phones. Empty without a token. */
export async function ownerChatTargets(): Promise<string[]> {
    if (!telegramConfigured()) return [];
    const connected = (await connectedChats()).map((c) => String(c.chat_id));
    return [...new Set([...ownerPushTargets(), ...connected])];
}

/* ---------- Webhook: pure decision, so it can be tested without a network ---------- */

export type TelegramUpdate = { message?: { text?: string; chat?: { id?: number; type?: string } } };
export type RedeemResult = { label: string } | null;

export const REPLIES = {
    connected: (label: string) => `Connected: ${label}. This phone will now get urgent Fused alerts — emergency requests and leads waiting for a reply. Keep Telegram notifications on and let them through Do Not Disturb. To stop, remove this phone in the portal under Settings.`,
    expired: 'That connect link has expired or was already used. In the Fused portal, open Settings and tap “Connect my phone” to get a new one.',
    other: 'This bot only sends Fused Protective Services alerts. To connect a phone, open Settings in the Fused portal and tap “Connect my phone”.',
    group: 'Fused alerts go to one person’s own chat, not a group. Open the bot directly and tap Start.'
} as const;

/** Decides what an incoming update means. `redeem` records the chat if the code is valid. */
export async function handleUpdate(update: TelegramUpdate, redeem: (codeHash: string, chatId: number) => Promise<RedeemResult>): Promise<{ chatId: number; text: string } | null> {
    const chat = update.message?.chat;
    if (!chat || typeof chat.id !== 'number') return null;
    if (chat.type !== 'private') return { chatId: chat.id, text: REPLIES.group };
    const match = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{16,64})\s*$/.exec(update.message?.text ?? '');
    if (!match) return { chatId: chat.id, text: (update.message?.text ?? '').startsWith('/start') ? REPLIES.expired : REPLIES.other };
    const result = await redeem(hashCode(match[1]), chat.id);
    return { chatId: chat.id, text: result ? REPLIES.connected(result.label) : REPLIES.expired };
}

/** Production redeem: use the code once, then connect (or reconnect) the chat. */
export async function redeemCode(codeHash: string, chatId: number): Promise<RedeemResult> {
    const db = supabaseAdmin();
    const { data: code, error } = await db
        .from('telegram_link_codes')
        .update({ used_at: new Date().toISOString() })
        .eq('code_hash', codeHash)
        .is('used_at', null)
        .gt('expires_at', new Date().toISOString())
        .select('user_id, label')
        .maybeSingle();
    if (error || !code) return null;
    const { error: upsertError } = await db.from('alert_chats').upsert(
        { chat_id: chatId, label: code.label, user_id: code.user_id, connected_at: new Date().toISOString(), removed_at: null },
        { onConflict: 'chat_id' }
    );
    if (upsertError) {
        console.error('[telegram] could not store the chat:', upsertError.code);
        return null;
    }
    return { label: code.label };
}
