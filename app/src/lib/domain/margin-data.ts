import 'server-only';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { jobMargin, type JobMargin, type MarginInvoice, type MarginShift } from '@/lib/domain/margin';
import { withPayRates } from '@/lib/domain/shift-pay';

/* SPEC-020 loader. Session-bound, so RLS decides what comes back (staff read
   shifts, assignments, invoices and shift_pay). Three queries for any number of jobs. */

/** PostgREST's default row cap. A page at the cap may be missing rows, so it reports nothing rather than a short figure. */
const ROW_CAP = 1000;

export async function loadJobMargins(jobIds: string[]): Promise<Map<string, JobMargin> | null> {
    const result = new Map<string, JobMargin>();
    if (!jobIds.length) return result;
    const supabase = await createSupabaseServerClient();
    const [shiftsRes, invoicesRes] = await Promise.all([
        supabase.from('shifts').select('*, shift_assignments(status)').in('job_id', jobIds).order('starts_at').limit(ROW_CAP),
        supabase.from('invoices').select('job_id, kind, status, line_items').in('job_id', jobIds).limit(ROW_CAP)
    ]);
    if (shiftsRes.error || invoicesRes.error) return null;
    const rawShifts = (shiftsRes.data ?? []) as MarginShift[];
    if (rawShifts.length >= ROW_CAP) return null;
    /* Officer pay is read from the staff-only shift_pay table, never from the
       shifts row (clients and officers can read that row). */
    const pay = new Map<string, number>();
    if (rawShifts.length) {
        const payRes = await supabase.from('shift_pay').select('shift_id, pay_rate_cents').in('shift_id', rawShifts.map((x) => x.id)).limit(ROW_CAP);
        if (payRes.error) return null;
        for (const row of (payRes.data ?? []) as { shift_id: string; pay_rate_cents: number }[]) pay.set(row.shift_id, row.pay_rate_cents);
    }
    const shifts = withPayRates(rawShifts, pay);
    const invoices = (invoicesRes.data ?? []) as (MarginInvoice & { job_id: string })[];
    if (shifts.length >= ROW_CAP || invoices.length >= ROW_CAP) return null;
    for (const id of jobIds) {
        result.set(id, jobMargin(shifts.filter((s) => s.job_id === id), invoices.filter((i) => i.job_id === id)));
    }
    return result;
}
