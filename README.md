# NYC Police Department — Personnel Services

A responsive static website for managing an ERLC New York City police roleplay department. The site uses Supabase Auth and Postgres for real accounts and records. It contains no seeded officer data and is not connected to a live Supabase project.

## What is included

- Email/password login and an invite activation flow: Owner/SHR creates the account, the invited staff member verifies a one-time email code, then sets a password.
- Officer directory with search, status filters, details, callsign, rank, unit, status, stars, notes, and score. Managers can select an officer's Infraction or Commendation action directly from that officer's row.
- HR and SHR award stars one at a time (up to five) from the officer row or details. Database permissions reject star changes from other roles; star awards appear in Change Logs.
- Every staff member can edit their display name and upload a private JPG, PNG, or WebP profile picture (up to 3 MB) from **My Profile**. Pictures are available to signed-in portal users.
- Officer accounts see a private dashboard with their username, rank, score percentage, infraction history, commendation requests, and a self-reported **Met quota ?** checkbox. HR/SHR/Owner link an officer's sign-in account from the officer edit form.
- Officers can request a commendation from a configured reason. HR/SHR/Owner can approve or decline requests; approval applies the configured commendation points and records the action.
- The welcome screen displays the beta notice. Owners and SHRs can pause/resume access from **Settings → Website access** and set a reason; while paused, signed-in users other than Owners/SHRs see only the pause notice. Database restrictive RLS policies enforce the same pause on app data.
- **Print roster / Save as PDF** on the Officers page opens the browser print dialog. Choose **Save as PDF** to export the currently filtered officer list.
- Officer rows have direct Infraction and Commendation actions. The schema adds editable generic starter reason lists (not officer/demo records); Owner/SHR can remove or replace reasons and set point values. Scores start at 100%, are capped at 0–100%, and only scores strictly below 85% are flagged.
- Change Logs, Owner/SHR-managed ranks and adjustment lists, and Owner/SHR account invitations.
- Responsive NYPD-style navigation, dark/light theme, subtle “Property of NYPD” watermark, and “To Serve and Protect” at the bottom-left.
- `supabase/schema.sql` for tables, audit/score triggers, grants, and RLS; `supabase/functions/manage-invites/index.ts` for privileged account provisioning.

## Supabase setup

1. Create a Supabase project in your own account. This project has not been created or deployed for you.
2. In **Authentication → Settings**, disable public sign-ups, keep email confirmations enabled, and set the site/redirect URL to the final GitHub Pages URL.
3. Configure a trusted SMTP provider in Supabase Auth. The built-in SMTP service is intended for limited testing and is not suitable for general production delivery.
4. Update the Auth email templates used for invite verification/passwordless email with `{{ .Token }}` so they deliver the one-time code required by the activation screen. Check both the confirmation and magic-link templates used by your project's Auth flow. Do not rely on a confirmation link for this code-based interface.
5. Open the Supabase **SQL Editor** and run the complete `supabase/schema.sql` script. It also creates the private profile-photo bucket and its access policies; rerun it after future schema updates.
6. In **Authentication → Users**, create the first Owner account using an email you control and mark/confirm its email as verified. Then run the following in the SQL Editor, replacing the email and display name:

   ```sql
   insert into public.profiles (user_id, display_name, role)
   select id, 'Department Owner', 'owner'::public.app_role
   from auth.users
   where lower(email) = lower('owner@example.com')
   on conflict (user_id) do update
   set display_name = excluded.display_name, role = 'owner';
   ```

   Confirm the statement affects one row. This one-time bootstrap is performed only in the trusted Supabase dashboard; the browser cannot assign account roles.
7. Install/use the Supabase CLI, authenticate, and link it to your project from this website folder. Deploy the invitation function:

   ```text
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase functions deploy manage-invites
   ```

   Verify the Edge Function has `SUPABASE_URL` and `SUPABASE_ANON_KEY` available in its environment, and set `SUPABASE_SERVICE_ROLE_KEY` as a **function secret** if it is not already available by default. Obtain the service-role/secret key from the project's API settings. Never put it in `config.js`, a public repository, a browser, or a GitHub Pages secret substituted into client code.
8. In `config.js`, replace the project URL and anon/publishable key. These are intentionally public client values; security depends on RLS and the server-side invitation function, not on hiding the anon key. Do not replace them with the service-role key.
9. Sign in as the Owner, add the department's rank options in **Settings**, review or replace the starter reason/point lists, then invite staff. Owner may invite any account role. SHR may invite HR and Officer accounts. Owner/SHR/HR can manage officer records and link accounts using **Linked portal account** in an officer record. Only Owner/SHR can manage rank and point-reason lists.
   To test the different views, invite separate email addresses as HR, SHR, and Officer, then link the Officer account to its officer record. No demo or shared-password accounts are seeded.
10. Test an invitation with a staff email you control: the email code activates that pre-created account and allows the invitee to set a password. If no code arrives, check SMTP delivery, Auth templates, Supabase Auth logs, and the sign-in page's **Send a new code** action.

The invitation function provisions the Auth user through the server-side Supabase Admin API. It creates the profile role before any browser session can access the site. The browser requests a signup confirmation code for that existing, unconfirmed account through Supabase Auth's resend-signup endpoint; it does not create users or call the Admin API. The activation form verifies signup codes and retains compatibility with legacy email OTPs.

## GitHub Pages setup

This folder is a static website; there is no local build step. To publish it yourself:

1. Create a GitHub repository containing the **contents of this folder** (not the rest of your Downloads folder). The requested repository name is `nypdmanagment.github`.
2. Set `config.js` to your Supabase project's public URL and anon/publishable key.
3. In the repository's **Settings → Pages**, publish from the branch and folder containing `index.html` (usually `main` / `/(root)`). With the requested repository name, the standard Pages URL is `https://YOUR-GITHUB-USERNAME.github.io/nypdmanagment.github/`. The exact hostname `nypdmanagment.github` is not a GitHub Pages address. To use `https://nypdmanagment.github.io/`, the GitHub account username must be `nypdmanagment` and the repository must be named `nypdmanagment.github.io`.
4. Set the resulting `https://...github.io/.../` URL in Supabase Auth's site URL/redirect configuration.
5. Keep the repository's `supabase/` folder so the schema and function source remain available for maintenance. The Edge Function is deployed to Supabase separately from GitHub Pages.

The page loads Supabase JS and the selected fonts from public CDNs; users need browser network access to those hosts and their Supabase project. The `config.js` file currently contains placeholders, so sign-in stays disabled until the owner configures the backend.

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
- Website pause state and reason are managed by a role-checked database function. Restrictive row policies deny authenticated access to app tables and profile images during a pause unless the account role is Owner or SHR; changing the interface alone cannot bypass the pause.
- Account roles and officer scores cannot be assigned directly by browser clients. Profiles are provisioned by the Edge Function or the one-time dashboard bootstrap; score changes are applied by a database trigger from configured adjustment reasons.
- The initial Owner's profile role is trusted setup performed in the Supabase SQL Editor. Never expose service-role credentials.
- There are no real people, officer profiles, credentials, or live secrets in the supplied project files.
