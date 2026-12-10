/* ==========================================================================
   /api/intake behaviour under node --test. No network: fetch is stubbed.
   ========================================================================== */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import handler from '../api/intake.mjs';
import { site } from '../src/data/site.mjs';
import { deployEnv, isProduction } from '../api/_lib/env.mjs';
import { makeReq, makeRes, stubFetch, withEnv } from './helpers/http.mjs';
import { assessment, recommendations } from '../src/data/assessment.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const CLEAR = {
    SUPABASE_URL: undefined,
    SUPABASE_SERVICE_ROLE_KEY: undefined,
    RESEND_API_KEY: undefined,
    DISPATCH_ALERT_TO: undefined,
    DISPATCH_ALERT_FROM: undefined,
    TWILIO_ACCOUNT_SID: undefined,
    TWILIO_AUTH_TOKEN: undefined,
    TWILIO_FROM: undefined,
    DISPATCH_ALERT_SMS_TO: undefined,
    TELEGRAM_BOT_TOKEN: undefined,
    TELEGRAM_ALERT_CHAT_IDS: undefined,
    DISPATCH_ALERT_WEBHOOK: undefined,
    HUBSPOT_WEBHOOK_URL: undefined,
    /* Every test below that does not say otherwise is the production
       deployment, so "unchanged in production" is the default assertion. */
    VERCEL_ENV: 'production',
    VERCEL_URL: undefined,
    VERCEL_BRANCH_URL: undefined,
    VERCEL_PROJECT_PRODUCTION_URL: undefined,
    NODE_ENV: 'test'
};

const quote = (extra = {}) => ({
    type: 'quote',
    formName: 'Test Client',
    formPhone: '+15125550100',
    formEmail: `client-${Math.random().toString(36).slice(2)}@example.com`,
    formDivision: 'Commercial & Property Patrol',
    formArmedPreference: 'Armed Commissioned Officers (Level III / IV)',
    formLocation: 'Austin, TX',
    formSchedule: 'Friday 8pm-2am',
    ...extra
});

let env;
before(() => { env = withEnv(CLEAR); });
after(() => env.restore());

/* ---------- Which deployment is this? ----------
   The one that must not be got backwards. Production is production only when
   VERCEL_ENV says so; everywhere else — a laptop, node --test, serve.py — is
   development, because an environment that cannot prove it is production must
   not be allowed to email dispatch or text the owner. */

test('deployEnv: absent VERCEL_ENV is development, never production', () => {
    const e = withEnv({ VERCEL_ENV: undefined });
    try {
        assert.equal(deployEnv(), 'development');
        assert.equal(isProduction(), false);
    } finally { e.restore(); }
});

test('deployEnv: production only when VERCEL_ENV says production', () => {
    for (const [value, expected] of [
        ['production', 'production'],
        ['preview', 'preview'],
        ['development', 'development'],
        ['', 'development'],
        ['   ', 'development'],
        ['prod', 'development'],
        ['staging', 'development'],
        ['productionish', 'development']
    ]) {
        const e = withEnv({ VERCEL_ENV: value });
        try {
            assert.equal(deployEnv(), expected, `VERCEL_ENV=${JSON.stringify(value)}`);
            assert.equal(isProduction(), expected === 'production', `VERCEL_ENV=${JSON.stringify(value)}`);
        } finally { e.restore(); }
    }
});

test('deployEnv: surrounding whitespace and casing do not demote production', () => {
    for (const value of [' production ', 'PRODUCTION', 'Production']) {
        const e = withEnv({ VERCEL_ENV: value });
        try {
            assert.equal(deployEnv(), 'production', `VERCEL_ENV=${JSON.stringify(value)}`);
        } finally { e.restore(); }
    }
});

test('nothing configured → 503 not_delivered, no fetch at all', async () => {
    const f = stubFetch(() => null);
    const res = makeRes();
    await handler(makeReq({ body: quote() }), res);
    f.restore();
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.error, 'not_delivered');
    assert.equal(f.calls.length, 0);
});

test('CORS reflects only allowed origins', async () => {
    const f = stubFetch(() => null);
    const res = makeRes();
    await handler(makeReq({ method: 'OPTIONS', headers: { origin: 'https://evil.example' } }), res);
    f.restore();
    assert.equal(res.statusCode, 204);
    assert.equal(res.headers['access-control-allow-origin'], undefined);

    const res2 = makeRes();
    await handler(makeReq({ method: 'OPTIONS' }), res2);
    assert.equal(res2.headers['access-control-allow-origin'], 'https://fusedprotectiveservices.com');
});

