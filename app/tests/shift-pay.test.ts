/* SPEC-020 amendment: officer pay is optional, staff-only and in cents.
   Empty means "not set" (margin shows "Pay rate not set"), never $0. */
import { describe, expect, it } from 'vitest';
import { parsePayRate, MAX_PAY_RATE_CENTS, withPayRates } from '@/lib/domain/shift-pay';

describe('parsePayRate', () => {
    it('empty, missing or whitespace means not set', () => {
        for (const v of [null, undefined, '', '   ']) expect(parsePayRate(v)).toEqual({ ok: true, cents: null });
    });
    it('0 is a real, explicit rate', () => {
        expect(parsePayRate('0')).toEqual({ ok: true, cents: 0 });
    });
    it('dollars become integer cents, rounded', () => {
        expect(parsePayRate('32.50')).toEqual({ ok: true, cents: 3250 });
        expect(parsePayRate('22')).toEqual({ ok: true, cents: 2200 });
        expect(parsePayRate('19.999')).toEqual({ ok: true, cents: 2000 });
        expect(parsePayRate(' 18.25 ')).toEqual({ ok: true, cents: 1825 });
    });
    it('rejects negatives, garbage and absurd values with operator wording', () => {
        for (const v of ['-1', 'abc', '12abc', 'NaN', 'Infinity', String(MAX_PAY_RATE_CENTS / 100 + 1)]) {
            const r = parsePayRate(v);
            expect(r.ok, v).toBe(false);
            if (!r.ok) expect(r.message).toMatch(/officer pay/i);
        }
    });
});

describe('withPayRates', () => {
    it('takes pay only from the staff-only map, ignoring the deprecated shifts column', () => {
        const shifts = [
            { id: 'a', pay_rate_cents: 9999 },
            { id: 'b', pay_rate_cents: null },
            { id: 'c', pay_rate_cents: 1500 }
        ];
        const out = withPayRates(shifts, new Map([['a', 3200], ['b', 0]]));
        expect(out.map((s) => s.pay_rate_cents)).toEqual([3200, 0, null]);
        expect(shifts[0].pay_rate_cents).toBe(9999); // input not mutated
    });
});
