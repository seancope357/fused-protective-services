import { describe, expect, it, vi } from 'vitest';
import { dispatchWith, type EngineDeps, type LogRow } from '@/lib/notifications/engine';
import { failureReason, statusOf } from '@/lib/notifications/log';
import { rules } from '@/lib/notifications/templates';
import { unansweredLeads, jobsStartingIn24h, jobsDueReviewRequest, invoicesDueReminder, invoicesToMarkOverdue, isDigestDue, TICK_HOURS } from '@/lib/notifications/conditions';
import type { Client, Invoice, Job, Lead, Quote, Proposal } from '@/lib/db/types';

const client = (over: Partial<Client> = {}): Client => ({
    id: 'c1', kind: 'company', name: 'Acme Bars', billing_contact_name: 'Jane Doe', billing_email: 'jane@acme.example', billing_phone: '(512) 555-0100',
    billing_address_line1: null, billing_address_line2: null, billing_city: null, billing_state: 'TX', billing_postal_code: null,
    default_net_term_id: 'net-30', default_tax_rate_pct: 8.25, tax_jurisdiction: null, tax_exempt: false, stripe_customer_id: null,
    sms_consent: true, sms_consent_at: '2026-09-01T00:00:00Z', sms_opted_out_at: null, notes: null, created_at: '2026-09-01T00:00:00Z', ...over
});
const quote = (): Quote => ({ id: 'q1', quote_number: 'Q-2026-0001', client_id: 'c1', site_id: null, source_quote_id: null, division_quote_value: 'Restaurant, Bar & Nightlife Venue Security', armed_level: 'level-3', officer_count: 2, hours: 8, bill_rate_cents: 6500, subtotal_cents: 104000, tax_rate_pct: 8.25, tax_cents: 8580, total_cents: 112580, deposit_pct: 0, starts_at: null, ends_at: null, valid_until: '2026-10-01', status: 'sent', sent_at: null, decided_at: null, notes: null, created_at: '2026-09-01T00:00:00Z' });
const proposal = (): Proposal => ({ id: 'p1', quote_id: 'q1', client_id: 'c1', title: 'Door detail', scope: 'Scope', exclusions: null, terms: 'Terms', snapshot: null, status: 'accepted', sent_at: null, accepted_at: '2026-09-09T12:00:00Z', accepted_name: 'Jane Doe', accepted_ip: '1.2.3.4', declined_at: null, declined_reason: null });

function fakeDeps(over: Partial<EngineDeps> = {}) {
    const log: LogRow[] = [];
    const deps: EngineDeps = {
        sendEmail: vi.fn(async () => ({ configured: true, ok: true, id: 'em' })),
        sendSms: vi.fn(async () => ({ configured: true, ok: true, sid: 'sm' })),
        sendPush: vi.fn(async () => ({ configured: true, ok: true, id: '42' })),
        publicSender: () => 'Fused <dispatch@fusedprotectiveservices.com>',
        internalSender: () => 'Fused <dispatch@fusedprotectiveservices.com>',
        ownerContacts: async () => ({ emails: ['owner@example.com'], phones: ['+15121111111'], chats: ['111111'] }),
        isOptedOut: async () => false,
        log: async (row) => { log.push(row); },
        /* The suite is the production matrix unless a test says otherwise. */
        isProduction: () => true,
        ...over
    };
    return { deps, log };
}

