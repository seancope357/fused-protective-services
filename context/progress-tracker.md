# Progress Tracker

Updated: 2026-12-11. This file tracks the current implementation unit; [PROGRESS.md](../PROGRESS.md) retains the broader operational history and backlog.

## RLS audit, profiles fix and PR #22 merge (2026-12-11, LIVE)

Hosted audit (read-only queries on `zphyvnouierjwjqjvahs`): all 24 `public` tables have RLS on; no views; every SECURITY DEFINER function pins `search_path` and none is executable by `anon`; `intake_gate`, `stripe_events`, `telegram_link_codes` are deny-all (service role only) by design. Clients are scoped by `current_client_id()`, officers by `current_officer_id()`.

Found and fixed: `profiles_staff_all` let any staff login UPDATE any profile. `current_role_name()` reads `profiles.role`, so staff could make themselves owner (bypassing every owner-only policy) or move a client login to another client. Migration `20261211130000_profiles_read_only`: browser sessions read only (self, or all for staff); writes are service-role only, which is all the portal uses. DB test 5/5 (3 red before). Applied to hosted and read back: policies `profiles_self_read`, `profiles_staff_read`; `authenticated` has no INSERT/UPDATE/DELETE.

CI repair: `verify-restore` now expects `alert_chats`, `dispatch_line`, `telegram_link_codes` and treats `telegram_link_codes` as service-role-only. The axe scan timed out once on `/aerial` (renderer timeout, no aerial changes); passed on rerun. All PR #22 checks green.

Merged PR #22 (Sean authorized) → `main` `948190f`. Git deploys: marketing `dpl_9EbY9XMYb6c4Efa6CmmuUd9s6ycp` (build step read the stored number: "matches the committed one"), portal `dpl_6kxhQBYdr7J5cUGZywgs4uVoEraA`. Live checks: website 5× (210) 422-9994, 7 tel links; portal `/login` 200, health ok, 404 page now shows the number. Portal rollback: `dpl_DNaXKb7JRboCYfdeMkNy3y3K1vyk`.

Remaining RLS notes, not defects: staff (non-owner) still have full write on operational tables (clients, jobs, quotes, invoices, payments, officers) by design; `payments_staff_all` lets staff record a payment by hand. Narrow these when owner controls §1 (staff access) is built if Cameron wants staff restricted.

## Owner controls phase 2, §0: settings lockdown (2026-12-11, LIVE on the portal)

