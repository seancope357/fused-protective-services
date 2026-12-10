/* A closed, build-supplied service intent. Never turn URL text into form copy. */
export function aerialIntent(search, inquiry) {
    return inquiry && new URLSearchParams(search).get('service') === inquiry.service ? inquiry : null;
}

export function withAerialIntent(data, inquiry) {
    if (!inquiry) return data;
    const notes = data.formNotes || '';
    return { ...data, formNotes: notes.startsWith(inquiry.marker) ? notes : `${inquiry.marker}\n\n${notes}` };
}

export function prepareAerialInquiry(form, inquiry) {
    if (!inquiry) return;
    const section = form.closest('section');
    const intro = section.querySelector('[data-quote-intro]');
    for (const [selector, value] of [['span', inquiry.tag], ['h2', inquiry.title], ['p', inquiry.description]]) {
        const element = intro?.querySelector(selector);
        if (element) element.textContent = value;
    }
    // Replace the label's text node only, keeping its "(optional)" marker.
    const notesLabel = section.querySelector('label[for="formNotes"]');
    const marker = notesLabel.querySelector('.form-optional');
    notesLabel.replaceChildren(inquiry.notesLabel, ...(marker ? [marker] : []));
    form.elements.formNotes.placeholder = inquiry.notesPlaceholder;
    form.elements.formSchedule.placeholder = inquiry.schedulePlaceholder;
    form.querySelector('[type="submit"]').textContent = inquiry.title;
    // The service cards have no default, so a drone inquiry cannot silently
    // become the first (PPO) division; it only needs its own prompt.
    const prompt = form.querySelector('[data-step="service"] .form-step-heading');
    if (prompt) prompt.textContent = inquiry.divisionPrompt;
    form.elements.formArmedPreference.value = inquiry.armedPreference;
}