describe('notification matrix', () => {
    it('covers every trigger in the specification', () => {
        const triggers = new Set(rules.map((r) => r.trigger));
        for (const t of ['lead_unanswered_2h', 'proposal_sent', 'proposal_accepted', 'job_confirmed', 'job_reminder_24h', 'job_unstaffed_24h', 'job_completed', 'review_request', 'invoice_sent', 'payment_received', 'payment_receipt', 'invoice_overdue', 'daily_digest']) {
            expect(triggers.has(t), t).toBe(true);
        }
    });

    it('proposal_accepted goes to the owner by email and Telegram; the copy goes to the client', async () => {
        const { deps, log } = fakeDeps();
        const s = await dispatchWith(deps, 'proposal_accepted', { client: client(), quote: quote(), proposal: proposal(), link: 'https://x/portal' }, { entityType: 'proposal', entityId: 'p1', idempotent: true });
        expect(s).toEqual({ attempted: 2, sent: 2, failed: 0, skipped: 0 });
        expect(deps.sendEmail).toHaveBeenCalledTimes(1);
        expect(deps.sendPush).toHaveBeenCalledTimes(1);
        expect(deps.sendSms).not.toHaveBeenCalled();
        expect(log.map((l) => l.dedupeKey)).toEqual(['proposal_accepted:proposal:p1:email:owner@example.com', 'proposal_accepted:proposal:p1:push:111111']);
        const copy = await dispatchWith(deps, 'proposal_accepted_copy', { client: client(), quote: quote(), proposal: proposal() });
        expect(copy.sent).toBe(1);
        const lastEmail = (deps.sendEmail as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0];
        expect(lastEmail.to).toBe('jane@acme.example');
        expect(lastEmail.text).toContain('(210) 422-9994');
    });

    it('client SMS requires consent and honours STOP; email still goes', async () => {
        const job: Job = { id: 'j1', job_number: 'J-1', client_id: 'c1', site_id: null, quote_id: null, division_quote_value: 'x', title: 'Door detail', starts_at: '2026-09-10T01:00:00Z', ends_at: '2026-09-10T07:00:00Z', recurrence_rule: null, recurrence_until: null, arrival_window: null, onsite_contact_name: null, onsite_contact_phone: null, client_prep_notes: null, post_orders: null, deposit_pct: 0, deposit_invoice_id: null, status: 'scheduled', confirmed_at: null, completed_at: null, cancelled_at: null, completion_summary: null, created_at: '' };
        const noConsent = fakeDeps();
        const s1 = await dispatchWith(noConsent.deps, 'job_reminder_24h', { client: client({ sms_consent: false }), job });
        expect(s1.sent).toBe(1);
        expect(noConsent.deps.sendSms).not.toHaveBeenCalled();
        expect(noConsent.log.find((l) => l.channel === 'sms')?.result.skipped).toBe('no_sms_consent');

        const stopped = fakeDeps({ isOptedOut: async () => true });
        const s2 = await dispatchWith(stopped.deps, 'job_reminder_24h', { client: client(), job });
        expect(s2.sent).toBe(1);
        expect(stopped.log.find((l) => l.channel === 'sms')?.result.skipped).toBe('sms_opted_out');

        const ok = fakeDeps();
        const s3 = await dispatchWith(ok.deps, 'job_reminder_24h', { client: client(), job });
        expect(s3.sent).toBe(2);
        expect((ok.deps.sendSms as ReturnType<typeof vi.fn>).mock.calls[0][0].to).toBe('+15125550100');
    });

    it('client email is skipped and logged when there is no verified sender', async () => {
        const { deps, log } = fakeDeps({ publicSender: () => null });
        const s = await dispatchWith(deps, 'proposal_sent', { client: client(), quote: quote(), proposal: proposal() });
        expect(s.skipped).toBe(1);
        expect(log[0].result.skipped).toBe('no_verified_sender');
        expect(deps.sendEmail).not.toHaveBeenCalled();
    });

    it('a transport failure is reported, not hidden', async () => {
        const { deps, log } = fakeDeps({ sendEmail: vi.fn(async () => ({ configured: true, ok: false, error: 'resend_500' })) });
        const s = await dispatchWith(deps, 'proposal_sent', { client: client(), quote: quote(), proposal: proposal() });
        expect(s.failed).toBe(1);
        expect(log[0].result.error).toBe('resend_500');
    });

    it('job_unstaffed_24h only fires when the job is unstaffed', async () => {
        const { deps } = fakeDeps();
        const job = { id: 'j1', job_number: 'J-1', title: 'T', starts_at: '2026-09-10T01:00:00Z' } as Job;
        expect((await dispatchWith(deps, 'job_unstaffed_24h', { job, unstaffed: false })).attempted).toBe(0);
        expect((await dispatchWith(deps, 'job_unstaffed_24h', { job, unstaffed: true })).sent).toBe(1);
    });
});

