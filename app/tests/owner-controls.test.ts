import { beforeEach, describe, expect, it, vi } from 'vitest';

/* Portal → Settings owner controls (2026-12-10): the public dispatch number and
   Telegram alert phones. The database policies are proved in tests/db/
   owner_controls.test.ts; this proves the action layer refuses early, never
   writes on a failed check, and tells the owner the truth about the website. */

const mocks = vi.hoisted(() => ({
    state: vi.fn(), verify: vi.fn(), rate: vi.fn(), current: vi.fn(), update: vi.fn(), insert: vi.fn(),
    remove: vi.fn(), push: vi.fn(), log: vi.fn(), targets: vi.fn(), configured: vi.fn(), username: vi.fn(), hook: vi.fn()
}));
vi.mock('@/lib/auth', () => ({ getEntryState: mocks.state }));
vi.mock('@/lib/security/confirm-password', () => ({ confirmOwnPassword: mocks.verify }));
vi.mock('@/lib/security/login-gate', () => ({ inviteConfirmationAllowed: mocks.rate }));
vi.mock('@/lib/http', () => ({ requestIp: async () => 'local' }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
    from: (table: string) => table === 'dispatch_line'
        ? { select: () => ({ maybeSingle: mocks.current }), update: (row: unknown) => ({ not: () => ({ select: () => mocks.update(row) }) }) }
        : { update: (row: unknown) => ({ eq: () => ({ is: () => ({ select: () => mocks.remove(row) }) }) }) }
}) }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: () => ({ insert: mocks.insert }) }) }));
vi.mock('@/lib/shared', () => ({ appUrl: () => 'https://portal.example.test', site: { shortName: 'FUSED' } }));
vi.mock('@/lib/notifications/log', () => ({ logNotification: mocks.log }));
vi.mock('@/lib/transports', () => ({ sendPush: mocks.push }));
vi.mock('@/lib/telegram', () => ({
    botUsername: mocks.username, ensureWebhook: mocks.hook, hashCode: (c: string) => `hash:${c}`, LINK_LIFETIME_MINUTES: 15,
    newLinkCode: () => 'abcdefghijklmnopqrstuvwxyz012345', ownerChatTargets: mocks.targets, telegramConfigured: mocks.configured
}));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); } }));
vi.mock('@/lib/actions/util', () => ({ done: (_path: string, message: string) => { throw new Error(message); } }));

const { saveDispatchLine, connectTelegram, sendTestAlert, removeAlertPhone } = await import('@/lib/actions/owner-controls');
const ready = { kind: 'ready', mfa: 'ok', aal: 'aal1', session: { userId: 'owner-id', email: 'owner@example.test', fullName: 'Cameron Harrell', role: 'owner', mustChangePassword: false } };
const phoneForm = (phone = '(512) 555-0234', password: string | null = 'current-password') => {
    const fd = new FormData();
    fd.set('dispatch_phone', phone);
    if (password !== null) fd.set('owner_password', password);
    return fd;
};
const fetchMock = vi.fn();

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    delete process.env.MARKETING_DEPLOY_HOOK_URL;
    mocks.state.mockResolvedValue(ready);
    mocks.verify.mockResolvedValue(true);
    mocks.rate.mockResolvedValue(true);
    mocks.current.mockResolvedValue({ data: { phone_e164: '+12104229994' } });
    mocks.update.mockResolvedValue({ data: [{ phone_e164: '+15125550234' }], error: null });
    mocks.configured.mockReturnValue(true);
    mocks.username.mockResolvedValue('FusedDispatchBot');
    mocks.hook.mockResolvedValue(true);
    mocks.insert.mockResolvedValue({ error: null });
    mocks.targets.mockResolvedValue(['111', '222']);
    mocks.push.mockResolvedValue({ configured: true, ok: true });
    mocks.remove.mockResolvedValue({ data: [{ label: 'Cameron Harrell' }], error: null });
});