**Released 2026-12-11 (Sean authorized push, hosted migration and portal deploy).** Hosted Supabase `zphyvnouierjwjqjvahs`: applied `20261210120000_dispatch_line`, `20261210130000_telegram_alert_chats` (PR #22, needed by the portal code) and `20261211120000_settings_owner_writes`; recorded versions set to the filenames. Read back: settings policies `settings_staff_read`/`owner_insert`/`owner_update`/`owner_delete`, both audit triggers, one `dispatch_line` row `+12104229994` with the publishable CHECK, `alert_chats` and `telegram_link_codes` present. Portal built from `c32db26` in a clean env (bundle references the hosted project, no loopback), staged with `--skip-domain`, verified (`/login` CSP hosted origin, `/api/health` ok), then promoted: `dpl_DNaXKb7JRboCYfdeMkNy3y3K1vyk`. Rollback: `dpl_C5gRa53xRg2Lwhpz8Pto9qZc5kNE`. Live `/login`, `/login/mfa`, `/review/*` show (210) 422-9994 read from the database.

Open from this release:
- ~~404 page showed the email~~ and ~~PR #22 unmerged~~: both resolved by the PR #22 merge and Git deploy above.
- Telegram bot not configured; Settings shows "Not set up yet".

Staff could change any setting, including where Cameron's urgent alerts go (`owner_email`, `owner_phone`) and quote defaults. Now staff can read settings but only an owner (under their own MFA rule) can change them; nobody in a browser can touch the scheduler heartbeat; every change except heartbeat ticks is audited. Migration `20261211120000_settings_owner_writes.sql`; `saveSettings` refuses non-owners first; the Settings form is read-only for staff.

Also fixed: saving "Alerts and defaults" deleted every setting the form doesn't show (`default_tax_rate_pct`, `default_net_term_id`, plus owner keys whose fields were empty). Only submitted fields are touched now.

Checks: new DB suite 7/7 (4 failed before the migration); new action test 3/3 (2 failed before the fix); full DB suite 78/78; portal 476 passed, 177 skipped; `tsc` clean; site 228/228; build check and release gate passed. Against the local Supabase stack through the real API: a temporary staff login read 5 settings and was refused on write (RLS); a temporary owner login saved, was refused on the heartbeat, and the change was audited as `owner`; both probe users removed. Settings page not browser-checked as staff. Released as recorded above.

## Single main release (2026-12-10)

Every live branch was merged into one verified `main`: portal password-first entry and staff invites (#21), portal communication reliability, guest intake readiness, emergency owner alerts + guided 3-step quote form (#18–#20 line), the dispatch-phone spec, the published dispatch line, and the aerial estate refinement. Conflicts resolved toward the guest-intake honesty policy (no callback promise, 911 first, receipt only after proven delivery) while keeping the guided form and the lock-screen-minimal owner push.

Checks on the merged tree: site tests 219/219; `build --check` up to date; `--verify-release` passed; design system 368 (both AA modes); homepage entry; aerial funnel 83; aerial scene 53 (run alone — it times out when another WebGL job or Unreal is loading the GPU); aerial nav; editorial parity identical; emergency journey; portal `tsc` clean, vitest 369 passed / 238 DB-skipped; db suite 61/61 on all migrations.

Hosted Supabase: applied `20261007000000_notifications_push_channel` (channel check now email/sms/push) and `20261129120000_close_protection_priority` (Level IV PPO → `priority`). The latter now restates `SET search_path = ''` — `CREATE OR REPLACE` would otherwise have dropped the hardening from `20260908000000`. Migration history versions match the repo files.

Superseded and experimental branches were archived as `archive/*` tags on GitHub, then deleted with their worktrees. Still open: Telegram bot setup (RUNBOOK §3t) — until then owner alerts are email-only; build the owner-editable dispatch phone (spec 2026-12-10, approved, not built). The dispatch number came directly from Cameron; Sean confirmed on 2026-12-11 that no dial test is needed.

## Dispatch phone supplied (2026-12-10)

Sean supplied the dispatch line **(210) 422-9994** (`+12104229994`), replacing the reserved (512) 555-0199. Set once in `src/data/site.mjs` with `placeholder: false`; the marketing pages, structured data, legal pages, intake/email copy and portal (via `app/shared` sync) all read it. Regenerated HTML/CSP. Checks: `build.mjs --check` and `--verify-release` passed; site tests 219/219; portal vitest 369 passed, 238 DB-dependent skipped; `tsc` clean. Browser check of index/careers/privacy/terms/sms-consent: every `tel:` link dials +12104229994, no trace of 555-0199. Shipped in the single main release above. The number came directly from Cameron; Sean confirmed on 2026-12-11 that no dial test is needed.

## Guest intake launch release candidate

Built on the verified service-first marketing site. A repeat is acknowledged only after the original reference is found in storage for the same environment. A reservation by itself returns a clear unconfirmed state and sends no duplicate alert. Visitor email is sent only after delivery to the business succeeds. The existing retry window, rate limit, owner transports, portal, and hosted database schema are unchanged. An unconfirmed request can be retried once the existing window has passed.

Removed fixed callback and dispatch promises, unsupported insurance/tracking claims, and the quote-form privilege claim from the marketing surface. Immediate-danger guidance leads with 911. The reserved phone is not published by this candidate; general contact falls back to email and the release gate blocks until a real number is supplied. Planned close protection’s database priority is still the old rule; changing it is a separate migration, not included here.

Before production: Cameron supplies the published number, hours and backup recipient; verify the number from an outside phone; clear draft terms/privacy with counsel; run the explicitly authorized labeled phone-to-portal rehearsal. Do not merge through `main` as a substitute for a site-only promotion until the ahead-of-main portal deployment is reconciled. A protected Preview may share the hosted database, so do not submit test leads there.

## Marketing homepage — service-first entry (2026-12-07)

The public homepage leads with the existing quick-request flow rather than the
scroll-driven shield. At a 390×844 viewport the first service option moved from
2,957px to 359px, and all seven options are above the fold across six tested
widths (320–1440px). The animation remains available at `/assembly`, with a
return link and a static no-script fallback. This slice uses the exact deployed
quick-request baseline; portal, migrations and the production intake handler
are out of scope. `scripts/verify-homepage-entry.mjs` records the fold, keyboard
journey, receipt/error behavior with intercepted requests, and assembly modes.
Measure completed quick requests per homepage visit (the existing notes marker
identifies those leads; the visit denominator is not instrumented by this change).
Revert the service-first commit or roll back the site deployment to restore the
prior entry. The launch pass below is independent.

## Current Phase

**2026-12-10: Password-confirmed Staff invitations live on the portal.** The Settings action requires a ready Owner session, checks the owner’s password without replacing the active session, and provisions only Staff. The named exception is configured for both approved owner IDs on `dpl_DMeQHMuQRhT9duDxuEPdxCdDkFcZ`; any verified authenticator still applies. Browser/Auth/Mailpit QA covered both owners, rejected incorrect passwords before mutation, and confirmed Staff account creation and invite mail. The live alias uses hosted Auth and keeps Settings protected; no live test invite was sent. Marketing remained unchanged. Rollback: `dpl_5BwbH2QqLMbVAEwcvSQTDgD7Lktr`. Verified Sean’s Supabase Site URL now matches the portal; the redirect allowlist is empty and custom SMTP is unset, so Forgot Password remains disabled. Sean’s authenticator was not removed.

**2026-12-10: Password-first owner and staff entry (local).** `/login` defaults to the password-manager-compatible form. Clients and officers retain their dedicated email sign-in; existing owner email sign-in remains available during rollout. MFA is unchanged for regular sign-in. Owner Settings sends a one-time onboarding link instead of exposing a temporary password. Supabase password recovery is still off in hosted production pending mailer and redirect settings; leave `STAFF_PASSWORD_ONLY` unset until both owners and hosted recovery pass the checks in RUNBOOK §6. No production changes in this slice.

**2026-12-10: Cameron’s account-only exception live.** Browser-tested locally with real Supabase Auth and captured mail: setup email → password required before protected pages → dashboard → fresh password sign-in; another owner still needs MFA. Promoted only `fused-portal` to `dpl_GRd4tYc8MPaKNMTFgSetsW7FjBov` (rollback `dpl_Da8RjheTownQN38fKuxp72vLm42A`), with `PORTAL_PASSWORD_ONLY_OWNER_ID` passed as a runtime variable on that deployment only. The marketing alias stayed on `dpl_EbhrbsryLfKNDxiQLn2odFmPMZn2`. ~~Keep the portal override on subsequent releases~~ — resolved 20:15 UTC: `PORTAL_PASSWORD_ONLY_OWNER_ID` (Cameron + Sean) is now in the `fused-portal` project env, Production, non-sensitive, read back; every future deploy carries it. A fresh link to `/portal/welcome` was accepted by Resend at 19:37:06 UTC; Cameron’s completion is not yet verified. **Update 20:10 UTC:** that link never worked — clicks at 19:39–19:44 hit `dpl_GRd4…` (loopback Supabase URL → `verifyOtp failed: fetch failed` → misleading "expired" notice), which prompted four more `/login` link requests (19:40–19:44), each cancelling the last. Cameron (`dispatch@`, `must_change_password=true`, no factor) was still at last sign-in 18:51. One new link was sent from the live `/login?as=link&next=/portal/welcome` form on `dpl_DMeQ…`; Resend accepted it 20:10:47 UTC, one token pending, expires 21:10 UTC. Flow: link → `/portal/welcome` → set password → `/portal`. Do not request another link until he has tried this one: any new request cancels it. Hosted Forgot Password is still off; keep the transition email-link path. No Supabase Auth settings or Git refs were changed by release.

**2026-12-10: Production sign-in callback repair.** A shell-exported QA `NEXT_PUBLIC_SUPABASE_URL` overrode Vercel’s pulled configuration in the first artifact; fresh emails were generated against hosted Auth but callbacks hit loopback and showed a misleading expired-link notice. Rebuilt in a sanitized process and audited bundles (hosted endpoint present; no loopback), then promoted `dpl_5BwbH2QqLMbVAEwcvSQTDgD7Lktr` to the portal only. Verified the hosted endpoint on the live domain and a synthetic callback reaching Auth; did not consume either owner’s pending link. Roll back to the pre-change `dpl_Da8RjheTownQN38fKuxp72vLm42A`, not the broken intermediate deploy.

**2026-11-26: SPEC-014 finished on `feat/spec-014-roster`** (local commits, not pushed). Roster,
assign/unassign on `/portal/jobs/[id]` with the duplicate and overlap rules in operator wording,
`assigned / required` per shift, Staffing column on `/portal/jobs`, Short-staffed card on Today,
audited (migration `20261007010000`, applied to the LOCAL stack only — hosted must get it before
or with the deploy). Seed has 7 officers and a covered/short mix. SPEC-021 (officer "My shifts")
is the next commit on the same branch: `/officer` now shows the next shift, 14 days ahead and recent
history through the officer's own RLS session, read-only. Open: officers cannot read `sites`, so
the address shows a plain "ask dispatch" line until Sean/Cameron decide on a `sites_officer_read`
policy (SPEC-021 open decision 1). Nothing pushed; hosted Supabase untouched.
**2026-11-26: SPEC-022 portal entry built** on `feat/portal-entry` (local, not pushed).
Signed-in visitors on `/login` keep `next` and skip the form. The method choice is a radio
group with a `?as=staff` deep link that remembers the last choice. Magic-link and reset
requests show the address, the lifetime and a Resend countdown that the server enforces.
MFA submits at the sixth digit. Staff password recovery is email → MFA → new password.
Before it works on the hosted project, Sean must set the Supabase Auth settings in
RUNBOOK §6a.

**Portal communications fixes (2026-12-08).** Acceptance is recorded independently of notification delivery, and the client sees separate outcomes for their copy and the dispatch alert. The daily job reminder query now shares the 11-to-under-37-hour window with the scheduler and reports an unavailable query as a failed rule. Rehearsed locally using disposable Supabase, a browser, and a mail capture that rejected both acceptance messages; the job still persisted and the warning matched the message log. A job 30 hours out produced exactly one reminder across repeat ticks. No production changes or mailbox delivery tests. Reconcile the live portal and marketing deployment baselines before any merge or promotion.

Updated: 2026-11-27. This file tracks the current implementation unit; [PROGRESS.md](../PROGRESS.md) retains the broader operational history and backlog.

## Current Phase

**Current local release slice: emergency inquiry → operator rehearsal.** Use
[`specs/NEXT-LEG.md`](../specs/NEXT-LEG.md) for assignments, evidence requirements,
and the boundary between local verification and hosted acceptance. On
`local/emergency-to-invoice`, the SPEC-018 claims and SPEC-013 push changes
are combined in the working tree (not published). A mobile Chromium rehearsal
reproduced lost 911 guidance on an offline emergency submission and now passes
the retry through the real intake handler with mocked storage. The separate
56-check keyboard/conversion smoke passed locally. Node 22 drift, release, and
all 194 root tests passed (zero skipped), including loopback preview parity,
duplicate acknowledgement after storage verification and minimal lock-screen
content. The browser regression is wired into the existing Chromium CI job;
that remote job has not been run for this local change. Handset receipt, payment
provider acceptance and Cameron's independent walkthrough remain unverified.

**Guided quote form (local, unpublished).** The 11-field quote form, which
opened on contact fields and silently defaulted to Executive Close Protection
(Level IV PPO, triaged as an emergency) and armed officers, is now three
steps: service cards with no default → where & when → contact details beside
a summary. Armed preference defaults to Command Recommendation. Division,
assessment and estimator hand-offs skip the answered step; Enter on an
incomplete step never submits; success offers "Start another request"; a
double-submit guard was added. Home-page dispatch bar gains "Get a quote".
The unsupported "attorney-client" assurance line was replaced with the two
facts the Privacy Policy states. Payload keys are unchanged. No-JS shows all
steps as a plain form. Evidence: 194 root tests, release gate, emergency
journey, 368 design-system checks (74 flow, incl. AA scan of the contact
step), 83 aerial-funnel checks, all local. An independent review found two
should-fix defects (focus dropped to <body> after submit; a Deploy click after
a sent request did nothing visible) plus nits; all fixed with regressions.
It also found the no-JS form sent name/phone/email as a GET query string; the
form is now method=post with a "call dispatch" note when script is off.
Decided 2026-11-29 (Sean delegated all three to the lead):
1. Close protection (Level IV PPO) triages as `priority`, not `emergency`
   (migration `20261129120000_close_protection_priority.sql`, shared rule in
   `src/data/intake.mjs`, mirrored in serve.py). Emergency Tactical Dispatch
   and threat notes are unchanged. Hosted DB keeps the old rule until the
   migration is applied; until then the DB answer (emergency) wins.
2. Privacy Policy names Telegram as a processor (reference + callback number
   only); effective date 2026-11-29; still `reviewed: false` for counsel.
3. Ship as a PR under STANDING_AUTH `pr-only`; do not merge. Merging deploys
   production, and production first needs migrations `20261007000000` (push
   channel) and `20261129120000` applied to hosted Supabase, which is SQL
   against production and stays with Sean.
   Committed locally as `bcaf1c5` on `feat/emergency-alerts-guided-quote`.
   Push refused (HTTP 403, "You must verify your email address") — Sean must
   verify the GitHub account email at github.com/settings/emails; then
   `git push -u origin feat/emergency-alerts-guided-quote` and open the PR.
   Local gates on that commit: 195 root tests, release gate, emergency
   journey, 368 design-system + 83 aerial checks, portal typecheck, 277 Vitest
   (152 browser-only skips) on a disposable Postgres 17 with all 17
   migrations, restore verifier. `app/tests/local-f1.test.ts` (partial, from a
   rate-limited worker) is deliberately uncommitted and unverified.

**2026-11-26: spec-driven pass started.** The ordered steps are in
[`specs/WORKSHEET.md`](../specs/WORKSHEET.md), run one per loop with
[`specs/PASS-PROMPT.md`](../specs/PASS-PROMPT.md) under `STANDING_AUTH: pr-only`.
- W0: the uncommitted 2026-11-23 aerial estate refinement (19 files, plus that day's tracker
  notes) is on branch `feat/aerial-estate-refinement` (`4cf24a9`, pushed, no PR). It awaits
  Sean's real-device review.
- W1: SPEC-017 merged (#15). Production served `/PROGRESS.md`, `/docs/RUNBOOK.md` and other
  internal files. The preview of the fix returns 404 for them and 200 for the public pages.
  Production now returns 404 for every internal path.
- W3: SPEC-004 merged (#17). Health checks are in, with the dead-man's switch at 26 h / 50 h for the daily cron.
- Next up is W4 (the claims guardrail). It needs Sean's call: confirm the claims or remove the copy.
- W6: SPEC-019 built on `feat/owner-insights` (local commit only). Today shows median/slowest first
  response over 30 days of production leads against the promise, now stated once in
  `src/data/intake.mjs` (`responseWindows`); generated output unchanged.
- W7: SPEC-020 built on the same branch. `/portal/jobs/[id]` has a Margin block and `/portal/jobs` a
  desktop Margin column. Billed is per shift: the issued invoice line where one exists, otherwise
  `linesFromShifts`. A missing pay rate shows "Pay rate not set", never $0. Open: no portal form
  writes `pay_rate_cents` yet (SPEC-020 open decision 3).

- W4 (claims guardrail) waits on Sean's call: confirm the claims or remove the copy.
- 2026-11-27: `feat/hero-quick-request` (hero starts the request; 170/170 site tests) and
  W5 `feat/spec-013-telegram` (owner pages over Telegram) are both committed locally.
  **Neither is pushed:** GitHub refuses push and PR creation until the account has a
  verified email address. W5 still needs the migration applied before the portal deploy,
  then the bot and two variables (RUNBOOK §3t).

**2026-11-23 — Aerial estate visual-refinement handoff.**
The fictional property now has a more complete, terrain-aware Hill Country setting: an arrival drive,
pool court, sheltered entry, fencing, denser groves, native planting and materially richer surfaces.
All existing scene, funnel and generated-output checks pass locally. This is browser-native WebGL work,
not a claim of Unreal Engine rendering or real-device GPU performance; owner review on real hardware
remains the acceptance step.

**2026-10-20 — Public design and aerial protection release handoff.**
Sean authorized committing and pushing the reviewed changes to GitHub `main` on 2026-10-20.
Source/generated output, release readiness and 146 static/API/geometry tests pass. Exact publication,
CI and auto-deployment evidence belongs to the GitHub commit checks and Vercel deployment records.
The separate launch and operations tracks retain their previous state below.

**2026-10-07 — two tracks, deliberately separate.**

*Launch* (GO_LIVE): blocked on attorney review and DNS → Resend. Not engineering.
SPEC-008 landed via PR #11 (a11y gate armed, gate E4 closed). SPEC-004 sits in draft
PR #12 with CI green and is the last launch spec that matters.

*Operations* (new): [`docs/OPERATIONS-PLAN.md`](../docs/OPERATIONS-PLAN.md) — can Cameron
run a guard company on the portal once it is live? Today he cannot add a guard to it.
SPEC-014 (roster/assignment/coverage) and SPEC-015 (licence expiry) are written and Ready.

*Parked:* SPEC-013, free owner alerts over Telegram. Branch
`feat/telegram-owner-alerts` holds a WIP commit that does not typecheck, by design —
`main` is clean. See the spec's *Where it stopped*.

## Current Goal

Refine the Aerial page's fictional estate scene into a more cinematic, credible Hill Country
environment while preserving the existing pilot-operated drone inquiry funnel, Day/Night system and
accessibility contracts. The visual unit is verified locally; real-hardware owner sign-off remains.

### Previous aerial / operations handoff

**2026-10-19 aerial is public:** live page at `/aerial` (generated `aerial.html`),
linked from the nav island and drawer, in `sitemap.xml`, canonical and crawlable.
Evidence in [`docs/AERIAL-PREVIEW.md`](../docs/AERIAL-PREVIEW.md). The rotor rig
was wired (it had been dead code throwing `batchStatic is not defined`, so every
load fell back to the error poster). `vercel.json` is byte-identical — no CSP
change. Aircraft rights remain unresolved and Sean accepted that risk on
2026-10-19; see `assets/aerial/PROVENANCE.md`. Previous portal context remains below.

Previous operations priorities (before this aerial session): Sean's call between
reviewing/merging PR #12 (SPEC-004, launch), resuming SPEC-013 (removes 10DLC from the
critical path), or starting SPEC-014 (the operations core). Before any of them,
GO_LIVE **F1** — Cameron pushing one fake client through quote → proposal → job →
invoice → paid — is the highest-value item, and it is not an engineering task.

## Completed

- Aerial estate visual refinement (2026-11-23): replaced the sparse property setting with an original,
  terrain-aware Hill Country scene: a curved arrival drive, sheltered entry, water/pool court, pergola,
  perimeter rails, terraced exterior, 78-tree estate groves, native yucca, rocks and grass. Surface,
  sky, fog and lighting work together for a more cinematic day/night read; the broader 46-degree camera
  lens keeps the property and setting in frame. No runtime dependencies or external visual assets were
  added. Full static suite (148 tests), generated-output check, 53 scene-browser checks and 80 funnel/
  accessibility checks pass locally. The browser scene measured 28 draw calls, 261,811 triangles and
  7,867,553 deferred-asset bytes; real-device FPS remains unmeasured.

- Publication preflight (2026-10-20): `node build.mjs --verify-release` and all 146 site/API/geometry
  tests pass. Portal `pnpm typecheck`, `pnpm test` (204 pass; 189 database/browser tests skipped
  without their test services) and `pnpm build` pass. Staged scope covers the approved design,
  aerial refinements/funnel, tests and documentation; GitHub CI supplies the independent DB/a11y
  gates. Existing local perimeter prototype commit is included in the requested `main` push.

- Aerial sales funnel (2026-10-20): researched four official competitor pages and wrote original
  copy around Sean's confirmed pilot-operated patrols. All four chapters and the header share
  “Request drone protection”; the existing form receives closed aerial intent, adapted copy and
  a required explicit division choice. Drone context survives edited notes and reaches the
  existing intake payload. Confirmation distinguishes an inquiry from a booked flight.
- Fixed a conversion-path defect: network/invalid-response failures no longer report quote success
  merely because a local backup exists. Visitor values remain for retry. Build/drift and all 146
  tests pass; 80 aerial funnel browser checks pass, including two clean Day/Night AA scans.
  The existing public keyboard/conversion smoke suite also passes all 56 checks. No real intake
  was sent. Continue anchors clear the fixed header, and form reset retains the consultation preference.
- Research and claim boundaries are recorded in `docs/fused-aerial-competitive-brief-2026-10-20.html`,
  `context/business.md`, `context/data-model.md`, `context/ui-standards.md` and architecture/workflows.
  Desktop/mobile screenshots were visually reviewed. This implementation evidence predates the
  later authorized GitHub publication; current release state is recorded by exact commit checks.
- Full scene regression: all 53 checks pass after correcting an event-order race in the test's
  native scroll round-trip check. The assertion now awaits the actual scroll event before checking
  camera convergence, retaining the same distance thresholds. A focused reproduction also returns
  to the exact initial position. No runtime camera change was needed. Current scene report is
  `output/playwright/aerial-funnel-scene/verification.json`; draw calls/triangles/assets are unchanged.

- Intro typography follow-up: both `.forge-line` statements now use self-hosted Cinzel 600,
  matching the Fused wordmark, at 30–64px with balanced wrapping and light positive tracking.
  Visually inspected at 375/1440px; computed font loading, sizing and no overflow verified at
  320/375/768/1440px. Build/drift and all 142 tests pass. The explicit exception to Outfit headings
  is recorded in `context/ui-standards.md`. No animation or interaction logic changed.

- Aerial follow-up, 2026-10-20: resolved overlapping pavilion/wing facades and near-coplanar terrace
  line geometry. Added true glazed openings/interiors, layered roof/coping, limestone/timber/paver
  finishes, rolling ground, 55 fuller trees, planted borders, rocks and grass. Filtered shader joints,
  mipmapped alpha-to-coverage leaf edges and higher phone DPR reduce shimmer/pixelation. Day/Night
  replaces Sensor/Pause/Inspect, including the obsolete overlay/orbit code. Loading/error themes
  retain the choice without rendering incomplete scenes; Retry applies it to the recovered scene.
- Earlier environment validation: build/drift pass; 142 static/API/geometry tests pass; all 53 browser
  checks pass; four Day/Night × motion-mode WCAG AA scans have zero violations. Keyboard/touch,
  native forward/reverse scroll, 320–1440px controls, phone DPR 1.75/shadows 2048, reduced-motion
  stationary pixels, load/context failure and Retry, optional HDR failure, shader console and asset
  completeness are verified. Main pass max: 25 draw calls / 248,219 triangles; deferred asset bytes
  remain 7,867,553. Real-device GPU/FPS remains unmeasured. Latest visual captures and report are in
  `output/playwright/aerial-refinement/`; no commit/push/deploy was performed.

- 2026-10-20: all seven public pages share aerial-derived Outfit headings, tight tracking, restrained
  flat gold, outlined controls and quieter panels. Main/careers headings use sentence case; Cinzel
  stays on wordmarks. Reading sections have opaque backing, preserving the emblem intro while
  keeping it out of subsequent copy. Input text is 16px and reduced-motion entrance delays are zero.
- Verified: build and drift check; 142 static/API/geometry tests; 350 browser checks spanning 320,
  375, 768, 1024 and 1440px in both motion modes; 14 WCAG AA scans with zero violations. Browser
  flows cover menu focus/escape, all seven division prefills, protocol keyboard navigation,
  assessment note preservation, all estimator tiers and sliders, quote failure/retry, recruiting
  filters/requirements/eligibility/application, invoice empty/saved states and no-JavaScript headings.
  Both intake deliveries were intercepted fixtures; no real leads were sent.
- Earlier public design-unification snapshot: aerial navigation/integration passes, including the real model and four rotors. All 35 aerial
  computed-style reference measurements match the deployed page. Public HTML IDs, links, field names,
  ARIA and data bindings match the pre-change snapshot. Screenshot review covers home, services,
  estimator, quote, careers, legal and export pages; captures remain local in `output/playwright/`.
- `context/ui-standards.md` records the approved system, `context/architecture.md` reflects the
  marketing style, and `docs/A11Y-AUDIT.md` records the latest checks and their limits. The old
  two-register prototype is explicitly historical.

- Mobile-first `app.css` (600px / 1024px), a new frame (top bar, bottom tab bar, More sheet; sidebar from 1024px), `DataTable` (cards on a phone, a table above), a pinned primary action per screen, 44px targets, 16px inputs, status tokens. Every portal, client, pay, review and officer screen converted.
- Ready for Cameron: getting-started checklist on Today, plain-English Settings with a collapsed Technical detail, forced own-password on first sign-in (enforced in the proxy; the portal shows no navigation until it is set), first-time two-factor explanation.
- Verified by a seeded local stack and `pnpm screens` against the production build. Before → after: screens scrolling sideways 27/36 → 0/37 at 320px, 26/36 → 0/37 at 375px, 9/36 → 0/37 at 768px, 5/36 → 0/37 at 1280px; sub-44px tap targets at 375px 734 → 3 (all the pay link printed inside the invoice paper). The only remaining axe rule is `color-contrast` (the pending `--text-tertiary` decision).
- Independent review: one major finding (the password change could be skipped by client-side navigation) and six minors, all fixed test-first.
- Pre-existing bugs fixed on the way: recurring shifts generated in UTC (wrong weekday; last evening dropped; INTERVAL by 7-day blocks; the autumn repeated hour), activity links 404ing for child records, saving a site erasing address line 2, checkout ignoring its return path, Today counting jobs from their first shift, calendar Previous/Next skipping months, calendar grid ARIA, the local banner reading "project 127".
- `pnpm typecheck`, `pnpm test` (194 passed) and `pnpm build` pass.
- Follow-up (branch `fix/site-client-contrast`): quote and job sites must belong to the chosen client — the pickers follow the client and every save checks the pair; `--text-tertiary` is `#8f8a86` (approved by Sean).

## In Progress

- Aerial: shipped as a public page. Remaining before it is genuinely finished —
  Sean's aesthetic sign-off on real hardware (rotor blur opacity especially),
  real-device GPU/FPS measurement, a mobile low-detail tier for the ~7.9MB /
  262k-triangle rendered scene, and a rights-cleared replacement aircraft.

## Next Up

- Sean authorized GitHub `main` publication on 2026-10-20; verify exact remote SHA, CI and the
  automatic Vercel deployment. Real phone/GPU checks and existing aerial rights/coverage questions
  remain separate follow-ups.

- Pilot-operated patrols confirmed 2026-10-20. Certification details, specific flight territories
  and night/thermal availability still need operational confirmation before advertising them.
- Sean: view `/aerial` on a phone and direct the next visual pass.

Cameron's first sign-in on the real portal proves criterion 8: create his owner account from Settings, and he enrols an authenticator and sets his own password. Before that, confirm the hosted `secure_password_change` setting, (Licence `B32355001` confirmed 2026-11-23; no street address, by Sean's decision.)

## Open Questions

- Aerial: specific pilot credentials, flight territories and night/thermal availability remain
  unconfirmed. These do not block the scoped inquiry funnel and must not become marketing claims.

- Confirm the hosted Supabase `secure_password_change` setting before Cameron's account is created.

## Architecture Decisions

- 2026-11-23 aerial estate visual: extend the original procedural WebGL environment rather than adding
  licensed imagery, runtime asset downloads or a renderer dependency. Terrain-aware drive geometry,
  physical water, denser instanced planting and a 46-degree composition lens improve contextual realism
  while retaining the established 350k-triangle browser verification ceiling and Day/Night behavior.

- 2026-10-20 aerial conversion: use the existing quote endpoint and seven division contracts.
  A closed `service=aerial` value adapts form copy; source-controlled notes annotation preserves
  aerial intent without a new schema or speculative service division. No flight reservation is
  created. Explicit backend success is required to show successful quote delivery.

- 2026-10-20 aerial: Day is the default; explicit Day/Night selection survives scroll and Retry.
  Sensor overlay and inspection controls/interaction are removed at Sean's request. Native scroll
  still drives the camera. Lighting changes sky, fog, directional/ambient lights and real property
  fixtures. Static shadow maps update on mode changes, not every rotor frame. Phone DPR cap rises
  from 1 to 1.75; shadow maps are 2048 on phones/coarse pointers and 4096 on desktop. Materials,
  geometry and planting remain original procedural code with no new runtime dependencies/assets.

- 2026-10-20: Sean's request supersedes the earlier two-register public design. Outfit 400 and the
  aerial display tokens govern content; Cinzel is reserved for wordmarks. Existing components own
  their styling; no theme override bundle or frontend dependencies. Shared tokens are additive so
  the separate portal's existing palette/layout are preserved. Public page IDs, field names,
  links, ARIA and `data-*` bindings remain byte-identical to the pre-change contract snapshot.

- A rule that must hold on every request (first-sign-in) lives in the proxy, not a layout: Next does not re-render shared layouts on client-side navigation.
- Layout work is verified by the capture suite, not by eye: `app/scripts/README-demo.md`.
- A Git deploy never migrates the hosted database (`docs/RUNBOOK.md` §1). SPEC-012 adds no migration.

## Session Notes

- 2026-11-23 aerial visual unit: `node --test 'tests/*.test.mjs'` (148 pass) and `node build.mjs --check`
  pass. `PLAYWRIGHT_MODULE="$PWD/app/node_modules/playwright/index.mjs" node scripts/verify-aerial.mjs`
  passes all 53 checks. Its `ready()` helper must call `page.waitForFunction` with `null` before its
  options object; otherwise Playwright silently applies the 30-second default instead of the intended
  60-second recovery budget. `verify-aerial-funnel.mjs` passes all 80 checks with mocked intake only.
  No live lead, deployment, commit or publication occurred.

- Funnel: `node scripts/verify-aerial-funnel.mjs`; ignored captures/report in
  `output/playwright/aerial-funnel/`. Uses existing portal Playwright/axe modules. 80 checks pass;
  503/offline/invalid-response/success are mocked. Standard conversion regression:
  `SITE_FLOWS_ONLY=1 PLAYWRIGHT_MODULE="$PWD/app/node_modules/playwright/index.mjs" node scripts/verify-design-system.mjs`
  (56 pass). This is not live delivery or operational flight acceptance.

- Aerial verification: `PLAYWRIGHT_MODULE="$PWD/app/node_modules/playwright/index.mjs" node scripts/verify-aerial.mjs`
  against `python3 serve.py`; uses `/aerial.html?verify=1` because the local clean-URL translator does
  not map query strings. `verification.json` records 53 passing checks; no native-phone FPS claim.
- Public-site verification: `node build.mjs --check`, `node --test 'tests/*.test.mjs'`, then
  `PLAYWRIGHT_MODULE="$PWD/app/node_modules/playwright/index.mjs" AXE_MODULE="$PWD/app/node_modules/@axe-core/playwright/dist/index.mjs" node scripts/verify-design-system.mjs`
  against `python3 serve.py`. Uses existing portal test tooling without adding root dependencies.
  The `SITE_FLOWS_ONLY=1` option runs the conversion/keyboard smoke checks alone. Do not treat mocked
  deliveries as live ingestion evidence or automated AA scans as native screen-reader acceptance.

- Local stack: `supabase start -x vector` (546xx ports), `pnpm demo:seed`, then `pnpm dev --port 3100` or `pnpm build && PORT=3100 pnpm start`, then `pnpm screens`. Re-seed to clear the login gate between runs.

## Aerial implementation handoff — 2026-10-14

- Built deterministic opt-in page/CSS; production build drift check passes unchanged.
- Tests first: initial missing-module RED, then shader and lifecycle regressions fixed; current full static/API/geometry suite 134 passed.
- Aircraft normalized to a 1.8-unit span in the same physical scene, with close-up hero cameras and aircraft-centred inspection. No identified rotor rig; only subtle whole-aircraft hover is animated.
- QA exists only with `?verify=1`: `window.__aerial.ready` boolean; synchronous `setProgress(u)`, immediate `setSensor(boolean)`, `render()`, `stats()` (calls, triangles, camera position/target/direction, modelLoaded, original bounds/scale), and `context` WebGL context. PreserveDrawingBuffer only in this mode.
- Controller browser run passed 35 checks with zero normal-load shader/page/CSP errors and a measured maximum of 13 main-pass draw calls. This is functional evidence, not photorealism or native-device FPS acceptance; see docs/AERIAL-PREVIEW.md.
- Existing unrelated files, controller-owned assets/vendor directory, production homepage/API/security policy remain untouched. Asset rights stay local-evaluation-only.
