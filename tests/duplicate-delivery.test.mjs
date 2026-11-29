import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/intake.mjs';
import { dangerNow } from '../api/_lib/intake-messages.mjs';
import { LIMITS } from '../api/_lib/gate.mjs';
import { makeReq, makeRes, stubFetch, withEnv } from './helpers/http.mjs';

const emergency = { formDivision: 'Emergency Tactical Dispatch', formEmail: 'synthetic@example.invalid' };
async function submit(body = emergency) {
    const res = makeRes();
    await handler(makeReq({ body }), res);
    return res;
}
function setup(t, router, configured = true) {
    const env = withEnv({ VERCEL_ENV: 'preview', SUPABASE_URL: configured ? 'https://fixture.invalid' : undefined,
        SUPABASE_SERVICE_ROLE_KEY: configured ? 'synthetic' : undefined });
    const fetch = stubFetch(router);
    t.after(() => { fetch.restore(); env.restore(); });
    return fetch;
}
function unconfirmed(res) {
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.refCode, undefined);
    assert.doesNotMatch(res.body.message, /on file|already received/i);
    assert.ok(res.body.message.startsWith(dangerNow()));
    assert.match(res.body.message, /15 minutes/);
}

test('complete delivery failure followed by identical retry is not a receipt', async t => {
    const fetch = setup(t, () => null, false);
    const first = await submit();
    const second = await submit();
    assert.equal(first.body.error, 'not_delivered');
    unconfirmed(second);
    unconfirmed(first);
    assert.equal(Number(first.headers['retry-after']), LIMITS.dedupeSeconds);
    assert.equal(fetch.calls.length, 0);
});

test('a concurrent repeat is unknown before commit and confirmed after commit without a second write', async t => {
    let reservation, stored;
    let enter, release;
    const entered = new Promise(resolve => { enter = resolve; });
    const barrier = new Promise(resolve => { release = resolve; });
    const fetch = setup(t, (url, init) => {
        if (url.endsWith('/rpc/intake_gate')) {
            const duplicate_of = reservation || null;
            reservation ||= JSON.parse(init.body).p_ref_code;
            return { json: { allowed: true, duplicate_of } };
        }
        if (url.endsWith('/client_quotes')) return { status: 201, json: [JSON.parse(init.body)] };
        if (url.includes('/client_quotes?')) return { json: stored ? [{ ref_code: stored }] : [] };
        if (url.endsWith('/notifications')) return { status: 201 };
    });
    const stub = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        if (url.endsWith('/client_quotes')) { enter(); await barrier; stored = JSON.parse(init.body).ref_code; }
        return stub(url, init);
    };
    const first = submit();
    await entered;
    try { unconfirmed(await submit()); } finally { release(); await first; }
    const receipt = await submit();
    assert.equal(receipt.statusCode, 200);
    assert.equal(receipt.body.refCode, stored);
    assert.ok(receipt.body.message.startsWith(dangerNow()));
    assert.equal(receipt.headers['retry-after'], undefined);
    const reads = fetch.calls.filter(c => c.url.includes('/client_quotes?'));
    assert.equal(reads.length, 2);
    for (const { url, init } of reads) {
        const q = new URL(url).searchParams;
        assert.equal(init.method, 'GET');
        assert.equal(q.get('ref_code'), `eq.${stored}`);
        assert.equal(q.get('source_env'), 'eq.preview');
        assert.equal(q.get('select'), 'ref_code');
    }
    assert.equal(fetch.calls.filter(c => c.url.endsWith('/client_quotes')).length, 1);
});

test('emergency rate limit gives 911 first and the actual retry delay', async t => {
    setup(t, () => ({ json: { allowed: false, retry_after: 37 } }));
    const res = await submit();
    assert.equal(res.statusCode, 429);
    assert.equal(res.headers['retry-after'], '37');
    assert.ok(res.body.message.startsWith(dangerNow()));
    assert.match(res.body.message, /37 seconds/);
});

for (const lookup of ['wrong reference', 'error', 'unreachable']) {
    test(`duplicate lookup: ${lookup} cannot establish receipt`, async t => {
        setup(t, url => {
            if (url.endsWith('/rpc/intake_gate')) return { json: { allowed: true, duplicate_of: 'TX-FPS-ABCDEF' } };
            if (lookup === 'unreachable') throw new Error('synthetic offline');
            return { status: lookup === 'error' ? 503 : 200, json: [{ ref_code: 'TX-FPS-ZZZZZZ' }] };
        });
        unconfirmed(await submit());
    });
}