test('a preview deployment still accepts its own origin', async () => {
    /* SPEC-001 removes the `.vercel.app` alias from productionHosts, so a
       preview's origin is no longer in the static list. `allowedOrigins()`
       adds VERCEL_URL and VERCEL_BRANCH_URL at runtime instead; if that ever
       stops happening, a preview's own form silently fails CORS and nobody
       can test intake on it. */
    const e = withEnv({
        VERCEL_ENV: 'preview',
        VERCEL_URL: 'fused-abc123-fused.vercel.app',
        VERCEL_BRANCH_URL: 'fused-git-spec-002-fused.vercel.app'
    });
    const f = stubFetch(() => null);
    try {
        for (const host of ['fused-abc123-fused.vercel.app', 'fused-git-spec-002-fused.vercel.app']) {
            const res = makeRes();
            await handler(makeReq({ method: 'OPTIONS', headers: { origin: `https://${host}` } }), res);
            assert.equal(res.statusCode, 204);
            assert.equal(res.headers['access-control-allow-origin'], `https://${host}`, host);
        }
        const other = makeRes();
        await handler(makeReq({ method: 'OPTIONS', headers: { origin: 'https://fused-someone-elses.vercel.app' } }), other);
        assert.equal(other.headers['access-control-allow-origin'], undefined, 'another deployment is still not allowed');
    } finally { f.restore(); e.restore(); }
});

/* This behaviour now has TWO consumers, and the second one is not obvious.

   The first is abuse control: a form-filling bot gets a plausible 200 and is
   told nothing, so it has no signal to adapt to.

   The second is SPEC-004. The uptime monitor POSTs here with the honeypot
   field filled, as a synthetic liveness probe. That one request exercises DNS,
   TLS, Vercel routing, the function cold start, CORS and the abuse gate — the
   entire path a real lead takes — WITHOUT writing a row, emailing anyone,
   texting the owner or polluting the leads inbox. There is no other way to
   prove that chain end to end from outside without creating fake business.

   So the 200-with-no-side-effects is load-bearing infrastructure, not just
   anti-spam politeness. If a future change makes a tripped honeypot answer 400,
   or persist a row "for analysis", the monitor starts paging at 3am about a
   healthy site, or the leads inbox fills with synthetic traffic. Change this
   and you must change docs/RUNBOOK.md §8c with it. */
test('honeypot filled → plausible 200 and nothing sent anywhere (also the SPEC-004 liveness probe)', async () => {
    const e = withEnv({
        SUPABASE_URL: 'https://db.example',
        SUPABASE_SERVICE_ROLE_KEY: 'service',
        RESEND_API_KEY: 'k',
        DISPATCH_ALERT_TO: 'owner@example.com',
        DISPATCH_ALERT_FROM: 'Fused Dispatch <dispatch@fusedprotectiveservices.com>',
        TWILIO_ACCOUNT_SID: 'AC123',
        TWILIO_AUTH_TOKEN: 'tok',
        TWILIO_FROM: '+15120000000',
        DISPATCH_ALERT_SMS_TO: '+15121111111',
        TELEGRAM_BOT_TOKEN: '123:honeypot',
        TELEGRAM_ALERT_CHAT_IDS: '111111'
    });
    const f = stubFetch(() => ({ status: 200, json: { id: 'x' } }));
    const res = makeRes();
    await handler(makeReq({ body: quote({ website: 'http://spam.example' }) }), res);
    f.restore(); e.restore();

    /* 200 so the monitor reads healthy, and so a bot learns nothing. */
    assert.equal(res.statusCode, 200);
    /* Fully configured above ON PURPOSE: the earlier version of this test left
       Supabase and Twilio unset, so "nothing was sent" was partly because
       nothing COULD be sent. With every integration configured, zero outbound
       calls is a real assertion about the gate rather than about the fixture. */
    assert.equal(f.calls.length, 0,
        `a tripped honeypot made outbound calls: ${f.calls.map((c) => c.url).join(', ')}`);
});

