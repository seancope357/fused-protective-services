/* ==========================================================================
   HERO — SERVICE-FIRST ENTRY
   Visitors can describe the job immediately; the shield assembly is optional.
   ========================================================================== */

import { html } from '../lib/html.mjs';
import { site } from '../data/site.mjs';
import { quickRequestCard } from './quick-request.mjs';

export const hero = () => html`
    <section class="hero">
        <div class="container">

            <div class="hero-copy">
                <h1 class="hero-heading">
                    Private security in Central Texas.
                </h1>
                <p class="hero-lead">Armed and unarmed security for people, events, and property in Austin and San Antonio.</p>
            </div>

${quickRequestCard()}

            <a href="/assembly" class="hero-film">
                <img src="${site.logo}" alt="" width="96" height="96">
                <span>Watch the shield assemble <span aria-hidden="true">↗</span></span>
            </a>

        </div>
    </section>`;
