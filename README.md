# NYC Police Department — Personnel Services

A responsive static website for managing an ERLC New York City police roleplay department. The site uses Supabase Auth and Postgres for real accounts and records. It contains no seeded officer data and is not connected to a live Supabase project.

## What is included

- Username/password login with usernames normalized to lowercase, trimmed, validated (3–24 characters: `a-z`, `0-9`, `.`, `_`, `-`), and unique. Login identities are mapped to internal Supabase Auth identities only by `portal-auth`; Auth email values are never displayed in the portal.
- Owner/SHR-created, single-use invite codes with an assigned username and role, optional officer rank, 1–30 day expiry, copy-on-creation, and revocation. No Auth email or SMTP is used.
- Owner/SHR account controls for temporary password reset and forced password change, global session revocation, and disable/reactivate. Account, invite, role-provisioning, password, and session changes are recorded in Change Logs.
- Per-username login lockout after five failures for 15 minutes. Active/disabled account and session checks are enforced by the Edge Function and restrictive RLS policies.
- Existing accounts can migrate their username from a valid current session. Owner/SHR can issue a one-time activation code for an unactivated legacy account; that preserves its existing role and officer link.
- Officer directory with search, status filters, details, callsign, rank, unit, status, stars, notes, and score. Managers can select an officer's Infraction or Commendation action directly from that officer's row.
- HR and SHR award stars one at a time (up to five) from the officer row or details. Database permissions reject star changes from other roles; star awards appear in Change Logs.
- Every staff member can edit their display name, optional contact/Discord/Roblox handles, and upload a private JPG, PNG, or WebP profile picture (up to 3 MB) from **My Profile**. They can change their password after confirming the current password. Pictures are available to signed-in portal users.
- Officer accounts see a private dashboard with their username, rank, score percentage, infraction history, commendation requests, and a self-reported **Met quota ?** checkbox. HR/SHR/Owner link an officer's sign-in account from the officer edit form.
- Officers can request a commendation from a configured reason. HR/SHR/Owner can approve or decline requests; approval applies the configured commendation points and records the action.
- The welcome screen displays the beta notice. Owners and SHRs can pause/resume access from **Settings → Website access** and set a reason; while paused, signed-in users other than Owners/SHRs see only the pause notice. Database restrictive RLS policies enforce the same pause on app data.
- **Print roster / Save as PDF** on the Officers page opens the browser print dialog. Choose **Save as PDF** to export the currently filtered officer list.
- Officer rows have direct Infraction and Commendation actions. The schema adds editable generic starter reason lists (not officer/demo records); Owner/SHR can remove or replace reasons and set point values. Scores start at 100%, are capped at 0–100%, and only scores strictly below 85% are flagged.
- Change Logs, Owner/SHR-managed ranks and adjustment lists, and Owner/SHR account/invite management.
- Responsive NYPD-style navigation, dark/light theme, subtle “Property of NYPD” watermark, and “To Serve and Protect” at the bottom-left.
- `supabase/schema.sql` for tables, audit/score triggers, grants, and RLS; `supabase/functions/portal-auth/index.ts` for username login, invite redemption, password/session, and account management.

## Supabase setup

1. Create a Supabase project in your own account. This project has not been created or deployed for you.
2. In **Authentication → Settings**, disable public sign-ups. Email confirmation, email templates, and SMTP are not used by this portal; the Auth user is provisioned server-side with an internal address and marked confirmed.
3. Open the Supabase **SQL Editor** and run the complete `supabase/schema.sql` script. It adds username/contact/account status fields, invite and login-lockout tables, session validation, grants, and RLS while preserving existing officer data. It also creates the private profile-photo bucket. Rerun it after future schema updates.
4. Bootstrap the first Owner with a one-time code generated in the SQL Editor. This works both for a new project and for an older project that already has an Owner profile; when an old Owner exists, the code targets that account and preserves its role and officer link. Copy and share the returned code securely:

   ```sql
   with owner_account as (
     select user_id, role
     from public.profiles
     where role = 'owner' and username is null
     order by created_at
     limit 1
   ),
   generated as (
     select encode(gen_random_bytes(32), 'hex') as code
   ),
   saved as (
     insert into public.portal_invites (code_hash, username, role, target_user_id, expires_at)
     select encode(digest(generated.code, 'sha256'), 'hex'),
            'department.owner',
            coalesce(owner_account.role, 'owner'::public.app_role),
            owner_account.user_id,
            now() + interval '24 hours'
     from generated
     left join owner_account on true
     returning id
   )
   select generated.code as one_time_owner_invite_code
   from generated cross join saved;
   ```

   This code is shown only by the SQL query and is stored in the database as a SHA-256 hash. Enter it with username `department.owner` on **Activate invite**, choose a password, then sign in. Do not put a reusable bootstrap code in the repository.
