/* ==========================================================================
   CLAIMS SCAN — SPEC-018
   ==========================================================================
   Finds every unverified claim (src/data/claims.mjs) that occurs on a public
   surface. Shared by `node build.mjs --verify-release` and
   tests/claims.test.mjs so the release gate and the per-push test cannot
   disagree about what counts as a match.

   Comments are stripped before matching: a source comment explaining why the
   "45-minute" promise was removed is not a promise to a client. What is left
   is markup, strings and code, which is what reaches a reader.
   ========================================================================== */

import { claims } from '../data/claims.mjs';

/** Drop HTML, block and line comments. A `//` preceded by `:` is a URL
 *  scheme (https://), not a comment, and is kept. */
export const stripComments = (text) =>
    text
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');

/**
 * @param {{ name: string, text: string, code?: boolean }[]} surfaces
 *        `code: true` strips comments first (source files); rendered pages
 *        are matched with their HTML comments stripped too.
 * @returns {{ id: string, claim: string, surface: string, match: string }[]}
 */
export function unverifiedClaims(surfaces) {
    const found = [];
    for (const { name, text } of surfaces) {
        const body = stripComments(text);
        for (const c of claims) {
            if (c.verified) continue;
            const m = body.match(new RegExp(c.pattern, 'i'));
            if (m) found.push({ id: c.id, claim: c.claim, surface: name, match: m[0] });
        }
    }
    return found;
}