describe('outside production the engine dispatches nothing (SPEC-002)', () => {
    const preview = (over: Partial<EngineDeps> = {}) => fakeDeps({ isProduction: () => false, ...over });

    it('renders and logs the owner alert but sends neither email nor Telegram', async () => {
        const { deps, log } = preview();
        const summary = await dispatchWith(deps, 'proposal_accepted', { client: client(), quote: quote(), proposal: proposal() }, { entityType: 'proposal', entityId: 'p1' });

        expect(deps.sendEmail).not.toHaveBeenCalled();
        expect(deps.sendPush).not.toHaveBeenCalled();
        expect(deps.sendSms).not.toHaveBeenCalled();
        expect(summary).toEqual({ attempted: 2, sent: 0, failed: 0, skipped: 2 });
        expect(log.map((l) => l.result.skipped)).toEqual(['non_production_env', 'non_production_env']);
    });

    it('logs what would have gone out, so a preview can be checked without sending', async () => {
        const { deps, log } = preview();
        await dispatchWith(deps, 'proposal_sent', { client: client(), quote: quote(), proposal: proposal() });

        const email = log.find((l) => l.channel === 'email');
        expect(email?.recipient).toBe('jane@acme.example');
        expect(email?.subject).toBeTruthy();
        expect(email?.bodyPreview).toBeTruthy();
        expect(email?.result.ok).toBe(false);
        expect(email?.result.skipped).toBe('non_production_env');
    });

    it('still reports the more specific reason when one applies', async () => {
        const noSender = preview({ publicSender: () => null });
        await dispatchWith(noSender.deps, 'proposal_sent', { client: client(), quote: quote(), proposal: proposal() });
        expect(noSender.log[0].result.skipped).toBe('no_verified_sender');

        const job: Job = { id: 'j1', job_number: 'J-1', title: 'Door detail', starts_at: '2026-09-10T01:00:00Z' } as Job;
        const stopped = preview({ isOptedOut: async () => true });
        await dispatchWith(stopped.deps, 'job_reminder_24h', { client: client(), job });
        expect(stopped.log.find((l) => l.channel === 'sms')?.result.skipped).toBe('sms_opted_out');
        expect(stopped.deps.sendSms).not.toHaveBeenCalled();
    });

    it('defaults to the real deployment check when no override is injected', async () => {
        const saved = process.env.VERCEL_ENV;
        delete process.env.VERCEL_ENV;
        try {
            const { deps, log } = fakeDeps({ isProduction: undefined });
            await dispatchWith(deps, 'proposal_sent', { client: client(), quote: quote(), proposal: proposal() });
            expect(deps.sendEmail).not.toHaveBeenCalled();
            expect(log[0].result.skipped).toBe('non_production_env');
        } finally {
            if (saved === undefined) delete process.env.VERCEL_ENV;
            else process.env.VERCEL_ENV = saved;
        }
    });
});

