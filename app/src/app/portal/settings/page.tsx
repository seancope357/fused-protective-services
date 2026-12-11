import { Fragment } from 'react';
import { getSettings } from '@/lib/domain/queries';
import { getSession } from '@/lib/auth';
import { PageHead, Field, PlaceholderFlag, Disclosure } from '@/components/ui';
import { StatusFromSearch, type SearchStatus } from '@/components/status-from-search';
import { saveSettings, changeOwnPassword } from '@/lib/actions/settings';
import { inviteStaff } from '@/lib/actions/staff-invite';
import { MIN_PASSWORD_LENGTH } from '@/lib/security/policy';
import { site, tiers, netTerms, taxDefaults, invoiceDefaults } from '@/lib/shared';
import { statusLabel } from '@/lib/format';
import { rules, type Rule } from '@/lib/notifications/templates';
import { emailConfigured, smsConfigured, publicSender } from '@/lib/transports';
import { getDispatchPhone, type DispatchPhone } from '@/lib/dispatch-line';
import { connectedChats, ownerChatTargets, telegramConfigured } from '@/lib/telegram';
import { saveDispatchLine, connectTelegram, sendTestAlert, removeAlertPhone } from '@/lib/actions/owner-controls';
import { fmtDateOnly } from '@/lib/format';
import { stripeConfigured } from '@/lib/stripe';

export const dynamic = 'force-dynamic';

/* The notification matrix, read aloud. Keys are rule triggers; a trigger not
   listed here still renders (from its id) so a new rule can never vanish from
   this page, it just reads less well until it is named. */
const WHEN: Record<string, string> = {
    lead_unanswered_2h: 'When a lead has had no reply for 2 hours',
    candidate_stage_advanced: 'When a candidate moves to the next vetting stage',
    candidate_rejected: 'When a candidate is turned down',
    proposal_sent: 'When a proposal is sent',
    proposal_accepted: 'When a proposal is accepted',
    proposal_accepted_copy: 'When a proposal is accepted',
    job_confirmed: 'When a job is confirmed',
    job_reminder_24h: 'A day before a job starts',
    job_unstaffed_24h: 'A day before a job starts with no officers assigned',
    job_completed: 'When a job is completed',
    review_request: 'When it is time to ask for a review',
    invoice_sent: 'When an invoice is sent',
    payment_received: 'When a payment comes in',
    payment_receipt: 'When a payment comes in',
    invoice_overdue: 'When an invoice is overdue',
    daily_digest: 'Every morning'
};