test('full chain: persist, owner email, emergency Telegram page, client confirmation', async () => {
    const e = withEnv({
        SUPABASE_URL: 'https://db.example',
        SUPABASE_SERVICE_ROLE_KEY: 'service',
        RESEND_API_KEY: 'k',
        DISPATCH_ALERT_TO: 'owner@example.com',
        DISPATCH_ALERT_FROM: 'Fused Dispatch <dispatch@fusedprotectiveservices.com>',
        TWILIO_ACCOUNT_SID: 'AC123',
        TWILIO_AUTH_TOKEN: 'tok',
        TWILIO_FROM: '+15120000000',
        DISPATCH_ALERT_SMS_TO: '+15121111111',
        TELEGRAM_BOT_TOKEN: '123:sentineltelegramtoken',
        TELEGRAM_ALERT_CHAT_IDS: '111111, 222222'
    });
    const f = stubFetch((url, init) => {
        if (url.endsWith('/rest/v1/rpc/intake_gate')) return { json: { allowed: true, retry_after: null, duplicate_of: null } };
        if (url.endsWith('/rest/v1/client_quotes')) {
            const record = JSON.parse(init.body);
            return { status: 201, json: [{ ...record, priority: 'emergency' }] };
        }
        if (url === 'https://api.resend.com/emails') return { json: { id: 'email_1' } };
        if (url.startsWith('https://api.telegram.org/')) return { json: { ok: true, result: { message_id: 7 } } };
        if (url.endsWith('/rest/v1/notifications')) return { status: 201, json: [{}] };
        return null;
    });
    const res = makeRes();
    await handler(makeReq({ body: quote({ formDivision: 'Emergency Tactical Dispatch' }) }), res);
    f.restore(); e.restore();

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.priority, 'emergency');
    assert.deepEqual(res.body.delivery, {
        persisted: true, alerted: true, pushAlerted: true, confirmed: true, forwarded: false
    });
    assert.equal(res.body.environment, undefined, 'production responses carry no environment marker');
    assert.match(res.body.message, /confirmation email is on its way/);

    const inserted = JSON.parse(f.calls.find((c) => c.url.endsWith('/rest/v1/client_quotes')).init.body);
    assert.equal(inserted.source_env, 'production');

    const emails = f.calls.filter((c) => c.url === 'https://api.resend.com/emails').map((c) => JSON.parse(c.init.body));
    assert.equal(emails.length, 2);
    const ownerMail = emails.find((m) => m.to.includes('owner@example.com'));
    const clientMail = emails.find((m) => !m.to.includes('owner@example.com'));
    assert.match(ownerMail.subject, /EMERGENCY/);
    assert.match(clientMail.subject, new RegExp(res.body.refCode));
    assert.ok(clientMail.text.includes(site.email), 'client confirmation carries the dispatch contact');
    assert.match(clientMail.text, /^If anyone is in danger right now, call 911\./);

    /* The owner page goes to every chat id over Telegram, and no longer by
       SMS: Twilio is fully configured above and must still not be called. */
    assert.equal(f.calls.filter((c) => c.url.includes('api.twilio.com')).length, 0, 'the owner page no longer goes by SMS');
    const pages = f.calls.filter((c) => c.url.startsWith('https://api.telegram.org/')).map((c) => JSON.parse(c.init.body));
    assert.deepEqual(pages.map((p) => p.chat_id).sort(), ['111111', '222222']);
    assert.match(pages[0].text, /EMERGENCY/);
    assert.match(pages[0].text, /\+15125550100/, 'the page carries the number to call back');
    assert.equal(pages[0].parse_mode, undefined, 'plain text: no parse mode');

    const logged = f.calls.filter((c) => c.url.endsWith('/rest/v1/notifications')).map((c) => JSON.parse(c.init.body));
    const pushRows = logged.filter((r) => r.channel === 'push');
    assert.equal(pushRows.length, 2);
    assert.ok(pushRows.every((r) => r.provider === 'telegram' && r.status === 'sent'));
});

