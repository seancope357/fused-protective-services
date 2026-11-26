# SPEC-022 — Portal entry: sign-in, links, two-factor, recovery
**Gate:** — (portal quality; feeds GO_LIVE F1 "ready for Cameron") · **Surface:** portal (+ none on the static site)
**Size:** M · **Depends on:** 012 · **Human blocker:** hosted Supabase settings for recovery email (see *Hosted configuration*)

## Why

Every person who uses the portal passes through `/login`, and it was the least-finished screen
in the app. Verified on `0672a35` against the local stack:

1. **A signed-in user on `/login` loses their destination.** `lib/supabase/proxy.ts` sent any
   session on `/login` to `/`, dropping `?next=` (measured: an aal2 owner on
   `/login?next=/portal/jobs` landed on `/portal`). By reading the code, a session with no
   `profiles` row looped:
   `/login` → `/` (no profile → `/login`) → `/` …; and a signed-in client with no client link
   bounced between `/client` and `/login?unscoped=1` because the proxy redirected before the
   page could show the notice.
2. **The method switcher misused ARIA.** `role="tablist"`/`role="tab"` with no `tabpanel`, no
   `aria-controls` and no arrow keys; it always opened on *Client or officer*, so command staff
   switched it on every visit. No deep link.
3. **Magic-link feedback was thin.** "If that address has portal access…" without the address,
   no resend path and no cooldown; the lifetime was hard-coded copy, not tied to
   `supabase/config.toml` `otp_expiry`.
4. **No password recovery for command staff.** A staff member who forgot their password had to
   know that the email-link option also works for staff.
5. **Two-factor page:** no auto-submit, generic error, no route out for a lost phone; it
   rendered for users who did not need it (already at aal2, or no factor).
6. **Inline `style` attributes** on the login card (code-standards §DOM 1), no link back to the
   public site.
7. **`next` sanitising was duplicated four times** (`auth-actions`, `mfa-actions`,
   `/auth/confirm`, the two pages) with two different rules; `/\evil.example` and
   `/\t/evil.example` passed all of them (browsers treat `\` as `/` and strip tabs). `?msg=` from
   `setInitialPassword`'s "sign in again" path was never shown on `/login`, so that user saw no
   explanation. Sign-out left the session-lifetime marks, so a new sign-in could inherit an old
   session's 72-hour clock.

## Scope

**In**
- `/login` decides for a signed-in visitor: fully authenticated → safe `next` for their role or
  `homeFor(role)`; staff with a factor at aal1 → `/login/mfa`; no profile / unlinked client →
  form + notice + sign-out, never a loop. The proxy no longer redirects `/login`.
- Native radio-group segmented control (*Email link* — clients and officers; *Password + code* —
  command staff), `?as=staff|link` deep link, last choice remembered in `localStorage`
  (`fps-login-method`, the method only — never the email).
- Magic-link success: the address it was sent to, lifetime from one constant pinned to
  `config.toml`, spam hint, **Resend** with a visible countdown enforced by a server-side
  per-email cooldown. Enumeration-safe.
- Staff password recovery: `/login/forgot` → Supabase `resetPasswordForEmail` → `/auth/confirm`
  (`code` or `token_hash`, `type=recovery`) → `/login/mfa` (when a factor exists) →
  `/login/reset` → home. Rate limited by the existing login gate plus the cooldown.
- MFA page: auto-submit at six digits, recoverable error copy, *Lost your authenticator?* line
  from `@/lib/shared` site data, *signed in as*, "use a different account".
- One `safeNextPath()` for every redirect target, with tests. Coded notices
  (`?reason`, `?error`, `?notice`, `?unscoped`) from one table; free-text `?msg` is **not**
  rendered on public entry pages.
- Sign-out and every new sign-in clear the session-lifetime and MFA-cache cookies.
- Login card styles moved to `app.css` (one appended `Portal entry (SPEC-022)` section), brand +
  "Operations Portal", dispatch phone/email, link to the public site.

**Out (binding)**
- Any MFA bypass, recovery codes, SMS factors, or an owner-side "reset someone's authenticator"
  tool (the lost-phone line routes to a human).
- Changing how magic links are delivered (still Resend via `publicSender()`).
- Marketing-site nav changes: the footer already links *Client Portal* → `${portalUrl}/login`;
  the nav and drawer are governed by ui-standards' nav rules and are not touched here.
- `/officer`, portal pages other than `/portal/welcome` and `/portal/security`.
- New migrations or notification-log triggers.

## Design

**Destination rule** (`lib/security/entry.ts`, pure). `safeNextPath(v)` accepts only a string that
starts with `/`, is not `//` or `/\`, contains no backslash and no control or whitespace
character, and resolves to the same origin under `new URL(v, base)`; otherwise `null`.
`destinationFor(role, next)` returns `next` only when it lies in the role's own area (`/portal…`
for owner/staff, `/client…` for client, `/officer…` for officer) — so a client is never sent to a
staff URL just to be bounced — else `homeFor(role)`.

