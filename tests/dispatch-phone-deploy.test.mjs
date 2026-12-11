/* The deploy step (api/_deploy/apply-dispatch-phone.mjs) must produce exactly
   what a full `node build.mjs` produces with the new number — every page, the
   CSP hashes in vercel.json, and the site.mjs the intake function bundles. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyDispatchPhone, targetFiles } from '../api/_deploy/apply-dispatch-phone.mjs';
import { phoneFact } from '../src/lib/dispatch-phone.mjs';
import { site } from '../src/data/site.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['app', '.git', 'node_modules', 'output', '.claude', '.agents', 'advisory-board']);

function copyRepo() {
    const dir = mkdtempSync(join(tmpdir(), 'fps-phone-'));
    for (const entry of readdirSync(ROOT)) {
        if (!SKIP.has(entry)) cpSync(join(ROOT, entry), join(dir, entry), { recursive: true });
    }
    return dir;
}

const NEW = phoneFact('+15125550234');

test('patching the committed output equals rebuilding with the new number', () => {
    const patched = copyRepo();
    const rebuilt = copyRepo();
    try {
        const { changed } = applyDispatchPhone({ root: patched, from: site.phone, to: NEW });
        assert.ok(changed.includes('index.html') && changed.includes('vercel.json') && changed.includes('src/data/site.mjs'), changed.join());

        const sitePath = join(rebuilt, 'src/data/site.mjs');
        const source = readFileSync(sitePath, 'utf8');
        writeFileSync(sitePath, source.replace(`display: '${site.phone.display}'`, `display: '${NEW.display}'`).replace(`e164: '${site.phone.e164}'`, `e164: '${NEW.e164}'`));
        execFileSync(process.execPath, ['build.mjs'], { cwd: rebuilt, stdio: 'pipe' });

        for (const rel of [...targetFiles(rebuilt).filter((f) => f !== 'src/data/site.mjs'), 'vercel.json']) {
            assert.equal(readFileSync(join(patched, rel), 'utf8'), readFileSync(join(rebuilt, rel), 'utf8'), `${rel} differs from a full rebuild`);
        }
        // site.mjs: the data the functions read must carry the new number, and nothing of the old one.
        const patchedSite = readFileSync(join(patched, 'src/data/site.mjs'), 'utf8');
        assert.ok(patchedSite.includes(NEW.display) && patchedSite.includes(NEW.e164));
        for (const rel of changed) {
            const text = readFileSync(join(patched, rel), 'utf8');
            assert.ok(!text.includes(site.phone.e164) && !text.includes(site.phone.display), `${rel} still shows the old number`);
        }
    } finally {
        rmSync(patched, { recursive: true, force: true });
        rmSync(rebuilt, { recursive: true, force: true });
    }
});

test('the same number is a no-op, and an invalid one is refused before any write', () => {
    const files = [...targetFiles(ROOT), 'vercel.json'];
    const snapshot = () => files.map((rel) => readFileSync(join(ROOT, rel), 'utf8'));
    const before = snapshot();
    assert.deepEqual(applyDispatchPhone({ root: ROOT, from: site.phone, to: site.phone }), { changed: [] });
    assert.throws(() => applyDispatchPhone({ root: ROOT, from: site.phone, to: { display: '(512) 555-0199', e164: '+15125550199' } }));
    assert.deepEqual(snapshot(), before);
});

test('vercel.json runs the deploy step as the marketing build command', () => {
    const config = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
    assert.equal(config.buildCommand, 'node api/_deploy/apply-dispatch-phone.mjs');
    assert.equal(config.outputDirectory, '.', 'without it Vercel demands a "public" folder');
});
