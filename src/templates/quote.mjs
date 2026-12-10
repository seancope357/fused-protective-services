/* ==========================================================================
   SECURITY DETAIL INTAKE — GUIDED, THREE STEPS
   One decision per screen: what to protect, then where and when, then who
   to send the quote to. Contact details come last, beside a summary of what
   the visitor is asking for, because that is when giving them is worth it.

   There is deliberately no default service. The old <select> opened on the
   first division (Executive Close Protection, Level IV PPO), so anyone who
   never touched it filed an executive-protection request, which triage
   treats as an emergency. A visitor now has to choose.

   The armed preference opens on "Command Recommendation" for the same
   reason: an untouched control must not record a request for armed officers.

   Progressive enhancement: this markup is a complete, ordinary form. All
   three steps render, the step controls stay `hidden`, and nothing depends
   on script to be reachable. js/modules/quote-form.mjs turns it into a
   stepper by setting data-stepper on the form.

   The division cards are radio inputs named formDivision, so the payload
   contract (`formDivision` = a division's quoteValue) is unchanged. Their
   fieldset carries id="formDivision" so setField('formDivision', …) and the
   bookshelf/assessment/estimator hand-offs keep one target.
   ========================================================================== */

import { html } from '../lib/html.mjs';
import { site } from '../data/site.mjs';
import { divisions } from '../data/divisions.mjs';
import { armedPreferences, armedPreferenceOrder, immediateDangerText } from '../data/intake.mjs';
import { spineIcons, uiIcons } from '../data/icons.mjs';
import { smsConsentLabel } from '../data/legal.mjs';
import { sectionHead, callLink } from './partials.mjs';

export const quoteSteps = [
    { id: 'service', label: 'Service' },
    { id: 'details', label: 'Where & when' },
    { id: 'contact', label: 'Your details' }
];

const optional = html` <span class="form-optional">(optional)</span>`;

const field = ({ id, label, type = 'text', placeholder = '', required = false, autocomplete = '' }) => html`
                        <div class="form-field">
                            <label for="${id}">${label}${required ? '' : optional}</label>
                            <input type="${type}" id="${id}" name="${id}" placeholder="${placeholder}"${required ? ' required' : ''}${autocomplete ? html` autocomplete="${autocomplete}"` : ''}>
                        </div>`;

/* The focus target on a step change is the whole legend content, so a screen
   reader announces "Step 2 of 3, Where and when?" and not just the title.
   role=heading lets heading navigation find each step. */
const stepTitle = (index, title) => html`
                        <legend class="form-step-title">
                            <span class="form-step-focus" role="heading" aria-level="3" tabindex="-1">
                                <span class="form-step-count" data-step-count hidden>Step ${index + 1} of ${quoteSteps.length}</span>
                                <span class="form-step-heading">${title}</span>
                            </span>
                        </legend>`;

const stepNav = (index) => html`
                        <div class="form-step-nav" data-step-nav hidden>${index > 0 ? html`
                            <button type="button" class="btn-secondary-glass form-back" data-action="step-back">Back</button>` : ''}
                            <button type="button" class="btn-gold btn-gold--lg form-next" data-action="step-next">Continue</button>
                        </div>`;

