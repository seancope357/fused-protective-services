// ==============================================================================
// Fused Protective Services — Vercel Serverless Intake Handler (/api/intake)
// Target: Node.js 18+ on Vercel Functions (Fluid Compute). Zero dependencies.
//
// Order of operations:
//   0. Gate      → same-origin CORS, honeypot, per-IP rate limit, duplicate window
//   1. Persist   → Supabase REST insert (the DB trigger decides priority)
//   2. Alert     → Resend email to dispatch; Telegram push when priority = emergency
//   3. Confirm   → Resend email to the visitor with their reference code
//   4. Forward   → optional JSON webhook
// Stages 1–4 are independent. The response reports each one, and the visitor
// gets a 503 only when nothing at all was delivered. A failed confirmation or
// SMS never hides a successful lead, and a successful lead never hides a failed
// confirmation: both are stated in `delivery`.
//
// Environment separation (SPEC-002). Every deployment of this function can
// reach whichever Supabase project its variables point at, so the row carries
// `source_env` and the portal filters on it. Outside production stages 2–4 are
// not attempted at all: a preview must never email dispatch, text the owner's
// phone or fire the webhook. Nothing is faked — each suppressed stage is
// reported in `delivery.skipped` with the reason `non_production_env`, and the
// notification log records it the same way.
// ==============================================================================

import { randomBytes } from 'node:crypto';
import { triagePriority } from '../src/data/intake.mjs';
import { cors, parseBody, clientIp, text } from './_lib/http.mjs';
import { deployEnv, isProduction, suppressedOutsideProduction } from './_lib/env.mjs';
import { insertRow, selectRows, supabaseConfigured } from './_lib/supabase.mjs';
import { logSends } from './_lib/notify-log.mjs';
import { sendEmail, internalSender, publicSender } from './_lib/email.mjs';
import { sendPush, ownerPushTargets, NO_PUSH_RECIPIENT } from './_lib/push.mjs';
import { gate, isHoneypotTripped, LIMITS } from './_lib/gate.mjs';
import { site } from '../src/data/site.mjs';
import { report } from './_lib/report.mjs';
import { ownerAlert, ownerPush, clientConfirmation, responseWindow, dangerNow } from './_lib/intake-messages.mjs';

/* Reference codes: 6 chars from an alphabet without 0/O/1/I. The DB enforces
   UNIQUE(ref_code); 32^6 ≈ 1e9 codes makes a collision a non-event. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeRefCode(prefix) {
    let code = '';
    for (const byte of randomBytes(6)) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    return `${prefix}-${code}`;
}

/* triagePriority mirrors the trg_triage_quote trigger so the alert is right
   even when the database write fails. When the row persists, the DB wins. */

function normalise(body) {
    const isCandidate = Boolean(body.appPosition || body.positionId || body.type === 'candidate');
    if (isCandidate) {
        return {
            isCandidate,
            table: 'candidate_applications',
            record: {
                ref_code: makeRefCode('TX-CAND'),
                position_id: text(body.appPosition) || 'general-roster',
                license_level: text(body.appLicenseLevel) || 'unspecified',
                full_name: text(body.appFullName) || 'Anonymous Candidate',
                phone: text(body.appPhone, 40),
                email: text(body.appEmail, 254),
                tops_number: text(body.appLicenseNumber, 40) || null,
                service_branch: text(body.appServiceBranch) || 'civilian',
                bio: text(body.appBio, 5000),
                vetting_stage: 'application_received',
                source_env: deployEnv(),
                sms_consent: body.appSmsConsent === 'yes' || body.appSmsConsent === 'on',
                sms_consent_at: body.appSmsConsent === 'yes' || body.appSmsConsent === 'on' ? new Date().toISOString() : null
            }
        };
    }
    return {
        isCandidate,
        table: 'client_quotes',
        record: {
            ref_code: makeRefCode('TX-FPS'),
            full_name: text(body.formName) || 'Anonymous Client',
            company: text(body.formCompany) || null,
            phone: text(body.formPhone, 40),
            email: text(body.formEmail, 254),
            service_division: text(body.formDivision) || 'Commercial & Property Patrol',
            armed_preference: text(body.formArmedPreference) || 'Armed (Level III / IV)',
            deployment_location: text(body.formLocation) || 'Austin, TX',
            schedule: text(body.formSchedule) || 'TBD',
            notes: text(body.formNotes, 2000) || null,
            status: 'new',
            source_env: deployEnv(),
            sms_consent: body.formSmsConsent === 'yes' || body.formSmsConsent === 'on',
            sms_consent_at: body.formSmsConsent === 'yes' || body.formSmsConsent === 'on' ? new Date().toISOString() : null
        }
    };
}

