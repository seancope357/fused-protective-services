# SPEC-019 — Response-time measurement on Today
**Gate:** — (post-launch operations; [`docs/OPERATIONS-PLAN.md`](../docs/OPERATIONS-PLAN.md) item 5, [`WORKSHEET.md`](WORKSHEET.md) W6) · **Surface:** portal (+ one shared data fact)
**Size:** S · **Depends on:** — · **Human blocker:** —

## Why

The site promises a response window. Every standard confirmation says a commanding officer
"will contact you within 2 hours", and an emergency lead is promised 45 minutes
(`api/_lib/intake-messages.mjs` → `responseWindow`, the quote section intro in
`src/templates/quote.mjs`). `client_quotes.first_response_at` is written whenever a lead is
answered (`app/src/lib/actions/leads.ts`: status change, convert-to-quote, quick contact),
but grepping `app/src/` on 2026-11-26 finds it read in exactly one place — a single lead's
detail page. Nothing aggregates it, so nobody can say whether the promise is kept. The
scheduler pages at 2 hours unanswered; this is how Cameron finds out he is late *before* a
client tells him.

A second defect sits under the first: the promise itself was stated twice, as literal
strings, in a template and in `api/_lib/` — neither in `src/data/`, which breaks invariant 5
and leaves the portal nothing to measure against without hard-coding it a third time.

## Scope

**In**
- Move the response promise into `src/data/intake.mjs` (`responseWindows`, with minutes and
  the label the site prints) and make `api/_lib/intake-messages.mjs` and
  `src/templates/quote.mjs` read it. Generated output stays byte-identical.
- Re-export it through `app/src/lib/shared.ts` (typed), the only bridge the portal uses.
- A pure function, `app/src/lib/domain/response-time.ts`, that summarises leads over a
  trailing window: answered, unanswered (split into still-inside-the-promise and already
  past it), median and slowest time to first response, and how many were answered within
  the window that lead was promised.
- A compact **Response time** card on Today (`/portal`) in its own component file
  (`app/src/components/response-time-card.tsx`), with one query.

**Out — binding**
- Any migration, index or new column. `client_quotes` already has `created_at`,
  `first_response_at`, `priority` and `source_env`.
- Business-hours arithmetic. The site says "within 2 hours" with no business-hours caveat,
  so the clock runs around the clock. If Cameron wants an after-hours promise, that is a
  copy change first (src/data) and a spec amendment second.
- Response-time alerts, digests or trends over time. The 2-hour unanswered page already
  exists in the scheduler.
- The browser-side fallback string in `js/modules/quote-form.mjs` (used only when the API
  returns no message). Moving it means changing the `#fps-config` island and its CSP hash;
  it is noted for SPEC-018's claims pass, not done here.
- The 45-minute *dispatch* claim (officers on site) — that is SPEC-018's claim inventory.
  This spec measures only the *first response* promise.

## Design

- **Production rows only.** The query filters `source_env = 'production'`, exactly as Today's
  lead list and the scheduler do (SPEC-002). A preview test lead is not a lead and must not
  drag the median.
- **Trailing 30 days, inclusive at the boundary.** A lead created exactly 30 days ago counts;
  one a millisecond older does not. The window is a parameter with a default constant.
- **Clock-free and database-free.** `summariseResponseTimes(leads, now, options)` receives
  `now` from the caller and the rows from the query; tests construct both.
- **Each lead is judged against its own promise.** `priority = 'emergency'` was promised 45
  minutes; every other priority was promised 2 hours. Both numbers come from `src/data`.
  "Within" is inclusive: a response at exactly 2 h 00 min keeps the promise.
- **Unanswered leads are not ignored and not faked.** A lead with no `first_response_at`
  is *unanswered*. If its promise has already elapsed at `now`, it is a broken promise and
  counts in the denominator as a miss. If the promise has not elapsed yet it is still open:
  it is excluded from the share (it could still be kept) and reported separately. The
  oldest unanswered lead's wait is reported so the "slowest" figure cannot hide a lead that
  was never answered at all.
- **Median** of answered response times; for an even count, the mean of the two middle
  values. A `first_response_at` earlier than `created_at` (clock skew, imported rows) is
  clamped to zero rather than producing a negative time.
- **Owner wording.** "Median first response 42 min · 9 of 10 within the promise (2 hours; 45
  minutes for emergencies)". Status is carried by words, with colour from the status tokens
  only as reinforcement. Empty: "No leads in the last 30 days."

## Acceptance

1. With no production leads in the last 30 days, Today shows the Response time card with
   "No leads in the last 30 days." and no figures.
2. With answered leads, the card shows the median and slowest time to first response over
   the last 30 days.
3. The card states how many leads were answered within the promise out of the leads whose
   outcome is decided, naming the promise as the site states it, read from `src/data`.
4. Unanswered leads are counted; those already past their promise count as misses; those
   still inside it are reported as waiting and do not count either way.
5. Preview and local (`source_env != 'production'`) leads never affect any figure.
6. Emergency leads are judged against the emergency window, others against the standard
   window; the boundary (exactly the window) counts as kept.
7. `node build.mjs --check` passes with no change to any generated file: moving the promise
   into `src/data` changes no visitor-facing byte.
8. No migration; no new dependency; the card lives in its own component file and Today
   changes by an import and one element.

## Test plan

- `app/tests/response-time.test.ts` (vitest, no DB, no clock): empty; single answered;
  many (odd and even median); unanswered still open vs past the promise; emergency vs
  standard window; window boundary (exactly 2 h; exactly 30 days old; just older); negative
  skew clamped; the windows equal the ones `src/data/intake.mjs` exports.
- `tests/*.test.mjs` (node) and `node build.mjs --check`: generated pages unchanged; the API
  confirmation still says "within 2 hours" / "within 45 minutes".
- Playwright capture of `/portal` at 375 and 1280 px, no horizontal scroll.

## Files

- `src/data/intake.mjs` — `responseWindows`, `responseWindowFor`
- `src/templates/quote.mjs`, `api/_lib/intake-messages.mjs` — read the shared fact
- `app/src/lib/shared.ts` — typed re-export
- `app/src/lib/domain/response-time.ts` — new, pure
- `app/src/components/response-time-card.tsx` — new, server component + query
- `app/src/app/portal/page.tsx` — import and mount
- `app/src/styles/app.css` — the appended "Owner insights" section
- `app/tests/response-time.test.ts` — new

## Open decisions

1. **Business hours or wall clock?** Recommendation: **wall clock**, because that is what the
   site promises. Changing it is a copy decision for Cameron, then a one-line change here.
2. **Should a lead closed without contact (`closed_lost` with no `first_response_at`) count
   as a miss?** `updateLeadStatus` stamps `first_response_at` on any move off `new`, so in
   practice this cannot happen through the portal. Recommendation: treat any row without
   `first_response_at` as unanswered, whatever its status — honest by construction.
3. **30 days?** Recommendation: yes; one exported constant (`RESPONSE_WINDOW_DAYS`).
