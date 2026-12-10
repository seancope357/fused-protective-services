/* ==========================================================================
   api/_lib/push.mjs: the Telegram transport for owner pages (SPEC-013).
   No network: fetch is stubbed. The token is a credential, so every path is
   also checked for it leaking into console output.
   ========================================================================== */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { sendPush, pushConfigured, ownerPushTargets, NO_PUSH_RECIPIENT } from '../api/_lib/push.mjs';
import { stubFetch, withEnv } from './helpers/http.mjs';

const TOKEN = '123456:sentinel-telegram-token-9f3c';

let env;
before(() => { env = withEnv({ TELEGRAM_BOT_TOKEN: undefined, TELEGRAM_ALERT_CHAT_IDS: undefined }); });
after(() => env.restore());

/** Captures console.error/warn/log for the duration of fn. */
async function captureConsole(fn) {
    const lines = [];
    const saved = { error: console.error, warn: console.warn, log: console.log };
    for (const k of Object.keys(saved)) console[k] = (...args) => lines.push(args.map(String).join(' '));
    try { await fn(); } finally { Object.assign(console, saved); }
    return lines.join('\n');
}

test('unconfigured: no token means not configured, no call, and no throw', async () => {
    const f = stubFetch(() => null);
    assert.equal(pushConfigured(), false);
    assert.deepEqual(await sendPush({ to: '111', body: 'x' }), { configured: false, ok: false });
    f.restore();
    assert.equal(f.calls.length, 0);
});

test('targets: a chat id without a token pages nobody, and neither does a token without one', () => {
    const a = withEnv({ TELEGRAM_ALERT_CHAT_IDS: '111,222' });
    assert.deepEqual(ownerPushTargets(), []);
    a.restore();
    const b = withEnv({ TELEGRAM_BOT_TOKEN: TOKEN });
    assert.deepEqual(ownerPushTargets(), []);
    b.restore();
    const c = withEnv({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_ALERT_CHAT_IDS: ' 111 , ,222 ' });
    assert.deepEqual(ownerPushTargets(), ['111', '222']);
    c.restore();
    assert.equal(NO_PUSH_RECIPIENT, 'no_telegram_recipient');
});

test('success: plain text to the chat, message id returned', async () => {
    const e = withEnv({ TELEGRAM_BOT_TOKEN: TOKEN });
    const f = stubFetch(() => ({ json: { ok: true, result: { message_id: 99 } } }));
    const r = await sendPush({ to: '111', body: "Pat O'Neil_Jr *urgent*" });
    f.restore(); e.restore();

    assert.deepEqual(r, { configured: true, ok: true, id: '99' });
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].url, `https://api.telegram.org/bot${TOKEN}/sendMessage`);
    const sent = JSON.parse(f.calls[0].init.body);
    assert.equal(sent.chat_id, '111');
    assert.equal(sent.text, "Pat O'Neil_Jr *urgent*", 'sent verbatim');
    assert.equal('parse_mode' in sent, false, 'no parse mode, so a real name cannot break the send');
});

test('rejection: reported with Telegram\'s code, and the token never reaches a log line', async () => {
    const e = withEnv({ TELEGRAM_BOT_TOKEN: TOKEN });
    const f = stubFetch(() => ({ status: 403, json: { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' } }));
    let r;
    const out = await captureConsole(async () => { r = await sendPush({ to: '111', body: 'x' }); });
    f.restore(); e.restore();

    assert.deepEqual(r, { configured: true, ok: false, error: 'telegram_403' });
    assert.match(out, /blocked by the user/);
    assert.equal(out.includes(TOKEN), false, 'token leaked into the log');
});

test('network failure: reported as unreachable, and the token never reaches a log line', async () => {
    const e = withEnv({ TELEGRAM_BOT_TOKEN: TOKEN });
    const original = globalThis.fetch;
    /* A fetch error whose message and cause both carry the request URL. */
    globalThis.fetch = async (url) => {
        const err = new TypeError(`fetch failed: ${url}`);
        err.cause = { code: 'ECONNRESET', message: `socket hang up ${url}` };
        throw err;
    };
    let r;
    const out = await captureConsole(async () => { r = await sendPush({ to: '111', body: 'x' }); });
    globalThis.fetch = original; e.restore();

    assert.deepEqual(r, { configured: true, ok: false, error: 'unreachable' });
    assert.match(out, /ECONNRESET/);
    assert.equal(out.includes(TOKEN), false, 'token leaked into the log');
});
