/* ==========================================================================
   PORTAL ENTRY — end to end on the local stack (SPEC-022)

   Real browser, real auth server, real email (local Mailpit). Covers the
   acceptance criteria a unit test cannot: a signed-in visitor on /login,
   the method deep link and memory, the "sent to" panel and its server-side
   cooldown, MFA auto-submit and error recovery, and password recovery from
   the email to a new password — with two-factor in between.

   GATING. Skips unless ENTRY_PORTAL_URL is set (as a11y/responsive do).
     Two environment requirements, both learned the hard way:
       - Use 127.0.0.1, not localhost. The local auth server only accepts
         redirects to its own site_url host; otherwise recovery links fall
         back to http://127.0.0.1:3000 and the browser gets a refused connection.
       - Start the portal with DISPATCH_ALERT_FROM set (production has it). Without
         it, every magic-link request answers "Sign-in email is not configured".
     ENTRY_PORTAL_URL   portal origin, e.g. http://127.0.0.1:3130, started
                        with DISPATCH_ALERT_FROM set to any non-resend.dev
                        sender (no RESEND_API_KEY needed: the magic-link check
                        uses an address with no account, which is never mailed)
     ENTRY_SHOTS_DIR    where 375px and 1280px screenshots go
                        (default app/.demo/screens/entry)
     MAILPIT_URL        default http://127.0.0.1:54624
   The demo owner (app/.demo/owner.json) is only signed in, never changed.
   Recovery uses a throwaway staff user created here and deleted afterwards.
   ========================================================================== */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertLocalUrl, demoDir, demoEnv, totp, waitForFreshStep } from '../scripts/demo-lib.mjs';

const BASE = process.env.ENTRY_PORTAL_URL?.replace(/\/$/, '');
const MAILPIT = (process.env.MAILPIT_URL || 'http://127.0.0.1:54624').replace(/\/$/, '');
const SHOTS = process.env.ENTRY_SHOTS_DIR || join(demoDir(), 'screens', 'entry');
const d = BASE ? describe : describe.skip;

type Creds = { email: string; password: string; totpSecret: string };

