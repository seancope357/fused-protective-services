import { beforeEach, expect, it, vi } from 'vitest';
import { acceptProposal } from '@/lib/actions/quotes';

const { dispatch, redirect } = vi.hoisted(() => ({ dispatch: vi.fn(), redirect: vi.fn() }));
const proposal = { id: 'p1', client_id: 'c1', quote_id: 'q1', status: 'sent' };
vi.mock('@/lib/auth', () => ({ requireClient: async () => ({ clientId: 'c1' }) }));
vi.mock('@/lib/http', () => ({ requestIp: async () => '192.0.2.1', requestUserAgent: async () => 'test' }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect, unstable_rethrow: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from: () => {
    const chain = { select: () => chain, eq: () => chain, update: () => chain, maybeSingle: async () => ({ data: proposal }) };
    return chain;
} }) }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: (table: string) => {
    const data: Record<string, object> = { quotes: { id: 'q1' }, clients: { id: 'c1' }, jobs: { id: 'j1' } };
    const chain = { update: () => chain, eq: () => chain, select: () => chain, single: async () => ({ data: data[table] }), maybeSingle: async () => ({ data: data[table] }) };
    return chain;
} }) }));
vi.mock('@/lib/notifications', () => ({ dispatch }));

beforeEach(() => { dispatch.mockReset(); redirect.mockClear(); });
for (const [ownerSent, copySent] of [[false, false], [true, false], [false, true], [true, true]]) {
    it(`reports proposal acceptance accurately (dispatch=${ownerSent}, client copy=${copySent})`, async () => {
        dispatch.mockImplementation(async (trigger: string) => ({ sent: (trigger === 'proposal_accepted' ? ownerSent : copySent) ? 1 : 0 }));
        const form = new FormData();
        form.set('proposal_id', 'p1'); form.set('accepted_name', 'Test Client'); form.set('agree', 'on');
        await acceptProposal(form);
        const receipt = new URL(redirect.mock.calls[0][0], 'http://example.invalid');
        const message = receipt.searchParams.get('msg')!;
        expect(receipt.pathname).toBe('/client/proposals/p1');
        expect(message).toMatch(/^Accepted\./);
        expect(message.includes('A copy has been emailed to you')).toBe(copySent);
        expect(message.includes('dispatch has been notified')).toBe(ownerSent);
        if (!copySent) expect(message).toContain('view your accepted proposal here');
        expect(receipt.searchParams.get('tone')).toBe(copySent && ownerSent ? 'good' : 'warn');
    });
}
