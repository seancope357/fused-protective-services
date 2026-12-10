// ==============================================================================
// Writes the intake function's sends to public.notifications so the portal's
// message log is complete: "did the client get a confirmation?" is answerable
// for leads too, not only for messages the portal itself sent.
// ==============================================================================

import { insertRow, supabaseConfigured } from './supabase.mjs';
import { ownerPushTargets } from './push.mjs';

const PROVIDER = { email: 'resend', sms: 'twilio', push: 'telegram' };

const status = (r) => (r.ok ? 'sent' : r.configured ? 'failed' : 'skipped');

/* Why a stage did not send, most specific first: a deliberate skip (no email
   address, no verified sender, `non_production_env`) outranks a transport
   error, which outranks "never configured". A row that says `skipped` must say
   what it was skipped for, or the log cannot tell a suppressed preview send
   from a missing API key. */
const reason = (r, whenUnconfigured) =>
    r.ok ? null : (r.skipped || r.error || (r.configured ? 'send_failed' : whenUnconfigured));

/**
 * @param {{ isCandidate: boolean, record: any, priority: string, storedRow: any,
 *           owner: { email: any, push: any }, confirmed: any }} ctx
 */
export async function logSends({ isCandidate, record, priority, storedRow, owner, confirmed }) {
    if (!supabaseConfigured()) return;
    const entityType = isCandidate ? 'candidate_application' : 'client_quote';
    const entityId = storedRow?.id ?? null;
    const rows = [];
    const ownerTo = (process.env.DISPATCH_ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const to of ownerTo.length ? ownerTo : ['(none)']) {
        rows.push({ trigger: 'lead_submitted', channel: 'email', recipient: to, recipient_role: 'owner', status: status(owner.email), error: reason(owner.email, 'not_configured') });
    }
    if (!isCandidate && priority === 'emergency') {
        /* The emergency page goes over Telegram (SPEC-013). With no bot token
           or no chat id there is no target, and the one `(none)` row carries
           the `no_telegram_recipient` skip the intake stage reported. */
        const targets = ownerPushTargets();
        for (const to of targets.length ? targets : ['(none)']) {
            rows.push({ trigger: 'lead_submitted', channel: 'push', recipient: to, recipient_role: 'owner', status: status(owner.push), error: reason(owner.push, 'not_configured') });
        }
    }
    rows.push({ trigger: 'lead_confirmation', channel: 'email', recipient: record.email || '(none)', recipient_role: 'visitor', status: status(confirmed), error: reason(confirmed, 'no_verified_sender') });

    await Promise.all(rows.map((r) => insertRow('notifications', {
        ...r,
        entity_type: entityType,
        entity_id: entityId,
        subject: `${record.ref_code}`,
        provider: PROVIDER[r.channel]
    }).catch((err) => console.error('[API Intake] notification log failed:', err))));
}
