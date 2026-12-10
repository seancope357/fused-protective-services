/* ==========================================================================
   SECURITY DETAIL INTAKE
   Confirmation is rendered into the page rather than thrown as an alert():
   a modal alert is unstyled, blocks the tab, and drops the reference code
   the moment it is dismissed. The message here stays on screen and is
   announced, because #formStatus is a live region.

   Integrated with live /api/intake backend with local offline resilience.
   ========================================================================== */

import { config } from './config.mjs';
import { isEmergencyInquiry } from '../../src/data/intake.mjs';
import { aerialIntent, prepareAerialInquiry, withAerialIntent } from './aerial-inquiry.mjs';

const reference = () => 'TX-FPS-' + String(Math.floor(1000 + Math.random() * 9000));

export async function deliver(payload) {
    /* 1. Local backup (instant offline resilience) */
    try {
        localStorage.setItem('last_fused_quote', JSON.stringify(payload));
    } catch {
        /* Private browsing or a full quota — the submission continues */
    }

    /* 2. Live transmission to backend ingestion endpoint */
    try {
        const response = await fetch('/api/intake', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'quote', ...payload })
        });
        if (response.ok) {
            const result = await response.json();
            if (result?.ok === true || result?.ok === false) return result;
        }
        /* The server answers 503 when every delivery stage failed. Surface that
           rather than telling the visitor their request went through. */
        const failure = response.ok ? null : await response.json().catch(() => null);
        if (failure && failure.ok === false) return failure;
    } catch (err) {
        console.warn('[FPS Dispatch] Live endpoint unreachable, backup stored:', err);
    }
    return { ok: false, message: 'We could not confirm your request. Your details are still in the form.' };
}

