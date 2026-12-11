// ==============================================================================
// Who an owner page goes to: TELEGRAM_ALERT_CHAT_IDS plus every phone connected
// in Portal → Settings (public.alert_chats, not removed). Nobody without the
// bot token. A failed read of the connected list still pages the env list.
// ==============================================================================

import { pushConfigured, ownerPushRecipients } from './push.mjs';
import { selectRows, supabaseConfigured } from './supabase.mjs';

/* A hung database must never hold an emergency page: after this, the env list
   is paged alone. */
const LOOKUP_TIMEOUT_MS = 2000;
const timeout = (ms) => new Promise((_, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), ms);
    t.unref?.();
});

export async function ownerPushTargetsLive() {
    if (!pushConfigured()) return [];
    let connected = [];
    if (supabaseConfigured()) {
        try {
            const { ok, status, rows } = await Promise.race([selectRows('alert_chats', 'select=chat_id&removed_at=is.null'), timeout(LOOKUP_TIMEOUT_MS)]);
            if (ok) connected = rows.map((r) => String(r.chat_id));
            else console.error('[push] could not read connected phones:', status);
        } catch (err) {
            console.error('[push] could not read connected phones:', err?.name || 'Error');
        }
    }
    return [...new Set([...ownerPushRecipients(), ...connected])];
}