/* ---------- Stage 1: Supabase ----------
   A failed insert is a lead that may exist nowhere. The visitor is told
   honestly either way, but until SPEC-003 nobody was told, so a dropped lead
   was discovered — if at all — by the client following up. Both failure paths
   below alert ops; neither is allowed to change what the visitor is told, so
   the report is fired and not awaited inside the stage.

   The record itself never reaches the report. Only the reference code, the
   table and the transport's own status do: an ops alert is not a place to
   put a name, a phone number or a client's notes. */
async function persist(table, record) {
    if (!supabaseConfigured()) return { configured: false, ok: false, row: null };
    try {
        const result = await insertRow(table, record);
        if (!result.ok) {
            console.error('[API Intake] Supabase insert failed:', result.status, result.data);
            await report(new Error(`Supabase insert into ${table} failed with ${result.status}`), {
                severity: 'error',
                source: 'api/intake',
                context: { stage: 'persist', table, refCode: record.ref_code, status: result.status }
            });
        }
        return { configured: true, ok: result.ok, row: result.row };
    } catch (err) {
        console.error('[API Intake] Supabase unreachable:', err);
        await report(err, {
            severity: 'error',
            source: 'api/intake',
            context: { stage: 'persist', table, refCode: record.ref_code, reason: 'unreachable' }
        });
        return { configured: true, ok: false, row: null };
    }
}

/* ---------- Stage 2: owner alert (email, plus a Telegram push on emergency) ----------
   The emergency page is the business paging itself, so it goes over Telegram
   (free, no carrier registration) rather than SMS, which needs A2P 10DLC.
   SPEC-013. A page that cannot be sent -- no bot token, no chat id -- is a
   reported skip, `no_telegram_recipient`, never a silent `false`. */
async function alertOwner(ctx) {
    const emergency = !ctx.isCandidate && ctx.priority === 'emergency';
    if (!isProduction()) return { email: suppressedOutsideProduction(), push: emergency ? suppressedOutsideProduction() : { configured: false, ok: false } };
    const to = (process.env.DISPATCH_ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
    const { subject, text: plain, html } = ownerAlert(ctx);
    const email = await sendEmail({
        from: internalSender(),
        to,
        subject,
        text: plain,
        html,
        replyTo: ctx.record.email || undefined
    });

    let push = { configured: false, ok: false };
    if (emergency) {
        const recipients = ownerPushTargets();
        if (!recipients.length) {
            push = { configured: false, ok: false, skipped: NO_PUSH_RECIPIENT };
        } else {
            const body = ownerPush(ctx);
            const results = await Promise.all(recipients.map((to) => sendPush({ to, body })));
            push = {
                configured: results.some((r) => r.configured),
                ok: results.some((r) => r.ok),
                ...(results.some((r) => r.ok) ? {} : { error: results.find((r) => r.error)?.error })
            };
        }
    }
    return { email, push };
}

/* ---------- Stage 3: visitor confirmation ---------- */
async function confirmVisitor(ctx) {
    if (!isProduction()) return suppressedOutsideProduction();
    const from = publicSender();
    if (!from || !ctx.record.email) {
        return { configured: Boolean(from), ok: false, skipped: ctx.record.email ? 'no_verified_sender' : 'no_email' };
    }
    const { subject, text: plain, html } = clientConfirmation(ctx);
    return sendEmail({ from, to: ctx.record.email, subject, text: plain, html });
}

/* ---------- Stage 4: webhook ---------- */
async function forward(event) {
    if (!isProduction()) return suppressedOutsideProduction();
    const url = process.env.DISPATCH_ALERT_WEBHOOK || process.env.HUBSPOT_WEBHOOK_URL;
    if (!url) return { configured: false, ok: false };
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(event)
        });
        if (!res.ok) console.error('[API Intake] Webhook rejected:', res.status);
        return { configured: true, ok: res.ok };
    } catch (err) {
        console.error('[API Intake] Webhook unreachable:', err);
        return { configured: true, ok: false };
    }
}