/** What the live website is actually publishing right now — read, not assumed. */
async function websiteNumber(): Promise<string | null | 'unknown'> {
    try {
        const res = await fetch(site.url, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
        if (!res.ok) return 'unknown';
        const match = /href="tel:(\+1\d{10})"/.exec(await res.text());
        return match ? match[1] : null;
    } catch {
        return 'unknown';
    }
}

function WebsiteStatus({ live, phone }: { live: string | null | 'unknown'; phone: DispatchPhone | null }) {
    if (live === 'unknown') return <p className="small muted">Couldn’t check the website just now.</p>;
    if (live && phone && live === phone.e164) return <p className="small"><span className="status-good">Website shows this number</span></p>;
    return <p className="small"><span className="status-warn">The website still shows {live ?? 'no number'}.</span> It updates about 2 minutes after a change.</p>;
}

function ruleSentence(rule: Rule): string {
    const when = WHEN[rule.trigger] ?? `When ${statusLabel(rule.trigger)}`;
    const how = rule.channels.map((c) => ({ email: 'email', sms: 'text', push: 'send a Telegram alert to' })[c]).join(' and ');
    /* Candidate rules use the client audience internally (templates.ts explains
       why); to Cameron the person being emailed is the candidate. */
    const who = rule.audience === 'owner' ? 'you' : rule.trigger.startsWith('candidate_') ? 'the candidate' : 'the client';
    return `${when}, ${how} ${who}.`;
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<SearchStatus> }) {
    const [settings, session, dispatchPhone, liveNumber, chats, chatTargets] = await Promise.all([getSettings(), getSession(), getDispatchPhone(), websiteNumber(), connectedChats(), ownerChatTargets()]);
    const isOwner = session?.role === 'owner';
    const s = settings as Record<string, string | undefined>;
    /* Plain status for Cameron; the variable names stay one tap away for Sean,
       who wires these up. */
    const checks: { label: string; ok: boolean; env: string }[] = [
        { label: 'Email', ok: emailConfigured(), env: 'RESEND_API_KEY' },
        { label: 'Email sender address', ok: Boolean(publicSender()), env: 'DISPATCH_ALERT_FROM on the verified domain' },
        /* Owner alerts go over Telegram (SPEC-013). Ready only with the bot
           token AND at least one chat id, because either alone pages nobody. */
        { label: 'Urgent alerts to your phone (Telegram)', ok: chatTargets.length > 0, env: 'TELEGRAM_BOT_TOKEN, plus a phone connected below (or TELEGRAM_ALERT_CHAT_IDS)' },
        { label: 'Text messages to clients', ok: smsConfigured(), env: 'TWILIO_* variables (needs 10DLC registration)' },
        { label: 'Card payments', ok: stripeConfigured(), env: 'STRIPE_SECRET_KEY' },
        { label: 'Payment confirmations', ok: Boolean(process.env.STRIPE_WEBHOOK_SECRET), env: 'STRIPE_WEBHOOK_SECRET' },
        { label: 'Scheduled reminders', ok: Boolean(process.env.CRON_SECRET), env: 'CRON_SECRET' }
    ];

    return (
        <>
            <PageHead eyebrow="Configuration" title="Settings">Where your alerts go, your password and staff accounts. What your website shows is listed at the bottom.</PageHead>
            <StatusFromSearch params={await searchParams} />

            {/* Source order is the phone order: the things Cameron changes come first. */}
            <div className="grid grid--2 mt-4 align-start">
                <div className="stack">
                    {isOwner ? (
                        <form action={saveDispatchLine} className="card card--gold stack" aria-labelledby="h-dispatch">
                            <h2 id="h-dispatch">Public dispatch number</h2>
                            <p className="small muted">The number customers call. It shows on your website, the portal, invoices, proposals and every email. This is not where your alerts go.</p>
                            <p>Now: <strong>{dispatchPhone ? dispatchPhone.display : 'could not be loaded'}</strong></p>
                            <WebsiteStatus live={liveNumber} phone={dispatchPhone} />
                            <Field id="dispatch_phone" label="New dispatch number" hint="A US number with area code. Call it from another phone after saving.">
                                <input id="dispatch_phone" name="dispatch_phone" type="tel" inputMode="tel" autoComplete="off" maxLength={40} required placeholder="(210) 555-0123" aria-describedby="dispatch_phone-hint" />
                            </Field>
                            <input type="hidden" autoComplete="username" value={session?.email ?? ''} />
                            <Field id="dispatch_pw" label="Your current password">
                                <input id="dispatch_pw" name="owner_password" type="password" autoComplete="current-password" maxLength={200} required />
                            </Field>
                            <div className="row"><button className="btn btn--gold" type="submit">Change dispatch number</button></div>
                        </form>
                    ) : null}

                    {isOwner ? (
                        <section className="card stack" aria-labelledby="h-telegram">
                            <h2 id="h-telegram">Urgent alerts to your phone</h2>
                            {telegramConfigured() ? (
                                <>
                                    <p className="small muted">Emergency requests and leads still waiting after 2 hours ring these phones through Telegram. On the phone that should ring, tap Connect, then press Start in Telegram.</p>
                                    {chats.length ? (
                                        <ul className="stack" aria-label="Connected phones">
                                            {chats.map((c) => (
                                                <li key={c.id} className="row">
                                                    <span>{c.label} <span className="small muted">· connected {fmtDateOnly(c.connected_at.slice(0, 10))}</span></span>
                                                    <form action={removeAlertPhone}>
                                                        <input type="hidden" name="id" value={c.id} />
                                                        <button className="btn btn--ghost" type="submit" aria-label={`Stop alerts to ${c.label}`}>Remove</button>
                                                    </form>
                                                </li>
                                            ))}
                                        </ul>
                                    ) : <p><span className="status-warn">No phone connected yet — nobody is paged.</span></p>}
                                    <div className="row">
                                        <form action={connectTelegram}><button className="btn btn--gold" type="submit">Connect my phone</button></form>
                                        <form action={sendTestAlert}><button className="btn btn--ghost" type="submit">Send test alert</button></form>
                                    </div>
                                    <p className="small muted">In Telegram, allow notifications for the bot and let them through Do Not Disturb.</p>
                                </>
                            ) : <p><span className="status-warn">Not set up yet — Sean is adding the alert bot.</span></p>}
                        </section>
                    ) : null}

                    <form action={saveSettings} className="card stack">
                        <h2>Alerts and defaults</h2>
                        {isOwner ? null : <p className="small muted">Only the owner can change these.</p>}
                        <fieldset className="stack" disabled={!isOwner}>
                        <Field id="owner_name" label="Owner name">
                            <input id="owner_name" name="owner_name" defaultValue={s.owner_name ?? ''} placeholder="Cameron Harrell" autoComplete="name" />
                        </Field>
                        <Field id="owner_email" label="Email for alerts" hint="Separate more than one with commas. If blank, alerts go to the address set up during installation.">
                            <input id="owner_email" name="owner_email" type="text" inputMode="email" autoCapitalize="none" spellCheck={false} autoComplete="email" defaultValue={s.owner_email ?? ''} placeholder="name@example.com" aria-describedby="owner_email-hint" />
                        </Field>
                        <Field id="owner_phone" label="Mobile number for text alerts" hint="Include +1, e.g. +15125550123. If blank, texts go to the number set up during installation.">
                            <input id="owner_phone" name="owner_phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={s.owner_phone ?? ''} placeholder="+15125550123" aria-describedby="owner_phone-hint" />
                        </Field>
                        <Field id="default_deposit_pct" label="Deposit % asked for on new quotes">
                            <input id="default_deposit_pct" name="default_deposit_pct" type="number" inputMode="numeric" min={0} max={100} defaultValue={s.default_deposit_pct ?? ''} />
                        </Field>
                        <Field id="brief_arrival_window" label="Arrival instructions in officer briefs">
                            <input id="brief_arrival_window" name="brief_arrival_window" defaultValue={s.brief_arrival_window ?? ''} placeholder="Officers arrive 30 minutes before start" />
                        </Field>
                        <Field id="proposal_terms" label="Terms printed on proposals" hint="If blank, proposals use the invoice terms shown on your website.">
                            <textarea id="proposal_terms" name="proposal_terms" rows={4} defaultValue={s.proposal_terms ?? ''} aria-describedby="proposal_terms-hint" />
                        </Field>
                        </fieldset>
                        {isOwner ? <div className="row"><button className="btn btn--gold" type="submit">Save settings</button></div> : null}
                    </form>

                    <form action={changeOwnPassword} className="card stack">
                        <h2>Change my password</h2>
                        <Field id="pw_new" label={`New password (${MIN_PASSWORD_LENGTH}+ characters)`}>
                            <input id="pw_new" name="password" type="password" minLength={MIN_PASSWORD_LENGTH} required autoComplete="new-password" />
                        </Field>
                        <Field id="pw_confirm" label="Type it again">
                            <input id="pw_confirm" name="confirm" type="password" minLength={MIN_PASSWORD_LENGTH} required autoComplete="new-password" />
                        </Field>
                        <div className="row"><button className="btn btn--ghost" type="submit">Change password</button></div>
                    </form>

                    {session?.role === 'owner' ? (
                        <form action={inviteStaff} className="card stack">
                            <h2>Invite staff</h2>
                            <p className="small muted">They’ll get a one-time setup email. Confirm with your own portal password before sending.</p>
                            <Field id="st_name" label="Full name">
                                <input id="st_name" name="full_name" autoComplete="off" maxLength={200} required />
                            </Field>
                            <Field id="st_email" label="Their email">
                                <input id="st_email" name="email" type="email" inputMode="email" autoComplete="off" maxLength={254} required />
                            </Field>
                            <input type="hidden" autoComplete="username" value={session.email ?? ''} />
                            <Field id="st_password" label="Your current password">
                                <input id="st_password" name="owner_password" type="password" autoComplete="current-password" maxLength={200} required />
                            </Field>
                            <div className="row"><button className="btn btn--ghost" type="submit">Send invitation</button></div>
                        </form>
                    ) : null}
                </div>

                <div className="stack">
                    <section className="card stack" aria-labelledby="h-integrations">
                        <h2 id="h-integrations">Connected services</h2>
                        <dl className="kv">
                            {checks.map((c) => (
                                <Fragment key={c.label}>
                                    <dt>{c.label}</dt>
                                    <dd>{c.ok ? <span className="status-good">Connected</span> : <span className="status-warn">Not connected yet — Sean is setting this up</span>}</dd>
                                </Fragment>
                            ))}
                        </dl>
                        <Disclosure summary="Technical detail">
                            <dl className="kv small">
                                {checks.map((c) => (
                                    <Fragment key={c.label}>
                                        <dt>{c.label}</dt>
                                        <dd><span className="mono wrap-anywhere">{c.env}</span> — {c.ok ? 'set' : 'missing'}</dd>
                                    </Fragment>
                                ))}
                            </dl>
                            <p className="small mt-4">
                                Setup order and checks: <span className="mono">docs/RUNBOOK.md</span>. Website facts: <span className="mono">src/data/*.mjs</span> (rebuild
                                the site and redeploy both projects). Message rules: <span className="mono wrap-anywhere">app/src/lib/notifications/templates.ts</span>.
                            </p>
                        </Disclosure>
                    </section>

                    <section className="card" aria-labelledby="h-site">
                        <h2 id="h-site">Shown on your website</h2>
                        <p className="small muted mb-4">To change these, ask Sean.</p>
                        <dl className="kv">
                            <dt>Licence</dt><dd>{site.licenseNumber.value} <PlaceholderFlag fact={site.licenseNumber} what="licence number" /></dd>
                            <dt>Rate card</dt><dd>{tiers.map((t) => `${t.name} $${t.rate}/hr`).join('\n')}</dd>
                            <dt>Payment terms</dt><dd>{netTerms.map((t) => t.label).join(', ')}</dd>
                            <dt>Sales tax</dt><dd>{taxDefaults.defaultRatePct}% ({taxDefaults.label})</dd>
                            <dt>Invoice terms</dt><dd className="small">{invoiceDefaults.terms}</dd>
                        </dl>
                    </section>

                    <Disclosure summary="Automatic messages">
                        <p className="small">The portal sends these on its own. Every one is recorded in the Message log.</p>
                        <ul className="bullets small mt-2">
                            {rules.map((r) => <li key={`${r.trigger}-${r.audience}`}>{ruleSentence(r)}</li>)}
                        </ul>
                    </Disclosure>
                </div>
            </div>
        </>
    );
}
