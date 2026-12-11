import { beforeEach, describe, expect, it, vi } from 'vitest';

/* Portal → Settings "Alerts and defaults" (owner controls phase 2, §0).
   The database refuses staff writes (tests/db/settings_lockdown.test.ts);
   this proves the action refuses them first with a plain message, and that
   saving the form never wipes a setting the form does not show. */

const mocks = vi.hoisted(() => ({ staff: vi.fn(), upsert: vi.fn(), remove: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireStaff: mocks.staff, getEntryState: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
    from: () => ({ upsert: mocks.upsert, delete: () => ({ in: mocks.remove }) })
}) }));
vi.mock('@/lib/security/policy', () => ({ newPasswordProblem: vi.fn(), passwordErrorMessage: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); } }));
vi.mock('@/lib/actions/util', async () => ({
    done: (_path: string, message: string) => { throw new Error(`DONE ${message}`); },
    str: (fd: FormData, key: string, max = 500) => String(fd.get(key) ?? '').trim().slice(0, max)
}));

const { saveSettings } = await import('@/lib/actions/settings');
const owner = { userId: 'o', role: 'owner' };
const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
};

beforeEach(() => {
    vi.resetAllMocks();
    mocks.staff.mockResolvedValue(owner);
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.remove.mockResolvedValue({ error: null });
});

describe('saveSettings', () => {
    it('refuses staff before any write', async () => {
        mocks.staff.mockResolvedValue({ userId: 's', role: 'staff' });
        await expect(saveSettings(form({ owner_email: 'attacker@example.com' }))).rejects.toThrow(/only the owner/i);
        expect(mocks.upsert).not.toHaveBeenCalled();
        expect(mocks.remove).not.toHaveBeenCalled();
    });

    it('never deletes a setting the form does not show (tax rate, net terms)', async () => {
        await expect(saveSettings(form({ owner_name: 'Cameron Harrell', owner_email: '', default_deposit_pct: '25' }))).rejects.toThrow(/saved/);
        const cleared = mocks.remove.mock.calls[0]?.[1] as string[];
        expect(cleared).toEqual(['owner_email']);
        const keys = (mocks.upsert.mock.calls[0][0] as { key: string }[]).map((r) => r.key);
        expect(keys).toEqual(['owner_name', 'default_deposit_pct']);
    });

    it('reports a database refusal instead of claiming success', async () => {
        mocks.upsert.mockResolvedValue({ error: { message: 'new row violates row-level security policy' } });
        await expect(saveSettings(form({ owner_name: 'X' }))).rejects.toThrow(/could not save/i);
    });
});
