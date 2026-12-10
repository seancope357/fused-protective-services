// ==============================================================================
// Message bodies for the intake chain. Every fact they state (phone, email,
// company name, response promises) is read from src/data/site.mjs so the
// email a visitor receives cannot disagree with the page they submitted from.
// ==============================================================================

import { site } from '../../src/data/site.mjs';
import { immediateDangerText, isEmergencyInquiry } from '../../src/data/intake.mjs';
import { escapeHtml } from './http.mjs';

const GOLD = '#c6a25c';
const CARBON = '#090a09';

// The online inquiry is not an emergency response line.
/** The first thing an emergency submitter is told, everywhere (SPEC-018):
    911 first, then the dispatch line once it is verified. */
export const dangerNow = () => immediateDangerText(site.phone.placeholder ? '' : site.phone.display);
const dispatchContact = () => site.phone.placeholder ? site.email : `${site.phone.display} · ${site.email}`;
const dispatchLink = () => site.phone.placeholder
    ? `<a href="mailto:${escapeHtml(site.email)}" style="color:${GOLD}">Email Fused</a>`
    : `<a href="tel:${escapeHtml(site.phone.e164)}" style="color:${GOLD}">Call ${escapeHtml(site.phone.display)}</a>`;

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
            ? (priority === 'emergency'
                ? 'EMERGENCY — call this contact now. The site promised no callback time; it told them to call 911 if anyone is in danger.'
                : 'Review the inquiry and follow up with the contact.')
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
        (priority === 'emergency' ? ' Call them now.' : ' Review and follow up promptly.')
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
        const next = 'Keep your reference code handy. Fused will review your application.';
        return {
            subject,
            text: `${firstName},\n\nYour application to ${site.name} was received.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${next}\n\nQuestions: ${dispatchContact()}`,
            html: emailShell({
                title: 'Your application was received',
                intro: `${escapeHtml(firstName)}, your officer application is on file with ${escapeHtml(site.name)}.`,
                rows,
                outro: `<p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#a8a29e">${escapeHtml(next)}</p><p style="margin:0;font-size:14px;color:#a8a29e">Questions: ${dispatchLink()}</p>`
            })
        };
    }

    const safety = priority === 'emergency' && isEmergencyInquiry(r.service_division) ? dangerNow() : '';
    const subject = `Request received — dispatch reference ${r.ref_code}`;
    const rows = [
        ['Reference', r.ref_code],
        ['Division', r.service_division],
        ['Location', r.deployment_location],
        ['Schedule', r.schedule]
    ];
    const next = 'Fused will review your inquiry. Keep the reference for follow-up.';
    return {
        subject,
        text: `${safety ? `${safety}\n\n` : ''}${firstName},\n\nYour security inquiry was received by ${site.name}.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${next}\n\n${dispatchContact()}`,
        html: emailShell({
            title: safety || 'Your request was received',
            intro: `${escapeHtml(firstName)}, your security inquiry was received. ${escapeHtml(next)}`,
            rows,
            outro: `<p style="margin:0">${dispatchLink()}</p>`
        })
    };
}
