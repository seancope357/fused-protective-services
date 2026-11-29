/* ==========================================================================
   INTAKE VOCABULARY
   The armed-preference options are referenced by the quote form, the
   assessment hand-off, and the estimator hand-off. Each of those three used
   to carry its own copy of these exact strings; a typo in any one of them
   silently failed to select an option and left the form on its default.
   ========================================================================== */

export const armedPreferences = {
    armed: 'Armed Commissioned Officers (Level III / IV)',
    unarmed: 'Unarmed Uniformed Security (Level II)',
    mixed: 'Mixed Detail (Armed Tactical + Uniformed Concierge)',
    recommend: 'Command Recommendation Based on Assessment'
};

/** Order shown in the quote form's Armed / Unarmed Preference select. */
export const armedPreferenceOrder = ['armed', 'unarmed', 'mixed', 'recommend'];

/* Triage, shared by api/intake.mjs, the generated browser configuration and
   (through that) serve.py. Mirrors triage_client_quote_priority() as of
   migration 20261129120000: only an emergency division is an emergency;
   close protection is a planned engagement and files as `priority`. */
export const isEmergencyDivision = division => /emergency|tactical dispatch/i.test(division);
export const isPriorityDivision = division => /level iv ppo/i.test(division);
export function triagePriority({ service_division: division = '', notes = '' }) {
    if (isEmergencyDivision(division)) return 'emergency';
    if (isPriorityDivision(division) || /urgent|threat|immediate/i.test(notes || '')) return 'priority';
    return 'standard';
}
export const immediateDangerText = phone => `If anyone is in danger right now, call 911. Then call dispatch at ${phone}.`;
