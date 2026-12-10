/* ==========================================================================
   SPEC-020 — job margin. Billed reuses the invoice maths (linesFromShifts);
   a missing pay rate is unknown, never $0.
   ========================================================================== */

import { describe, expect, it } from 'vitest';
import { jobMargin, type MarginInvoice, type MarginShift } from '@/lib/domain/margin';
import { linesFromShifts, balanceLines, DEPOSIT_CREDIT_DESCRIPTION } from '@/lib/domain/invoicing';
import type { LineItem } from '@/lib/money';

let n = 0;
const shift = (over: Partial<MarginShift> = {}): MarginShift => {
    n += 1;
    return {
        id: `s${n}`,
        job_id: 'j1',
        starts_at: `2026-11-${String(10 + n).padStart(2, '0')}T02:00:00Z`,
        ends_at: `2026-11-${String(10 + n).padStart(2, '0')}T08:00:00Z`, // 6 h
        officers_required: 2,
        armed_level: 'level-3',
        bill_rate_cents: 6500,
        pay_rate_cents: 3200,
        status: 'scheduled',
        notes: null,
        shift_assignments: [],
        ...over
    };
};

const invoice = (lines: LineItem[], over: Partial<MarginInvoice> = {}): MarginInvoice => ({ kind: 'standard', status: 'sent', line_items: lines, ...over });
const line = (amount: number, shift_id: string | null = null, description = 'Extra'): LineItem => ({ description, officers: 1, hours: 1, rate_cents: amount, amount_cents: amount, shift_id });

describe('jobMargin', () => {
    it('no shifts and no invoices: nothing to report, not $0', () => {
        const m = jobMargin([], []);
        expect(m).toMatchObject({ hasData: false, billedCents: 0, labourCents: null, marginCents: null });
    });

    it('single shift: 2 officers × 6 h × $65 billed, × $32 labour', () => {
        const m = jobMargin([shift()], []);
        expect(m.billedCents).toBe(2 * 6 * 6500);
        expect(m.labourCents).toBe(2 * 6 * 3200);
        expect(m.marginCents).toBe(2 * 6 * (6500 - 3200));
        expect(m.marginPct).toBeCloseTo((6500 - 3200) / 6500, 6);
        expect(m.billedBasis).toBe('estimate');
        expect(m.labourBasis).toBe('required');
    });

    it('the estimate is exactly what linesFromShifts would invoice', () => {
        const shifts = [shift({ starts_at: '2026-11-01T01:00:00Z', ends_at: '2026-11-01T06:20:00Z' }), shift({ officers_required: 3, bill_rate_cents: 4500 })];
        const expected = linesFromShifts(shifts).reduce((s, l) => s + l.amount_cents, 0);
        expect(jobMargin(shifts, []).billedCents).toBe(expected);
    });

    it('many shifts sum, cancelled shifts bill and cost nothing', () => {
        const m = jobMargin([shift(), shift({ officers_required: 1 }), shift({ status: 'cancelled', pay_rate_cents: null })], []);
        expect(m.shiftCount).toBe(2);
        expect(m.billedCents).toBe(3 * 6 * 6500);
        expect(m.labourCents).toBe(3 * 6 * 3200);
    });

    it('a missing pay rate makes labour and margin unknown, never $0', () => {
        const m = jobMargin([shift(), shift({ pay_rate_cents: null })], []);
        expect(m.labourCents).toBeNull();
        expect(m.marginCents).toBeNull();
        expect(m.marginPct).toBeNull();
        expect(m.missingPayRate).toBe(1);
        expect(m.billedCents).toBe(2 * 2 * 6 * 6500);
    });

    it('a pay rate of zero is a real rate, not a missing one', () => {
        const m = jobMargin([shift({ pay_rate_cents: 0 })], []);
        expect(m.labourCents).toBe(0);
        expect(m.missingPayRate).toBe(0);
    });

    it('an issued invoice line overrides the estimate for its shift', () => {
        const s = shift();
        const m = jobMargin([s], [invoice([line(70000, s.id, 'Edited line')])]);
        expect(m.billedCents).toBe(70000);
        expect(m.billedBasis).toBe('invoiced');
        expect(m.invoicedShifts).toBe(1);
    });

    it('mixed: one shift invoiced, one still an estimate', () => {
        const a = shift();
        const b = shift();
        const m = jobMargin([a, b], [invoice([line(50000, a.id)])]);
        expect(m.billedCents).toBe(50000 + 2 * 6 * 6500);
        expect(m.billedBasis).toBe('mixed');
        expect(m.invoicedShifts).toBe(1);
    });

    it('draft and void invoices are ignored', () => {
        const s = shift();
        const m = jobMargin([s], [invoice([line(1, s.id)], { status: 'draft' }), invoice([line(2, s.id)], { status: 'void' })]);
        expect(m.billedCents).toBe(2 * 6 * 6500);
        expect(m.billedBasis).toBe('estimate');
    });

    it('a deposit + balance pair bills the job once, not job + deposit', () => {
        const s = shift();
        const full = linesFromShifts([s]);
        const deposit = invoice([line(39000, null, 'Deposit (50%) — Gala')], { kind: 'deposit', status: 'paid' });
        const balance = invoice(balanceLines(full, 39000, 8.25), { kind: 'balance' });
        expect(balance.line_items.at(-1)?.description).toBe(DEPOSIT_CREDIT_DESCRIPTION);
        const m = jobMargin([s], [deposit, balance]);
        expect(m.billedCents).toBe(full[0].amount_cents);
        expect(m.billedBasis).toBe('invoiced');
    });

    it('a manual extra or discount line on an issued invoice counts', () => {
        const s = shift();
        const m = jobMargin([s], [invoice([...linesFromShifts([s]), line(5000, null, 'Parking'), line(-2000, null, 'Loyalty discount')])]);
        expect(m.billedCents).toBe(2 * 6 * 6500 + 3000);
    });

    it('labour uses active assignments where they exist, required otherwise', () => {
        const assigned = shift({ officers_required: 3, shift_assignments: [{ status: 'confirmed' }, { status: 'assigned' }, { status: 'declined' }, { status: 'no_show' }] });
        const unassigned = shift({ officers_required: 1 });
        const m = jobMargin([assigned, unassigned], []);
        expect(m.labourCents).toBe((2 + 1) * 6 * 3200);
        expect(m.labourBasis).toBe('mixed');
        expect(jobMargin([assigned], []).labourBasis).toBe('assigned');
    });

    it('a shift whose only assignments declined falls back to officers required', () => {
        const m = jobMargin([shift({ officers_required: 2, shift_assignments: [{ status: 'declined' }] })], []);
        expect(m.labourCents).toBe(2 * 6 * 3200);
        expect(m.labourBasis).toBe('required');
    });

    it('a losing job shows a negative margin', () => {
        const m = jobMargin([shift({ bill_rate_cents: 3000, pay_rate_cents: 3200 })], []);
        expect(m.marginCents).toBe(-2 * 6 * 200);
        expect(m.marginPct! < 0).toBe(true);
    });

    it('invoice only, no shifts: billed known, labour unknown', () => {
        const m = jobMargin([], [invoice([line(12345)])]);
        expect(m).toMatchObject({ hasData: true, billedCents: 12345, labourCents: null, marginCents: null, billedBasis: 'invoiced' });
    });
});