test('emergency with no Telegram configured: the page is a reported skip, never a silent false', async () => {
    const e = withEnv({
        SUPABASE_URL: 'https://db.example',
        SUPABASE_SERVICE_ROLE_KEY: 'service',
        RESEND_API_KEY: 'k',
        DISPATCH_ALERT_TO: 'owner@example.com',
        DISPATCH_ALERT_FROM: 'Fused Dispatch <dispatch@fusedprotectiveservices.com>',
        /* A chat id with no token pages nobody: it must read as a skip. */
        TELEGRAM_ALERT_CHAT_IDS: '111111'
    });
    const f = stubFetch((url, init) => {
        if (url.endsWith('/rest/v1/rpc/intake_gate')) return { json: { allowed: true, retry_after: null, duplicate_of: null } };
        if (url.endsWith('/rest/v1/client_quotes')) return { status: 201, json: [{ ...JSON.parse(init.body), priority: 'emergency' }] };
        if (url === 'https://api.resend.com/emails') return { json: { id: 'email_1' } };
        if (url.endsWith('/rest/v1/notifications')) return { status: 201, json: [{}] };
        return null;
    });
    const res = makeRes();
    await handler(makeReq({ body: quote({ formDivision: 'Emergency Tactical Dispatch' }) }), res);
    f.restore(); e.restore();

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.delivery.pushAlerted, false);
    assert.deepEqual(res.body.delivery.skipped, { pushAlerted: 'no_telegram_recipient' });
    assert.equal(f.calls.filter((c) => c.url.includes('api.telegram.org')).length, 0);

    const row = f.calls.filter((c) => c.url.endsWith('/rest/v1/notifications'))
        .map((c) => JSON.parse(c.init.body)).find((r) => r.channel === 'push');
    assert.deepEqual(
        { recipient: row.recipient, status: row.status, error: row.error, provider: row.provider },
        { recipient: '(none)', status: 'skipped', error: 'no_telegram_recipient', provider: 'telegram' }
    );
});

test('a non-emergency lead pages nobody and logs no push row', async () => {
    const e = withEnv({
        SUPABASE_URL: 'https://db.example',
        SUPABASE_SERVICE_ROLE_KEY: 'service',
        RESEND_API_KEY: 'k',
        DISPATCH_ALERT_TO: 'owner@example.com',
        DISPATCH_ALERT_FROM: 'Fused Dispatch <dispatch@fusedprotectiveservices.com>',
        TELEGRAM_BOT_TOKEN: '123:sentineltelegramtoken',
        TELEGRAM_ALERT_CHAT_IDS: '111111'
    });
    const f = stubFetch((url, init) => {
        if (url.endsWith('/rest/v1/rpc/intake_gate')) return { json: { allowed: true, retry_after: null, duplicate_of: null } };
        if (url.endsWith('/rest/v1/client_quotes')) return { status: 201, json: [{ ...JSON.parse(init.body), priority: 'standard' }] };
        if (url === 'https://api.resend.com/emails') return { json: { id: 'email_1' } };
        if (url.endsWith('/rest/v1/notifications')) return { status: 201, json: [{}] };
        return null;
    });
    const res = makeRes();
    await handler(makeReq({ body: quote() }), res);
    f.restore(); e.restore();

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.delivery.skipped, undefined);
    assert.equal(f.calls.filter((c) => c.url.includes('api.telegram.org')).length, 0);
    const channels = f.calls.filter((c) => c.url.endsWith('/rest/v1/notifications')).map((c) => JSON.parse(c.init.body).channel);
    assert.equal(channels.includes('push'), false);
});

/* ---------- SPEC-018: an emergency is told 911 first, and promised no time ----------
   The DB stub returns no priority, so the handler's own triage decides: the
   routing under test is the real one, from the assessment answer onward. */

const pageContact = {
    formName: 'Synthetic Contact', formCompany: 'Private Company Fixture',
    formPhone: '+12025550104', formEmail: 'private-contact@example.invalid',
    formLocation: 'Private Location Fixture', formSchedule: 'Private Schedule Fixture',
    formNotes: 'Private Notes Fixture'
};
const testToken = '123:synthetic-test-token';

async function submitAs(division, { config = {}, rejection } = {}) {
    const e = withEnv({
        SUPABASE_URL: 'https://db.example',
        SUPABASE_SERVICE_ROLE_KEY: 'service',
        RESEND_API_KEY: 'k',
        DISPATCH_ALERT_TO: 'owner@example.com',
        DISPATCH_ALERT_FROM: 'Fused Dispatch <dispatch@fusedprotectiveservices.com>',
        TELEGRAM_BOT_TOKEN: testToken,
        TELEGRAM_ALERT_CHAT_IDS: '111111',
        ...config
    });
    const f = stubFetch((url, init) => {
        if (url === `https://api.telegram.org/bot${testToken}/sendMessage`) return rejection || { json: { ok: true, result: { message_id: 1 } } };
        if (url.endsWith('/rest/v1/rpc/intake_gate')) return { json: { allowed: true, retry_after: null, duplicate_of: null } };
        if (url.endsWith('/rest/v1/client_quotes')) return { status: 201, json: [{ ...JSON.parse(init.body), id: 'synthetic-lead' }] };
        if (url.endsWith('/rest/v1/notifications')) return { status: 201, json: [] };
        if (url === 'https://api.resend.com/emails') return { json: { id: 'email_1' } };
        return null;
    });
    const res = makeRes();
    try {
        await handler(makeReq({ body: quote({ ...pageContact, formDivision: division }) }), res);
    } finally { f.restore(); e.restore(); }
    const emails = f.calls.filter((c) => c.url === 'https://api.resend.com/emails').map((c) => JSON.parse(c.init.body));
    return {
        res, calls: f.calls,
        pages: f.calls.filter(c => new URL(c.url).hostname === 'api.telegram.org'),
        pushRows: f.calls.filter(c => c.url.endsWith('/rest/v1/notifications'))
            .map(c => JSON.parse(c.init.body)).filter(row => row.channel === 'push'),
        owner: emails.find((m) => m.to.includes('owner@example.com')),
        client: emails.find((m) => !m.to.includes('owner@example.com'))
    };
}

