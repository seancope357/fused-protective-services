/* ==========================================================================
   OFFICER PAY — pure helpers (SPEC-020 amendment)
   Pay lives in public.shift_pay, which only staff can read. The old
   shifts.pay_rate_cents column is readable by clients and officers through
   the shifts RLS policies, so nothing reads or writes it any more.
   ========================================================================== */

/** $1,000/hr. Anything above is a typo, not a pay rate. */
export const MAX_PAY_RATE_CENTS = 100_000;

export type PayParse = { ok: true; cents: number | null } | { ok: false; message: string };

/** A form value in dollars → integer cents. Empty means "not set" (null), never 0. */
export function parsePayRate(value: FormDataEntryValue | null | undefined): PayParse {
    if (value === null || value === undefined || typeof value !== 'string' || value.trim() === '') return { ok: true, cents: null };
    const text = value.trim();
    if (!/^\d+(\.\d+)?$/.test(text)) return { ok: false, message: 'Officer pay must be a dollar amount per hour, like 22.50, or left empty.' };
    const cents = Math.round(Number(text) * 100);
    if (!Number.isFinite(cents) || cents > MAX_PAY_RATE_CENTS) {
        return { ok: false, message: `Officer pay looks too high. Enter an hourly amount up to $${MAX_PAY_RATE_CENTS / 100}.` };
    }
    return { ok: true, cents };
}

/** Shifts with pay taken only from the staff-only map; the deprecated column is ignored. */
export function withPayRates<T extends { id: string; pay_rate_cents?: number | null }>(shifts: T[], pay: Map<string, number>): T[] {
    return shifts.map((s) => ({ ...s, pay_rate_cents: pay.has(s.id) ? pay.get(s.id)! : null }));
}
