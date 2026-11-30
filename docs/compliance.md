# Health data: what Kinetic does today, and what real patients would need

Kinetic stores protected health information (PHI) as soon as a real clinic uses it: names and emails linked
to injury areas, prescribed exercises, adherence and range-of-motion history. In the US that falls under
HIPAA once a clinic (a "covered entity") uses the app. **Until the items below are done, Kinetic is a pilot
for demo accounts only**, and the clinician portal shows a banner saying so (`VITE_DEMO_NOTICE`).

## Already in place

- **Access control in two layers.** Every API route checks the caller's role and care-team link; Postgres Row
  Level Security independently limits what a signed-in client can read, and clients can't write clinical
  tables at all (migration 0009). `backend/supabase/tests_rls.sql` checks this in CI.
- **Verified identities.** Patients and clinicians must confirm their email before they can act. Clinicians only
  join an office with its join code.
- **Least exposure.** API responses don't reveal whether an email has an account; server errors aren't echoed
  to clients; the database secret key exists only on the server.
- **Encryption in transit** (HTTPS to Render and Supabase) and **at rest** (Supabase-managed Postgres).
- **Rate limits** on sign-up, invitations and invite codes.

## Needed before real patient data

| Need | Why | Likely approach |
|---|---|---|
| Business Associate Agreements (BAAs) with every host that touches PHI | Required by HIPAA; free tiers don't offer them | Supabase Team/Enterprise with the HIPAA add-on; a BAA-covered API host (e.g. Aptible, AWS/GCP with a BAA) instead of Render free; Resend or another email provider under a BAA, and invite emails that contain no health details (they already don't) |
| Audit log | Who viewed or changed which patient's data, and when | An append-only `audit_events` table written by the API for every read/write of patient data |
| Account and data deletion | Patients leaving a clinic; legal retention rules | A delete/export flow per patient, with a retention period the clinic sets |
| Session security | Shared clinic computers | Shorter portal session lifetime, sign-out on idle, optional MFA for clinicians (Supabase supports TOTP) |
| Clinician verification | Today anyone with a confirmed email can be a "clinician" | Office owners approve new members, or verify license numbers at sign-up |
| Incident response + backups | Breach notification rules; recovering from mistakes | Point-in-time recovery on Supabase, a written breach response checklist |
| Privacy policy and terms | Patients must know what's collected and why | Plain-language policy shown at sign-up in the app and portal |

None of this blocks the class demo, which uses synthetic accounts only.
