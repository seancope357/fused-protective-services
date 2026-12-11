/* ==========================================================================
   SERVICE PRESELECT
   A link such as /?service=aerial#quote lands on the intake form with that
   division already chosen. The parameter carries a stable KEY (`aerial`), not
   the option's visible text: copy gets rewritten, links in the wild do not.
   The key → option map comes from the build (`quote.services` in #fps-config,
   serialized from `serviceKey` in src/data/divisions.mjs), so a link can never
   name an option the form does not have.

   Kept free of the DOM, and of config.mjs (which reads the page when it is
   imported), so tests/preselect.test.mjs can run it under node.

   Without JavaScript the query is simply ignored and the visitor gets the
   plain #quote form — the anchor still scrolls it into view.
   ========================================================================== */

/** The quoteValue a `?service=` key names, or null when there is none to apply.
    `Object.hasOwn` keeps keys like `constructor` and `__proto__` from reaching
    Object.prototype. */
export function serviceFromSearch(search, services) {
    if (!services || typeof search !== 'string') return null;

    const key = new URLSearchParams(search).get('service')?.trim().toLowerCase();
    return key && Object.hasOwn(services, key) ? services[key] : null;
}