const receivedMessage = ({ isCandidate, record, priority, confirmed }) => {
    const contact = record.phone || record.email;
    const base = isCandidate
        ? `Application received — candidate reference ${record.ref_code}. Command review will contact ${contact} within 48 business hours.`
        : responseWindow(priority)
            ? `Request received — dispatch reference ${record.ref_code}. A commanding officer will contact ${contact} within ${responseWindow(priority)}.`
            /* Emergency: 911 and dispatch first, no callback promise (SPEC-018). */
            : `${dangerNow()} Request received — dispatch reference ${record.ref_code}. A commanding officer will call ${contact}.`;
    return confirmed ? `${base} A confirmation email is on its way to ${record.email}.` : base;
};

/* ---------- Handler ---------- */
export default async function handler(req, res) {
    if (!cors(req, res)) return;
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });

    let body;
    try {
        body = parseBody(req);
    } catch {
        return res.status(400).json({ ok: false, error: 'Malformed JSON body' });
    }

    const { isCandidate, table, record } = normalise(body);
    if (!record.phone && !record.email) {
        return res.status(400).json({ ok: false, error: 'A phone number or email address is required.' });
    }

    /* Honeypot. Automated form fillers complete every field, including the one
       no human can see. Deliberately answered with a plausible 200 and no
       delivery: telling a bot it was caught only trains it. This is the one
       place a non-delivery is not reported, and it is never reached by a
       browser form filled in by a person. */
    if (isHoneypotTripped(body)) {
        console.warn('[API Intake] Honeypot tripped; submission discarded.');
        return res.status(200).json({ ok: true, refCode: record.ref_code, message: 'Request received.' });
    }

    const emergency = !isCandidate && triagePriority(record) === 'emergency';
    const safety = emergency ? `${dangerNow()} ` : '';
    const dispatch = emergency ? '' : ` Call dispatch now at ${site.phone.display} for help.`;
    const retryTime = `${LIMITS.dedupeSeconds / 60} minutes after the original attempt`;
    const verdict = await gate({ ip: clientIp(req), record });
    if (!verdict.allowed) {
        const seconds = verdict.retryAfter || LIMITS.windowSeconds;
        res.setHeader('Retry-After', String(seconds));
        return res.status(429).json({
            ok: false,
            error: 'rate_limited',
            message: `${safety}Too many submissions from this connection. Try again in ${seconds} seconds.${dispatch}`
        });
    }
    if (verdict.duplicateOf) {
        // The gate reserves before persistence. A repeat never sends again;
        // only an existing row in this environment justifies an on-file receipt.
        let verified = false;
        if (supabaseConfigured()) {
            const query = new URLSearchParams({ select: 'ref_code', ref_code: `eq.${verdict.duplicateOf}`,
                source_env: `eq.${record.source_env}`, limit: '1' });
            try {
                const result = await selectRows(table, query);
                verified = result.ok && result.rows[0]?.ref_code === verdict.duplicateOf;
            } catch { /* A failed lookup leaves delivery unknown. */ }
        }
        if (!verified) {
            return res.status(503).json({ ok: false, error: 'delivery_unconfirmed',
                message: `${safety}We cannot confirm the earlier submission. If the form showed you a receipt, keep it; do not resubmit. Otherwise, try the form again ${retryTime}.${dispatch}` });
        }
        return res.status(200).json({
            ok: true,
            type: isCandidate ? 'candidate' : 'quote',
            refCode: verdict.duplicateOf,
            duplicate: true,
            message: `${safety}We already have this request on file — your reference is ${verdict.duplicateOf}. No need to resubmit.`
        });
    }

    const stored = await persist(table, record);
    const priority = isCandidate ? 'standard' : (stored.row?.priority || triagePriority(record));
    const ctx = { isCandidate, record, priority, persisted: stored.ok };

    const [owner, confirmed, forwarded] = await Promise.all([
        alertOwner(ctx),
        confirmVisitor(ctx),
        forward({
            event: isCandidate ? 'candidate_application' : 'client_quote_request',
            refCode: record.ref_code,
            priority,
            timestamp: new Date().toISOString(),
            record
        })
    ]);

    /* Every send becomes a row in the notification log (best effort; the
       lead's fate does not depend on the log). */
    await logSends({ isCandidate, record, priority, storedRow: stored.row, owner, confirmed });

    /* A lead counts as delivered when it reached storage or the owner. The
       visitor's own confirmation is reported but is not a delivery path. */
    const deliveryStages = [stored, owner.email, owner.push, forwarded];
    const anyConfigured = deliveryStages.some((s) => s.configured);
    const anyDelivered = deliveryStages.some((s) => s.ok);

    if (!anyConfigured) {
        console.error('[API Intake] No delivery stage is configured. Submission dropped:', record.ref_code);
    }
    if (!anyDelivered) {
        /* The worst outcome this function has: a real request, taken, and
           gone. It is reported at `fatal` so it sorts above a single failed
           stage in the log, and so it is unmistakable in an inbox. */
        await report(new Error('Intake delivered nothing: the submission was lost.'), {
            severity: 'fatal',
            source: 'api/intake',
            context: {
                refCode: record.ref_code,
                type: isCandidate ? 'candidate' : 'quote',
                configured: { persisted: stored.configured, email: owner.email.configured, push: owner.push.configured, webhook: forwarded.configured }
            }
        });
        res.setHeader('Retry-After', String(LIMITS.dedupeSeconds));
        return res.status(503).json({
            ok: false,
            error: 'not_delivered',
            message: `${safety}We could not confirm delivery of your request. Try the form again ${retryTime}.${dispatch}`
        });
    }

    /* A stage that was deliberately not attempted says why, rather than
       letting a silent `false` read as a failed send: `non_production_env` on
       a preview, `no_verified_sender` or `no_email` in any environment. The
       booleans keep exactly the meaning they always had, and the key is absent
       when every stage was genuinely tried — which is the usual production
       response. */
    const skipped = {};
    for (const [stage, outcome] of [['alerted', owner.email], ['pushAlerted', owner.push], ['confirmed', confirmed], ['forwarded', forwarded]]) {
        if (!outcome.ok && outcome.skipped) skipped[stage] = outcome.skipped;
    }

    return res.status(200).json({
        ok: true,
        type: isCandidate ? 'candidate' : 'quote',
        refCode: record.ref_code,
        priority,
        ...(isProduction() ? {} : { environment: deployEnv() }),
        delivery: {
            persisted: stored.ok,
            alerted: owner.email.ok,
            pushAlerted: owner.push.ok,
            confirmed: confirmed.ok,
            forwarded: forwarded.ok,
            ...(Object.keys(skipped).length ? { skipped } : {})
        },
        message: receivedMessage({ ...ctx, confirmed: confirmed.ok })
    });
}
