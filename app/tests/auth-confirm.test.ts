import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/* The email-link landing (SPEC-022). The Supabase client is replaced so the
   test sees exactly which verification the route asked for and where it sent
   the browser afterwards. */
const calls: { verifyOtp: unknown[]; exchange: unknown[] } = { verifyOtp: [], exchange: [] };
let failVerify = false;
let session: { role: 'owner' | 'staff' | 'client' | 'officer'; mustChangePassword: boolean } | null = null;
const signsOut = vi.fn();
vi.mock('@/lib/auth', () => ({ getSession: async () => session }));

vi.mock('@/lib/supabase/server', () => ({
    createSupabaseServerClient: async () => ({
        auth: {
            verifyOtp: async (args: unknown) => {
                calls.verifyOtp.push(args);
                return { error: failVerify ? { message: 'expired' } : null };
            },
            signOut: signsOut,
            exchangeCodeForSession: async (code: string) => {
                calls.exchange.push(code);
                return { error: failVerify ? { message: 'bad code' } : null };
            }
        }
    })
}));

const { GET } = await import('@/app/auth/confirm/route');

const ORIGIN = 'http://localhost:3130';
const call = (qs: string, cookies: Record<string, string> = {}) => {
    const req = new NextRequest(`${ORIGIN}/auth/confirm?${qs}`, {
        headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') }
    });
    return GET(req);
};
const where = (res: Response) => {
    const loc = res.headers.get('location')!;
    /* Always a same-origin relative path: it cannot name another host. */
    expect(loc.startsWith('/') && !loc.startsWith('//')).toBe(true);
    const u = new URL(loc, ORIGIN);
    return { origin: u.origin, path: u.pathname, search: u.search };
};

beforeEach(() => {
    calls.verifyOtp = [];
    calls.exchange = [];
    failVerify = false;
    session = null;
    signsOut.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe('/auth/confirm', () => {
    it('magic link: verifies the token hash and goes to a safe next', async () => {
        const res = await call('token_hash=h1&type=magiclink&next=%2Fclient%2Finvoices');
        expect(calls.verifyOtp).toEqual([{ token_hash: 'h1', type: 'magiclink' }]);
        expect(where(res)).toEqual({ origin: ORIGIN, path: '/client/invoices', search: '' });
    });

    it.each(['%2F%2Fevil.example', '%2F%5Cevil.example', 'https%3A%2F%2Fevil.example', '%2F%09%2Fevil.example'])('refuses next=%s and stays on this origin', async (next) => {
        const res = await call(`token_hash=h1&type=magiclink&next=${next}`);
        expect(where(res)).toMatchObject({ origin: ORIGIN, path: '/' });
    });

    it.each([
        ['owner', false, true], ['staff', false, true], ['owner', true, false], ['client', false, false], ['officer', false, false]
    ] as const)('cutover callback: %s, pending=%s, blocks=%s', async (role, mustChangePassword, blocked) => {
        vi.stubEnv('STAFF_PASSWORD_ONLY', 'true');
        vi.stubEnv('PASSWORD_RECOVERY_ENABLED', 'true');
        session = { role, mustChangePassword };
        const res = await call('token_hash=h1&type=magiclink&next=%2Fportal%2Fwelcome');
        expect(where(res)).toMatchObject(blocked ? { path: '/login', search: '?error=staff_password_required' } : { path: '/portal/welcome' });
        if (blocked) expect(signsOut).toHaveBeenCalledWith({ scope: 'local' });
        else expect(signsOut).not.toHaveBeenCalled();
    });

    it('recovery (token hash): always lands on /login/reset and marks the recovery window', async () => {
        const res = await call('token_hash=h2&type=recovery&next=%2F%2Fevil.example');
        expect(calls.verifyOtp).toEqual([{ token_hash: 'h2', type: 'recovery' }]);
        expect(where(res)).toMatchObject({ origin: ORIGIN, path: '/login/reset' });
        const setCookie = res.headers.get('set-cookie') ?? '';
        expect(setCookie).toMatch(/fps_recovery=1/);
        expect(setCookie).toMatch(/HttpOnly/i);
        expect(setCookie).toMatch(/Max-Age=900/);
    });

    it('recovery (PKCE code from the default template): exchanges the code', async () => {
        const res = await call('type=recovery&next=%2Flogin%2Freset&code=c1', { 'sb-127-auth-token-code-verifier': 'v' });
        expect(calls.exchange).toEqual(['c1']);
        expect(where(res).path).toBe('/login/reset');
    });

    it('PKCE code without the verifier cookie: explains the same-browser rule, exchanges nothing', async () => {
        const res = await call('type=recovery&code=c1');
        expect(calls.exchange).toEqual([]);
        expect(where(res)).toMatchObject({ path: '/login/forgot', search: '?error=link_other_device' });
    });

    it('a new sign-in starts a fresh session clock', async () => {
        const res = await call('token_hash=h1&type=magiclink', { fps_session_start: '1', fps_last_seen: '1', fps_mfa_ok: 'aal2' });
        const setCookie = res.headers.get('set-cookie') ?? '';
        for (const name of ['fps_session_start', 'fps_last_seen', 'fps_mfa_ok']) expect(setCookie).toMatch(new RegExp(`${name}=;`));
    });

    it('expired or reused link → expired notice; missing parameters → invalid notice', async () => {
        failVerify = true;
        expect(where(await call('token_hash=h1&type=magiclink')).search).toBe('?error=expired_link');
        expect(where(await call('type=magiclink')).search).toBe('?error=invalid_link');
        expect(where(await call('token_hash=h1&type=bogus')).search).toBe('?error=invalid_link');
        expect(where(await call('token_hash=h1&type=recovery'))).toMatchObject({ path: '/login/forgot', search: '?error=expired_link' });
        failVerify = false;
        expect(where(await call('type=recovery&next=%2Flogin%2Freset&error=access_denied&error_code=otp_expired'))).toMatchObject({ path: '/login/forgot', search: '?error=expired_link' });
    });
});