**Entry state** (`lib/auth.ts` `getEntryState()`): `anon` | `no_profile` | `unlinked` (client
without `client_id`) | `ready` with an MFA verdict from the existing `evaluateMfa`. Pages branch
on it; nothing new is trusted from the client.

**Method choice.** `<fieldset>` + two native `<input type="radio">` styled as a segmented control:
arrow keys, focus and the accessible name come from the platform. Server renders the `?as=` value;
without one, a client effect applies the remembered value.

**Lifetime and cooldown** live in `lib/security/policy.ts`: `EMAIL_LINK_LIFETIME_MINUTES = 60`
(test asserts it equals `otp_expiry / 60` parsed from `supabase/config.toml`) and
`EMAIL_LINK_COOLDOWN_SECONDS = 60` (Supabase's hosted default `max_frequency`). The cooldown is a
third `intake_gate` counter (`kind=link-cooldown|reset-cooldown`, limit 1 per 60 s) checked for
**every** syntactically valid address before any account lookup, so its refusal reveals nothing;
the gate's `retry_after` drives the button's countdown.

**Recovery.** Supabase's own flow, so no token handling is written here:
- `requestPasswordReset` (server action): validate → cooldown → `loginAllowed` (the sign-in
  limits) → look up the profile with the service role → **only owner/staff** get
  `resetPasswordForEmail(email, { redirectTo: ${appUrl()}/auth/confirm?type=recovery&next=/login/reset })`
  from the cookie-bound (PKCE) server client. Every outcome after validation and limits returns
  the same message, including a GoTrue failure (logged, not shown) — the message is conditional
  ("if that address belongs to command staff"), so it is not a claim of a send.
- `/auth/confirm` accepts `token_hash`+`type` (custom template, cross-device) or `code`
  (default template, PKCE: same browser). For `type=recovery` the target is forced to
  `/login/reset` whatever `next` says, and an httpOnly, `SameSite=Lax`, 15-minute
  `fps_recovery` cookie is set. A missing PKCE verifier gets its own notice ("open the link in
  the browser you asked from").
- **Two-factor first.** GoTrue refuses a password change from an aal1 session when a verified
  factor exists (`insufficient_aal`, probed on the local stack), and the recovery session is aal1
  with `amr=[otp]`. So `/login/reset` and its action send a staff user with a factor to
  `/login/mfa?next=/login/reset`; the new password is accepted only at aal2. A staff user with no
  factor yet sets the password at aal1 and is then sent by the proxy to enrol, exactly as a first
  sign-in is — no staff data is reachable at aal1 either way (proxy + RLS).
- `completePasswordReset`: requires session + staff + recovery cookie (+ aal2 if a factor) →
  `newPasswordProblem` (MIN_PASSWORD_LENGTH) → `updateUser` → clears `must_change_password` with
  the service role when set (as `changeOwnPassword` does) → `signOut({ scope: 'others' })` so a
  stolen session dies with the old password → refresh → `/portal` with a status line.
  Audit/notify: consistent with `actions/settings.ts`, which records no audit row and sends no
  notice for a password change; Supabase's *password changed* notification is the recommended
  notice (hosted setting below).

**Why the cookie and not `amr`:** a recovery session's `amr` is `otp`, identical to a magic-link
session, so it cannot tell them apart. The cookie is UX gating only — an aal2 staff session can
already change its password at `/portal/settings` without the old one.

**MFA form.** Client component: strips spaces, `requestSubmit()` once at six digits, never
re-submits the same rejected code, clears and refocuses on error; the button stays.

## Acceptance

1. Signed-in owner (aal2) opening `/login` or `/login?next=/portal/jobs` lands on `/portal` /
   `/portal/jobs`; a client with `?next=/portal` lands on `/client`.
2. Staff signed in at aal1 with a factor opening `/login` lands on `/login/mfa?next=…`.
3. A session with no profile, or an unlinked client, sees the form with a notice and a sign-out
   button; no redirect loop.
4. The method control is a native radio group with a legend; `?as=staff` opens the staff form;
   the last choice is restored from `localStorage` when `?as` is absent; the email is never stored.
5. A magic-link request shows the address, the lifetime (from the pinned constant), a spam hint
   and a Resend button with a countdown; a second request within the cooldown is refused by the
   server with the remaining seconds, for known and unknown addresses alike.
6. Unknown and known addresses get byte-identical success responses for both the magic link and
   the reset request.
7. *Forgot password?* (staff panel) → `/login/forgot` → email arrives (local Mailpit) → link →
   `/login/mfa` → `/login/reset` → new password (≥ MIN_PASSWORD_LENGTH) → `/portal`. Visiting
   `/login/reset` at aal1 with a factor always goes to `/login/mfa` first.
8. `/auth/confirm?type=recovery&next=//evil.example` lands on `/login/reset`; every redirect
   target in the entry flow passes `safeNextPath`.
9. MFA: six digits auto-submit; a wrong code shows recovery copy and clears the field; the page
   shows the lost-authenticator contact from site data; a session already at aal2 is sent on.
10. No `style=` attributes in `app/login/**`; the card names the brand and *Operations Portal*,
    shows dispatch phone/email and links to `site.url`.
11. `/auth/signout` clears `fps_session_start`, `fps_last_seen`, `fps_mfa_ok`, `fps_recovery`.

## Test plan

- `tests/entry.test.ts` (vitest, pure): `safeNextPath` table incl. `//`, `/\`, `/\t/`, `%5C`
  forms, absolute URLs; `destinationFor` per role; notice table; method parsing; lifetime equals
  `config.toml` `otp_expiry`.
- `tests/auth-confirm.test.ts`: the route with the Supabase client mocked — recovery forces
  `/login/reset` and sets the cookie; open-redirect `next` refused; `code` path; missing
  verifier notice; failures → `/login?error=expired_link`.
- `tests/entry-flow.test.ts` (Playwright, skipped unless `ENTRY_PORTAL_URL`): acceptance 1, 2,
  4, 5, 7, 9 on the local stack with a throwaway staff user (created and deleted by the test),
  screenshots at 375 and 1280 px.
- Existing `security.test.ts`, `password-policy.test.ts` stay green.

## Files

`app/src/lib/security/{entry.ts,policy.ts,login-gate.ts,recovery-actions.ts,reset-gate.ts,mfa-actions.ts}`,
`app/src/lib/{auth.ts,auth-actions.ts}`, `app/src/lib/actions/settings.ts` (shared error copy,
coded notice), `app/src/lib/supabase/proxy.ts`, `app/src/app/login/{page,forms,entry-card,email-link-form}.tsx`,
`app/src/app/login/mfa/*`, `app/src/app/login/forgot/*`, `app/src/app/login/reset/*`,
`app/src/app/auth/{confirm,signout}/route.ts`, `app/src/styles/app.css` (appended section),
`app/tests/{entry,auth-confirm,entry-flow}.test.ts`, `app/tests/responsive.test.ts` (sign-in helper uses the radio and `?as=staff`), `docs/RUNBOOK.md`, `specs/README.md`,
`context/progress-tracker.md`.

## Hosted configuration (Sean; not done by this spec)

Supabase dashboard, project `zphyvnouierjwjqjvahs`:
1. **Auth → URL Configuration → Redirect URLs:** add
   `https://app.fusedprotectiveservices.com/auth/confirm**` and, until the domain is live,
   `https://fused-portal.vercel.app/auth/confirm**`. Without it Supabase drops `redirectTo` and
   sends the reset link to the Site URL, which has no recovery handling.
2. **Auth → SMTP Settings:** custom SMTP (Resend: `smtp.resend.com`, port 465, user `resend`,
   password = a Resend API key, sender = the verified `DISPATCH_ALERT_FROM` address). Supabase's
   built-in sender only delivers to project team members, a few per hour.
3. **Auth → Email Templates → Reset Password (recommended):** link
   `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/login/reset`
   so the link works on any device. Without it the default template still works, in the same
   browser only.
4. **Auth → Providers → Email:** confirm *Email OTP Expiration* is 3600 s (the portal says
   "60 minutes") and leave *Minimum interval per user* at 60 s (the portal's cooldown).
5. **Auth → Notifications (recommended):** enable *Password changed*.

## Open decisions

- **Recovery mail goes through Supabase's mailer, magic links through Resend directly.**
  Recommendation: accept for now (Supabase's flow was the requirement and keeps token handling
  out of this code); revisit if branding of the reset email matters — the template in step 3 can
  carry the same styling.
- **A GoTrue send failure on reset returns the generic message.** Recommendation: keep; staff
  enumeration matters more than one silent failure, and the failure is logged.
- **Magic-link send failure for a known address still returns an error** (existing behaviour,
  a narrow enumeration signal that needs a transport outage). Recommendation: leave, as SPEC-012
  chose honest failure there.