test('"Immediate Known Threat" routes to emergency, and every reply leads with 911', async () => {
    const elevated = assessment.steps[1].options.find((o) => o.id === 'elevated');
    assert.match(elevated.label, /Immediate Known Threat/);
    assert.equal(elevated.recommend, 'rapid');

    const { res, owner, client, calls, pages, pushRows } = await submitAs(elevated.division);
    assert.equal(res.body.delivery.persisted, true);
    assert.equal(res.body.delivery.pushAlerted, true);
    const inserts = calls.filter(c => c.url.endsWith('/rest/v1/client_quotes'));
    assert.equal(inserts.length, 1);
    const record = JSON.parse(inserts[0].init.body);
    assert.equal(record.ref_code, res.body.refCode);
    assert.equal(record.service_division, elevated.division);
    assert.equal(record.notes, pageContact.formNotes);
    assert.equal(pages.length, 1);
    assert.ok(calls.indexOf(inserts[0]) < calls.indexOf(pages[0]), 'persist before paging');
    const page = JSON.parse(pages[0].init.body);
    assert.equal(page.chat_id, '111111');
    assert.equal(page.parse_mode, undefined);
    assert.match(page.text, /EMERGENCY/);
    assert.ok(page.text.includes(record.ref_code));
    assert.ok(page.text.includes(pageContact.formPhone));
    assert.match(page.text, /call .*now/i);
    assert.doesNotMatch(page.text, /within/i);
    for (const field of ['formName', 'formEmail', 'formCompany', 'formLocation', 'formSchedule', 'formNotes']) {
        assert.ok(!page.text.includes(pageContact[field]), `lock-screen page contains ${field}`);
    }
    assert.equal(pushRows.length, 1);
    assert.deepEqual(pushRows[0], {
        trigger: 'lead_submitted', channel: 'push', recipient: '111111', recipient_role: 'owner',
        status: 'sent', error: null, entity_type: 'client_quote', entity_id: 'synthetic-lead',
        subject: record.ref_code, provider: 'telegram'
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.priority, 'emergency', 'the assessment answer must triage as an emergency');

    /* On screen: 911 before anything else. The dispatch line is named only once
       it is verified; while site.phone is a placeholder it must not appear. */
    assert.match(res.body.message, /^If anyone is in danger right now, call 911\./);
    assert.doesNotMatch(res.body.message, /555-0199/);
    assert.doesNotMatch(res.body.message, /within/, 'no callback time is promised for an emergency');

    /* Email: the 911 line leads, above the receipt itself. */
    const text = client.text;
    assert.ok(text.indexOf('call 911') > -1, 'the confirmation email names 911');
    assert.ok(text.indexOf('call 911') < text.indexOf('received'), '911 comes before the receipt');
    for (const copy of [text, client.html]) {
        assert.match(copy, /call 911\./);
        assert.doesNotMatch(copy, /555-0199/);
        assert.ok(copy.indexOf('call 911') < copy.indexOf('received'));
        assert.doesNotMatch(copy, /within \d+ (?:minutes?|hours?)/i);
    }
    assert.doesNotMatch(text, /45\s*(?:min|minutes)|24\/7/i);

    assert.match(owner.html, /EMERGENCY — call this contact now/);
});

for (const [scenario, config, status, error] of [
    ['missing recipient', { TELEGRAM_ALERT_CHAT_IDS: undefined }, 'skipped', 'no_telegram_recipient'],
    ['provider rejection', {}, 'failed', 'telegram_403'],
    ['configured preview', { VERCEL_ENV: 'preview' }, 'skipped', 'non_production_env']
]) {
    test(`immediate threat: ${scenario} preserves the lead and 911-first reply`, async (t) => {
        const rejected = status === 'failed';
        const logs = t.mock.method(console, 'error', () => {});
        const elevated = assessment.steps[1].options.find(o => o.id === 'elevated');
        const { res, pages, pushRows, client } = await submitAs(elevated.division, {
            config, rejection: { status: 403, json: { ok: false, error_code: 403, description: `refused ${testToken} ${pageContact.formNotes}` } }
        });
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.priority, 'emergency');
        assert.equal(res.body.delivery.persisted, true);
        assert.equal(res.body.delivery.pushAlerted, false);
        assert.equal(res.body.delivery.skipped?.pushAlerted, rejected ? undefined : error);
        assert.match(res.body.message, /^If anyone is in danger right now, call 911\./);
        assert.doesNotMatch(res.body.message, /within/i);
        assert.equal(pages.length, rejected ? 1 : 0);
        assert.equal(pushRows.length, 1);
        assert.equal(pushRows[0].entity_id, 'synthetic-lead');
        assert.equal(pushRows[0].recipient, scenario === 'missing recipient' ? '(none)' : '111111');
        assert.equal(pushRows[0].status, status);
        assert.equal(pushRows[0].error, error);
        if (scenario === 'configured preview') assert.equal(client, undefined);
        const output = JSON.stringify([logs.mock.calls.map(c => c.arguments), pushRows, res.body]);
        for (const secret of [testToken, pageContact.formNotes]) assert.equal(output.includes(secret), false);
    });
}

