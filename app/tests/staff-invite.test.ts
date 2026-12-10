import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    state: vi.fn(), verify: vi.fn(), rate: vi.fn(), cooldown: vi.fn(), read: vi.fn(),
    create: vi.fn(), mint: vi.fn(), send: vi.fn(), log: vi.fn()
}));
vi.mock('@/lib/auth', () => ({ getEntryState: mocks.state }));
vi.mock('@/lib/security/confirm-password', () => ({ confirmOwnPassword: mocks.verify }));
vi.mock('@/lib/security/login-gate', () => ({ inviteConfirmationAllowed: mocks.rate, linkCooldown: mocks.cooldown }));
vi.mock('@/lib/http', () => ({ requestIp: async () => 'local' }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }) }),
    auth: { admin: { createUser: mocks.create, generateLink: mocks.mint } }
}) }));
vi.mock('@/lib/transports', () => ({ publicSender: () => 'dispatch@example.test', emailConfigured: () => true, sendEmail: mocks.send }));
vi.mock('@/lib/shared', () => ({ appUrl: () => 'https://portal.example.test', site: { shortName: 'FUSED', name: 'FUSED' } }));
vi.mock('@/lib/notifications/log', () => ({ logNotification: mocks.log }));
vi.mock('@/lib/actions/util', () => ({
    done: (_path: string, message: string) => { throw new Error(message); },
    str: (fd: FormData, key: string) => String(fd.get(key) ?? '').trim()
}));

const { inviteStaff } = await import('@/lib/actions/staff-invite');
const ready = { kind: 'ready', mfa: 'ok', aal: 'aal1', session: { userId: 'owner-id', email: 'owner@example.test', role: 'owner', mustChangePassword: false } };
const form = (password: string | undefined = 'current-password') => {
    const fd = new FormData();
    fd.set('email', 'invitee@example.test');
    fd.set('full_name', 'New Staff');
    if (password) fd.set('owner_password', password);
    return fd;
};

beforeEach(() => {
    vi.resetAllMocks();
    mocks.state.mockResolvedValue(ready);
    mocks.verify.mockResolvedValue(true);
    mocks.rate.mockResolvedValue(true);
    mocks.cooldown.mockResolvedValue({ allowed: true });
    mocks.read.mockResolvedValue({ data: null });
    mocks.create.mockResolvedValue({ data: { user: { id: 'new-staff' } } });
    mocks.mint.mockResolvedValue({ data: { user: { id: 'new-staff' }, properties: { hashed_token: 'test-fixture' } } });
    mocks.send.mockResolvedValue({ ok: true });
});

describe('staff invitation authorization', () => {
    it.each([
        { kind: 'anon' },
        { ...ready, session: { ...ready.session, role: 'staff' } },
        { ...ready, session: { ...ready.session, mustChangePassword: true } },
        { ...ready, mfa: 'challenge' }
    ])('refuses a session that cannot act as a ready owner', async state => {
        mocks.state.mockResolvedValue(state);
        await expect(inviteStaff(form())).rejects.toThrow(/owner/i);
        expect(mocks.verify).not.toHaveBeenCalled();
        expect(mocks.create).not.toHaveBeenCalled();
    });
    it('demands the owner’s password and stops before account changes on a wrong password', async () => {
        await expect(inviteStaff(form(''))).rejects.toThrow(/password/i);
        expect(mocks.verify).not.toHaveBeenCalled();
        mocks.verify.mockResolvedValue(false);
        await expect(inviteStaff(form())).rejects.toThrow(/password/i);
        expect(mocks.verify).toHaveBeenCalledWith('owner-id', 'owner@example.test', 'current-password');
        expect(mocks.cooldown).not.toHaveBeenCalled();
        expect(mocks.create).not.toHaveBeenCalled();
        expect(mocks.send).not.toHaveBeenCalled();
    });
    it('rate limits password confirmation before trying Auth', async () => {
        mocks.rate.mockResolvedValue(false);
        await expect(inviteStaff(form())).rejects.toThrow(/attempts/i);
        expect(mocks.verify).not.toHaveBeenCalled();
    });
    it('refuses an Owner invite before provisioning even when the actor is an owner', async () => {
        const fd = form(); fd.set('role', 'owner');
        await expect(inviteStaff(fd)).rejects.toThrow(/staff only/i);
        expect(mocks.create).not.toHaveBeenCalled();
    });
    it('a password-confirmed owner at aal1 provisions only Staff and sends a setup link', async () => {
        await expect(inviteStaff(form())).rejects.toThrow('Setup link sent to invitee@example.test.');
        expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ user_metadata: { role: 'staff', full_name: 'New Staff' } }));
        expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'auth_staff_invite', recipient: 'invitee@example.test' }));
    });
});
