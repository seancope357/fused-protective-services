import { afterEach, expect, it, vi } from 'vitest';
import { convertLeadToQuote } from '@/lib/actions/leads';
import { acceptProposal, saveProposal, sendProposal } from '@/lib/actions/quotes';
import { generateInvoiceFromJob, sendInvoice } from '@/lib/actions/invoices';

// Narrow in-memory adapter, not PostgREST or an RLS/transaction simulator.
// Only defaults used by this slice are supplied; never instantiate a real client.
type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = { client_quotes: [], clients: [], quotes: [], proposals: [], jobs: [], shifts: [], invoices: [] };
const defaults: Record<string, Row> = { quotes: { status: 'draft', quote_number: 'TEST-Q' }, invoices: { pay_token: 'local-only' } };
function from(table: string) {
    const all = tables[table];
    if (!all) throw new Error(`Unexpected table: ${table}`);
    let rows = all.slice();
    let patch: Row | undefined;
    function result() {
        if (patch) rows.forEach(row => Object.assign(row, patch));
        return rows.map(row => ({ ...row }));
    }
    const query = {
        select: () => query,
        eq: (key: string, value: unknown) => { rows = rows.filter(r => r[key] === value); return query; },
        ilike: (key: string, value: string) => { rows = rows.filter(r => String(r[key]).toLowerCase() === value.toLowerCase()); return query; },
        insert: (input: Row | Row[]) => {
            rows = (Array.isArray(input) ? input : [input]).map(row => {
                const added = { ...defaults[table], ...row, id: `${table}-${all.length + 1}` }; all.push(added); return added;
            });
            return query;
        },
        // This run creates one proposal; refuse to simulate conflict resolution.
        upsert: (row: Row) => { if (all.length) throw new Error('Unexpected upsert conflict'); return query.insert(row); },
        update: (row: Row) => { patch = row; return query; },
        maybeSingle: () => { if (rows.length > 1) throw new Error('Multiple rows'); return { data: result()[0] ?? null }; },
        single: () => { if (rows.length !== 1) throw new Error('Expected one row'); return { data: result()[0] }; },
        then: (resolve: (v: { data: Row[] }) => void) => resolve({ data: result() })
    };
    return query;
}
const db = { from, rpc: (name: string) => { expect(name).toBe('next_invoice_number'); return { data: 'TEST-INVOICE' }; } };
const dispatch = vi.fn(async (_event: string, _ctx: Row) => ({ sent: 1 }));
vi.mock('@/lib/auth', () => ({ requireStaff: () => ({ userId: 'test-staff' }), requireClient: () => ({ clientId: 'clients-1' }) }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: () => db }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db }));
vi.mock('@/lib/notifications', () => ({ dispatch: (...args: [string, Row]) => dispatch(...args) }));
vi.mock('@/lib/http', () => ({ requestIp: () => '192.0.2.1', requestUserAgent: () => 'rehearsal' }));
vi.mock('@/lib/observability', () => ({ report: () => { throw new Error('Unexpected report'); } }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url); } }));
afterEach(() => { for (const rows of Object.values(tables)) rows.length = 0; dispatch.mockClear(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('takes one synthetic persisted lead through client acceptance to a shift-derived invoice send intent', async () => {
    vi.stubEnv('APP_URL', 'https://f1.invalid');
    const fetchGuard = vi.fn(() => { throw new Error('Network forbidden'); });
    vi.stubGlobal('fetch', fetchGuard);
    tables.client_quotes.push({ id: 'lead', ref_code: 'TEST-F1', full_name: 'Test Operator', email: 'billing@example.invalid', service_division: 'Synthetic coverage', status: 'new' });
    async function step(action: (fd: FormData) => Promise<void>, fields: Record<string, string>, path: string) {
        const fd = new FormData(); Object.entries(fields).forEach(([k, v]) => fd.set(k, v));
        const url = await action(fd).then(() => { throw new Error('Missing redirect'); }, (e: Error) => new URL(e.message, 'https://f1.invalid'));
        expect([url.pathname, url.searchParams.get('tone')]).toEqual([path, 'good']);
    }
    await step(convertLeadToQuote, { id: 'lead' }, '/portal/quotes/quotes-1');
    expect(tables.client_quotes[0]).toMatchObject({ status: 'contacted', client_id: 'clients-1' });
    expect(tables.quotes[0]).toMatchObject({ source_quote_id: 'lead', client_id: 'clients-1' });
    await step(saveProposal, { quote_id: 'quotes-1', scope: 'Test scope', terms: 'Test terms' }, '/portal/quotes/quotes-1');
    await step(sendProposal, { quote_id: 'quotes-1' }, '/portal/quotes/quotes-1');
    expect(tables.proposals[0]).toMatchObject({ status: 'sent', snapshot: { proposal: { scope: 'Test scope', terms: 'Test terms' } } });
    await step(acceptProposal, { proposal_id: 'proposals-1', accepted_name: 'Synthetic Client', agree: 'on' }, '/client/proposals/proposals-1');
    expect(tables.proposals[0]).toMatchObject({ status: 'accepted', accepted_name: 'Synthetic Client' });
    expect(tables.jobs).toMatchObject([{ client_id: 'clients-1', quote_id: 'quotes-1', status: 'scheduled' }]);
    expect(tables.shifts).toMatchObject([{ job_id: 'jobs-1', officers_required: 2, bill_rate_cents: 6500 }]);
    await step(generateInvoiceFromJob, { job_id: 'jobs-1', kind: 'standard' }, '/portal/invoices/invoices-1');
    expect(tables.invoices).toMatchObject([{ job_id: 'jobs-1', client_id: 'clients-1', status: 'draft', total_cents: 104000, tax_cents: 0,
        line_items: [{ shift_id: 'shifts-1', officers: 2, hours: 8, rate_cents: 6500, amount_cents: 104000 }] }]);
    await step(sendInvoice, { id: 'invoices-1' }, '/portal/invoices/invoices-1');
    expect(tables.invoices[0].status).toBe('sent');
    expect(dispatch.mock.calls.map(([event]) => event)).toEqual(['proposal_sent', 'proposal_accepted', 'proposal_accepted_copy', 'invoice_sent']);
    expect(dispatch.mock.calls.at(-1)?.[1]).toMatchObject({ client: { billing_email: 'billing@example.invalid' }, link: 'https://f1.invalid/pay/local-only' });
    expect(fetchGuard).not.toHaveBeenCalled();
});
