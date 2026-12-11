/* ==========================================================================
   TACTICAL DIVISIONS — BOOKSHELF ACCORDION
   One spine per division in the data list. The rail is a real <button> with
   aria-expanded: the previous version was a <div onmouseenter onclick>, so
   the entire capability index was unreachable by keyboard and silent to
   screen readers.

   A spine's action is normally the Deploy button, which pre-fills the quote
   form. A division with a `link` (Fused Aerial) swaps it for a real <a> to
   that page, in the same visual class so the two read as one control.
   ========================================================================== */

import { html } from '../lib/html.mjs';
import { divisions, divisionNumber } from '../data/divisions.mjs';
import { spineIcons } from '../data/icons.mjs';
import { sectionHead } from './partials.mjs';

/** The spine's one action: a link out when the division has one, else Deploy. */
const action = (division, index) =>
    division.link
        ? html`<a class="btn-select-division" href="${division.link.href}">
                            ${division.link.label} <span aria-hidden="true">&rarr;</span>
                        </a>`
        : html`<button type="button" class="btn-select-division" data-deploy="${division.quoteValue}">
                            Deploy Division ${divisionNumber(index)} <span aria-hidden="true">&rarr;</span>
                        </button>`;

const spine = (division, index) => {
    const isFirst = index === 0;
    const payloadId = `payload-${division.id}`;

    return html`
                <div class="bookshelf-spine${isFirst ? ' active' : ''}" data-spine>
                    <button type="button" class="spine-rail" data-spine-trigger
                            aria-expanded="${isFirst ? 'true' : 'false'}" aria-controls="${payloadId}">
                        <span class="spine-icon-housing">${spineIcons[division.icon]()}</span>
                        <span class="spine-vertical-title">${division.spineTitle}</span>
                        <span class="spine-code">${division.code}</span>
                    </button>
                    <div class="spine-expanded-payload" id="${payloadId}">
                        <div>
                            <span class="payload-badge${division.badgeTone === 'urgent' ? ' payload-badge--urgent' : ''}">${division.badge}</span>
                            <h3 class="payload-heading">${division.heading}</h3>
                            <p class="payload-desc">${division.description}</p>
                            <ul class="payload-checklist">
                                ${division.checklist.map((item) => html`<li>${item}</li>`)}
                            </ul>
                        </div>
                        ${action(division, index)}
                    </div>
                </div>`;
};

export const bookshelf = () => html`
    <section class="section-padding" id="capabilities">
        <div class="container">
${sectionHead({
    tag: 'Interactive Capability Index',
    title: 'Full-Spectrum Tactical Divisions',
    desc: 'Select any division spine to slide open its operational deployment details.'
})}

            <div class="bookshelf-container" id="bookshelfAccordion" data-reveal>
${divisions.map(spine)}
            </div>
        </div>
    </section>`;
