/* ==========================================================================
   SPEC-016 — the licence number Cameron can edit himself.

   The resolver itself needs a database, so these tests cover the pure half:
   what counts as a usable licence number, and what gets refused. The drift
   logic is asserted through the same normaliser the resolver uses.
   ========================================================================== */

import { describe, expect, it } from 'vitest';
import { normaliseLicence, isMalformedLicence, LICENCE_SETTING_KEY } from '@/lib/domain/legal-identity';

describe('normalising a typed licence number', () => {
    it('accepts the current 8-digit TOPS shape', () => {
        expect(normaliseLicence('01766480')).toBe('01766480');
    });

    /* The docs expected B12345/C12345 before the 8-digit number arrived, and a
       renewal could change the scheme again. Both must pass. */
    it('accepts the historic prefixed shapes, uppercased', () => {
        expect(normaliseLicence('b12345')).toBe('B12345');
        expect(normaliseLicence('C-98765')).toBe('C-98765');
    });

    it('trims surrounding whitespace', () => {
        expect(normaliseLicence('  01766480  ')).toBe('01766480');
    });

    /* Empty is "use the built-in value", not an error — clearing the field is
       how Cameron reverts to whatever the website advertises. */
    it('treats empty and whitespace-only as unset, not as malformed', () => {
        expect(normaliseLicence('')).toBeNull();
        expect(normaliseLicence('   ')).toBeNull();
        expect(normaliseLicence(null)).toBeNull();
        expect(normaliseLicence(undefined)).toBeNull();
        expect(isMalformedLicence('')).toBe(false);
        expect(isMalformedLicence('   ')).toBe(false);
    });

    it('refuses anything that is not a licence number', () => {
        for (const bad of ['abc', '123', 'B 12345', '0176/6480', 'licence 01766480', '<script>', '0'.repeat(21)]) {
            expect(normaliseLicence(bad), bad).toBeNull();
            expect(isMalformedLicence(bad), bad).toBe(true);
        }
    });

    it('never returns an empty string for a value it accepted', () => {
        const out = normaliseLicence('01766480');
        expect(out).toBeTruthy();
        expect((out as string).length).toBeGreaterThan(0);
    });
});

describe('drift', () => {
    /* The dangerous state: documents say one thing, the advertised website
       says another. The resolver flags it only on a real difference, and
       case/whitespace must not create a phantom drift. */
    const drifted = (override: string, builtIn: string) => {
        const o = normaliseLicence(override);
        return Boolean(o && o !== builtIn);
    };

    it('is false when the override matches the built-in value', () => {
        expect(drifted('01766480', '01766480')).toBe(false);
        expect(drifted('  01766480 ', '01766480')).toBe(false);
        expect(drifted('b12345', 'B12345')).toBe(false);
    });

    it('is true only on a genuine difference', () => {
        expect(drifted('01766481', '01766480')).toBe(true);
    });

    it('is false when nothing is overridden', () => {
        expect(drifted('', '01766480')).toBe(false);
    });
});

describe('the settings key', () => {
    /* Named here so a rename cannot silently orphan rows Cameron already saved. */
    it('is the one saveSettings writes', () => {
        expect(LICENCE_SETTING_KEY).toBe('dps_license_number');
    });
});
