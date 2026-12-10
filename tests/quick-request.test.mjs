/* ==========================================================================
   Hero quick request: a visitor starts a request from the first screen.
   Proven against the data module, the real /api/intake handler (fetch
   stubbed) and the committed, generated index.html.
   ========================================================================== */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { quickRequest, quickRequestClient } from '../src/data/quick-request.mjs';
import { quickRequestPayload as build } from '../js/modules/quick-request-payload.mjs';
import { divisions } from '../src/data/divisions.mjs';
import { armedPreferences } from '../src/data/intake.mjs';
import { site } from '../src/data/site.mjs';
import handler from '../api/intake.mjs';
import { makeReq, makeRes, stubFetch, withEnv } from './helpers/http.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const quoteValues = new Set(divisions.map((d) => d.quoteValue));
const ctx = { refCode: 'TX-FPS-1234', timestamp: '2026-11-27T12:00:00.000Z', marker: quickRequest.marker };
const client = (id) => quickRequestClient().situations.find((s) => s.id === id);
const quickRequestPayload = (s, fields, c) => build(client(s.id), fields, c);

test('every situation maps to a real division and armed preference', () => {
    assert.ok(quickRequest.situations.length >= 5);
    for (const s of quickRequest.situations) {
        assert.ok(quoteValues.has(s.division), `${s.id} → unknown division ${s.division}`);
        assert.ok(armedPreferences[s.armed], `${s.id} → unknown armed preference ${s.armed}`);
    }
    assert.equal(new Set(quickRequest.situations.map((s) => s.id)).size, quickRequest.situations.length, 'ids are unique');
});

test('exactly one emergency situation, and it routes to emergency dispatch', () => {
    const urgent = quickRequest.situations.filter((s) => s.emergency);
    assert.equal(urgent.length, 1);
    assert.match(urgent[0].division, /emergency|tactical dispatch/i);
});

test('the payload uses the full form field names and marks itself', () => {
    const s = quickRequest.situations.find((x) => x.id === 'event');
    const p = quickRequestPayload(s, { name: '  Ana  ', phone: ' 512 555 0100 ', details: 'Hotel Van Zandt, Sat 7pm' }, ctx);
    assert.equal(p.formName, 'Ana');
    assert.equal(p.formPhone, '512 555 0100');
    assert.equal(p.formDivision, 'Special Event & Venue Security');
    assert.equal(p.formLocation, 'Hotel Van Zandt, Sat 7pm');
    assert.ok(p.formNotes.startsWith(quickRequest.marker));
    assert.equal(p.website, '', 'honeypot passes through empty');
});

test('no details given is stated honestly, not defaulted to Austin', () => {
    const p = quickRequestPayload(quickRequest.situations[0], { name: 'A', phone: '5125550100', details: '' }, ctx);
    assert.equal(p.formLocation, 'Not given yet');
    assert.match(p.formNotes, /not given yet/);
});

/* ---------- through the real intake handler ---------- */

let env;
before(() => { env = withEnv({ SUPABASE_URL: 'https://db.example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', VERCEL_ENV: 'production', RESEND_API_KEY: undefined, DISPATCH_ALERT_FROM: undefined, DISPATCH_ALERT_TO: undefined, TWILIO_ACCOUNT_SID: undefined, DISPATCH_ALERT_WEBHOOK: undefined, HUBSPOT_WEBHOOK_URL: undefined, NODE_ENV: 'test' }); });
after(() => env.restore());

async function submit(situationId) {
    const s = quickRequest.situations.find((x) => x.id === situationId);
    const body = quickRequestPayload(s, { name: 'Quick Tester', phone: '+15125550100', details: 'Lake Travis, tonight' }, ctx);
    const f = stubFetch((url, init) => {
        if (url.endsWith('/rest/v1/rpc/intake_gate')) return { json: { allowed: true, retry_after: null, duplicate_of: null } };
        if (url.endsWith('/rest/v1/client_quotes')) return { status: 201, json: [{ ...JSON.parse(init.body), priority: /emergency/i.test(s.division) ? 'emergency' : 'standard' }] };
        return { status: 200, json: {} };
    });
    const res = makeRes();
    try { await handler(makeReq({ body }), res); } finally { f.restore(); }
    const row = JSON.parse(f.calls.find((c) => c.url.endsWith('/rest/v1/client_quotes')).init.body);
    return { res, row };
}

test('a quick request is accepted and stored as a normal lead', async () => {
    const { res, row } = await submit('home');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, true);
    assert.equal(row.service_division, 'Private Estate & Ranch Defense');
    assert.equal(row.full_name, 'Quick Tester');
    assert.equal(row.phone, '+15125550100');
    assert.equal(row.deployment_location, 'Lake Travis, tonight');
    assert.ok(row.notes.startsWith(quickRequest.marker));
    assert.equal(row.sms_consent, false, 'no SMS consent is implied by a quick request');
});

test('the threat situation is filed as emergency dispatch', async () => {
    const { res, row } = await submit('threat');
    assert.equal(res.body.ok, true);
    assert.equal(row.service_division, 'Emergency Tactical Dispatch');
});

/* ---------- the generated page ---------- */

test('the hero carries the quick request, one button per situation', () => {
    const hero = html.slice(html.indexOf('class="hero"'), html.indexOf('id="proof"'));
    assert.match(hero, /id="quickRequest"/);
    assert.match(hero, new RegExp(quickRequest.heading.replace(/[?]/g, '\\?')));
    for (const s of quickRequest.situations) assert.match(hero, new RegExp(`data-situation="${s.id}"`));
    // Without JavaScript every situation is still a working link to the full form.
    for (const s of quickRequest.situations) assert.match(hero, new RegExp(`href="#quote"[^>]*data-situation="${s.id}"`));
    assert.match(hero, /name="qrName"[^>]*required/);
    assert.match(hero, /name="qrPhone"[^>]*type="tel"|type="tel"[^>]*name="qrPhone"/);
    assert.match(hero, /name="website"/, 'honeypot present');
});

test('the urgent panel puts 911 and the dispatch line before any form', () => {
    const panel = html.slice(html.indexOf('data-qr-urgent'), html.indexOf('data-qr-urgent') + 1500);
    assert.match(panel, /911/);
    if (site.phone.placeholder) assert.doesNotMatch(panel, /href="tel:/);
    else assert.ok(panel.includes(`tel:${site.phone.e164}`));
});

test('no inline handlers or styles were introduced (CSP)', () => {
    const hero = html.slice(html.indexOf('class="hero"'), html.indexOf('id="proof"'));
    assert.doesNotMatch(hero, /\son[a-z]+="/);
    assert.doesNotMatch(hero, /\sstyle="/);
});