describe('dispatch number: who may change it', () => {
    it.each([
        { kind: 'anon' },
        { ...ready, session: { ...ready.session, role: 'staff' } },
        { ...ready, session: { ...ready.session, mustChangePassword: true } },
        { ...ready, mfa: 'challenge' }
    ])('refuses anyone but a ready owner, before any check or write', async (state) => {
        mocks.state.mockResolvedValue(state);
        await expect(saveDispatchLine(phoneForm())).rejects.toThrow(/owner/i);
        expect(mocks.verify).not.toHaveBeenCalled();
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it.each(['(512) 555-0199', '422-9994', '210-422-9994 ext 2', 'call me'])('refuses %s before asking for the password', async (bad) => {
        await expect(saveDispatchLine(phoneForm(bad))).rejects.toThrow(/full US phone number/);
        expect(mocks.verify).not.toHaveBeenCalled();
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it('requires the owner’s current password and writes nothing when it is wrong or rate limited', async () => {
        await expect(saveDispatchLine(phoneForm(undefined, null))).rejects.toThrow(/password/);
        mocks.verify.mockResolvedValue(false);
        await expect(saveDispatchLine(phoneForm())).rejects.toThrow(/Could not confirm your password/);
        mocks.rate.mockResolvedValue(false);
        await expect(saveDispatchLine(phoneForm())).rejects.toThrow(/Too many/);
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it('does not report success when the database refuses the write', async () => {
        mocks.update.mockResolvedValue({ data: [], error: null });
        await expect(saveDispatchLine(phoneForm())).rejects.toThrow(/could not be saved/);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('dispatch number: saving', () => {
    it('stores normalised E.164 and triggers the website deploy hook', async () => {
        process.env.MARKETING_DEPLOY_HOOK_URL = 'https://hooks.example.test/deploy';
        fetchMock.mockResolvedValue({ ok: true, status: 201 });
        await expect(saveDispatchLine(phoneForm('512.555.0234'))).rejects.toThrow('Saved. The portal and new emails now show (512) 555-0234. The website updates in about 2 minutes.');
        expect(mocks.update).toHaveBeenCalledWith({ phone_e164: '+15125550234' });
        expect(fetchMock).toHaveBeenCalledWith('https://hooks.example.test/deploy', expect.objectContaining({ method: 'POST' }));
    });

    it('says plainly when the website could not be told to update', async () => {
        await expect(saveDispatchLine(phoneForm())).rejects.toThrow(/website could not be told to update/);
        process.env.MARKETING_DEPLOY_HOOK_URL = 'https://hooks.example.test/deploy';
        fetchMock.mockResolvedValue({ ok: false, status: 500 });
        await expect(saveDispatchLine(phoneForm())).rejects.toThrow(/website could not be told to update/);
    });

    it('an unchanged number is a no-op', async () => {
        await expect(saveDispatchLine(phoneForm('(210) 422-9994'))).rejects.toThrow(/already \(210\) 422-9994/);
        expect(mocks.update).not.toHaveBeenCalled();
    });
});

describe('Telegram alert phones', () => {
    it('connect stores only a hash of a one-time code and opens the bot with it', async () => {
        await expect(connectTelegram()).rejects.toThrow('REDIRECT https://t.me/FusedDispatchBot?start=abcdefghijklmnopqrstuvwxyz012345');
        expect(mocks.hook).toHaveBeenCalledWith('https://portal.example.test');
        const row = mocks.insert.mock.calls[0][0];
        expect(row).toMatchObject({ code_hash: 'hash:abcdefghijklmnopqrstuvwxyz012345', user_id: 'owner-id', label: 'Cameron Harrell' });
        expect(JSON.stringify(row)).not.toContain('"abcdefghijklmnopqrstuvwxyz012345"');
        const minutes = (Date.parse(row.expires_at) - Date.now()) / 60_000;
        expect(minutes).toBeGreaterThan(14);
        expect(minutes).toBeLessThanOrEqual(15);
    });

    it('connect refuses without the bot, staff, or a Telegram outage — and stores nothing', async () => {
        mocks.configured.mockReturnValue(false);
        await expect(connectTelegram()).rejects.toThrow(/not set up yet/);
        mocks.configured.mockReturnValue(true);
        mocks.hook.mockResolvedValue(false);
        await expect(connectTelegram()).rejects.toThrow(/Could not reach Telegram/);
        mocks.state.mockResolvedValue({ ...ready, session: { ...ready.session, role: 'staff' } });
        await expect(connectTelegram()).rejects.toThrow(/owner/);
        expect(mocks.insert).not.toHaveBeenCalled();
    });

    it('a test alert goes to every target and each send is logged', async () => {
        mocks.push.mockResolvedValueOnce({ configured: true, ok: true }).mockResolvedValueOnce({ configured: true, ok: false, error: 'telegram_403' });
        await expect(sendTestAlert()).rejects.toThrow('Test alert reached 1 of 2 phones. See the Message log for the one that failed.');
        expect(mocks.log).toHaveBeenCalledTimes(2);
        expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'telegram_test', channel: 'push', recipient: '222' }));
    });

    it('a test alert with nobody connected says so', async () => {
        mocks.targets.mockResolvedValue([]);
        await expect(sendTestAlert()).rejects.toThrow(/No phone is connected yet/);
        expect(mocks.push).not.toHaveBeenCalled();
    });

    it('removing a phone goes through the owner’s session and reports the result', async () => {
        const fd = new FormData();
        fd.set('id', '0b7c1c8e-1111-4222-8333-444455556666');
        await expect(removeAlertPhone(fd)).rejects.toThrow('Cameron Harrell will no longer get alerts.');
        mocks.remove.mockResolvedValue({ data: [], error: null });
        await expect(removeAlertPhone(fd)).rejects.toThrow(/could not be removed/);
        fd.set('id', 'not-an-id');
        await expect(removeAlertPhone(fd)).rejects.toThrow(/could not be found/);
    });
});
