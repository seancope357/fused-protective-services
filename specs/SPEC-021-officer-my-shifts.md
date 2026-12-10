# SPEC-021 — Officer home: "My shifts"
**Gate:** — (post-launch operations; [`docs/OPERATIONS-PLAN.md`](../docs/OPERATIONS-PLAN.md), the read-only half of item 3) · **Surface:** portal
**Size:** S · **Depends on:** 014 · **Human blocker:** — (site-address visibility is an open decision for Sean/Cameron, below)

## Why

SPEC-014 lets Cameron put a guard on a shift. The guard still cannot see it.

Checked 2026-11-26 against `app/src/`:

- `app/src/app/officer/page.tsx` is a 23-line stub: "Assigned shifts, clock-in and
  checkpoint scans arrive in the next release." An officer who signs in learns nothing
  about where they are working tonight.
- The data an officer needs is already readable **by the officer's own session**:
  `assignments_officer_read`, `shifts_officer_read`, `jobs_officer_read` and
  `officers_self_read` in `20260910000004_jobs_and_shifts.sql` scope every row to
  `current_officer_id()`. Nothing reads through them yet.
- `sites` and `clients` have **no officer policy** (`20260910000002_clients_and_sites.sql`
  grants staff and the owning client only). An officer can read their job's `title`,
  `post_orders`, `arrival_window` and on-site contact, but **not the site address**.
  Proved in `app/tests/db/roster.test.ts` ("an officer cannot read sites or clients").

## Scope

**In**
- Replace the `/officer` stub with a phone-first, read-only home for an officer:
  1. **Next shift**, prominent: job name, start–end in America/Chicago (overnight shifts
     marked), "on shift now / starts in …", arrival instructions, post orders, shift notes,
     the on-site contact with a `tel:` link, and the site address with a maps link
     **when RLS lets the officer read it** (today it does not — see Open decision 1).
  2. **Upcoming** assigned shifts for the next 14 days.
  3. **Recent** past shifts (last 60 days, newest first, at most 10).
  4. A clear empty state — "No shifts assigned yet; dispatch will contact you" — with the
     dispatch number as a `tel:` link from `@/lib/shared` `site.phone`.
  5. Sign out, and a dispatch call action always under the thumb.
- Reads go through the officer's **own session client** (`createSupabaseServerClient`), so
  RLS scopes every row. The service-role client is never used for an officer read.
- Cancelled shifts, cancelled jobs and declined assignments are shown with their state
  but are never the "next shift".

**Out — binding**
- Clock-in / clock-out, geo, checkpoint scans (OPERATIONS-PLAN item 3, deferred). The
  `assignments_officer_clock` policy stays unused.
- Accepting / declining shifts, availability, shift swaps.
- Any migration or RLS change (see Open decision 1).
- Officer account provisioning (SPEC-014 open decision 3 stands: no account is created
  by the roster). The demo officer is seeded.
- Pay rates, client names, billing — an officer never sees money.

## Design

- **Pure split, thin page.** `src/lib/domain/officer-shifts.ts` takes the officer's
  assignment rows and `now` and returns `{ next, upcoming, past }`, plus the display
  helpers (`shiftWhen`, `startsIn`, `siteAddress`, `mapsHref`, `telHref`). No clock, no
  database: unit-tested in `app/tests/officer-shifts.test.ts`.
- **One query.** `shift_assignments` → `shifts!inner` → `jobs` → `sites`, bounded to
  shifts ending after now − 60 days and starting before now + 14 days. The `sites` embed
  is requested deliberately: under today's RLS it comes back `null` and the page says so
  honestly ("Address not shown here yet — dispatch sends it with your brief"); if a later
  migration grants officers their sites, the address and maps link appear with no code
  change.
- **No Shell.** The officer area has one screen; a one-tab tab bar is noise. The page
  renders its own top bar (brand + Sign out) and `<main>`, and a dispatch call bar pinned
  above the bottom edge below 1024px (SPEC-012's pinned primary action, 44px).
- **Times** use `TZ` from `@/lib/format` (America/Chicago) — a guard in Austin reads Austin
  time regardless of the phone's setting.
- **Placeholder honesty.** `site.phone` carries a `placeholder` flag until the dispatch line
  is provisioned (OPEN_QUESTIONS); the page shows `PlaceholderFlag` beside it, as other
  portal screens do.

## Acceptance

1. Signed in as an officer, `/officer` shows the next assigned (non-cancelled) shift first:
   job title, start–end in America/Chicago, and the post orders / arrival / shift notes
   the officer's RLS allows.
2. Below it, every other assigned shift starting within 14 days, in start order; then
   recent past shifts, newest first.
3. An officer with no assignments (or whose account is not linked to a roster entry) sees
   "No shifts assigned yet; dispatch will contact you" with a `tel:` dispatch link.
4. The page reads only through the officer's session; an officer sees only their own
   shifts (proved by RLS in `app/tests/db/rls.test.ts` and `roster.test.ts`; the page
   uses no service-role client).
5. The site address and maps link render when readable, and when not readable the page
   says so in plain words instead of showing a blank.
6. Read-only: no clock-in, checkpoint or accept/decline control exists on the page.
7. Phone-first: no horizontal scroll at 375px, interactive targets ≥ 44px, no new axe
   violations; Sign out is reachable.
8. Non-officer roles are redirected to their own home; signed-out visitors to `/login`.

## Test plan

- `app/tests/officer-shifts.test.ts` (vitest, pure): next/upcoming/past split at fixed
  `now`; in-progress shift is "next"; cancelled shift / cancelled job / declined
  assignment never "next"; 14-day window; past ordering and cap; overnight formatting in
  America/Chicago across a DST-free and a DST-boundary date; `startsIn` wording; address
  joining and maps URL encoding; `tel:` sanitising.
- `app/tests/db/roster.test.ts`: officer reads own officer row, assignments, shifts, job;
  cannot read sites or clients; cannot write assignments.
- Playwright capture of `/officer` at 375 and 1280 as the seeded officer, with and without
  assignments; horizontal-overflow and tap-target checks (`pnpm screens` covers
  `/officer`).

## Files

- `specs/SPEC-021-officer-my-shifts.md` — this spec
- `app/src/app/officer/page.tsx` — replaced
- `app/src/lib/domain/officer-shifts.ts` — new (pure)
- `app/tests/officer-shifts.test.ts` — new
- `app/src/styles/app.css` — the `Roster & officer (SPEC-014/021)` section
- `specs/README.md`, `context/progress-tracker.md` — status

## Open decisions

1. **Should an officer be able to read the site of a job they are assigned to?** A guard
   needs the address, access and parking notes, and today the brief is the only place
   they get it. Recommendation: **yes, in a follow-up migration** — a `sites_officer_read`
   policy through a `SECURITY DEFINER` helper `officer_on_site(site_id)` (mirroring
   `officer_on_job`, keeping the policy graph acyclic), granting `SELECT` on sites only for
   jobs the officer holds an assignment on. **Not done here**: widening RLS is a security
   decision, not a UI one, and this spec is read-only over what RLS already allows. The
   page is already written to show the address the moment that policy exists.
2. **How far back should history go?** Recommendation: 60 days / 10 rows. Timesheets are a
   separate, deferred feature (OPERATIONS-PLAN item 6); this is a memory aid, not a record.
3. **Should the officer see their own licence expiry?** Recommendation: not in this spec;
   SPEC-015 owns licence messaging and should decide what an officer is told.
