// ==============================================================================
// Message bodies for the intake chain. Every fact they state (phone, email,
// company name, response promises) is read from src/data/site.mjs so the
// email a visitor receives cannot disagree with the page they submitted from.
// ==============================================================================

import { site } from '../../src/data/site.mjs';
import { immediateDangerText } from '../../src/data/intake.mjs';
import { escapeHtml } from './http.mjs';

const GOLD = '#c6a25c';
const CARBON = '#090a09';

/* Response promises, mirrored from the intake handler's public copy.
   An emergency gets NO callback promise (SPEC-018): the old "45 minutes" was
   never confirmed, and a person in danger should not be waiting on one. They
   are told to call 911 and the dispatch line instead. `null` means "promise
   nothing"; every caller must handle it. */
export const responseWindow = (priority) => (priority === 'emergency' ? null : '2 hours');

/** The first thing an emergency submitter is told, everywhere. */
export const dangerNow = () => immediateDangerText(site.phone.display);

/**
 * The one branded email layout. Also used by the portal's notification
 * engine (app/src/lib/notifications), so every email the business sends
 * shares a header, palette and footer.
 * @param {{ title: string, intro: string, rows?: [string, string][], outro?: string }} parts
 */
export function emailShell({ title, intro, rows = [], outro = '' }) {
    const tableRows = rows
        .map(
            ([k, v]) =>
                `<tr><td style="padding:6px 14px 6px 0;color:#78716c;vertical-align:top;white-space:nowrap;font-size:13px">${escapeHtml(k)}</td>` +
                `<td style="padding:6px 0;white-space:pre-wrap;font-size:14px;color:#f5f5f4">${escapeHtml(v)}</td></tr>`
        )
        .join('');
    return `<div style="background:${CARBON};padding:32px 16px;font-family:'Outfit',system-ui,-apple-system,sans-serif;color:#f5f5f4">
  <div style="max-width:560px;margin:0 auto;background:#111211;border:1px solid rgba(186,152,87,0.35);border-radius:14px;padding:28px">
    <p style="margin:0 0 6px;font-size:11px;letter-spacing:3px;text-transform:uppercase;color:${GOLD};font-weight:800">${escapeHtml(site.name)}</p>
    <h1 style="margin:0 0 14px;font-size:22px;line-height:1.25;color:#ffffff">${escapeHtml(title)}</h1>
    <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#a8a29e">${intro}</p>
    <table style="border-collapse:collapse;width:100%;margin:0 0 18px">${tableRows}</table>
    ${outro}
    <p style="margin:24px 0 0;font-size:12px;color:#78716c">${escapeHtml(site.motto)} · <a href="${site.url}" style="color:${GOLD}">${escapeHtml(site.url.replace(/^https?:\/\//, ''))}</a></p>
  </div>
</div>`;
}

/* ---------- Owner alert ---------- */

export function ownerAlert({ isCandidate, record, priority, persisted }) {
    const r = record;
    const rows = isCandidate
        ? [
            ['Reference', r.ref_code],
            ['Position', r.position_id],
            ['License level', r.license_level],
            ['Name', r.full_name],
            ['Phone', r.phone],
            ['Email', r.email],
            ['TOPS #', r.tops_number || '—'],
            ['Service branch', r.service_branch],
            ['Background', r.bio]
        ]
        : [
            ['Reference', r.ref_code],
            ['Priority', priority.toUpperCase()],
            ['Division', r.service_division],
            ['Armed preference', r.armed_preference],
            ['Name', r.full_name],
            ['Company', r.company || '—'],
            ['Phone', r.phone],
            ['Email', r.email],
            ['Location', r.deployment_location],
            ['Schedule', r.schedule],
            ['Notes', r.notes || '—']
        ];

    const tag = priority === 'emergency' ? '🚨 EMERGENCY — ' : priority === 'priority' ? '⚠️ PRIORITY — ' : '';
    const subject = isCandidate
        ? `[FPS] New officer application ${r.ref_code} — ${r.position_id}`
        : `[FPS] ${tag}New quote request ${r.ref_code} — ${r.service_division}`;

    const warning = persisted ? '' : '\n\nWARNING: database write failed — this email is the only record.';
    const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n') + warning;

    const html = emailShell({
        title: subject,
        intro: persisted
            ? responseWindow(priority)
                ? `Respond within ${escapeHtml(responseWindow(priority))} — that is what the site promised this contact.`
                : 'EMERGENCY — call this contact now. The site promised no callback time; it told them to call 911 if anyone is in danger, then to call dispatch.'
            : '<strong style="color:#ef4444">Database write failed. This email is the only record of this submission.</strong>',
        rows,
        outro: r.phone
            ? `<p style="margin:0"><a href="tel:${escapeHtml(r.phone)}" style="display:inline-block;background:${GOLD};color:#050504;font-weight:800;padding:12px 20px;border-radius:8px;text-decoration:none">Call ${escapeHtml(r.full_name)}</a></p>`
            : ''
    });

    return { subject, text, html };
}

