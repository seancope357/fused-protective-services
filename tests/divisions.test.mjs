/* ==========================================================================
   Fused Aerial is the eighth spine, and it is not like the other seven: its
   action opens /aerial instead of deploying a guard detail, and it is held out
   of every structured service list until the owner confirms a Part 107 pilot
   and aviation insurance. These tests pin both halves — that it is really on
   the shelf and in the form, and that it is really absent from the catalog —
   plus the ?service= preselect, which is the only logic the spine adds to the
   browser.

   Proven against the data modules, the templates, and the committed generated
   index.html (the browser only ever reads that). Nothing touches the network,
   the clock or a browser; tests/preselect is exercised as the pure function it is.
   ========================================================================== */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { divisions, catalogDivisions, serviceOptions } from '../src/data/divisions.mjs';
import { spineIcons } from '../src/data/icons.mjs';
import { assessment } from '../src/data/assessment.mjs';
import { tiers } from '../src/data/estimator.mjs';
import { bookshelf } from '../src/templates/bookshelf.mjs';
import { quote } from '../src/templates/quote.mjs';
import { aerialPage } from '../src/templates/aerial/page.mjs';
import { serviceFromSearch } from '../js/modules/preselect.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const indexHtml = read('index.html');

const aerial = divisions.find((division) => division.id === 'div-08');
const guardDivisions = divisions.filter((division) => division !== aerial);