export function withEmergencyGuidance(message, emergency) {
    // Names the dispatch line once it is verified (config.emergency.guidance);
    // otherwise the plain 911 line.
    const guidance = config?.emergency?.guidance || config?.emergencyGuidance;
    return emergency && guidance && !message.startsWith(guidance) ? `${guidance} ${message}` : message;
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Guided steps ----------
   The markup is a plain form with three fieldsets. This turns it into one
   step at a time. Validation runs per step, on Continue; a submit that finds
   an invalid field anywhere returns the visitor to the step that holds it.
   Another section answering the service question (a division's Deploy
   button, the assessment, the estimator) moves a visitor still on step 1
   straight to step 2. */
function guide(form) {
    const steps = [...form.querySelectorAll('[data-step]')];
    const progress = [...document.querySelectorAll('[data-progress-step]')];
    const sent = form.querySelector('[data-form-sent]');
    const status = document.getElementById('formStatus');
    if (steps.length < 2) return null;

    form.dataset.stepper = 'on';
    for (const el of document.querySelectorAll('[data-step-nav], [data-step-count], [data-step-progress], [data-quote-summary]')) el.hidden = false;

    let current = 0;
    let finished = false;
    const last = steps.length - 1;
    const firstInvalid = (scope) => [...scope.querySelectorAll('input, select, textarea')].find((el) => !el.checkValidity());

    function summarise() {
        const list = form.querySelector('[data-summary-list]');
        if (!list) return;
        const chosen = form.querySelector('input[name="formDivision"]:checked');
        const rows = [
            ['Service', chosen?.closest('.choice-card')?.querySelector('.choice-title')?.textContent.trim()],
            ['Where', form.elements.formLocation?.value.trim()],
            ['When', form.elements.formSchedule?.value.trim()],
            ['Officers', form.elements.formArmedPreference?.value]
        ].filter(([, value]) => value);
        list.replaceChildren(...rows.flatMap(([term, value]) => {
            const dt = document.createElement('dt');
            const dd = document.createElement('dd');
            dt.textContent = term;
            dd.textContent = value;
            return [dt, dd];
        }));
    }

    function show(index, { focus = true } = {}) {
        current = Math.max(0, Math.min(last, index));
        // A failure message belongs to the attempt that produced it.
        if (!finished && status) status.textContent = '';
        steps.forEach((step, n) => { step.hidden = n !== current; });
        progress.forEach((item, n) => {
            if (n === current) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
            item.dataset.state = n < current ? 'done' : n === current ? 'current' : 'next';
        });
        if (current === last) summarise();
        if (!focus) return;
        const heading = steps[current].querySelector('.form-step-focus');
        heading?.focus({ preventScroll: true });
        const shell = form.closest('.form-shell') ?? form;
        const top = shell.getBoundingClientRect().top;
        if (top < 0 || top > window.innerHeight * 0.6) {
            shell.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
        }
    }

    function advance() {
        const invalid = firstInvalid(steps[current]);
        if (invalid) {
            invalid.reportValidity();
            invalid.focus();
            return;
        }
        show(current + 1);
    }

    form.addEventListener('click', (event) => {
        const action = event.target.closest('[data-action]');
        if (!action || !form.contains(action)) return;
        if (action.dataset.action === 'step-next') advance();
        else if (action.dataset.action === 'step-back') show(current - 1);
        else if (action.dataset.action === 'step-goto') show(steps.findIndex((s) => s.dataset.step === action.dataset.target));
    });

    form.addEventListener('fps:prefill', (event) => {
        // After a sent request, a new hand-off starts the next request.
        if (finished) restart({ at: event.detail?.id === 'formDivision' ? 1 : 0, focus: false });
        else if (event.detail?.id === 'formDivision' && current === 0) show(1, { focus: false });
        else if (current === last) summarise();
    });

    function restart({ at = 0, focus = true } = {}) {
        finished = false;
        if (status) status.textContent = '';
        if (sent) sent.hidden = true;
        for (const el of document.querySelectorAll('[data-step-progress]')) el.hidden = false;
        show(at, { focus });
    }

    show(0, { focus: false });
    return {
        /** True when Enter in an earlier step should advance instead of submit. */
        advanceInstead() {
            if (current === last) return false;
            advance();
            return true;
        },
        /** Shows the step holding the first invalid control; false if none. */
        revealInvalid() {
            const index = steps.findIndex((step) => firstInvalid(step));
            if (index < 0) return false;
            show(index);
            const invalid = firstInvalid(steps[index]);
            invalid.reportValidity();
            invalid.focus();
            return true;
        },
        done() {
            finished = true;
            for (const step of steps) step.hidden = true;
            for (const el of document.querySelectorAll('[data-step-progress]')) el.hidden = true;
            if (sent) sent.hidden = false;
        },
        restart
    };
}

export function initQuoteForm() {
    const form = document.getElementById('securityQuoteForm');
    const status = document.getElementById('formStatus');
    if (!form) return;
    const inquiry = aerialIntent(window.location.search, config?.aerialInquiry);
    prepareAerialInquiry(form, inquiry);
    const stepper = guide(form);
    const submit = form.querySelector('[type="submit"]');
    let sending = false;

    const shortcut = document.querySelector('.btn-quick-quote');
    if (shortcut && 'IntersectionObserver' in window) {
        new IntersectionObserver(([entry]) => {
            shortcut.toggleAttribute('data-form-visible', entry.isIntersecting);
        }).observe(form);
    }

    form.querySelector('[data-action="start-over"]')?.addEventListener('click', () => {
        if (status) status.textContent = '';
        stepper?.restart();
    });

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (sending) return;
        if (stepper?.advanceInstead()) return;

        if (!form.checkValidity()) {
            if (!stepper?.revealInvalid()) form.reportValidity();
            return;
        }

        sending = true;
        if (submit) submit.disabled = true;
        let delivered = false;
        try {
            delivered = await send();
        } finally {
            sending = false;
            if (submit) submit.disabled = false;
            // Disabling (and, on success, hiding) the focused button drops focus
            // to <body>. Put it where the visitor's next action is.
            const next = delivered ? form.querySelector('[data-action="start-over"]') : submit;
            if (next && !next.closest('[hidden]')) next.focus({ preventScroll: true });
        }
    });

    async function send() {
        const data = withAerialIntent(Object.fromEntries(new FormData(form)), inquiry);
        const refCode = reference();
        const payload = { refCode, ...data, timestamp: new Date().toISOString() };

        if (status) {
            status.textContent = 'Sending your request…';
        }

        const result = await deliver(payload);
        const emergency = result?.priority === 'emergency' || isEmergencyInquiry(data.formDivision);
        // Fail closed: only an explicit ok from the server is a receipt.
        if (result?.ok !== true) {
            if (status) status.textContent = withEmergencyGuidance(result?.message || 'We could not confirm your request.', emergency);
            return false;
        }
        const code = result.refCode || refCode;
        const msg = !emergency && inquiry && !result.duplicate
            ? `${inquiry.confirmation} Reference: ${code}.`
            : withEmergencyGuidance(result.message || `Request received — reference ${code}.`, emergency);

        if (status) {
            status.textContent = msg;
        }

        form.reset();
        if (inquiry) form.elements.formArmedPreference.value = inquiry.armedPreference;
        stepper?.done();
        status?.scrollIntoView({
            behavior: reducedMotion() ? 'auto' : 'smooth',
            block: 'center'
        });
        return true;
    }
}
