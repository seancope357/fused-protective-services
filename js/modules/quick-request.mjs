/* ==========================================================================
   HERO QUICK REQUEST
   Step 1: a situation in plain words. Step 2: name, phone, optional where and
   when, sent through the same delivery path as the full form (deliver()), so
   the visitor is told the truth when nothing went through. Without this
   module each situation stays a link to the full form.
   ========================================================================== */

import { config } from './config.mjs';
import { deliver, withEmergencyGuidance } from './quote-form.mjs';
import { quickRequestPayload } from './quick-request-payload.mjs';

const reference = () => 'TX-FPS-' + String(Math.floor(1000 + Math.random() * 9000));

export function initQuickRequest() {
    const card = document.querySelector('[data-quick-request]');
    const situations = config?.quickRequest?.situations;
    if (!card || !situations) return;
    const options = card.querySelector('[data-qr-options]');
    const step = card.querySelector('[data-qr-step]');
    const chosen = card.querySelector('[data-qr-chosen]');
    const urgent = card.querySelector('[data-qr-urgent]');
    const form = card.querySelector('#quickRequestForm');
    const status = card.querySelector('#qrStatus');
    const backButton = card.querySelector('[data-qr-back]');
    let current = null;
    let opener = null;

    const show = (situation, link) => {
        current = situation;
        opener = link;
        options.hidden = true;
        step.hidden = false;
        chosen.textContent = situation.label;
        urgent.hidden = !situation.emergency;
        card.classList.toggle('qr-card--urgent', situation.emergency);
        card.classList.add('qr-card--step');
        status.textContent = '';
        form.hidden = false;
        /* The urgent panel leads with 911 and the call button: focus the
           heading-like summary, not the first input, so it is read first. */
        if (situation.emergency) chosen.focus();
        else form.elements.qrName.focus();
    };
    const back = () => {
        current = null;
        step.hidden = true;
        options.hidden = false;
        card.classList.remove('qr-card--urgent', 'qr-card--step');
        opener?.focus();
    };

    for (const link of card.querySelectorAll('[data-situation]')) {
        link.setAttribute('role', 'button');
        link.addEventListener('click', (event) => {
            const situation = situations.find((s) => s.id === link.dataset.situation);
            if (!situation || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            event.preventDefault();
            show(situation, link);
        });
        link.addEventListener('keydown', event => {
            if (event.key === ' ') event.preventDefault();
        });
        link.addEventListener('keyup', event => {
            if (event.key !== ' ') return;
            event.preventDefault();
            link.click();
        });
    }
    backButton.addEventListener('click', back);

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!current) return;
        if (!form.checkValidity()) {
            form.reportValidity();
            return;
        }
        const submit = form.querySelector('[type=submit]');
        submit.disabled = true;
        status.textContent = 'Sending your request to dispatch…';
        const payload = quickRequestPayload(current, {
            name: form.elements.qrName.value,
            phone: form.elements.qrPhone.value,
            details: form.elements.qrDetails.value,
            website: form.elements.website.value
        }, { refCode: reference(), timestamp: new Date().toISOString(), marker: config.quickRequest.marker });
        const result = await deliver(payload);
        submit.disabled = false;
        if (result?.ok !== true) {
            status.textContent = withEmergencyGuidance(result?.message || 'We could not confirm your request.', current?.emergency);
            return;
        }
        status.textContent = withEmergencyGuidance(result.message || `Request received, reference ${result.refCode || payload.refCode}.`, current?.emergency);
        form.reset();
        form.hidden = true;
        card.classList.add('qr-card--sent');
        status.focus?.();
    });
}