describe('scheduler conditions', () => {
    const now = new Date('2026-09-09T15:00:00Z');
    const lead = (over: Partial<Lead>): Lead => ({ id: 'l', ref_code: 'TX', full_name: 'A', company: null, phone: '1', email: 'a@b', service_division: 'x', armed_preference: 'y', deployment_location: 'z', schedule: 's', notes: null, status: 'new', priority: 'standard', sms_consent: false, sms_consent_at: null, client_id: null, first_response_at: null, created_at: '2026-09-09T12:00:00Z', ...over });

    it('lead unanswered: 2h old and still new, never responded', () => {
        expect(unansweredLeads([lead({})], now)).toHaveLength(1);
        expect(unansweredLeads([lead({ created_at: '2026-09-09T13:30:00Z' })], now)).toHaveLength(0);
        expect(unansweredLeads([lead({ first_response_at: '2026-09-09T12:30:00Z' })], now)).toHaveLength(0);
        expect(unansweredLeads([lead({ status: 'contacted' })], now)).toHaveLength(0);
    });

    it('day-before reminder window spans one daily tick plus an hour of slack each side', () => {
        // TICK_HOURS = 24 (app/vercel.json runs the tick once a day), so the window is
        // 11h ≤ starts-in < 37h. Consecutive daily ticks overlap; the notifications log
        // dedupes, so every job is reminded exactly once even if a tick lands late.
        const j = (starts: string, status: Job['status'] = 'scheduled') => ({ starts_at: starts, status } as Job);
        expect(TICK_HOURS).toBe(24);
        expect(jobsStartingIn24h([j('2026-09-10T15:00:00Z')], now)).toHaveLength(1); // 24h
        expect(jobsStartingIn24h([j('2026-09-10T02:30:00Z')], now)).toHaveLength(1); // 11.5h
        expect(jobsStartingIn24h([j('2026-09-10T01:30:00Z')], now)).toHaveLength(0); // 10.5h
        expect(jobsStartingIn24h([j('2026-09-11T03:30:00Z')], now)).toHaveLength(1); // 36.5h
        expect(jobsStartingIn24h([j('2026-09-11T04:30:00Z')], now)).toHaveLength(0); // 37.5h
        expect(jobsStartingIn24h([j('2026-09-10T15:00:00Z', 'cancelled')], now)).toHaveLength(0);
    });

    it('review request 24h after completion', () => {
        const j = (completed: string | null, status: Job['status'] = 'completed') => ({ completed_at: completed, status } as Job);
        expect(jobsDueReviewRequest([j('2026-09-08T14:00:00Z')], now)).toHaveLength(1);
        expect(jobsDueReviewRequest([j('2026-09-08T16:00:00Z')], now)).toHaveLength(0);
        expect(jobsDueReviewRequest([j('2026-09-08T14:00:00Z', 'cancelled')], now)).toHaveLength(0);
    });

    it('overdue reminders at exactly day 1, 7 and 14; marking overdue from day 1', () => {
        const inv = (due: string, status: Invoice['status'] = 'sent') => ({ due_date: due, status, id: due } as Invoice);
        const today = '2026-09-15';
        const due = invoicesDueReminder([inv('2026-09-14'), inv('2026-09-08'), inv('2026-09-01'), inv('2026-09-10'), inv('2026-09-01', 'paid'), inv('2026-09-01', 'draft')], today);
        expect(due.map((d) => d.days)).toEqual([1, 7, 14]);
        expect(invoicesToMarkOverdue([inv('2026-09-14'), inv('2026-09-15'), inv('2026-09-10', 'overdue')], today).map((i) => i.id)).toEqual(['2026-09-14']);
    });

    it('digest is due from 7am Central onward (the log sends it once per day)', () => {
        // The daily tick fires at 13:00 UTC: 7am CST in winter, 8am CDT in summer.
        expect(isDigestDue(new Date('2026-09-09T11:00:00Z'))).toBe(false); // 6am CDT
        expect(isDigestDue(new Date('2026-09-09T12:00:00Z'))).toBe(true);  // 7am CDT
        expect(isDigestDue(new Date('2026-09-09T13:00:00Z'))).toBe(true);  // 8am CDT, summer daily tick
        expect(isDigestDue(new Date('2026-12-09T12:00:00Z'))).toBe(false); // 6am CST
        expect(isDigestDue(new Date('2026-12-09T13:00:00Z'))).toBe(true);  // 7am CST, winter daily tick
    });
});

/* ==========================================================================
   SPEC-013: owner pages go over Telegram, client texts stay on SMS.

   The two owner rules were SMS-only and had never once been delivered (166
   `no_sms_recipient` rows for one lead, in production). Texting yourself
   needs no 10DLC, so they now page over Telegram. Texting a CLIENT is what
   10DLC governs, so the client reminder must stay on SMS, untouched.
   ========================================================================== */
