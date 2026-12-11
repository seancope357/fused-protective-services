/* ==========================================================================
   PUBLIC DISPATCH NUMBER — one parser and one formatter for the whole system.

   Cameron changes the public dispatch line in Portal → Settings. The number is
   stored once, as E.164 (+1NXXNXXXXXX), in public.dispatch_line. Everything
   else is derived here: the display form "(210) 422-9994" and the tel: target.

   Shared by the portal (validation before save), the marketing deploy step
   (api/_deploy/apply-dispatch-phone.mjs) and the tests, so the database CHECK,
   the form and the website cannot disagree about what a valid number is.
   The database constraint in 20261210120000_dispatch_line.sql restates the
   same rule; keep the two in step.
   ========================================================================== */

/* NANP: area code and exchange both start 2-9. 555-0100..0199 is reserved as
   fictitious (NANPA) and must never be published as a working line. */
const E164 = /^\+1[2-9]\d{2}[2-9]\d{6}$/;
const RESERVED = /^\+1\d{3}55501\d{2}$/;

/**
 * Normalise a US phone number typed by a person into E.164, or null.
 * Accepts the usual punctuation and an optional leading 1 / +1.
 * Rejects extensions, letters, short or long numbers, and the reserved range.
 * @param {unknown} input
 * @returns {string | null}
 */
export function normalizeUsPhone(input) {
    if (typeof input !== 'string') return null;
    const raw = input.trim();
    if (!raw || raw.length > 40) return null;
    // Only digits, spaces and phone punctuation. "ext", "x" or "#" mean an extension.
    if (!/^[\d\s().+-]+$/.test(raw)) return null;
    // A + is only allowed at the very start.
    if (!/^\+?[^+]*$/.test(raw)) return null;
    let digits = raw.replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
    if (digits.length !== 10) return null;
    const e164 = `+1${digits}`;
    return isPublishableE164(e164) ? e164 : null;
}

/** True only for a dialable US number outside the reserved fictitious range. */
export const isPublishableE164 = (value) => typeof value === 'string' && E164.test(value) && !RESERVED.test(value);

/** "+12104229994" → "(210) 422-9994". Throws on anything that is not publishable. */
export function displayFromE164(e164) {
    if (!isPublishableE164(e164)) throw new Error('Not a publishable US E.164 number');
    return `(${e164.slice(2, 5)}) ${e164.slice(5, 8)}-${e164.slice(8)}`;
}

/** The `site.phone` shape every template and the portal already read. */
export const phoneFact = (e164) => ({ display: displayFromE164(e164), e164, placeholder: false });
