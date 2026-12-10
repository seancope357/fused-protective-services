import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { assertLocalUrl } from '../scripts/demo-lib.mjs';

const base = process.env.LOGIN_PAGE_TEST_URL?.replace(/\/$/, '');

(base ? describe : describe.skip)('password-first portal entry', () => {
    let browser: Browser;
    beforeAll(async () => {
        assertLocalUrl(base, 'LOGIN_PAGE_TEST_URL');
        browser = await chromium.launch();
    });
    afterAll(async () => { await browser?.close(); });

    it.each([320, 390, 1280])('shows an autofill-ready owner form at %ipx, even after using an email link', async (width) => {
        const context = await browser.newContext({ viewport: { width, height: 812 } });
        const page = await context.newPage();
        try {
            await page.addInitScript(() => localStorage.setItem('fps-login-method', 'link'));
            await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
            expect(await page.getByLabel('Email address').getAttribute('autocomplete')).toBe('username');
            expect(await page.getByLabel('Password', { exact: true }).count()).toBe(1);
            expect(await page.getByLabel('Password', { exact: true }).getAttribute('autocomplete')).toBe('current-password');
            expect(await page.getByRole('button', { name: 'Sign in', exact: true }).count()).toBe(1);
            expect(await page.getByRole('link', { name: 'Forgot password?' }).count()).toBe(1);
            expect(await page.getByRole('button', { name: /email me a sign-in link/i }).count()).toBe(0);
            expect(await page.getByRole('radio').count()).toBe(0);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            const primary = await page.getByRole('button', { name: 'Sign in', exact: true }).boundingBox();
            expect(primary?.height).toBeGreaterThanOrEqual(44);
            expect(primary!.y + primary!.height).toBeLessThan(812);
            const axe = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
            expect(axe.violations.map(v => v.id)).toEqual([]);
        } finally { await context.close(); }
    });

    it.each(['/client/invoices', '/officer'])('opens the existing email form for an anonymous visit to %s', async (path) => {
        const page = await browser.newPage();
        try {
            await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
            expect(new URL(page.url()).pathname).toBe('/login');
            expect(new URL(page.url()).searchParams.get('next')).toBe(path);
            expect(await page.getByRole('button', { name: /email me a sign-in link/i }).count()).toBe(1);
            await page.getByRole('link', { name: /owner and staff sign-in/i }).click();
            await page.waitForURL(u => u.searchParams.get('as') === 'staff');
            expect(await page.getByLabel('Password', { exact: true }).count()).toBe(1);
        } finally { await page.close(); }
    });

    it('keeps the client and officer email route separate and preserves a safe destination', async () => {
        const page = await browser.newPage();
        try {
            await page.goto(`${base}/login?next=%2Fportal%2Fjobs`);
            await page.getByRole('link', { name: /client and officer sign-in/i }).click();
            await page.waitForURL(u => u.searchParams.get('as') === 'link');
            expect(new URL(page.url()).searchParams.get('next')).toBe('/portal/jobs');
            expect(await page.getByRole('button', { name: /email me a sign-in link/i }).count()).toBe(1);
            expect(await page.getByLabel('Password', { exact: true }).count()).toBe(0);
            await page.getByRole('link', { name: /owner and staff sign-in/i }).click();
            await page.waitForURL(u => u.searchParams.get('as') !== 'link');
            expect(await page.getByLabel('Password', { exact: true }).count()).toBe(1);
        } finally { await page.close(); }
    });
});