test('close protection is a priority lead: no emergency page and no 911-first reply', async () => {
    const { res, pages, pushRows, client } = await submitAs('Executive & VIP Close Protection (Level IV PPO)');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.priority, 'priority');
    assert.equal(pages.length, 0, 'a planned engagement does not page the owner');
    assert.equal(pushRows.length, 0);
    assert.doesNotMatch(res.body.message, /911/);
    assert.match(res.body.message, /Fused will review your inquiry/);
    assert.doesNotMatch(res.body.message, /within/, 'the site promises no reply window (2026-12-07)');
    assert.doesNotMatch(client.text, /call 911/);
});

test('a routine request gets an honest receipt: no reply-window promise and no 911 lead', async () => {
    const { res, client, pages, pushRows } = await submitAs('Commercial & Property Patrol');
    assert.equal(pages.length, 0);
    assert.equal(pushRows.length, 0);
    assert.equal(res.body.priority, 'standard');
    assert.match(res.body.message, /^Request received — reference \S+\. Fused will review your inquiry\./);
    assert.doesNotMatch(res.body.message, /within \d/);
    assert.doesNotMatch(client.text, /within \d/);
    assert.doesNotMatch(client.text, /911/);
});

test('the assessment result puts 911 above the recommendation and the quote button', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const result = html.slice(html.indexOf('id="quizResult"'));
    const danger = result.indexOf('id="quizDanger"');
    assert.ok(danger > -1, 'the danger block ships in the result panel');
    assert.ok(danger < result.indexOf('id="quizRecommendationText"'));
    assert.ok(danger < result.indexOf('data-action="apply-assessment"'));
    const block = result.slice(danger, result.indexOf('id="quizRecommendationText"'));
    assert.match(block, /Call 911/);
    // The dispatch call button returns once site.phone is verified; never the placeholder.
    assert.doesNotMatch(block, /tel:\+15125550199/);

    const island = JSON.parse(html.match(/<script[^>]*id="fps-config"[^>]*>([\s\S]*?)<\/script>/)[1]);
    assert.equal(island.assessment.dangerFor, 'rapid');
    assert.ok(recommendations[island.assessment.dangerFor], 'dangerFor names a real recommendation');
});

test('client confirmation is skipped, and reported, when no verified sender exists', async () => {
    const e = withEnv({ RESEND_API_KEY: 'k', DISPATCH_ALERT_TO: 'owner@example.com' });
    const f = stubFetch((url) => (url === 'https://api.resend.com/emails' ? { json: { id: 'x' } } : null));
    const res = makeRes();
    await handler(makeReq({ body: quote() }), res);
    f.restore(); e.restore();
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.delivery.alerted, true);
    assert.equal(res.body.delivery.confirmed, false);
    assert.equal(f.calls.length, 1, 'only the owner alert went out');
});

