import { Field } from '@/components/ui';
import { armedLevels } from '@/lib/shared';
import type { Officer } from '@/lib/db/types';

/* SPEC-014. Licence levels come from `armedLevels` (derived from
   src/data/estimator.mjs) rather than being restated here — invariant 5. The
   `mixed` entry is filtered out: it describes how a detail is composed, not a
   licence a person can hold, and the database CHECK allows only level-2/3/4. */
const licenceLevels = armedLevels.filter((l) => l.id !== 'mixed');

export function OfficerFields({ officer }: { officer?: Officer | null }) {
    const o = officer;
    return (
        <div className="form-grid">
            <Field id="full_name" label="Full name">
                <input id="full_name" name="full_name" defaultValue={o?.full_name ?? ''} required autoComplete="name" enterKeyHint="next" />
            </Field>
            <Field id="phone" label="Mobile" hint="How dispatch reaches them on shift.">
                <input id="phone" name="phone" type="tel" defaultValue={o?.phone ?? ''} autoComplete="tel" enterKeyHint="next" aria-describedby="phone-hint" />
            </Field>
            <Field id="email" label="Email">
                <input id="email" name="email" type="email" defaultValue={o?.email ?? ''} autoComplete="email" enterKeyHint="next" />
            </Field>
            <Field id="dps_license_level" label="DPS licence level">
                <select id="dps_license_level" name="dps_license_level" defaultValue={o?.dps_license_level ?? ''}>
                    <option value="">Not recorded</option>
                    {licenceLevels.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                </select>
            </Field>
            <Field id="dps_license_number" label="DPS licence number">
                <input id="dps_license_number" name="dps_license_number" defaultValue={o?.dps_license_number ?? ''} inputMode="numeric" enterKeyHint="next" />
            </Field>
            <Field id="dps_license_expires_on" label="Licence expires" hint="Assigning them past this date warns you.">
                <input id="dps_license_expires_on" name="dps_license_expires_on" type="date" defaultValue={o?.dps_license_expires_on ?? ''} enterKeyHint="next" aria-describedby="dps_license_expires_on-hint" />
            </Field>
            <div className="field field--check">
                <input id="active" name="active" type="checkbox" defaultChecked={o?.active ?? true} />
                <label htmlFor="active">On the active roster (appears in the assignment picker)</label>
            </div>
        </div>
    );
}
