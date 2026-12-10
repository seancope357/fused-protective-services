// ==============================================================================
// Telegram Bot API transport, for OWNER alerts only. Basic fetch, no SDK.
//
//   TELEGRAM_BOT_TOKEN        from @BotFather
//   TELEGRAM_ALERT_CHAT_IDS   comma-separated chat ids that receive owner
//                             alerts (Cameron's phone, Sean's phone, or a
//                             small group chat)
//
// Why this exists: A2P 10DLC registration needs an EIN and takes business
// days, and it was the longest pole on the launch path (GO_LIVE B3). Every
// SMS it was blocking on the owner path is the business paging ITSELF -- no
// carrier registration, no consumer consent, no STOP list required. Telegram
// is free and delivers to a phone immediately.
//
// This transport is deliberately NOT used for client-facing messages. A
// client has no chat id, and texting a consumer is precisely what 10DLC
// governs; `sms.mjs` stays in place for that and stays unconfigured until a
// real carrier route exists.
//
// No `parse_mode` is set, so the message is plain text. That is a safety
// property, not an oversight: lead names and client notes flow into these
// bodies, and Markdown/HTML parse modes would let an apostrophe or an
// underscore in a real name break the send -- or inject formatting.
// ==============================================================================

const API = 'https://api.telegram.org';

export const pushConfigured = () => Boolean(process.env.TELEGRAM_BOT_TOKEN);

export const ownerPushRecipients = () =>
    (process.env.TELEGRAM_ALERT_CHAT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);

/* The chat ids an owner page can actually reach: none unless the bot token is
   set too. Callers treat an empty list as the reported skip
   `no_telegram_recipient`, so a missing token and a missing chat id read the
   same way in the log -- neither one can page anybody. */
export const ownerPushTargets = () => (pushConfigured() ? ownerPushRecipients() : []);

/** The skip reason when no owner chat can be paged. One spelling, everywhere. */
export const NO_PUSH_RECIPIENT = 'no_telegram_recipient';

/**
 * Sends one Telegram message. Resolves to { configured, ok, id?, error? } and
 * never throws -- the same contract as sendEmail and sendSms, so the
 * notification engine and the intake function treat all transports alike.
 * @param {{ to: string, body: string }} message
 * @returns {Promise<{ configured: boolean, ok: boolean, id?: string, error?: string }>}
 */
export async function sendPush({ to, body }) {
    if (!pushConfigured() || !to) return { configured: false, ok: false };

    const token = process.env.TELEGRAM_BOT_TOKEN;
    try {
        const res = await fetch(`${API}/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: to,
                text: body.slice(0, 4096),
                disable_web_page_preview: true
            })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok !== true) {
            // Rejections can echo request data. Keep only a numeric code and
            // a locally authored diagnostic for Telegram's known blocked-chat case.
            const code = Number.isInteger(data.error_code) ? data.error_code : res.status;
            const reason = data.description === 'Forbidden: bot was blocked by the user' ? 'blocked by the user' : 'rejected';
            console.error('[push] Telegram rejected the message:', code, reason);
            return { configured: true, ok: false, error: `telegram_${code}` };
        }
        return { configured: true, ok: true, id: String(data.result?.message_id ?? '') };
    } catch (err) {
        /* Name and code only. A network error's message or cause can carry the
           request URL, and the URL carries the token. */
        console.error('[push] Telegram unreachable:', err?.name || 'Error', err?.cause?.code || '');
        return { configured: true, ok: false, error: 'unreachable' };
    }
}