describe('owner pages go over Telegram (SPEC-013)', () => {
    const lead = (): Lead => ({
        ref_code: 'TX-FPS-0001', full_name: "Pat O'Neil_Jr", service_division: 'Restaurant, Bar & Nightlife Venue Security',
        phone: '(512) 555-0123', id: 'lead-1'
    } as Lead);
    const job = { id: 'j1', job_number: 'J-1', title: 'Door detail', starts_at: '2026-09-10T01:00:00Z' } as Job;

    it('the unanswered-lead page goes to every chat id, and never by SMS', async () => {
        const { deps, log } = fakeDeps({ ownerContacts: async () => ({ emails: ['owner@example.com'], phones: ['+15121111111'], chats: ['111', '222'] }) });
        const s = await dispatchWith(deps, 'lead_unanswered_2h', { lead: lead(), link: 'https://x/portal/leads/lead-1' });

        expect(s).toEqual({ attempted: 2, sent: 2, failed: 0, skipped: 0 });
        expect(deps.sendSms).not.toHaveBeenCalled();
        const calls = (deps.sendPush as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
        expect(calls.map((c) => c.to)).toEqual(['111', '222']);
        /* Plain text, name verbatim: no parse mode means nothing to escape. */
        expect(calls[0].body).toContain("Pat O'Neil_Jr");
        expect(calls[0].body).toContain('(512) 555-0123');
        expect(log.every((l) => l.channel === 'push')).toBe(true);
    });

    it('skips the SMS consent and STOP gates, because the owner is paging themself', async () => {
        const { deps } = fakeDeps({ isOptedOut: async () => true });
        const s = await dispatchWith(deps, 'lead_unanswered_2h', { lead: lead() });
        expect(s.sent).toBe(1);
    });

    it('a Telegram rejection is a failure, not a skip', async () => {
        const { deps, log } = fakeDeps({ sendPush: vi.fn(async () => ({ configured: true, ok: false, error: 'telegram_403' })) });
        const s = await dispatchWith(deps, 'lead_unanswered_2h', { lead: lead() });
        expect(s.failed).toBe(1);
        expect(log[0].result.error).toBe('telegram_403');
    });

    it('the client reminder still goes by SMS, and never by Telegram', async () => {
        const { deps, log } = fakeDeps();
        await dispatchWith(deps, 'job_reminder_24h', { client: client(), job });
        expect(deps.sendPush).not.toHaveBeenCalled();
        expect(log.map((l) => l.channel).sort()).toEqual(['email', 'sms']);
    });

    it('no rule sends a client anything over Telegram', () => {
        for (const r of rules) {
            if (r.channels.includes('push')) expect(r.audience, r.trigger).toBe('owner');
        }
        expect(rules.find((r) => r.trigger === 'lead_unanswered_2h')?.channels).toEqual(['push']);
        expect(rules.find((r) => r.trigger === 'proposal_accepted')?.channels).toEqual(['email', 'push']);
    });

    it('outside production the page is rendered and logged, not sent', async () => {
        const { deps, log } = fakeDeps({ isProduction: () => false });
        await dispatchWith(deps, 'lead_unanswered_2h', { lead: lead() });
        expect(deps.sendPush).not.toHaveBeenCalled();
        expect(log[0].result.skipped).toBe('non_production_env');
        expect(log[0].bodyPreview).toContain('TX-FPS-0001');
    });
});

/* ==========================================================================
   Regression: an unsendable alert must not re-log every hour.

   Found in production 2026-10-07: `lead_unanswered_2h` had written 166 rows
   for ONE lead — one per hour for seven days — then went quiet only because
   the lead aged out of the scheduler's 7-day query window, while the lead was
   still `status = new`.

   The scheduler guards with `alreadySent()`, which matches on `dedupe_key`.
   The no-recipient branch logged its row WITHOUT a dedupe key, and the unique
   index is `... WHERE dedupe_key IS NOT NULL`, so every one of those rows
   escaped both the guard and the constraint.
   ========================================================================== */
describe('an alert nobody can receive is logged once, not hourly', () => {
    const lead = (): Lead => ({
        ref_code: 'TX-FPS-0001', full_name: 'Pat Client', service_division: 'Restaurant, Bar & Nightlife Venue Security',
        phone: '(512) 555-0123', id: 'lead-1'
    } as Lead);

    it('carries a dedupe key when the owner has no Telegram chat configured', async () => {
        const { deps, log } = fakeDeps({ ownerContacts: async () => ({ emails: [], phones: [], chats: [] }) });
        const s = await dispatchWith(deps, 'lead_unanswered_2h', { lead: lead(), link: 'https://x/portal/leads/lead-1' },
            { entityType: 'client_quote', entityId: 'lead-1', idempotent: true });

        expect(s).toEqual({ attempted: 0, sent: 0, failed: 0, skipped: 1 });
        expect(deps.sendPush).not.toHaveBeenCalled();
        expect(log).toHaveLength(1);
        expect(log[0].result.skipped).toBe('no_telegram_recipient');
        /* The row the unique index can actually collapse. Without this the
           hourly tick writes an unbounded pile of identical rows. */
        expect(log[0].dedupeKey).toBe('lead_unanswered_2h:client_quote:lead-1:push:(none)');
    });

    it('is stable across ticks, so the hourly retry hits the same key', async () => {
        const { deps, log } = fakeDeps({ ownerContacts: async () => ({ emails: [], phones: [], chats: [] }) });
        const ctx = { lead: lead(), link: 'https://x/portal/leads/lead-1' };
        const opts = { entityType: 'client_quote', entityId: 'lead-1', idempotent: true } as const;
        for (let hour = 0; hour < 24; hour++) await dispatchWith(deps, 'lead_unanswered_2h', ctx, opts);

        expect(log).toHaveLength(24);
        const keys = new Set(log.map((l) => l.dedupeKey));
        expect(keys.size).toBe(1);
        /* Asserted explicitly: a set of 24 `undefined`s also has size 1. */
        expect([...keys][0]).toBe('lead_unanswered_2h:client_quote:lead-1:push:(none)');
    });

    it('still writes no dedupe key when the caller is not idempotent', async () => {
        const { deps, log } = fakeDeps({ ownerContacts: async () => ({ emails: [], phones: [], chats: [] }) });
        await dispatchWith(deps, 'lead_unanswered_2h', { lead: lead() }, { entityType: 'client_quote', entityId: 'lead-1' });
        expect(log[0].dedupeKey ?? null).toBeNull();
    });
});

/* ==========================================================================
   Regression: the `error` column must never record a boolean.

   27 production `daily_digest` rows carried `error = 'false'`, because
   `('skipped' in r && r.skipped)` yields `false` when the key is absent and
   `??` does not fall through on `false`. The reason an engineer reads during
   an incident said nothing at all.
   ========================================================================== */
describe('the logged failure reason', () => {
    it('names the reason for every shape a transport can return', () => {
        /* The exact shape behind the 27 bad rows: an unconfigured transport
           that reports neither `error` nor `skipped`. */
        expect(failureReason({ configured: false, ok: false })).toBe('not_configured');
        expect(statusOf({ configured: false, ok: false })).toBe('skipped');

        expect(failureReason({ configured: false, ok: false, skipped: 'no_verified_sender' })).toBe('no_verified_sender');
        expect(failureReason({ configured: false, ok: false, skipped: 'no_sms_recipient' })).toBe('no_sms_recipient');
        expect(failureReason({ configured: true, ok: false, error: 'resend 422' })).toBe('resend 422');
        /* Reached a provider, refused, gave no message. */
        expect(failureReason({ configured: true, ok: false })).toBe('send_failed');
        expect(statusOf({ configured: true, ok: false })).toBe('failed');

        expect(failureReason({ configured: true, ok: true, id: 'em_1' })).toBeNull();
        expect(statusOf({ configured: true, ok: true, id: 'em_1' })).toBe('sent');
    });

    it('never returns a non-string, whatever the shape', () => {
        const shapes = [
            { configured: false, ok: false },
            { configured: true, ok: false },
            { configured: false, ok: false, skipped: undefined },
            { configured: true, ok: false, error: undefined },
            { configured: false, ok: false, skipped: '' },
            { configured: true, ok: false, error: '' }
        ];
        for (const s of shapes) {
            const reason = failureReason(s);
            expect(typeof reason, JSON.stringify(s)).toBe('string');
            expect(reason, JSON.stringify(s)).not.toBe('false');
            expect((reason as string).length, JSON.stringify(s)).toBeGreaterThan(0);
        }
    });
});
