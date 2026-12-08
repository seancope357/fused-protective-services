// Run against the generated site: SITE_PREVIEW_URL=http://127.0.0.1:5050 node scripts/verify-homepage-entry.mjs
// Optional: PLAYWRIGHT_MODULE, AXE_CORE_PATH, BEFORE_URL, SITE_SCREENSHOTS.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { quickRequest } from '../src/data/quick-request.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.SITE_PREVIEW_URL || 'http://127.0.0.1:5050';
const output = process.env.SITE_SCREENSHOTS;
if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const monitor = page => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (/Content Security Policy|violates.*directive/i.test(m.text())) errors.push(m.text()); });
    return errors;
};
const expectNoErrors = errors => assert.deepEqual(errors, []);
const checkAxe = async (page, route) => {
    if (!process.env.AXE_CORE_PATH) return;
    await page.evaluate(await readFile(process.env.AXE_CORE_PATH, 'utf8'));
    const violations = await page.evaluate(async () => (await window.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })).violations.map(v => [v.id, v.nodes.map(n => [n.target, n.failureSummary])]));
    assert.deepEqual(violations, [], `${route} WCAG AA violations`);
};

try {
    if (process.env.BEFORE_URL) {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        await page.route('**/api/client-error', route => route.abort());
        const response = await page.goto(process.env.BEFORE_URL, { waitUntil: 'load' });
        assert.equal(response.status(), 200);
        await page.evaluate(() => document.fonts.ready);
        const first = await page.locator('[data-situation]').first().boundingBox();
        console.log(`Before at 390px: first quote option at ${Math.round(first.y)}px.`);
        if (output) await page.screenshot({ path: `${output}/fused-before.png` });
        await page.close();
    }
    for (const width of [320, 375, 390, 414, 768, 1440]) {
        const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 500, hasTouch: width < 500 });
        const page = await context.newPage();
        const errors = monitor(page);
        const requests = [];
        await page.route('**/api/client-error', route => route.abort());
        page.on('request', req => requests.push(new URL(req.url()).pathname));
        const response = await page.goto(base + '/', { waitUntil: 'load' });
        assert.equal(response.status(), 200);
        await page.evaluate(() => document.fonts.ready);
        const geometry = await page.evaluate(() => ({
            overflow: document.documentElement.scrollWidth - innerWidth,
            tiles: [...document.querySelectorAll('[data-situation]')].map(e => {
                const { top, bottom, width, height, left } = e.getBoundingClientRect();
                return { top, bottom, width, height, unobstructed: document.elementFromPoint(left + width / 2, top + height / 2)?.closest('[data-situation]') === e };
            })
        }));
        assert.equal(geometry.overflow, 0, `${width}px horizontal overflow`);
        assert.equal(geometry.tiles.length, 7);
        assert.ok(geometry.tiles.every(tile => tile.top >= 0 && tile.bottom <= 844 && tile.width >= 44 && tile.height >= 44 && tile.unobstructed), `${width}px tiles must be visible and tappable: ${JSON.stringify(geometry.tiles)}`);
        assert.ok(!requests.some(path => /logo-forge|three\.module/.test(path)), 'home must not fetch the forge');
        if (output && [390, 1440].includes(width)) await page.screenshot({ path: `${output}/fused-after-${width}.png` });
        console.log(`${width}px: 7/7 service choices above the fold, first at ${Math.round(geometry.tiles[0].top)}px, no overflow or forge requests.`);
        if (width === 390) {
            await checkAxe(page, 'home');
            const event = page.locator('[data-situation="event"]');
            await event.press('Space');
            await page.locator('#qrName').waitFor({ timeout: 2000 });
            assert.equal(await page.locator('#qrName').evaluate(el => el === document.activeElement), true);
            await page.locator('[data-qr-back]').click();
            for (const situation of quickRequest.situations) {
                const tile = page.locator(`[data-situation="${situation.id}"]`);
                await tile.press('Enter');
                assert.equal(await page.locator('[data-qr-chosen]').innerText(), situation.label);
                assert.equal(await page.locator('[data-qr-urgent]').isVisible(), Boolean(situation.emergency));
                if (situation.emergency) assert.match(await page.locator('[data-qr-urgent]').innerText(), /Call 911 first/);
                await page.locator('[data-qr-back]').click();
                assert.equal(await tile.evaluate(el => document.activeElement === el), true);
            }
            let posted, offline = true;
            await page.route('**/api/intake', async route => {
                posted = route.request().postDataJSON();
                await route.fulfill({ status: offline ? 503 : 200, json: offline ? { ok: false, message: 'Test delivery unavailable' } : { ok: true, refCode: 'FPS-TEST-ONLY' } });
            });
            await event.click();
            await page.locator('#qrName').fill('Preview only');
            await page.locator('#qrPhone').fill('5125550100');
            await page.locator('.qr-form button[type=submit]').click();
            await page.getByText('Test delivery unavailable', { exact: true }).waitFor();
            assert.equal(await page.locator('#qrName').inputValue(), 'Preview only');
            offline = false;
            await page.locator('.qr-form button[type=submit]').click();
            await page.getByText(/FPS-TEST-ONLY/).waitFor();
            assert.equal(posted.formDivision, quickRequest.situations[0].division);
            assert.ok(posted.formNotes.startsWith(quickRequest.marker));
            assert.equal(posted.formSmsConsent, undefined);
            await page.locator('.hero-film').click();
            assert.equal(new URL(page.url()).pathname, '/assembly');
            await page.waitForFunction(() => document.querySelector('canvas') && document.documentElement.style.getPropertyValue('--assembly') === '0.0000');
            await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
            await page.waitForFunction(() => Number(document.documentElement.style.getPropertyValue('--assembly-settled')) >= 0.999);
            await checkAxe(page, 'assembly');
            await page.getByRole('link', { name: /Back to services/ }).click();
            assert.equal(new URL(page.url()).hash, '#quickRequest');
            assert.ok(await page.locator('#quickRequest').isVisible());
            console.log('Seven keyboard routes, retry with preserved input, correct mocked intake, WebGL settlement and return link passed.');
        }
        expectNoErrors(errors);
        await context.close();
    }
    const noScript = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 730 } });
    const page = await noScript.newPage();
    await page.goto(base + '/');
    await page.getByRole('link', { name: 'Events & venues' }).click();
    assert.equal(new URL(page.url()).hash, '#quote');
    assert.ok(await page.locator('#securityQuoteForm').isHidden());
    assert.match(await page.locator('.quote-no-script a').getAttribute('href'), /^(?:tel|mailto):[^\s]+$/);
    await page.goto(base + '/assembly');
    assert.ok(await page.getByAltText('Fused Protective Services gold shield').isVisible());
    assert.ok(await page.locator('#forgeCue').isHidden());
    await noScript.close();

    const reduced = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
    await reduced.goto(base + '/assembly');
    await reduced.waitForFunction(() => document.documentElement.style.getPropertyValue('--assembly-settled') === '1.0000');
    await checkAxe(reduced, 'assembly reduced motion');
    await reduced.close();
    console.log(`No-JS fallback and reduced-motion still passed${process.env.AXE_CORE_PATH ? '; 3 WCAG 2.1 AA scans clean' : ''}.`);
} finally {
    await browser.close();
}