/* ---------- Owner page (emergency only) ----------
   Sent as a Telegram push (SPEC-013). Plain text, read on a lock screen:
   Include the reference and callback number; keep company, location,
   schedule and free-text notes off the lock screen. */

export function ownerPush({ record, priority }) {
    const r = record;
    return (
        `FUSED ${priority.toUpperCase()} ${r.ref_code}: ${r.phone}.` +
        (responseWindow(priority) ? ` Site promised contact within ${responseWindow(priority)}.` : ' Call them now.')
    );
}

/* ---------- Client confirmation ---------- */

export function clientConfirmation({ isCandidate, record, priority }) {
    const r = record;
    const firstName = String(r.full_name || '').split(' ')[0] || 'there';

    if (isCandidate) {
        const subject = `Application received — ${r.ref_code}`;
        const rows = [
            ['Reference', r.ref_code],
            ['Position', r.position_id],
            ['License level', r.license_level]
        ];
        const next = `Command review contacts every candidate within 48 business hours at ${r.phone || r.email}. Keep your reference code handy; it identifies your file.`;
        return {
            subject,
            text: `${firstName},\n\nYour application to ${site.name} was received.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${next}\n\nQuestions: ${site.phone.display} · ${site.email}`,
            html: emailShell({
                title: 'Your application was received',
                intro: `${escapeHtml(firstName)}, your officer application is on file with ${escapeHtml(site.name)}.`,
                rows,
                outro: `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#a8a29e">${escapeHtml(next)}</p><p style="margin:0;font-size:14px;color:#a8a29e">Questions: <a href="tel:${site.phone.e164}" style="color:${GOLD}">${escapeHtml(site.phone.display)}</a> · <a href="mailto:${site.email}" style="color:${GOLD}">${escapeHtml(site.email)}</a></p>`
            })
        };
    }

    const eta = responseWindow(priority);
    const subject = `Request received — dispatch reference ${r.ref_code}`;
    const rows = [
        ['Reference', r.ref_code],
        ['Division', r.service_division],
        ['Location', r.deployment_location],
        ['Schedule', r.schedule]
    ];
    /* An emergency leads with 911 and the dispatch line, ahead of any quote
       or proposal language (SPEC-018). */
    const steps = eta
        ? [
            `A commanding officer reviews your request and contacts you within ${eta} at ${r.phone || r.email}.`,
            'We confirm scope, officer count, armed level, and timing, then send a formal proposal for your approval.',
            `If this is urgent, do not wait for the callback — dial dispatch at ${site.phone.display}.`
        ]
        : [
            dangerNow(),
            `Dispatch has your request and a commanding officer will call ${r.phone || r.email}. Do not wait for that call if the threat is active.`,
            'Once you are safe, we confirm scope, officer count, armed level, and timing, then send a formal proposal for your approval.'
        ];
    return {
        subject,
        text: `${firstName},\n\nYour security detail request was received by ${site.name}.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nWhat happens next:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nDispatch: ${site.phone.display}\n${site.email}`,
        html: emailShell({
            title: 'Your request is with dispatch',
            intro: (eta ? '' : `<strong style="color:#ef4444">${escapeHtml(dangerNow())}</strong><br><br>`) +
                `${escapeHtml(firstName)}, your security detail request was received. Your dispatch reference is <strong style="color:${GOLD};font-family:'JetBrains Mono',monospace">${escapeHtml(r.ref_code)}</strong>.`,
            rows,
            outro:
                `<p style="margin:0 0 8px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:${GOLD};font-weight:800">What happens next</p>` +
                `<ol style="margin:0 0 20px;padding-left:20px;font-size:14px;line-height:1.7;color:#a8a29e">${steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>` +
                `<p style="margin:0"><a href="tel:${site.phone.e164}" style="display:inline-block;background:${GOLD};color:#050504;font-weight:800;padding:12px 20px;border-radius:8px;text-decoration:none">Call dispatch ${escapeHtml(site.phone.display)}</a></p>`
        })
    };
}
