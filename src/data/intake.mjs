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

/* The first-response promise. The quote section, the confirmation the API
   returns, the confirmation email and the owner alert all state it, and the
   portal measures against it (SPEC-019), so it is stated once, here. `label`
   is the exact wording the site prints; `minutes` is what the portal counts.
   An emergency request is promised the shorter window. */
export const responseWindows = {
    standard: { minutes: 120, label: '2 hours' },
    emergency: { minutes: 45, label: '45 minutes' }
};

/** The window a lead of this priority was promised. */
export const responseWindowFor = (priority) => (priority === 'emergency' ? responseWindows.emergency : responseWindows.standard);
