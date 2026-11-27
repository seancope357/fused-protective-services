# SPEC-018 — Claims guardrail and an honest emergency confirmation
**Gate:** — (legal and safety exposure; WORKSHEET W4) · **Surface:** static site, `api/`, portal copy
**Size:** S · **Depends on:** 017 · **Human blocker:** none to build; each claim's return waits on Cameron

> **Status 2026-11-27: built** on `feat/spec-018-claims`. Sean decided the unconfirmed copy
> **comes out** rather than waiting for Cameron to confirm it. That changes the design from
> "flag on preview, fail the release gate" to "remove, and fail everywhere if it comes back".
> See Design and *Amended acceptance*.

## Why

The site made operational claims nobody had confirmed: "zero breach points", an AES-256 radio
net, GPS/NFC checkpoints, under-45-minute armed dispatch, 24/7/365 command, $2M+ liability,
"100%" DPS-certified officers, "Top 5%" acceptance, thermal patrol. A security company's site is
advertising, and each is a promise a client can rely on. The most dangerous one was 24/7: a
person in danger calls at 3am, trusting it.

The emergency confirmation promised "a commanding officer will contact you within 45 minutes".
That had never been confirmed either, and someone under an active threat should not be waiting
for any callback.

## Inventory (grep across `src/data/`, `src/templates/`, `api/`, `llms.txt`, portal)

| id | Claim | Where it was |
| :-- | :-- | :-- |
| `zero-breach` | "ensure zero breach points" | assessment result body |
| `dispatch-45-min` | < 45 min dispatch / callback | hero metric, DIV-06 badge, checklist and schema, FAQ, dispatcher posting, llms.txt, intake confirmation and owner copy |
| `round-the-clock` | 24/7/365 dispatch and command | hero metric, footer bar and link, nav drawer, SEO descriptions, DIV-04, patrol recommendation, dispatcher posting, llms.txt, client email, portal job page and notification footer |
| `liability-2m` | $2,000,000+ liability with armed riders | hero metric, FAQ, llms.txt |
| `all-officers-certified` | "100%" DPS/PSB certified officers | hero metric |
| `gps-nfc-checkpoints` | GPS/NFC checkpoints, officer GPS telemetry | DIV-03 badge and checklist, standards, patrol and dispatcher postings, llms.txt |
| `encrypted-radio` | AES-256 / encrypted tactical radio | careers stage 5, PPO posting |
| `thermal` | thermal night patrol / surveillance | DIV-04, llms.txt |
| `top-5-percent` | "Top 5%" acceptance rate | careers metric, benefits intro |

## Scope

**In:** the registry, removing every listed claim, the gate and the per-push test, the 911-first
emergency confirmation (screen, email, owner alert, assessment result), and an
`OPEN_QUESTIONS.md` section listing what Cameron must confirm.

**Out:** rewording marketing copy beyond what removal needs to stay grammatical. Hiring
requirements, puffery ("premier", "elite"), and the service descriptions listed under
*Open decisions*.

## Design

1. **Registry.** `src/data/claims.mjs` holds one entry per claim: `id`, `claim`, `pattern`
   (RegExp source), `verified`, `source`, `was`. Every entry starts `verified: false`. The
   agent never sets it to true. `claimSurfaces` lists the hand-written public files the build
   does not generate.
2. **Scan.** `src/lib/claims.mjs` → `unverifiedClaims(surfaces)` strips comments and reports
   each unverified pattern found. One implementation serves both gates, so they cannot
   disagree.
3. **Release gate.** `node build.mjs --verify-release` scans every generated `.html` page plus
   `claimSurfaces`, and exits 1 naming each claim and file. A listed surface that is missing
   also fails the gate, so a rename cannot drop a file from the scan.
4. **Per push.** `tests/claims.test.mjs` runs the same scan on the committed files in CI.
   SPEC-001 kept placeholders out of per-push CI because they were pending. Nothing is
   pending here, so a claim that returns fails CI immediately.
5. **Emergency confirmation.** `responseWindow('emergency')` is now `null`: no callback
   promise. `dangerNow()` ("If anyone is in danger right now, call 911. Then call dispatch at …")
   leads the on-screen message, the confirmation email's intro and its first step, all ahead of
   the proposal step. The owner alert says to call the contact now. The assessment result for
   an immediate threat shows a 911 block with a `tel:` dispatch button above the recommendation
   and the quote button (`#quizDanger`, toggled by `assessment.dangerFor`).
6. **Hero.** `heroMetrics` is empty, so the hero renders no grid at all. It does not show an
   empty box.

## Amended acceptance

Criteria 1–2 of the worksheet assumed the copy would stay, flagged, while it waited for
confirmation. Because the copy came out, they become 1′–2′:

1′. Each removed claim is in `src/data/claims.mjs` with `verified: false`, a `source` and
    where it was. ✅
2′. An unverified claim on any public surface fails `node build.mjs --verify-release` and
    `tests/claims.test.mjs`. ✅ The test proves this in a scratch checkout, and proves that
    a verified claim passes.
3. "Zero breach points" is removed outright. ✅
4. The emergency confirmation and the immediate-threat result show 911 for danger now, plus
   the dispatch line, ahead of any quote language. ✅ (`tests/intake.test.mjs`)
5. A test proves "Immediate Known Threat" routes to emergency. ✅ This runs end to end through
   the handler's own triage, with no priority stubbed in the database response.

## Test plan

- `tests/claims.test.mjs`:
  - no unverified claim appears on any surface;
  - every pattern matches the copy it replaced;
  - patterns stay quiet on the copy that was kept;
  - a verified claim must cite `OPEN_QUESTIONS`;
  - the gate fails on a generated page, on a hand-written surface and on a missing surface,
    and passes once a claim is verified.
- `tests/intake.test.mjs`: the immediate-threat lead becomes an emergency, and 911 comes first
  on screen and in the email. A routine lead keeps its 2-hour window. The assessment result
  orders the 911 block above the recommendation.
- `tests/placeholder-gate.test.mjs`: unchanged behaviour. Its checkout moved to
  `tests/helpers/checkout.mjs`, which now copies the claim surfaces too.

## Files

`src/data/{claims,site,divisions,faq,careers,assessment}.mjs`, `src/lib/claims.mjs`,
`src/templates/{hero,footer,nav,partials,assessment,page}.mjs`, `src/templates/careers/benefits.mjs`,
`src/styles/components/assessment.css`, `js/modules/assessment.mjs`, `api/intake.mjs`,
`api/_lib/intake-messages.mjs`, `llms.txt`, `app/src/lib/notifications/templates.ts`,
`app/src/app/client/jobs/[id]/page.tsx`, the generated pages, `vercel.json` (CSP hash), tests, docs.

## Open decisions

- **The routine 2-hour reply stays.** W5's 2-hour unanswered alert enforces it, but Cameron
  has not agreed to it in writing. Recommendation: keep it, and confirm it at the G1 dry run.
- **Not gated:** vetting language (a psychological evaluation for every officer),
  "Medical Evacuation" (events), "Rapid Alarm Response Units" (estates). These are
  descriptions, not figures. They are listed in OPEN_QUESTIONS §14 for Cameron's review.
- **Merge order with W5.** Both branches edit `api/intake.mjs` and
  `api/_lib/intake-messages.mjs` (W5 renames `ownerSms` to `ownerPush`). Whichever lands
  second rebases. The conflict is mechanical.
