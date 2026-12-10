/* ==========================================================================
   INTAKE VOCABULARY
   The armed-preference options are referenced by the quote form, the
   assessment hand-off, and the estimator hand-off. Each of those three used
   to carry its own copy of these exact strings; a typo in any one of them
   silently failed to select an option and left the form on its default.
   ========================================================================== */

export const emergencyGuidance = 'If anyone is in danger right now, call 911. Do not wait for a website reply.';

export const isEmergencyInquiry = (division) => /emergency|tactical dispatch/i.test(division ?? '');

export const armedPreferences = {
    armed: 'Armed Commissioned Officers (Level III / IV)',
    unarmed: 'Unarmed Uniformed Security (Level II)',
    mixed: 'Mixed Detail (Armed Tactical + Uniformed Concierge)',
    recommend: 'Command Recommendation Based on Assessment'
};

/** Order shown in the quote form's Armed / Unarmed Preference select. */
export const armedPreferenceOrder = ['armed', 'unarmed', 'mixed', 'recommend'];

/* The first-response target the portal measures leads against (SPEC-019).
   Since 2026-12-07 the public site and its receipts no longer promise a
   window to visitors (guest-intake readiness); this is an internal target.
   `minutes` is what the portal counts; an emergency has the shorter one. */
export const responseWindows = {
    standard: { minutes: 120, label: '2 hours' },
    emergency: { minutes: 45, label: '45 minutes' }
};

/** The window a lead of this priority was promised. */
export const responseWindowFor = (priority) => (priority === 'emergency' ? responseWindows.emergency : responseWindows.standard);

/* Triage, shared by api/intake.mjs, the generated browser configuration and
   (through that) serve.py. Mirrors triage_client_quote_priority() as of
   migration 20261129120000: only an emergency division is an emergency;
   close protection is a planned engagement and files as `priority`. */
export const isEmergencyDivision = isEmergencyInquiry;
export const isPriorityDivision = division => /level iv ppo/i.test(division);
export function triagePriority({ service_division: division = '', notes = '' }) {
    if (isEmergencyDivision(division)) return 'emergency';
    if (isPriorityDivision(division) || /urgent|threat|immediate/i.test(notes || '')) return 'priority';
    return 'standard';
}
/** 911-first guidance. Names the dispatch line only when it is verified;
    pass '' while site.phone is a placeholder and only the 911 line shows. */
export const immediateDangerText = phone => phone
    ? `If anyone is in danger right now, call 911. Then call dispatch at ${phone}.`
    : emergencyGuidance;