/** The page's own data islands, parsed the way a browser would read them. */
const island = (id) => JSON.parse(indexHtml.match(new RegExp(`<script[^>]*id="${id}"[^>]*>([\\s\\S]*?)</script>`))[1]);
const jsonLd = () => JSON.parse(indexHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
/* Option values as the browser would read them: attribute entities decoded. */
const decode = (text) => text.replace(/&amp;/g, '&').replace(/&#39;/g, "'");
const selectOptions = (html) =>
    [...html.match(/<select id="formDivision"[\s\S]*?<\/select>/)[0].matchAll(/<option value="([^"]*)"/g)].map((m) => decode(m[1]));

test('Fused Aerial is the eighth division, appended so the portal indexes into the others stay put', () => {
    assert.equal(divisions.length, 8);
    assert.equal(divisions.at(-1), aerial);
    assert.equal(aerial.code, 'DIV-08 // AERIAL');
    assert.equal(aerial.quoteValue, 'Fused Aerial (Inquiry)');
    assert.equal(new Set(divisions.map((d) => d.quoteValue)).size, 8, 'quoteValues are unique');
    assert.equal(aerial.checklist.length, 4);
    /* app/src/components/{quote,job}-form.tsx default to divisions[2] and [6]. */
    assert.equal(divisions[2].quoteValue, 'Commercial & Property Patrol');
    assert.equal(divisions[6].quoteValue, 'Restaurant, Bar & Nightlife Venue Security');
});

test('the aerial spine renders with its emblem and a real link to /aerial', () => {
    const shelf = String(bookshelf());
    const spine = shelf.split('<div class="bookshelf-spine').find((chunk) => chunk.includes('payload-div-08'));

    assert.match(spine, /aria-controls="payload-div-08"/);
    assert.match(spine, /<span class="spine-vertical-title">FUSED AERIAL<\/span>/);
    assert.ok(spine.includes(String(spineIcons.aerial())), 'the aerial emblem is the one in the icon housing');
    assert.match(spine, /<a class="btn-select-division" href="aerial">\s*Explore Fused Aerial/);
    assert.doesNotMatch(spine, /data-deploy|<button type="button" class="btn-select-division"/, 'no Deploy button on the aerial spine');

    /* The other seven are unchanged: seven Deploy buttons, numbered 01-07. */
    assert.equal((shelf.match(/data-deploy="/g) || []).length, 7);
    assert.equal((shelf.match(/class="btn-select-division"/g) || []).length, 8);
    for (const n of ['01', '02', '03', '04', '05', '06', '07']) assert.ok(shelf.includes(`Deploy Division ${n}`), n);
    assert.ok(!shelf.includes('Deploy Division 08'));

    assert.ok(indexHtml.includes(spine.trimEnd()), 'the committed index.html carries the same spine');
});

test('the aerial emblem is built from the set\'s own vocabulary', () => {
    const svg = String(spineIcons.aerial());
    const strokeWidths = (name) => new Set([...String(spineIcons[name]()).matchAll(/stroke-width="([\d.]+)"/g)].map((m) => m[1]));
    const siblings = new Set(['executive', 'event', 'commercial', 'construction', 'estate', 'emergency', 'nightlife'].flatMap((n) => [...strokeWidths(n)]));

    assert.match(svg, /viewBox="0 0 32 32"/);
    assert.match(svg, /aria-hidden="true"/);
    assert.ok(svg.includes('stroke="url(#tacticalGoldGrad)"'));
    assert.match(svg, /stroke-dasharray="2 1"/, 'the dashed coverage ring');
    assert.doesNotMatch(svg, /#[0-9a-f]{3,6}\b|rgb|currentColor/i, 'gold gradient only, no stray colour');
    for (const width of strokeWidths('aerial')) assert.ok(siblings.has(width), `stroke-width ${width} is used by a sibling emblem`);
});

test('the quote form offers Fused Aerial, generated from the same data', () => {
    const options = selectOptions(String(quote()));
    assert.equal(options.length, 8);
    assert.equal(options.at(-1), 'Fused Aerial (Inquiry)');
    assert.deepEqual(selectOptions(indexHtml), options, 'the committed page matches the template');
    assert.deepEqual(options, divisions.map((d) => d.quoteValue));
});

test('the schema.org OfferCatalog lists the seven guard divisions and never Fused Aerial', () => {
    assert.equal(aerial.schema, null, 'excluded explicitly, not by omission');
    assert.equal(catalogDivisions.length, 7);
    assert.ok(!catalogDivisions.includes(aerial));

    const graph = jsonLd()['@graph'];
    const items = graph.find((node) => node['@type'] === 'SecurityService').hasOfferCatalog.itemListElement;
    assert.deepEqual(
        items.map((item) => item.itemOffered.name),
        guardDivisions.map((division) => division.schema.name)
    );
    assert.doesNotMatch(JSON.stringify(jsonLd()), /aerial|drone|unmanned/i, 'nowhere in the structured data');
});

test('no other hand-kept service list names Fused Aerial while it is unconfirmed', () => {
    assert.doesNotMatch(read('llms.txt'), /aerial|drone/i);
});

test('?service= resolves a stable key to its option, and nothing else', () => {
    const services = { aerial: 'Fused Aerial (Inquiry)' };

    assert.equal(serviceFromSearch('?service=aerial', services), 'Fused Aerial (Inquiry)');
    assert.equal(serviceFromSearch('?utm_source=x&service=aerial&y=1', services), 'Fused Aerial (Inquiry)');
    assert.equal(serviceFromSearch('?service=%20AERIAL%20', services), 'Fused Aerial (Inquiry)', 'trimmed and case-insensitive');

    /* The visible label is not a key: copy changes, links in the wild do not. */
    assert.equal(serviceFromSearch('?service=Fused%20Aerial%20(Inquiry)', services), null);
    for (const search of ['', '?', '?service=', '?service=nope', '?other=aerial', '?service=constructor', '?service=__proto__', '?service=toString']) {
        assert.equal(serviceFromSearch(search, services), null, search);
    }
    assert.equal(serviceFromSearch('?service=aerial', undefined), null, 'no island, no preselect');
    assert.equal(serviceFromSearch(undefined, services), null);
});

test('the shipped island maps the key to an option the form really has', () => {
    const { quote: shipped } = island('fps-config');
    assert.deepEqual(shipped.services, serviceOptions);
    assert.deepEqual(serviceOptions, { aerial: 'Fused Aerial (Inquiry)' });
    for (const value of Object.values(shipped.services)) assert.ok(selectOptions(indexHtml).includes(value), value);
    assert.equal(serviceFromSearch('?service=aerial', shipped.services), aerial.quoteValue);
});

test('both /aerial calls to action land on the quote form with the key, and need no script', () => {
    const page = String(aerialPage());
    const href = `/?service=${aerial.serviceKey}#quote`;

    assert.equal((page.match(/href="[^"]*#quote"/g) || []).length, 2, 'the nav link and the closing link');
    assert.equal((page.match(new RegExp(`href="${href.replace(/[?]/g, '\\?')}"`, 'g')) || []).length, 2);
    assert.doesNotMatch(page, /href="\/#quote"/, 'no CTA still targets the unselected form');
    assert.equal(read('aerial.html'), page, 'the committed page matches the template');
});

test('the assessment and the estimator still route only to guard divisions', () => {
    const named = [
        ...assessment.steps.flatMap((step) => step.options.map((option) => option.division)),
        ...tiers.map((tier) => tier.division)
    ].filter(Boolean);
    const guards = new Set(guardDivisions.map((division) => division.quoteValue));

    assert.ok(named.length > 0);
    for (const value of named) assert.ok(guards.has(value), `${value} is a guard division`);
    assert.ok(!named.includes(aerial.quoteValue));

    const { assessment: shipped, estimator } = island('fps-config');
    for (const option of [...Object.values(shipped.environment), ...Object.values(shipped.threat)]) {
        if (option.division) assert.ok(guards.has(option.division), option.division);
    }
    for (const tier of Object.values(estimator.tiers)) {
        if (tier.division) assert.ok(guards.has(tier.division), tier.division);
    }
});

test('the aerial copy makes no claim the owner has not confirmed', () => {
    const copy = [aerial.spineTitle, aerial.badge, aerial.heading, aerial.description, ...aerial.checklist].join('\n');

    assert.doesNotMatch(copy, /surveillance/i, 'the statute\'s offence word, even negated');
    assert.doesNotMatch(copy, /certif|licens|insur|part 107|pilot|waiver/i, 'no credential');
    assert.doesNotMatch(copy, /night|thermal|live|24\/7|automat|real-time|response time|minute/i, 'no capability or availability claim');
    assert.doesNotMatch(copy, /&(?:[a-z]+|#\d+);/i, 'literal characters, never HTML entities');
    assert.equal(aerial.spineTitle, aerial.spineTitle.toUpperCase());
});
