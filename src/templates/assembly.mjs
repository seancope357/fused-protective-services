/* ==========================================================================
   "THE ASSEMBLY" — SCROLL-FORGED EMBLEM INTRO
   The track's height is the length of the assembly; js/logo-forge.js measures
   this element, and css/forge.css collapses it for reduced motion and for the
   no-WebGL fallback. The copy beats ride the module's published --assembly
   clock, so the words cannot drift from the cubes.

   The fast lane (src/data/fast-lane.mjs) is the offer on the first frame: a
   promise, the licence, and two ways to act before the show begins. It rides
   the same clock out of the way, and on a still emblem it stays put in place
   of the motto. Its "Request protection" link is a plain #quote anchor, so it
   works with scripting off; js/modules/fast-lane.mjs only makes it kinder.
   ========================================================================== */

import { html } from '../lib/html.mjs';
import { site } from '../data/site.mjs';
import { fastLane } from '../data/fast-lane.mjs';
import { uiIcons } from '../data/icons.mjs';
import { callLink } from './partials.mjs';

export const assembly = () => html`
    <section class="forge-track" id="assembly-intro" aria-label="${site.name} — brand introduction">
        <div class="forge-stage">
            <div class="forge-beat forge-beat-1">
                <p class="forge-line">Protection is a thousand moving parts.</p>
            </div>
            <div class="forge-beat forge-beat-2">
                <p class="forge-line">We fuse them into <span class="gold-gradient-text">one</span>.</p>
            </div>
            <div class="forge-beat forge-beat-3">
                <p class="forge-motto">${site.motto}</p>
                <span class="forge-continue">CONTINUE <span class="forge-continue-arrow" aria-hidden="true">&darr;</span></span>
            </div>
            <div class="forge-hud-left font-mono" id="forgeReadout" aria-hidden="true">ASSEMBLING 000.0%</div>

            <div class="fast-lane" id="fastLane">
                <div class="fast-lane-copy">
                    <p class="fast-lane-eyebrow">
                        <span class="fast-lane-live" aria-hidden="true"></span>${fastLane.eyebrow}
                        <span class="fast-lane-sep" aria-hidden="true">·</span>
                        Texas DPS Lic. ${site.licenseNumber.value}
                    </p>
                    <p class="fast-lane-promise">${fastLane.promise}</p>
                </div>
                <div class="fast-lane-actions">
                    <a href="#quote" class="btn-gold fast-lane-request" data-fast-lane="request">
                        ${uiIcons.bolt('class="ui-icon ui-icon--filled"')} ${fastLane.request}
                    </a>
                    ${callLink({ className: 'btn-secondary-glass fast-lane-call', label: fastLane.call, iconClass: '' })}
                </div>
                <p class="fast-lane-hint" aria-hidden="true">${fastLane.scrollHint} <span class="forge-cue-arrow">&darr;</span></p>
            </div>
        </div>
    </section>`;
