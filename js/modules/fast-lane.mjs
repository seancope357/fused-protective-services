/* ==========================================================================
   FAST LANE — THE OFFER ON THE INTRO'S FIRST FRAME
   The strip's links already work as plain anchors. This module does two
   things on top:
   1. "Request protection" uses goToQuote(), which honours reduced motion
      instead of smooth-scrolling across the whole intro track.
   2. Once the strip has faded out (css/forge.css keys its opacity to the
      same --assembly clock), it is made inert, so an invisible button can be
      neither clicked nor reached with Tab. On a still emblem (reduced motion
      or the no-WebGL fallback) it never fades, so it never goes inert.
   ========================================================================== */

import { goToQuote } from './config.mjs';

/* Must match the end of the fade in src/styles/components/fast-lane.css. */
const FADE_END = 0.3;

export function initFastLane() {
    const lane = document.getElementById('fastLane');
    if (!lane) return;

    lane.querySelector('[data-fast-lane="request"]')?.addEventListener('click', (event) => {
        event.preventDefault();
        goToQuote();
    });

    const root = document.documentElement;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const still = () => reduced.matches || root.hasAttribute('data-forge-fallback');

    const sync = (assembly) => {
        lane.inert = !still() && assembly >= FADE_END;
    };

    window.addEventListener('pixelScroll', (event) => sync(Number(event.detail?.assembly) || 0));
    reduced.addEventListener('change', () => sync(Number(getComputedStyle(root).getPropertyValue('--assembly')) || 0));
}
