import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const home = read('index.html');

test('the homepage opens on the service chooser without loading the shield animation', () => {
    assert.match(home, /<main\b[^>]*>\s*<section class="hero"/);
    assert.match(home, /<h1\b[^>]*>\s*Private security in Central Texas\./);
    assert.match(home, /href="\/assembly"[^>]*>[\s\S]*?Watch the shield assemble/);
    assert.doesNotMatch(home, /forge-track|src="js\/logo-forge\.js"/);
});

test('the optional assembly has its own scene, a still without scripting, and a way back to the quote chooser', () => {
    const assembly = read('assembly.html');
    assert.match(assembly, /<h1\b[^>]*>The Fused shield assembly<\/h1>/);
    assert.match(assembly, /id="assembly-intro"/);
    assert.match(assembly, /src="js\/logo-forge\.js"/);
    assert.match(assembly, /<noscript>\s*<img\b[^>]+src="assets\/logo.webp"/);
    assert.match(assembly, /href="\/#quickRequest"/);
});

test('without scripts the detailed quote anchor supplies a direct call and never puts details in a URL', () => {
    const quote = home.slice(home.indexOf('id="quote"'), home.indexOf('id="faq"'));
    assert.match(quote, /<noscript>[\s\S]*?href="(?:tel|mailto):[^"]+"[\s\S]*?<\/noscript>/);
    assert.match(quote, /<form id="securityQuoteForm" method="post"/);
});

test('the first-screen emergency choice tells visitors to call 911 before a web request', () => {
    assert.match(home, /data-situation="threat"[\s\S]*?Call 911 if you’re in immediate danger\.[\s\S]*?<\/a>/);
    assert.doesNotMatch(home.slice(home.indexOf('<section class="hero"'), home.indexOf('id="proof"')), /staffed 24\/7|we answer first|\$2M/i);
});
