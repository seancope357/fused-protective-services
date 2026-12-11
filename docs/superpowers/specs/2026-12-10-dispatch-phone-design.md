# Owner-managed public dispatch phone

**Status:** Direction approved by Sean on 2026-12-10. **Built 2026-12-10** with two decisions that supersede parts of the text below:

1. **Website: auto-rebuild on save, not a live server renderer** (Sean chose this). Saving calls the marketing deploy hook; the build command `api/_deploy/apply-dispatch-phone.mjs` reads the stored number and patches the committed output, proven byte-identical to a full rebuild (`tests/dispatch-phone-deploy.test.mjs`). The site stays static; it updates in about 2 minutes. A production build that cannot read the number fails, so the previous deployment stays live.
2. **Who may write: an owner whose session meets their own MFA rule, plus password confirmation,** instead of strict AAL2. Cameron's approved account has no authenticator; strict AAL2 would lock out the person the feature is for. Owners with an authenticator still need AAL2 (database `is_staff()`); every save re-confirms the password, like staff invites.

Operational detail: RUNBOOK §3d.

## Outcome

Replace the old public dispatch number with `(210)422-9994` (`+12104229994` for dialing). In **Portal → Settings → Public dispatch number**, Cameron can change that number as an owner. One save updates the website, portal and newly generated Fused communications and documents without a redeploy. The number is supplied by Sean; whether an outside call reaches staffed dispatch remains a separate launch check.

## Authority and data

- Store one canonical, normalized E.164 public dispatch number in Supabase. Use an additive migration with an idempotent seed that does not overwrite a later owner edit. Validate at both the write action and the database boundary. Require a full valid US phone number; reject blank values, extensions, the reserved 555-0100–0199 range and any invalid dialable format. Derive the display number and `tel:` URI from the same canonical value.
- Use a separate single-purpose record with row-level policies, not an extra key under the broad `settings_staff_all` write policy. Owner edits require the portal's authenticated owner role and AAL2, enforced server-side and at the database. Ordinary staff, clients, officers and anonymous visitors cannot write. Record the actor, old value, new value and timestamp in the protected audit trail; failed validation and denied writes change nothing.
- Public rendering reads only the public dispatch field. Never expose settings, identities, secrets or alert destinations. Keep the private owner alert phone, customer callback numbers, officer contacts, SMS consent and alert routing unchanged.

## Behavior

1. **Portal:** Make the contact form owner-only and label it distinctly from the private text-alert phone. Confirm a save only after persistence. Show the actual effective number. Use the same resolver on public and authenticated portal routes, including sign-in, officer and client screens, pay links, proposals and invoices (including print), plus outbound messages that show dispatch contact details. No changes to already sent messages or already exported files.
2. **Marketing:** Keep the build deterministic and the static assets static. Serve only contact-bearing HTML routes using a narrow server-side renderer with an allowlist; resolve the number once per response. Render the live value into visible copy, call targets, no-JavaScript output and structured data. Retain existing clean URLs, canonical URLs, asset caching, accessibility and security headers. Any changed inline JSON must have the corresponding response CSP hash; do not relax CSP or emit conflicting policies. Intake emails use the same server-side value.
3. **Unavailable store:** Don't silently substitute a seed number for a failed lookup after Cameron has changed the line. Keep pages and inquiry forms usable, show existing dispatch email instead of an unverified call target, leave 911-first guidance intact, and emit a server diagnostic without customer data. Use a short, explicitly bounded cache for healthy public responses and don't cache a failed lookup as a valid setting. Static development previews may use the known seed without accessing production; hosted preview writes must use an isolated database.

## Acceptance

- A healthy initial rollout shows only the new dispatch number and matching click-to-call target wherever Fused publishes its line. Inspect raw HTML and a JavaScript-disabled browser journey, including structured data. The reserved number remains only where intentionally used in historical notes or unrelated fixtures.
- In an isolated stack, sign in as an owner with MFA, change to a second test number, and prove persisted state and actor audit. Verify fresh marketing pages after the stated cache expiry, browser call targets, public portal login, client and officer pages, newly rendered proposal/invoice/print and captured outbound messages. Repeat under database failure; nobody is shown the old number as an outage fallback.
- Prove ordinary staff, unauthenticated callers and owner sessions without MFA cannot save, including direct database access. Invalid input leaves the old value intact. Confirm on a phone-sized viewport that public and private fields are clearly different and feedback is accessible.
- Run root build drift, release gate, all site tests and browser accessibility/conversion checks; run portal typecheck, production build, tests and database policy tests with skipped coverage reported separately. Check that marketing contact-route performance remains acceptable against the static baseline and static assets still bypass the renderer.

## Release and recovery

First reconcile the live marketing and portal baselines against the exact branches: do not deploy older portal code as a side effect of merging website work. Verify a full local rehearsal and an isolated Preview, then get separate authorization for hosted migration and promotions. Deploy the additive schema before readers/writers; reread the seeded row and production page links. Do not use a production contact edit merely as a smoke test. Keep the previous verified deployments available; if code rolls back, do not drop the additive setting or its audit history. A mistaken phone edit is recovered by an owner restoring the previous staffed number in Settings, then checking both surfaces after cache expiry.

Portal account provisioning is independent of this feature. It can use the existing first-sign-in and authenticator flow before the public number change ships.