5. Install/use the Supabase CLI, authenticate, and link it to your project from this website folder. If you previously deployed the retired email-based function, remove it with `supabase functions delete manage-invites`; this portal no longer uses it.

   ```text
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase secrets set SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY
   supabase functions deploy portal-auth --no-verify-jwt
   ```

   `portal-auth` has JWT gateway verification disabled so it can accept username/password login and invite redemption before a session exists. It independently verifies every authenticated request, checks Owner/SHR permissions, and keeps the service-role key server-side. Supabase provides `SUPABASE_URL` and `SUPABASE_ANON_KEY` to functions; set the service key as a function secret. Never put it in `config.js`, the public repository, or browser code.
6. In `config.js`, replace the project URL and anon/publishable key. These are public client values; all role decisions, username-to-Auth mapping, password changes, code redemption, and privileged account actions run server-side and/or are enforced by RLS. Never use the service-role key here.
7. Sign in as the Owner, add the department's rank options in **Settings**, review the starter reason/point lists, and create invites. Owner may create any role; SHR may create HR and Officer accounts. Officer invite rank is applied when the account is linked to an officer record. Only Owner/SHR can manage account access and rank/point-reason lists.
8. Existing active users with an old email-based session will be prompted to choose a username; their existing password and data are retained. For a legacy account that never activated, use **Settings → Accounts and invitations → Issue activation code**. Share the single-use code with the account holder. Existing staff need the updated database schema and deployed function before signing in.
9. No demo accounts or shared passwords are seeded. Test each role by creating a separate invitation, activating it with the invite code, and linking the Officer account to its officer record.

The username and password are never converted to an Auth address in browser code. `portal-auth` creates/updates the Auth identity, handles login and password changes, and returns only session tokens and a safe profile. Invite codes are generated randomly, stored hashed, assigned an immutable username/role/optional rank, expire, and can be revoked. SQL-backed login limits lock a username for 15 minutes after five consecutive failed attempts. Session revocation deletes the targeted Auth sessions and RLS validates the current session against `auth.sessions`, so disabled, password-reset, and signed-out sessions cannot continue using portal data.

## GitHub Pages setup

This static site is published from the `main` branch of `YYSX2/NYPD-ERLC-MANAGEMENT` at [https://yysx2.github.io/NYPD-ERLC-MANAGEMENT/](https://yysx2.github.io/NYPD-ERLC-MANAGEMENT/). There is no local build step. To update that site, publish the contents of this folder to the repository's `main` branch.

1. Set `config.js` to your Supabase project's public URL and anon/publishable key.
2. In the repository's **Settings → Pages**, publish from `main` / `/(root)`.
3. Keep the repository's `supabase/` folder so the schema and function source remain available for maintenance. The Edge Function is deployed to Supabase separately from GitHub Pages.

The page loads Supabase JS and the selected fonts from public CDNs; users need browser network access to those hosts and their Supabase project. Only the public Supabase URL and anon/publishable key belong in `config.js`; never place a service-role or secret key there.

## Local preview and checks

From this folder, run a static server such as:

```text
python -m http.server 8000
```

Then open `http://localhost:8000`. With placeholder configuration, the site shows the setup-required sign-in screen rather than demo accounts or fake officer records.

Run the available dependency-free project checks from this folder:

```text
python -m unittest discover -s tests -v
```

## Security notes

- RLS protects all app tables. Officers and adjustment history are readable by managers and each officer only for their own linked record; officer changes and point adjustments are writable by Owner/SHR/HR; officers can update only their own quota flag and submit commendation requests; only HR/SHR can award stars; change logs are readable by management roles.
- Website pause state and reason are managed by a role-checked database function. Restrictive row policies deny inactive, disabled, password-reset-pending, and revoked sessions access to app data; while paused, only active Owners/SHRs retain access. Storage policies use the same account/session and pause checks.
- Account roles, username mappings, invite redemption, temporary passwords, lockouts, and account status are managed server-side by `portal-auth`. The browser cannot assign roles or call Admin APIs. Officer scores are applied by a database trigger from configured adjustment reasons.
- Passwords and invite codes are never emailed. Owners/SHRs must share initial invite codes and temporary passwords through a secure channel. Temporary passwords are shown only at creation/reset and require a change before portal data is accessible.
- Never expose service-role credentials. No demo accounts, officer records, credentials, or live secrets are included in the supplied project files.
- There are no real people, officer profiles, credentials, or live secrets in the supplied project files.
