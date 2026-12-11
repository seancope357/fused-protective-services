# Owner controls, phase 2: plan

Status: planned, not built. Follows the dispatch number and Telegram work (PR #22).
Audience: Sean, before building. Cameron's answers are needed where marked.

Each control reuses the PR #22 pattern:
- An owner-only row, where the database enforces "owner + own MFA rule".
- The owner re-enters their password to save.
- An audit row for every change.
- The website rebuilds through the deploy hook when public text changes.

## 0. Found while planning: staff can edit owner settings (fix first)

**Status 2026-12-11: built and tested locally** (migration `20261211120000_settings_owner_writes.sql`); not yet applied to hosted Supabase.

`public.settings` has a single policy, `settings_staff_all`. Any staff login can write any key. That includes:

- `owner_email` and `owner_phone`, where urgent alerts go. A staff account could quietly redirect them.
- `default_tax_rate_pct`, `default_deposit_pct`, `default_net_term_id` and `proposal_terms`.

Fix:
- Split the policy. Staff keep read access.
- Writes to the owner and pricing keys require `current_role_name() = 'owner' AND is_staff()`.
- `heartbeat` stays writable by the service role only.
- The Settings form shows these fields read-only to staff.
- Add an audit trigger on `settings`.

Size: small, one migration and a form change. Do it before anything below.

## 1. Staff access removal

**Today:** "Deactivate officer" stops new assignments, but the officer can still sign in. Staff logins cannot be removed from the portal at all.

**Build:** a "People with access" card in Settings, for owners only. It lists every owner, staff and officer login. Remove access does the following, in one server action:
1. Sets the user's role to `client` with no `client_id`. RLS scopes clients by `current_client_id()`, so that role should see nothing. A DB test will prove it.
2. Bans the auth user (`ban_duration`) and signs out all their sessions using the service role.
3. Writes an audit row.

The action refuses to remove the owner's own login or the last owner.

**Undo:** "Restore access" lifts the ban and resets the role. Removed users stay in the list, so Cameron can see who used to have access.

**Officers:** deactivating an officer should also remove their login. The two actions become one, with a checkbox.

## 2. Pricing and quote defaults

**Today:**
- Bill rates per license level are hard-coded in `app/src/lib/shared.ts` (`armedLevels[].rateCents`).
- Tax, deposit, net terms and proposal terms live in `settings` (fixed by §0).
- The default exclusions text is hard-coded in `actions/quotes.ts`.

**Build:**
- New table `price_book`: one row per level (`level-2`, `level-3`, `level-4`, `mixed`), holding `bill_rate_cents` and a minimum number of hours.
- Owner-only writes; staff can read. Seed it from today's numbers.
- The quote and job forms read from `price_book`, falling back to the code values if the read fails.
- Move the exclusions text into `settings` as `default_exclusions`.

**Rule:** quotes and jobs already copy `bill_rate_cents` onto the row, so changing a price never changes a sent quote or an invoice. A test will pin this.

**Not public:** the website shows officer pay ranges (careers), not client prices, so nothing rebuilds.

## 3. Service on/off switch

**Purpose:** Cameron can pause new bookings, for example when fully booked, travelling or short on licensed officers, without calling Sean.

**Build:**
- New table `service_status`, one row: `accepting` boolean, a public `notice` of up to 280 characters, `updated_by` and `updated_at`.
- Read live by `api/intake.mjs`:
  - When paused, the form still accepts requests. A lead is never thrown away.
  - The client gets an honest reply: "We're not taking new bookings right now. For emergencies call …".
  - Non-urgent requests don't page anyone; they are logged for review.
  - Urgent requests still page as today.
- The website shows the notice as a banner, applied by the same build step as the dispatch number. Saving triggers the deploy hook.

**Check:** the unconfirmed dispatch-time and 24/7 figures were already removed (SPEC-018). The paused banner must not bring a similar promise back. Its copy goes through the claims gate (`src/data/claims.mjs`).

## 4. Dispatch hours and backup

**Needs Cameron:**
- Who is the backup?
- Are the hours really 24/7, or are there set hours?
- What should happen if he doesn't answer?

**Build (after answers):**
- New table `dispatch_coverage`, one row:
  - Weekly hours as JSON with a timezone (America/Chicago).
  - Backup name and backup phone, the phone checked with the same validator as the dispatch number.
  - An "I'm off duty until …" override.
- The backup connects their own Telegram with the same "Connect my phone" link, flagged `backup`.
- Routing for urgent alerts:
  - Inside hours, and Cameron not off duty: Cameron's phones.
  - Otherwise: Cameron and the backup.
  - Nobody is ever dropped while there is any doubt.
- Phase 2b, later: re-page the backup if nobody acknowledges. That needs an acknowledgement button in the Telegram message, so it is kept out of the first cut.

## Order

| # | Item | Why this order | Size |
|---|------|----------------|------|
| 0 | Lock owner settings | Security gap: alert routing editable by staff | S |
| 1 | Staff access removal | Security; the officer gap is real | M |
| 2 | Pricing defaults | Unblocks Cameron quoting without Sean | M |
| 3 | Service on/off | Reuses the dispatch-number pipeline | M |
| 4 | Hours + backup | Blocked on Cameron's answers | M–L |

Budget: $0. Everything runs on existing Supabase, Vercel Hobby and the free Telegram bot.