test('duplicate within the window acknowledges a saved request without another alert', async () => {
    const e = withEnv({ SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'fixture',
        RESEND_API_KEY: 'k', DISPATCH_ALERT_TO: 'owner@example.com' });
    let ref, saved;
    const f = stubFetch((url, init) => {
        if (url.endsWith('/rpc/intake_gate')) {
            const duplicate_of = ref ?? null;
            ref ??= JSON.parse(init.body).p_ref_code;
            return { json: { allowed: true, duplicate_of } };
        }
        if (url.endsWith('/client_quotes')) {
            saved = JSON.parse(init.body);
            return { status: 201, json: [saved] };
        }
        if (url.includes('/client_quotes?')) return { json: [{ ref_code: saved.ref_code }] };
        if (url.endsWith('/notifications')) return { status: 201 };
        if (url === 'https://api.resend.com/emails') return { json: { id: 'x' } };
        return null;
    });
    const body = quote();
    const first = makeRes();
    const second = makeRes();
    try {
        await handler(makeReq({ body }), first);
        await handler(makeReq({ body }), second);
    } finally { f.restore(); e.restore(); }
    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 200);
    assert.equal(second.body.duplicate, true);
    assert.equal(second.body.refCode, first.body.refCode);
    assert.equal(f.calls.filter(c => c.url.endsWith('/client_quotes')).length, 1);
    assert.equal(f.calls.filter(c => c.url === 'https://api.resend.com/emails').length, 1);
});

test('per-IP rate limit → 429 with Retry-After', async () => {
    const e = withEnv({ RESEND_API_KEY: 'k', DISPATCH_ALERT_TO: 'owner@example.com' });
    const f = stubFetch((url) => (url === 'https://api.resend.com/emails' ? { json: { id: 'x' } } : null));
    const headers = { 'x-forwarded-for': '198.51.100.9' };
    let last;
    for (let i = 0; i < 6; i++) {
        last = makeRes();
        await handler(makeReq({ body: quote(), headers }), last);
    }
    f.restore(); e.restore();
    assert.equal(last.statusCode, 429);
    assert.equal(last.body.error, 'rate_limited');
    assert.ok(Number(last.headers['retry-after']) > 0);
});

/* ---------- SPEC-002: a preview writes, labelled, and sends nothing ---------- */

const FULLY_CONFIGURED = {
    SUPABASE_URL: 'https://db.example',
    SUPABASE_SERVICE_ROLE_KEY: 'service',
    RESEND_API_KEY: 'k',
    DISPATCH_ALERT_TO: 'owner@example.com',
    DISPATCH_ALERT_FROM: 'Fused Dispatch <dispatch@fusedprotectiveservices.com>',
    TWILIO_ACCOUNT_SID: 'AC123',
    TWILIO_AUTH_TOKEN: 'tok',
    TWILIO_FROM: '+15120000000',
    DISPATCH_ALERT_SMS_TO: '+15121111111',
    TELEGRAM_BOT_TOKEN: '123:sentineltelegramtoken',
    TELEGRAM_ALERT_CHAT_IDS: '111111',
    DISPATCH_ALERT_WEBHOOK: 'https://hooks.example/intake'
};

/** Routes every Supabase call a fully-configured intake makes, and nothing else. */
const supabaseOnly = (table) => (url, init) => {
    if (url.endsWith('/rest/v1/rpc/intake_gate')) return { json: { allowed: true, retry_after: null, duplicate_of: null } };
    if (url.endsWith(`/rest/v1/${table}`)) return { status: 201, json: [JSON.parse(init.body)] };
    if (url.endsWith('/rest/v1/notifications')) return { status: 201, json: [{}] };
    return null;
};

