/* ==========================================================================
   QUICK REQUEST PAYLOAD — pure, no DOM, so node --test proves it.
   Uses the full form's field names, so api/intake.mjs treats a quick request
   exactly like a full one (triage, emergency paging, the portal).
   ========================================================================== */

/**
 * @param situation  { label, division, armedPreference } from the #fps-config island
 * @param fields     { name, phone, details, website } as typed
 * @param ctx        { refCode, timestamp, marker }
 */
export function quickRequestPayload(situation, { name, phone, details, website = '' }, { refCode, timestamp, marker }) {
    const where = String(details ?? '').trim();
    return {
        type: 'quote',
        refCode,
        timestamp,
        formName: String(name ?? '').trim(),
        formPhone: String(phone ?? '').trim(),
        formEmail: '',
        formDivision: situation.division,
        formArmedPreference: situation.armedPreference,
        formLocation: where.slice(0, 200) || 'Not given yet',
        formSchedule: 'See notes',
        formNotes: [marker, `Situation: ${situation.label}.`, where ? `Where and when: ${where}` : 'Where and when: not given yet.'].join(' '),
        website: String(website ?? '')
    };
}
