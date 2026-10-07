import 'server-only';
import { cache } from 'react';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { site } from '@/lib/shared';

/* ==========================================================================
   SPEC-016 — the company's regulated identity at request time.

   The DPS licence number is a build-time constant in src/data/site.mjs, which
   is correct for the marketing site: 37 Tex. Admin. Code §35.9 requires it in
   advertising, and a legally required disclosure must not depend on
   JavaScript or on a network call succeeding.

   But documents the portal generates per request -- invoices, proposals and
   their printouts -- can and should honour a value Cameron set himself,
   without waiting for a developer to redeploy.

   This module is the single place that decides which value wins, and it also
   reports DRIFT: the state where the documents say one number and the website
   still advertises another. Drift is not an error to hide; it is the thing
   somebody has to go and fix.
   ========================================================================== */

export const LICENCE_SETTING_KEY = 'dps_license_number';

/** Accepted shapes, loosely. Texas has used B/C prefixes and now 8-digit TOPS
    numbers, so pinning the format would reject next year's scheme. Length and
    character class only; Cameron reading it back is the real check. */
const LICENCE_PATTERN = /^[A-Z0-9-]{4,20}$/;

/**
 * Normalises a typed licence number, or returns null when it is unusable.
 * Empty input is a deliberate "use the built-in value", not an error.
 */
export function normaliseLicence(input: string | null | undefined): string | null {
    const trimmed = (input ?? '').trim().toUpperCase();
    if (!trimmed) return null;
    return LICENCE_PATTERN.test(trimmed) ? trimmed : null;
}

/** True when the input was given but is not a usable licence number. */
export function isMalformedLicence(input: string | null | undefined): boolean {
    const trimmed = (input ?? '').trim();
    return trimmed.length > 0 && normaliseLicence(trimmed) === null;
}

export type LicenceIdentity = {
    /** What every document should print. Never empty. */
    value: string;
    /** What the deployed marketing site advertises. */
    builtIn: string;
    source: 'settings' | 'built-in';
    /** The documents and the public website disagree; somebody must redeploy. */
    drifted: boolean;
};

/**
 * Resolved once per request (React `cache`), because the invoice and proposal
 * papers render from five different pages.
 *
 * Read with the SERVICE ROLE on purpose. `settings` is staff-only
 * (`settings_staff_all`), and these papers also render for clients at
 * /pay/[token] and /client/invoices/[id]. Under a session-bound client those
 * pages would quietly fall back to the built-in number, so Cameron and his
 * client would see different licence numbers on the same invoice. The licence
 * number is public-by-law information, so reading it this way leaks nothing.
 */
export const licenceIdentity = cache(async (): Promise<LicenceIdentity> => {
    const builtIn = site.licenseNumber.value;
    let override: string | null = null;
    try {
        const { data } = await supabaseAdmin()
            .from('settings')
            .select('value')
            .eq('key', LICENCE_SETTING_KEY)
            .maybeSingle();
        override = normaliseLicence(data?.value as string | undefined);
    } catch {
        /* A settings read failing must never blank the licence line on an
           invoice. Fall back to the built-in value, which is what the website
           already advertises. */
        override = null;
    }
    return {
        value: override ?? builtIn,
        builtIn,
        source: override ? 'settings' : 'built-in',
        drifted: Boolean(override && override !== builtIn)
    };
});
