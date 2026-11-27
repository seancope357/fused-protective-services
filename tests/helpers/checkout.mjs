/* ==========================================================================
   A throwaway checkout for tests that run build.mjs (SPEC-001, SPEC-018).

   build.mjs only needs src/, assets/ and the hand-written claim surfaces
   (src/data/claims.mjs → claimSurfaces), and writes its output beside itself.
   Nothing here touches the real working tree, reads the clock, or opens a
   socket.
   ========================================================================== */

import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { claimSurfaces } from '../../src/data/claims.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** A minimal checkout: the generator and its inputs.
 *
 *  assets/ is here because build.mjs asserts that every icon and card src/
 *  points at is really on disk (SPEC-007) and refuses to build when one is
 *  not. That assertion is the point, so the fixture supplies the files rather
 *  than the build being taught to tolerate their absence. Empty stand-ins: the
 *  build only asks whether they exist, and copying the real ones would put
 *  ~3 MB through the filesystem on every one of these checkouts.
 *
 *  The claim surfaces are copied for real: the release gate reads them, and
 *  refuses to pass when one is missing (SPEC-018). */
export function checkout() {
    const dir = mkdtempSync(join(tmpdir(), 'fps-checkout-'));
    mkdirSync(join(dir, 'src'), { recursive: true });
    cpSync(join(ROOT, 'src'), join(dir, 'src'), { recursive: true });
    cpSync(join(ROOT, 'build.mjs'), join(dir, 'build.mjs'));

    /* Recursive since SPEC-006 added assets/fonts/: a flat loop would create a
       FILE named `fonts` and every woff2 the build asserts would be missing. */
    const stub = (from, to) => {
        mkdirSync(to, { recursive: true });
        for (const entry of readdirSync(from, { withFileTypes: true })) {
            if (entry.isDirectory()) stub(join(from, entry.name), join(to, entry.name));
            else writeFileSync(join(to, entry.name), '');
        }
    };
    stub(join(ROOT, 'assets'), join(dir, 'assets'));

    for (const name of claimSurfaces) {
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        cpSync(join(ROOT, name), join(dir, name));
    }
    return dir;
}

export const run = (dir, ...args) => {
    const r = spawnSync(process.execPath, ['build.mjs', ...args], {
        cwd: dir,
        encoding: 'utf8'
    });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