d('portal entry, end to end (SPEC-022)', () => {
    let browser: Browser;
    let admin: SupabaseClient;
    const owner = (): Creds => JSON.parse(readFileSync(join(demoDir(), 'owner.json'), 'utf8'));
    const temp = { id: '', email: `entry-${Date.now()}@demo.fps.local`, password: `Entry-temp-${Date.now()}-pw`, secret: '' };

    async function shoot(page: Page, name: string) {
        mkdirSync(SHOTS, { recursive: true });
        for (const [label, width, height] of [['375', 375, 812], ['1280', 1280, 800]] as const) {
            await page.setViewportSize({ width, height });
            await page.waitForTimeout(150);
            await page.screenshot({ path: join(SHOTS, `${name}-${label}.png`), fullPage: true });
        }
    }

    async function passwordSignIn(page: Page, who: { email: string; password: string }, next = '') {
        await page.goto(`${BASE}/login?as=staff${next ? `&next=${encodeURIComponent(next)}` : ''}`, { waitUntil: 'networkidle' });
        await page.getByLabel('Email address', { exact: true }).fill(who.email);
        await page.getByLabel('Password', { exact: true }).fill(who.password);
        await page.getByRole('button', { name: /^sign in$/i }).click();
        await page.waitForURL(/\/login\/mfa/);
        await page.waitForLoadState('networkidle');
    }

    async function typeCode(page: Page, secret: string, until: RegExp) {
        for (let attempt = 0; attempt < 2; attempt++) {
            await waitForFreshStep(6);
            await page.getByLabel('6-digit code').fill(totp(secret)); // no click: auto-submit
            if (await page.waitForURL(until, { timeout: 15_000 }).then(() => true, () => false)) return;
        }
        throw new Error(`code did not reach ${until} (at ${page.url()})`);
    }

    async function latestMail(to: string, timeoutMs = 20_000): Promise<string> {
        const end = Date.now() + timeoutMs;
        while (Date.now() < end) {
            const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json();
            const msg = list.messages?.[0];
            if (msg) {
                const full = await (await fetch(`${MAILPIT}/api/v1/message/${msg.ID}`)).json();
                return String(full.HTML || full.Text);
            }
            await new Promise((r) => setTimeout(r, 500));
        }
        throw new Error(`no email for ${to}`);
    }

    beforeAll(async () => {
        const url = demoEnv('SUPABASE_URL') || demoEnv('NEXT_PUBLIC_SUPABASE_URL');
        assertLocalUrl(url);
        admin = createClient(url!, demoEnv('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
        /* Local stack only (asserted above): start from empty sign-in counters,
           or a second run inside 15 minutes meets the per-address limit of 10
           — which is the limiter working, not the flow failing. */
        await admin.from('intake_gate').delete().eq('ref_code', 'login');
        const { data, error } = await admin.auth.admin.createUser({
            email: temp.email,
            password: temp.password,
            email_confirm: true,
            user_metadata: { role: 'staff', full_name: 'Entry Test (throwaway)' }
        });
        if (error) throw error;
        temp.id = data.user.id;
        /* Enrol a TOTP factor the way the security page does. */
        const anon = createClient(url!, demoEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY')!, { auth: { persistSession: false } });
        await anon.auth.signInWithPassword({ email: temp.email, password: temp.password });
        const { data: f } = await anon.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'entry-test' });
        temp.secret = f!.totp.secret;
        const { data: ch } = await anon.auth.mfa.challenge({ factorId: f!.id });
        await anon.auth.mfa.verify({ factorId: f!.id, challengeId: ch!.id, code: totp(temp.secret) });
        browser = await chromium.launch();
    }, 120_000);

    afterAll(async () => {
        await browser?.close();
        if (temp.id) await admin.auth.admin.deleteUser(temp.id);
    });

    it('password-first screen and explicit email deep link render without inline styles', async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
        expect(await page.getByLabel('Password', { exact: true }).count()).toBe(1);
        expect(await page.locator('main [style]').count()).toBe(0);
        expect(await page.getByText('Operations Portal').count()).toBe(1);
        expect(await page.locator('a[href="https://fusedprotectiveservices.com"]').count()).toBe(1);
        expect(await page.getByRole('link', { name: /forgot password/i }).count()).toBe(1);
        await shoot(page, 'login-staff');
        await page.getByRole('link', { name: /client and officer sign-in/i }).click();
        await page.waitForURL(/as=link/);
        expect(await page.getByRole('button', { name: /email me a sign-in link/i }).count()).toBe(1);
        await shoot(page, 'login-link');
        await context.close();
    }, 120_000);

    it('magic link: shows the address, lifetime and resend countdown; server enforces the cooldown', async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        const nobody = `nobody-${Date.now()}@example.com`;
        await page.goto(`${BASE}/login?as=link`, { waitUntil: 'networkidle' });
        await page.getByLabel('Email address', { exact: true }).fill(nobody);
        await page.getByRole('button', { name: /email me a sign-in link/i }).click();
        await page.getByRole('heading', { name: /check your email/i }).waitFor();
        expect(await page.locator('.entry-sent__address').innerText()).toBe(nobody);
        expect(await page.locator('.entry-sent').innerText()).toMatch(/expires in 60 minutes/);
        expect(await page.locator('.entry-sent').innerText()).toMatch(/spam/i);
        const resend = page.getByRole('button', { name: /resend available in \d+s/i });
        expect(await resend.isDisabled()).toBe(true);
        await shoot(page, 'login-link-sent');
        /* Bypass the disabled button: the server itself refuses within the window. */
        await page.getByRole('button', { name: /use a different email/i }).click();
        await page.getByRole('button', { name: /try again in \d+s|email me a sign-in link/i }).waitFor();
        await page.evaluate(() => document.querySelectorAll('button[disabled]').forEach((b) => b.removeAttribute('disabled')));
        await page.locator('form button[type=submit]').click();
        await page.getByText(/sent to this address moments ago/i).waitFor();
        await context.close();
    }, 120_000);

    it('owner: MFA auto-submits; a signed-in owner on /login goes to next; wrong codes recover', async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        const o = owner();
        await passwordSignIn(page, o, '/portal/jobs');
        expect(await page.getByText(/lost your phone or authenticator/i).count()).toBe(1);
        await shoot(page, 'login-mfa');

        /* aal1 with a factor: /login sends them back to the challenge, keeping next. */
        await page.goto(`${BASE}/login?next=/portal/jobs`);
        await page.waitForURL(/\/login\/mfa\?next=%2Fportal%2Fjobs/);

        await page.getByLabel('6-digit code').fill('000000');
        await page.getByText(/that code did not work/i).waitFor();
        expect(await page.getByLabel('6-digit code').inputValue()).toBe('');
        await shoot(page, 'login-mfa-error');

        await typeCode(page, o.totpSecret, /\/portal\/jobs/);
        await page.goto(`${BASE}/login?next=/portal/jobs`);
        await page.waitForURL(/\/portal\/jobs$/);
        await page.goto(`${BASE}/login?next=//evil.example`);
        await page.waitForURL((u) => u.origin === BASE && u.pathname === '/portal');
        await page.goto(`${BASE}/login/mfa`);
        await page.waitForURL((u) => u.pathname === '/portal');
        await context.close();
    }, 180_000);

    it('recovery: same reply for unknown and staff addresses; email → MFA → new password → portal', async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        const replyFor = async (email: string) => {
            await page.goto(`${BASE}/login/forgot`, { waitUntil: 'networkidle' });
            await page.getByLabel('Email address', { exact: true }).fill(email);
            await page.getByRole('button', { name: /email me a reset link/i }).click();
            await page.getByRole('heading', { name: /check your email/i }).waitFor();
            return (await page.locator('.entry-sent').innerText()).replace(email, '<email>');
        };
        const unknown = await replyFor(`nobody-${Date.now()}@example.com`);
        const staff = await replyFor(temp.email);
        expect(staff).toBe(unknown);
        await shoot(page, 'recovery-sent');

        const html = await latestMail(temp.email);
        const link = /href="([^"]+)"/.exec(html)![1].replace(/&amp;/g, '&');
        await page.goto(link);
        await page.waitForURL(/\/login\/mfa\?next=%2Flogin%2Freset/);
        expect(await page.getByText(/password reset · step 2 of 3/i).count()).toBe(1);
        await shoot(page, 'recovery-mfa');

        /* The reset screen refuses an aal1 session: back to the challenge. */
        await page.goto(`${BASE}/login/reset`);
        await page.waitForURL(/\/login\/mfa\?next=%2Flogin%2Freset/);
        /* And no staff data before the second factor. */
        await page.goto(`${BASE}/portal`);
        await page.waitForURL(/\/login\/mfa\?next=%2Fportal$/);
        await page.goto(`${BASE}/login/reset`);
        await page.waitForURL(/\/login\/mfa\?next=%2Flogin%2Freset/);
        await page.getByLabel('6-digit code').waitFor().catch(async (e) => {
            await page.screenshot({ path: join(SHOTS, 'debug-mfa.png') });
            throw new Error(`${e} — at ${page.url()}: ${(await page.locator('main').innerText()).slice(0, 300)}`);
        });

        await typeCode(page, temp.secret, /\/login\/reset$/);
        await shoot(page, 'recovery-reset');
        await page.getByLabel('New password').fill('short');
        await page.getByLabel('Type it again').fill('short');
        await page.evaluate(() => document.querySelectorAll('input[minlength]').forEach((i) => i.removeAttribute('minlength')));
        await page.getByRole('button', { name: /save new password/i }).click();
        await page.getByText(/use at least 12 characters/i).waitFor();

        const fresh = `Entry-new-${Date.now()}-long-pw`;
        await page.getByLabel('New password').fill(fresh);
        await page.getByLabel('Type it again').fill(fresh);
        await page.getByRole('button', { name: /save new password/i }).click();
        await page.waitForURL(/\/portal\/security/);
        expect(await page.getByText(/new password is saved/i).count()).toBe(1);

        /* The new password works; the old one does not. */
        const url = demoEnv('SUPABASE_URL') || demoEnv('NEXT_PUBLIC_SUPABASE_URL');
        const anon = createClient(url!, demoEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY')!, { auth: { persistSession: false } });
        expect((await anon.auth.signInWithPassword({ email: temp.email, password: fresh })).error).toBeNull();
        expect((await anon.auth.signInWithPassword({ email: temp.email, password: temp.password })).error).not.toBeNull();

        /* The link worked once. */
        await context.clearCookies();
        await page.goto(link);
        await page.waitForURL(/\/login\/forgot\?error=/);
        await shoot(page, 'recovery-expired');
        await context.close();
    }, 240_000);

    const selectedOwners = [
        { email: process.env.ENTRY_SINGLE_OWNER_EMAIL, id: process.env.ENTRY_SINGLE_OWNER_ID },
        { email: process.env.ENTRY_SECOND_OWNER_EMAIL, id: process.env.ENTRY_SECOND_OWNER_ID }
    ].filter((fixture): fixture is { email: string; id: string } => Boolean(fixture.email && fixture.id));
    it.skipIf(!selectedOwners.length).each(selectedOwners)('a selected owner ($email) sets a password, signs in and invites Staff without a code', async ({ email, id }) => {
        const password = `Entry-single-owner-${Date.now()}-new-password`;
        const invitee = `entry-staff-${Date.now()}@demo.fps.local`;
        const context = await browser.newContext();
        try {
            const page = await context.newPage();
            await page.goto(`${BASE}/login?as=link&next=%2Fportal%2Fwelcome`);
            await page.getByLabel('Email address').fill(email);
            await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
            await page.getByRole('heading', { name: 'Check your email' }).waitFor();
            const message = await latestMail(email);
            const link = (message.match(/href="([^"]+)"/)?.[1] ?? '').replace(/&amp;/g, '&');
            expect(new URL(link).origin).toBe(BASE);
            await page.goto(link);
            await page.waitForURL(u => u.pathname === '/portal/welcome');
            await page.goto(`${BASE}/portal/jobs`);
            await page.waitForURL(u => u.pathname === '/portal/welcome');
            await page.getByLabel('New password').fill(password);
            await page.getByLabel('Type it again').fill(password);
            await page.getByRole('button', { name: 'Save my password' }).click();
            await page.waitForURL(u => u.pathname === '/portal');
            await page.getByRole('heading', { name: 'What needs you today' }).waitFor();
            await context.clearCookies();
            await page.goto(`${BASE}/login`);
            await page.getByLabel('Email address', { exact: true }).fill(email);
            await page.getByLabel('Password', { exact: true }).fill(password);
            await page.getByRole('button', { name: 'Sign in', exact: true }).click();
            await page.waitForURL(u => u.pathname === '/portal');
            expect(await page.getByLabel('6-digit code').count()).toBe(0);
            const { data: profile } = await admin.from('profiles').select('id, role').eq('email', email).single();
            expect(profile).toMatchObject({ id, role: 'owner' });
            const { data } = await admin.auth.admin.getUserById(profile!.id);
            expect(data.user?.app_metadata.must_change_password).toBe(false);
            expect(data.user?.factors?.some(f => f.status === 'verified') ?? false).toBe(false);
            await page.goto(`${BASE}/portal/settings`);
            const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Invite staff', exact: true }) });
            const invite = async (ownerPassword: string) => {
                await form.getByLabel('Full name').fill('Local New Staff');
                await form.getByLabel('Their email').fill(invitee);
                await form.getByLabel('Your current password').fill(ownerPassword);
                await form.getByRole('button', { name: 'Send invitation' }).click();
            };
            await invite('not-this-owner-password');
            await page.getByText('Could not confirm your password. No invitation was sent.').waitFor();
            const { data: beforeInvite, error: beforeError } = await admin.from('profiles').select('id').eq('email', invitee).maybeSingle();
            expect(beforeError).toBeNull();
            expect(beforeInvite).toBeNull();
            await invite(password);
            await page.getByText(`Setup link sent to ${invitee}.`).waitFor();
            expect(await latestMail(invitee)).toContain('choose your password');
            const { data: staff } = await admin.from('profiles').select('role').eq('email', invitee).single();
            expect(staff?.role).toBe('staff');
            await context.clearCookies();
            await page.goto(link);
            await page.waitForURL(/\/login\?error=expired_link/);
        } finally {
            await context.close();
            const { data: staff } = await admin.from('profiles').select('id').eq('email', invitee).maybeSingle();
            if (staff?.id) await admin.auth.admin.deleteUser(staff.id);
        }
    }, 120_000);

    it.skipIf(process.env.ENTRY_TEST_INVITES !== '1')('staff invitation: owner confirms password → setup email → MFA enrollment → own password', async () => {
        const email = `entry-invite-${Date.now()}@demo.fps.local`;
        const password = `Entry-invite-${Date.now()}-new-password`;
        const ownerContext = await browser.newContext();
        const inviteContext = await browser.newContext();
        try {
            const operator = await ownerContext.newPage();
            const o = owner();
            await passwordSignIn(operator, o, '/portal/settings');
            await typeCode(operator, o.totpSecret, /\/portal\/settings/);
            const form = operator.locator('form').filter({ has: operator.getByRole('heading', { name: 'Invite staff', exact: true }) });
            await form.getByLabel('Full name').fill('Local Invited Staff');
            await form.getByLabel('Their email').fill(email);
            await form.getByLabel('Your current password').fill(o.password);
            expect(await form.locator('select[name=role]').count()).toBe(0);
            await form.getByRole('button', { name: 'Send invitation' }).click();
            await operator.getByText(`Setup link sent to ${email}.`).waitFor();
            const message = await latestMail(email);
            const inviteUrl = String(message.match(/https?:\/\/[^\s"<]+/)?.[0] ?? '').replace(/&amp;/g, '&');
            const parsed = new URL(inviteUrl);
            expect(parsed.origin).toBe(BASE);
            expect(parsed.pathname).toBe('/auth/confirm');
            const invite = await inviteContext.newPage();
            await invite.goto(inviteUrl);
            await invite.waitForURL(/\/portal\/security/);
            await invite.getByRole('button', { name: 'Start enrollment' }).click();
            await invite.getByText(/enter the key manually/i).click();
            const secret = (await invite.locator('.disclosure__body .mono').textContent())!.trim();
            await waitForFreshStep(6);
            await invite.getByLabel('6-digit code').fill(totp(secret));
            await invite.getByRole('button', { name: 'Turn on two-factor' }).click();
            await invite.getByText(/this session is at level aal2/i).waitFor();
            await invite.goto(`${BASE}/portal`);
            await invite.waitForURL(/\/portal\/welcome/);
            await invite.getByLabel('New password').fill(password);
            await invite.getByLabel('Type it again').fill(password);
            await invite.getByRole('button', { name: 'Save my password' }).click();
            await invite.waitForURL(u => u.pathname === '/portal');
            await inviteContext.clearCookies();
            await passwordSignIn(invite, { email, password });
            await typeCode(invite, secret, /\/portal$/);
            await inviteContext.clearCookies();
            await invite.goto(inviteUrl);
            await invite.waitForURL(/\/login\?error=expired_link/);
        } finally {
            await ownerContext.close();
            await inviteContext.close();
            const { data } = await admin.from('profiles').select('id').eq('email', email).maybeSingle();
            if (data?.id) await admin.auth.admin.deleteUser(data.id);
        }
    }, 180_000);

    it.skipIf(process.env.ENTRY_TEST_INVITES !== '1')('refuses a routine owner link after cutover without granting a portal session', async () => {
        const context = await browser.newContext();
        try {
            const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: owner().email });
            if (error || !data.properties?.hashed_token) throw new Error('Could not mint the disposable owner link');
            const page = await context.newPage();
            await page.goto(`${BASE}/auth/confirm?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=magiclink&next=%2Fportal`);
            await page.waitForURL(/\/login\?error=staff_password_required/);
            await page.goto(`${BASE}/portal`);
            await page.waitForURL(/\/login\?next=%2Fportal/);
        } finally { await context.close(); }
    }, 60_000);

    it('clients: next outside their area goes home; unlinked or profile-less accounts get a notice, never a loop', async () => {
        const signInByLink = async (email: string, next: string) => {
            const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
            if (error) throw error;
            const context = await browser.newContext();
            const page = await context.newPage();
            await page.goto(`${BASE}/auth/confirm?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=magiclink&next=${encodeURIComponent(next)}`);
            await page.waitForLoadState('networkidle');
            return { context, page };
        };
        const client = JSON.parse(readFileSync(join(demoDir(), 'client.json'), 'utf8')) as { email: string };
        const a = await signInByLink(client.email, '/client');
        await a.page.goto(`${BASE}/login?next=/portal/jobs`);
        await a.page.waitForURL((u) => u.pathname === '/client');
        await a.context.close();

        const extra: string[] = [];
        try {
            for (const kind of ['unlinked', 'no_profile'] as const) {
                const email = `entry-${kind}-${Date.now()}@demo.fps.local`;
                const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: `Entry ${kind} (throwaway)` } });
                if (error) throw error;
                extra.push(data.user.id);
                if (kind === 'no_profile') await admin.from('profiles').delete().eq('id', data.user.id);
                const b = await signInByLink(email, '/client');
                await b.page.waitForURL((u) => u.pathname === '/login');
                await b.page.getByRole('heading', { name: /signed in, no access yet/i }).waitFor();
                const before = b.page.url();
                const hops: string[] = [];
                b.page.on('framenavigated', (f) => hops.push(f.url()));
                await b.page.reload({ waitUntil: 'networkidle' });
                await b.page.waitForTimeout(1500);
                /* Stays put: every navigation event is the reload of the same URL. */
                expect([...new Set(hops)]).toEqual([before]);
                expect(await b.page.getByRole('button', { name: /sign out and use another account/i }).count()).toBe(1);
                if (kind === 'unlinked') await shoot(b.page, 'login-unlinked');
                await b.context.close();
            }
        } finally {
            for (const id of extra) await admin.auth.admin.deleteUser(id);
        }
    }, 120_000);
});
