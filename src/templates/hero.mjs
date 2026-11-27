/* ==========================================================================
   HERO — EMBLEM, THESIS, QUICK REQUEST, PROOF FIGURES
   The quick request replaced the two hero buttons: the primary one scrolled
   7,500px to an eleven-field form. The request now starts on the first screen.
   ========================================================================== */

import { html } from '../lib/html.mjs';
import { site, heroMetrics } from '../data/site.mjs';
import { quickRequestCard } from './quick-request.mjs';

export const hero = () => html`
    <section class="hero">
        <div class="container">

            <div class="emblem-wrapper" id="emblemWrapper">
                <img src="${site.logo}" alt="${site.name} shield emblem" class="emblem-card" id="emblemCard" width="185" height="185">
            </div>

            <h1 class="hero-heading">
                Elite protection when <span class="gold-gradient-text">discretion &amp; defense</span> matter most.
            </h1>

            <p class="hero-lead">
                Commissioned armed and unarmed tactical officers, VIP executive close protection, luxury event and nightlife venue security, and commercial perimeter defense. Rapid deployment across Austin, San Antonio, and statewide Texas.
            </p>

${quickRequestCard()}

            <div class="metrics-grid">
                ${heroMetrics.map(
                    (m) => html`
                <div class="metric-item">
                    <div class="metric-val">${m.value}</div>
                    <div class="metric-label">${m.label}</div>
                </div>`
                )}
            </div>

        </div>
    </section>`;
