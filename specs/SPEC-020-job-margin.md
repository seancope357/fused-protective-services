# SPEC-020 — Job margin: billed minus labour, per job
**Gate:** — (post-launch operations; [`docs/OPERATIONS-PLAN.md`](../docs/OPERATIONS-PLAN.md) item 4, [`WORKSHEET.md`](WORKSHEET.md) W7) · **Surface:** portal
**Size:** S · **Depends on:** — · **Human blocker:** pay rates must exist on shifts before margin is known (see Open decisions 3)

## Why

`shifts.bill_rate_cents` and `shifts.pay_rate_cents` both exist
(`20260910000004_jobs_and_shifts.sql`), but nothing in `app/src/` subtracts one from the
other. The job page shows an *estimate* of what the job bills, and Today shows money
*collected*; in a staffing business the spread between bill and pay is the business, and
the portal currently reports revenue as though it were profit.

`pay_rate_cents` is nullable ("Phase 2 payroll; nullable now") and no portal form writes it
today — only the demo seed does. So the most common real state is "pay rate unknown", and
the one thing this feature must never do is show that as a $0 labour cost and a 100%
margin.

## Scope

**In**
- A pure function, `app/src/lib/domain/margin.ts`, returning billed, labour and margin for
  one job, with the basis of each figure stated.
- One loader (`app/src/lib/domain/margin-data.ts`, server-only) that fetches shifts with
  their assignments and the job's invoices for one or many jobs.
- A **Margin** block on `/portal/jobs/[id]` in its own component
  (`app/src/components/job-margin.tsx`).
- A **Margin** column on `/portal/jobs`, desktop-only (`hide: 'tablet'`) so phone cards and
  tablet rows are unchanged.

**Out — binding**
- A pay-rate field on the shift or job forms. Those files are being edited by SPEC-014 work
  in parallel; adding the input is a follow-up (Open decisions 3).
- Payroll, timesheets, worked hours from clock-in/out (OPERATIONS-PLAN item 3). Hours are
  scheduled hours, the same hours the invoice maths uses.
- A monthly margin figure on Today. OPERATIONS-PLAN item 4 mentions it; it needs a decision
  on which month a multi-month job's margin belongs to. Not this spec.
- Any migration. Every input already exists.
- Payroll taxes, insurance, overhead. Labour is pay rate × hours × officers, labelled as such.

## Design

- **Reuse the invoice maths, do not restate it.** Billed-from-shifts is exactly
  `linesFromShifts()` (`domain/invoicing.ts`) — the function that generates the invoice —
  so the estimate here and the invoice Cameron would generate cannot disagree. Labour uses
  the same `lineCents()` (`money.ts`) and the same per-line hours that function computes.
- **Billed: the invoice where one exists, the shift estimate where not — per shift.** A line
  on an issued (not draft, not void) standard or balance invoice that carries a `shift_id`
  is what that shift billed. A billable shift with no such line bills its estimate. Lines
  without a `shift_id` on those invoices (a manual extra or discount) are added as invoiced,
  except the "Less deposit invoiced" credit, which is not a price change but the deposit
  being netted off — the balance invoice re-bills the full job. Deposit invoices are
  therefore never counted; counting them as well would double the deposit. The basis is
  shown: "Invoiced", "Estimate from shifts" or "N of M shifts invoiced".
- **Pre-tax.** Billed is the subtotal side. Sales tax is collected for the state and is not
  margin.
- **Labour officers: assigned where assigned, required otherwise — per shift, labelled.** A
  shift with active assignments (status `assigned`, `confirmed` or `completed`; not
  `declined` or `no_show`) costs that many officers; a shift with none costs
  `officers_required`. The basis is shown: "assigned officers", "officers required" or
  "mixed".
- **A missing pay rate is unknown, never zero.** If any billable shift has a null
  `pay_rate_cents`, labour and margin are `null` and render "Pay rate not set" (with how
  many shifts lack one). A partial margin would overstate profit, so none is shown.
- **Cancelled shifts** bill nothing and cost nothing (as in `linesFromShifts`).
- **Server-authoritative, integer cents.** Computed in server components from the database
  rows; nothing is posted back from the browser.

## Acceptance

1. `/portal/jobs/[id]` shows a Margin block with billed, labour and margin, each in
   dollars from integer cents, with the basis of billed and of labour stated.
2. Margin percentage is shown when billed is above zero.
3. When any billable shift lacks a pay rate, labour and margin read "Pay rate not set" —
   never $0 — and the block says how many shifts lack one.
4. Where an issued final invoice covers a shift, billed uses the invoiced line; otherwise the
   shift estimate from `linesFromShifts`; the deposit credit line and deposit invoices are
   not double-counted; draft and void invoices are ignored.
5. Labour uses assigned officers on shifts that have active assignments, officers required
   on shifts that do not, and says which.
6. `/portal/jobs` shows a Margin column from 1024px, with the same "Pay rate not set" rule,
   and phone cards are unchanged.
7. A job with no billable shifts and no invoices says so instead of showing $0.
8. No migration, no dependency; the job pages change by an import and an element.

## Test plan

- `app/tests/margin.test.ts` (vitest, no DB): no shifts; single shift with pay rate; many
  shifts; missing pay rate on one of several (unknown, not $0); estimate equals
  `linesFromShifts`; invoiced line overrides estimate; mixed invoiced/estimate; deposit
  credit and deposit invoice excluded; draft/void ignored; manual extra line added;
  assigned vs required officers incl. declined/no-show; cancelled shift excluded; negative
  margin.
- Playwright capture of `/portal/jobs/[id]` at 375 and 1280 px, no horizontal scroll.

## Files

- `app/src/lib/domain/margin.ts` — new, pure
- `app/src/lib/domain/margin-data.ts` — new, the loader
- `app/src/lib/domain/invoicing.ts` — export the deposit-credit description constant
- `app/src/components/job-margin.tsx` — new
- `app/src/app/portal/jobs/[id]/page.tsx`, `app/src/app/portal/jobs/page.tsx` — mount
- `app/src/styles/app.css` — the "Owner insights" section
- `app/tests/margin.test.ts` — new

## Open decisions

1. **Invoiced or scheduled as the billed basis?** Recommendation (built): invoiced where an
   issued invoice exists, per shift, because that is the number the client was actually
   asked to pay; the estimate otherwise, from the same function that would generate the
   invoice.
2. **Should a draft invoice count?** Recommendation (built): no. A draft can still be edited
   and has not been sent; until it is, the estimate is the honest figure.
3. **Where does the pay rate get entered?** No form writes `pay_rate_cents` today.
   Recommendation: a "Pay $/hr" input beside "Rate $/hr" in the add-shift form, defaulting
   from the previous shift, once the SPEC-014 work on that page lands. Until then margin
   reads "Pay rate not set" on every real job, which is true.
4. **Monthly margin on Today.** Deferred (see Out); needs a month-attribution decision.
