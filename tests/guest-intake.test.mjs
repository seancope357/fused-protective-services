import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import handler from '../api/intake.mjs';
import { clientConfirmation } from '../api/_lib/intake-messages.mjs';
import { site } from '../src/data/site.mjs';
import { makeReq, makeRes, stubFetch, withEnv } from './helpers/http.mjs';

const sample = { formDivision: 'Emergency Tactical Dispatch', formEmail: 'qa@example.invalid' };
async function submit(body = sample) {
    const res = makeRes();
    await handler(makeReq({ body }), res);
    return res;
}
function fixture(t, router) {
    const env = withEnv({ VERCEL_ENV: 'preview', SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'local-fixture' });
    const network = stubFetch(router);
    t.after(() => { network.restore(); env.restore(); });
    return network;
}

for (const condition of ['no stored row', 'wrong reference', 'lookup unavailable']) {
    test(`a reserved reference is not a receipt: ${condition}`, async t => {
        const network = fixture(t, url => {
            if (url.endsWith('/rpc/intake_gate')) return { json: { allowed: true, duplicate_of: 'TX-FPS-ABCDEF' } };
            if (condition === 'lookup unavailable') throw new Error('synthetic storage failure');
            return { json: condition === 'no stored row' ? [] : [{ ref_code: 'TX-FPS-ZZZZZZ' }] };
        });
        const response = await submit();
        assert.equal(response.statusCode, 503);
        assert.equal(response.body.ok, false);
        assert.equal(response.body.error, 'delivery_unconfirmed');
        assert.equal(response.body.refCode, undefined);
        assert.match(response.body.message, /^If anyone is in danger right now, call 911\./);
        assert.doesNotMatch(response.body.message, /already (?:received|on file)|555-0199/);
        assert.equal(network.calls.length, 2, 'only reservation and lookup; no send or second write');
    });
}

test('a duplicate acknowledges only the exact recorded reference in the current environment', async t => {
    const reference = 'TX-FPS-ABCDEF';
    const network = fixture(t, (url, init) => {
        if (url.endsWith('/rpc/intake_gate')) return { json: { allowed: true, duplicate_of: reference } };
        const resource = new URL(url);
        assert.equal(resource.pathname, '/rest/v1/client_quotes');
        assert.equal(init.method, 'GET');
        assert.deepEqual(Object.fromEntries(resource.searchParams), { select: 'ref_code', ref_code: `eq.${reference}`, source_env: 'eq.preview', limit: '1' });
        return { json: [{ ref_code: reference }] };
    });
    const response = await submit();
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.refCode, reference);
    assert.ok(response.body.duplicate);
    assert.equal(network.calls.length, 2);
});

test('an undelivered inquiry does not send a visitor confirmation', async t => {
    const env = withEnv({ VERCEL_ENV: 'production', SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined,
        DISPATCH_ALERT_TO: '', RESEND_API_KEY: 'fixture', DISPATCH_ALERT_FROM: 'dispatch@fusedprotectiveservices.com',
        DISPATCH_ALERT_WEBHOOK: '', HUBSPOT_WEBHOOK_URL: '', TWILIO_ACCOUNT_SID: '', DISPATCH_ALERT_SMS_TO: '' });
    const network = stubFetch(() => ({ json: { id: 'email-fixture' } }));
    t.after(() => { network.restore(); env.restore(); });
    const answer = await submit({ ...sample, formEmail: 'undelivered@example.invalid', formDivision: 'Commercial & Property Patrol' });
    assert.equal(answer.statusCode, 503);
    assert.equal(answer.body.refCode, undefined);
    const visitorConfirmations = network.calls.filter(c => c.url.includes('api.resend.com') && JSON.parse(c.init.body).to.includes('undelivered@example.invalid'));
    assert.equal(visitorConfirmations.length, 0);
});

test('routine and emergency receipts make no response-time promise; immediate danger is 911-first', () => {
    const record = { ref_code: 'TX-FPS-ABCDEF', full_name: 'Fixture', phone: '5125550100', email: 'qa@example.invalid', service_division: 'Emergency Tactical Dispatch' };
    for (const priority of ['standard', 'emergency']) {
        const receipt = clientConfirmation({ isCandidate: false, record, priority });
        assert.doesNotMatch(receipt.text + receipt.html, /within|24\/7|555-0199/);
        if (priority === 'emergency') assert.match(receipt.text, /^If anyone is in danger right now, call 911\./);
    }
});

test('the public site preserves quick requests, removes unsupported promises and hides an unverified dispatch number', () => {
    const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const home = read('index.html');
    assert.ok(home.includes('data-quick-request'));
    assert.doesNotMatch(home, /24\/7|45[ -]min|within 2 hours|attorney-client|zero breach|\$2M/i);
    if (site.phone.placeholder) {
        for (const page of ['index.html', 'careers.html', 'privacy.html', 'terms.html', 'sms-consent.html', 'llms.txt']) {
            assert.doesNotMatch(read(page), /555-0199|\+15125550199/, page);
        }
        assert.ok(home.includes(`mailto:${site.email}`));
    }
});
