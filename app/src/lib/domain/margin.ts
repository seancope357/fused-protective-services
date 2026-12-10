/* ==========================================================================
   JOB MARGIN (SPEC-020) — pure
   Billed minus labour, per job, in integer cents, with the basis of each
   figure stated. Billed reuses the invoice maths (linesFromShifts) rather than
   restating it: per shift, the line on an issued final invoice where one
   exists, the estimate the invoice generator would produce where not.
   A missing pay rate makes labour and margin unknown, never $0.
   ========================================================================== */

import { lineCents, type LineItem } from '@/lib/money';
import { linesFromShifts, DEPOSIT_CREDIT_DESCRIPTION } from '@/lib/domain/invoicing';
import type { Invoice, Shift } from '@/lib/db/types';

/** Assignment states that put an officer on post (and on the payroll). */
const WORKING = new Set(['assigned', 'confirmed', 'completed']);
/** Invoice states that have been issued to the client. Draft can still change; void never counted. */
const ISSUED = new Set(['sent', 'partially_paid', 'paid', 'overdue']);

export type MarginShift = Shift & { shift_assignments?: { status: string }[] | null };
export type MarginInvoice = Pick<Invoice, 'kind' | 'status' | 'line_items'>;

export type Basis = 'invoiced' | 'estimate' | 'mixed';
export type LabourBasis = 'assigned' | 'required' | 'mixed';

export type JobMargin = {
    /** False when there is nothing billable and nothing invoiced: say so, do not show $0. */
    hasData: boolean;
    /** Billable (not cancelled) shifts. */
    shiftCount: number;
    billedCents: number;
    billedBasis: Basis;
    invoicedShifts: number;
    /** null when unknown: a shift has no pay rate, or there are no shifts to cost. */
    labourCents: number | null;
    labourBasis: LabourBasis;
    missingPayRate: number;
    marginCents: number | null;
    /** Margin ÷ billed; null when unknown or billed is zero. */
    marginPct: number | null;
};

const officersOn = (s: MarginShift): { count: number; assigned: boolean } => {
    const working = (s.shift_assignments ?? []).filter((a) => WORKING.has(a.status)).length;
    return working > 0 ? { count: working, assigned: true } : { count: s.officers_required, assigned: false };
};

export function jobMargin(shifts: MarginShift[], invoices: MarginInvoice[]): JobMargin {
    const estimate = linesFromShifts(shifts); // excludes cancelled shifts, rounds hours as the invoice does
    const billable = new Map(shifts.filter((s) => s.status !== 'cancelled').map((s) => [s.id, s]));

    /* What issued final invoices say each shift billed, plus lines tied to no shift.
       Deposit invoices are skipped and the balance's deposit credit ignored: the
       balance re-bills the full job, so counting either would double the deposit. */
    const invoicedByShift = new Map<string, number>();
    let otherInvoiced = 0;
    let anyInvoiced = false;
    for (const inv of invoices) {
        if (inv.kind === 'deposit' || !ISSUED.has(inv.status)) continue;
        for (const l of (inv.line_items ?? []) as LineItem[]) {
            if (l.description === DEPOSIT_CREDIT_DESCRIPTION) continue;
            anyInvoiced = true;
            const amount = Math.trunc(l.amount_cents);
            if (l.shift_id && billable.has(l.shift_id)) invoicedByShift.set(l.shift_id, (invoicedByShift.get(l.shift_id) ?? 0) + amount);
            else otherInvoiced += amount;
        }
    }

    let billedCents = otherInvoiced;
    let labour = 0;
    let missingPayRate = 0;
    let assignedShifts = 0;
    for (const est of estimate) {
        const s = billable.get(est.shift_id!)!;
        billedCents += invoicedByShift.get(s.id) ?? est.amount_cents;
        const officers = officersOn(s);
        if (officers.assigned) assignedShifts += 1;
        if (s.pay_rate_cents === null || s.pay_rate_cents === undefined) missingPayRate += 1;
        else labour += lineCents(officers.count, est.hours, s.pay_rate_cents);
    }

    const shiftCount = estimate.length;
    const invoicedShifts = invoicedByShift.size;
    const billedBasis: Basis =
        shiftCount === 0 ? (anyInvoiced ? 'invoiced' : 'estimate')
        : invoicedShifts === shiftCount ? 'invoiced'
        : invoicedShifts === 0 && otherInvoiced === 0 ? 'estimate'
        : 'mixed';
    const labourBasis: LabourBasis = assignedShifts === 0 ? 'required' : assignedShifts === shiftCount ? 'assigned' : 'mixed';
    const labourCents = shiftCount > 0 && missingPayRate === 0 ? labour : null;
    const marginCents = labourCents === null ? null : billedCents - labourCents;

    return {
        hasData: shiftCount > 0 || anyInvoiced,
        shiftCount,
        billedCents,
        billedBasis,
        invoicedShifts,
        labourCents,
        labourBasis,
        missingPayRate,
        marginCents,
        marginPct: marginCents !== null && billedCents > 0 ? marginCents / billedCents : null
    };
}

/** Plain words for the basis lines on the job page. */
export const billedBasisLabel = (m: JobMargin): string =>
    m.billedBasis === 'invoiced' ? 'From issued invoices (before tax)'
    : m.billedBasis === 'estimate' ? 'Estimate from shifts (before tax)'
    : `${m.invoicedShifts} of ${m.shiftCount} shifts invoiced, the rest estimated (before tax)`;

export const labourBasisLabel = (m: JobMargin): string =>
    m.labourBasis === 'assigned' ? 'Pay rate × hours × assigned officers'
    : m.labourBasis === 'required' ? 'Pay rate × hours × officers required (no one assigned yet)'
    : 'Pay rate × hours × assigned officers, or officers required where no one is assigned';

/** "38%", rounded to whole percent. */
export const formatPct = (pct: number): string => `${Math.round(pct * 100)}%`;
