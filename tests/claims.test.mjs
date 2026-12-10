/* ==========================================================================
   SPEC-018 — unconfirmed operational claims stay off every public surface.

   On 2026-11-27 Sean decided the unconfirmed claims come out rather than
   waiting on Cameron. src/data/claims.mjs lists what came out. This file
   proves three things:

     1. Nothing public states an unverified claim today. This runs on every
        push, so a claim cannot come back by accident between releases.
     2. Every pattern really matches the copy it replaced. A pattern that
        matches nothing would make (1) pass while proving nothing.
     3. The release gate fails when a claim reappears, names it, and passes
        once the claim is marked verified.
   ========================================================================== */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { claims, claimSurfaces } from '../src/data/claims.mjs';
import { stripComments, unverifiedClaims } from '../src/lib/claims.mjs';
import { checkout, run, ROOT } from './helpers/checkout.mjs';

const PAGES = ['index.html', 'careers.html', 'aerial.html', 'invoice.html', 'privacy.html', 'terms.html', 'sms-consent.html'];

const read = (name) => ({ name, text: readFileSync(join(ROOT, name), 'utf8') });

test('no public surface states an unverified claim', () => {
    const found = unverifiedClaims([...PAGES, ...claimSurfaces].map(read));
    assert.deepEqual(
        found.map((f) => `${f.id} in ${f.surface}: "${f.match}"`),
        [],
        'remove the copy, or record Cameron’s confirmation and set verified: true'
    );
});

test('every listed claim surface exists', () => {
    for (const name of claimSurfaces) {
        assert.ok(existsSync(join(ROOT, name)), `${name} is listed in claimSurfaces but missing`);
    }
});

/* The copy as it stood before 2026-11-27, one line per claim. Each must be
   caught by its own pattern, so the per-push test above is not vacuous. */
const REMOVED = {
    'zero-breach': 'a hybrid perimeter and close-protection detail to ensure zero breach points.',
    'dispatch-45-min': 'UNDER 45-MIN DISPATCH',
    'round-the-clock': '<span class="dispatch-label">24/7 COMMAND</span>',
    'liability-2m': '<div class="metric-val">$2M+</div>',
    'all-officers-certified': '<div class="metric-val">100%</div>\n<div class="metric-label">Texas DPS / PSB Certified Officers</div>',
    'gps-nfc-checkpoints': 'Scan digital NFC/GPS checkpoints at access gates',
    'encrypted-radio': 'tactical callsigns, AES-256 radio assignment',
    thermal: 'Thermal Night Patrol & Perimeter Defense',
    'top-5-percent': '{ value: \'Top 5%\', label: \'Applicant Acceptance Rate\' }'
};

test('each claim pattern catches the copy it replaced', () => {
    assert.deepEqual(Object.keys(REMOVED).sort(), claims.map((c) => c.id).sort(), 'one fixture per claim');
    for (const c of claims) {
        const hits = unverifiedClaims([{ name: 'fixture', text: REMOVED[c.id] }]).map((f) => f.id);
        assert.ok(hits.includes(c.id), `${c.id} did not match its own removed copy`);
    }
});

test('patterns do not fire on copy that stayed', () => {
    const kept = [
        '<div class="metric-val">100%</div><div class="metric-label">Veteran &amp; First Responder Friendly</div>',
        'Dispatch: (512) 555-0199',
        'Texas DPS Level IV Personal Protection Officers'
    ].join('\n');
    assert.deepEqual(unverifiedClaims([{ name: 'kept', text: kept }]), []);
});

test('the agent never verifies a claim: a verified claim must cite OPEN_QUESTIONS', () => {
    for (const c of claims.filter((x) => x.verified)) {
        assert.match(c.source, /OPEN_QUESTIONS/, `${c.id} is verified without a recorded confirmation`);
    }
});

test('comments are not claims, but URLs survive comment stripping', () => {
    assert.equal(stripComments('a /* 24/7 */ b'), 'a  b');
    assert.equal(stripComments('x // under 45 minutes').trim(), 'x');
    assert.equal(stripComments('<!-- thermal -->ok'), 'ok');
    assert.match(stripComments('see https://example.com/x'), /https:\/\/example\.com\/x/);
});

/* ---------- The release gate, against a throwaway checkout ---------- */

function withCheckout(fn) {
    const dir = checkout();
    try {
        fn(dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

const edit = (dir, name, from, to) => {
    const path = join(dir, name);
    const before = readFileSync(path, 'utf8');
    const after = before.replace(from, to);
    assert.notEqual(after, before, `fixture edit did not apply to ${name}`);
    writeFileSync(path, after);
};

test('a claim back in the generated copy → --verify-release exits 1 and names it', () => {
    withCheckout((dir) => {
        edit(dir, 'src/data/divisions.mjs', "badge: 'URGENT THREAT RESPONSE'", "badge: 'UNDER 45-MIN DISPATCH'");
        assert.equal(run(dir).code, 0, 'the plain build still succeeds: only the release gate blocks');

        const { code, out } = run(dir, '--verify-release');
        assert.equal(code, 1);
        assert.match(out, /dispatch-45-min in index\.html/);
        assert.match(out, /OPEN_QUESTIONS/, 'the message says how to clear it');
    });
});

test('a claim back in a hand-written surface → --verify-release exits 1', () => {
    withCheckout((dir) => {
        run(dir);
        // Independent of the dispatch phone (hidden while unverified): plant a claim.
        edit(dir, 'llms.txt', '- Website:', '- 24/7 Dispatch Hotline available.\n- Website:');
        const { code, out } = run(dir, '--verify-release');
        assert.equal(code, 1);
        assert.match(out, /round-the-clock in llms\.txt/);
    });
});

test('a missing claim surface fails the gate rather than passing it', () => {
    withCheckout((dir) => {
        run(dir);
        rmSync(join(dir, 'llms.txt'));
        const { code, out } = run(dir, '--verify-release');
        assert.equal(code, 1);
        assert.match(out, /MISSING\s+claim surface llms\.txt/);
    });
});

test('once a claim is verified, its copy may return', () => {
    withCheckout((dir) => {
        edit(dir, 'src/data/divisions.mjs', "badge: 'URGENT THREAT RESPONSE'", "badge: 'UNDER 45-MIN DISPATCH'");
        edit(
            dir,
            'src/data/claims.mjs',
            /(id: 'dispatch-45-min',[\s\S]*?verified: )false/,
            '$1true'
        );
        // Isolate the claim: give the fixture a supplied, dialable dispatch phone.
        edit(dir, 'src/data/site.mjs', /const phone = \{[\s\S]*?\};/,
            "const phone = {\n    display: '(210) 422-9994',\n    e164: '+12104229994',\n    placeholder: false\n};");
        run(dir);
        const { code, out } = run(dir, '--verify-release');
        assert.equal(code, 0, out);
    });
});