export const quote = () => html`
    <section class="section-padding" id="quote">
        <div class="container">
<div data-quote-intro>${sectionHead({
    tag: 'Direct Operational Booking',
    title: 'Request a Security Detail Quote',
    desc: 'Three short steps. Tell us where and when you need coverage. Fused will review your request and contact you about the next steps.'
})}</div>

            <div class="form-shell" data-reveal>
                <!-- Without script the form cannot send: quick-request.css hides it and
                     this note offers a call or email instead. -->
                <noscript><p class="quote-no-script">Online requests need JavaScript. ${callLink({ label: 'Call Fused for a quote', emailLabel: 'Email Fused for a quote' })}.</p></noscript>
                <ol class="form-progress" data-step-progress hidden>
                    ${quoteSteps.map((s, i) => html`<li data-progress-step="${s.id}"><span class="form-progress-dot" aria-hidden="true">${i + 1}</span><span class="form-progress-label">${s.label}</span></li>`)}
                </ol>

                <!-- method=post: without script a native submit must never put
                     contact details in the URL (and so in logs and history). -->
                <form id="securityQuoteForm" method="post" novalidate>
                    <fieldset class="form-step" data-step="service" id="formDivision">
${stepTitle(0, 'What do you need protected?')}
                        <p class="form-step-lead">Pick the closest fit. You can add details in the next step.</p>
                        <div class="choice-grid">${divisions.map((d) => html`
                            <label class="choice-card">
                                <input type="radio" name="formDivision" value="${d.quoteValue}" required>
                                <span class="choice-icon">${spineIcons[d.icon] ? spineIcons[d.icon]('class="choice-svg"') : ''}</span>
                                <span class="choice-text">
                                    <span class="choice-title">${d.heading}</span>
                                    <span class="choice-desc">${d.schema.description}</span>
                                </span>
                            </label>`)}
                        </div>
                        <p class="form-danger">${uiIcons.phone('class="ui-icon"')} <span>${immediateDangerText(site.phone.placeholder ? '' : site.phone.display)}</span></p>
${stepNav(0)}
                    </fieldset>

                    <fieldset class="form-step" data-step="details">
${stepTitle(1, 'Where and when?')}
                        <p class="form-step-lead">A city and rough dates are enough to start.</p>
                        <div class="form-row-2col">
${field({ id: 'formLocation', label: 'Deployment Location / Venue', placeholder: 'City, county, or venue address', required: true })}
${field({ id: 'formSchedule', label: 'Estimated Shift Schedule & Date(s)', placeholder: 'e.g. October 24-26, 6pm - 2am daily', required: true })}
                        </div>
                        <div class="form-row-2col">
                            <div class="form-field">
                                <label for="formArmedPreference">Armed / Unarmed Preference</label>
                                <select id="formArmedPreference" name="formArmedPreference">
                                    ${armedPreferenceOrder.map(
                                        (key) => html`<option value="${armedPreferences[key]}"${key === 'recommend' ? html` selected` : ''}>${armedPreferences[key]}</option>`
                                    )}
                                </select>
                            </div>
                        </div>
                        <div class="form-field full-span form-field--notes">
                            <label for="formNotes">Mission Specifics &amp; Threat Parameters${optional}</label>
                            <textarea id="formNotes" name="formNotes" rows="4" placeholder="Detail any VIP arrivals, high-value assets, crowd size, access control checkpoints, or specific security protocols required..."></textarea>
                        </div>
${stepNav(1)}
                    </fieldset>

                    <fieldset class="form-step" data-step="contact">
${stepTitle(2, 'Where should we send your quote?')}
                        <div class="form-summary" data-quote-summary hidden>
                            <div class="form-summary-top">
                                <p class="form-summary-head">Your request</p>
                                <button type="button" class="form-summary-edit" data-action="step-goto" data-target="service">Change</button>
                            </div>
                            <dl class="form-summary-list" data-summary-list></dl>
                        </div>
                        <div class="form-row-2col">
${field({ id: 'formName', label: 'Point of Contact Name', placeholder: 'Full name', required: true, autocomplete: 'name' })}
${field({ id: 'formPhone', label: 'Direct Phone Number', type: 'tel', placeholder: '(512) 000-0000', required: true, autocomplete: 'tel' })}
                        </div>
                        <div class="form-row-2col">
${field({ id: 'formEmail', label: 'Email Address', type: 'email', placeholder: 'name@company.com', required: true, autocomplete: 'email' })}
${field({ id: 'formCompany', label: 'Company / Organization Name', placeholder: 'Organization', autocomplete: 'organization' })}
                        </div>

                        <div class="form-consent">
                            <input type="checkbox" id="formSmsConsent" name="formSmsConsent" value="yes">
                            <label for="formSmsConsent">${smsConsentLabel.replace(/ See the SMS Program Terms and Privacy Policy\.$/, '')} See the <a href="sms-consent">SMS Program Terms</a> and <a href="privacy">Privacy Policy</a>.</label>
                        </div>
                        <!-- Honeypot: hidden from people, filled by bots, checked by /api/intake -->
                        <div class="hp-field" aria-hidden="true">
                            <label for="formWebsite">Leave this field empty</label>
                            <input type="text" id="formWebsite" name="website" tabindex="-1" autocomplete="off">
                        </div>
                        <div class="form-step-nav form-step-nav--submit">
                            <button type="button" class="btn-secondary-glass form-back" data-action="step-back" data-step-nav hidden>Back</button>
                            <button type="submit" class="btn-gold btn-gold--block btn-gold--lg">
                                Submit Confidential Security Request
                            </button>
                        </div>
                        <p class="form-assurance">
                            ${uiIcons.lock('class="ui-icon"')} <span>We do not sell your details or send marketing messages. See our <a class="form-policy-link" href="privacy">Privacy Policy</a>.</span>
                        </p>
                    </fieldset>
                    <p class="form-status" id="formStatus" role="status" aria-live="polite"></p>
                    <div class="form-sent" data-form-sent hidden>
                        <button type="button" class="btn-secondary-glass" data-action="start-over">Start another request</button>
                    </div>
                </form>
            </div>
        </div>
    </section>`;