test('preview: the row persists labelled, and every send is suppressed and reported', async () => {
    const e = withEnv({ ...FULLY_CONFIGURED, VERCEL_ENV: 'preview' });
    const f = stubFetch(supabaseOnly('client_quotes'));
    const res = makeRes();
    await handler(makeReq({ body: quote({ formDivision: 'Emergency Tactical Dispatch' }) }), res);
    f.restore(); e.restore();

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.environment, 'preview');
    assert.deepEqual(res.body.delivery, {
        persisted: true,
        alerted: false,
        pushAlerted: false,
        confirmed: false,
        forwarded: false,
        skipped: {
            alerted: 'non_production_env',
            pushAlerted: 'non_production_env',
            confirmed: 'non_production_env',
            forwarded: 'non_production_env'
        }
    });

    const inserted = JSON.parse(f.calls.find((c) => c.url.endsWith('/rest/v1/client_quotes')).init.body);
    assert.equal(inserted.source_env, 'preview');

    /* The whole point: no email, no SMS, no webhook, from anywhere. */
    for (const host of ['api.resend.com', 'api.twilio.com', 'api.telegram.org', 'hooks.example']) {
        assert.equal(f.calls.filter((c) => c.url.includes(host)).length, 0, host);
    }
    for (const call of f.calls) assert.ok(call.url.startsWith('https://db.example/'), `unexpected call to ${call.url}`);
});

test('preview: a candidate application is labelled too', async () => {
    const e = withEnv({ ...FULLY_CONFIGURED, VERCEL_ENV: 'preview' });
    const f = stubFetch(supabaseOnly('candidate_applications'));
    const res = makeRes();
    await handler(makeReq({
        body: {
            type: 'candidate',
            appPosition: 'level-3-officer',
            appFullName: 'Test Candidate',
            appPhone: '+15125550123',
            appEmail: `cand-${Math.random().toString(36).slice(2)}@example.com`,
            appBio: 'Six years on a door.'
        }
    }), res);
    f.restore(); e.restore();

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.type, 'candidate');
    const inserted = JSON.parse(f.calls.find((c) => c.url.endsWith('/rest/v1/candidate_applications')).init.body);
    assert.equal(inserted.source_env, 'preview');
    assert.equal(f.calls.filter((c) => c.url.includes('api.resend.com')).length, 0);
});

test('preview: the notification log records non_production_env, not a missing key', async () => {
    const e = withEnv({ ...FULLY_CONFIGURED, VERCEL_ENV: 'preview' });
    const f = stubFetch(supabaseOnly('client_quotes'));
    const res = makeRes();
    await handler(makeReq({ body: quote({ formDivision: 'Emergency Tactical Dispatch' }) }), res);
    f.restore(); e.restore();

    assert.equal(res.statusCode, 200);
    const logged = f.calls
        .filter((c) => c.url.endsWith('/rest/v1/notifications'))
        .map((c) => JSON.parse(c.init.body));
    assert.ok(logged.length >= 2, 'owner alert and visitor confirmation are both logged');
    for (const row of logged) {
        assert.equal(row.status, 'skipped', `${row.trigger}/${row.channel}`);
        assert.equal(row.error, 'non_production_env', `${row.trigger}/${row.channel}`);
    }
});

test('local development is not production either', async () => {
    const e = withEnv({ ...FULLY_CONFIGURED, VERCEL_ENV: undefined });
    const f = stubFetch(supabaseOnly('client_quotes'));
    const res = makeRes();
    await handler(makeReq({ body: quote() }), res);
    f.restore(); e.restore();

    assert.equal(res.body.environment, 'development');
    const inserted = JSON.parse(f.calls.find((c) => c.url.endsWith('/rest/v1/client_quotes')).init.body);
    assert.equal(inserted.source_env, 'development');
    assert.equal(f.calls.filter((c) => c.url.includes('api.resend.com')).length, 0);
});

test('preview with no database configured is an honest 503, not a silent success', async () => {
    const e = withEnv({ RESEND_API_KEY: 'k', DISPATCH_ALERT_TO: 'owner@example.com', VERCEL_ENV: 'preview' });
    const f = stubFetch(() => null);
    const res = makeRes();
    await handler(makeReq({ body: quote() }), res);
    f.restore(); e.restore();

    assert.equal(res.statusCode, 503);
    assert.equal(res.body.error, 'not_delivered');
    assert.equal(f.calls.length, 0);
});

test('duplicate after an email-only delivery sends nothing again and does not claim a stored reference', async () => {
    const e = withEnv({ RESEND_API_KEY: 'k', DISPATCH_ALERT_TO: 'owner@example.com' });
    const f = stubFetch((url) => (url === 'https://api.resend.com/emails' ? { json: { id: 'x' } } : null));
    const body = quote();
    const first = makeRes();
    await handler(makeReq({ body }), first);
    const second = makeRes();
    await handler(makeReq({ body }), second);
    f.restore(); e.restore();
    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 503);
    assert.equal(second.body.error, 'delivery_unconfirmed');
    assert.equal(second.body.refCode, undefined);
    assert.equal(f.calls.length, 1);
});
