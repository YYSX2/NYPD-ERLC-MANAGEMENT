from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[1]


class WebsiteProjectTests(unittest.TestCase):
    def read(self, relative_path):
        return (ROOT / relative_path).read_text(encoding="utf-8")

    def test_static_entry_and_responsive_assets_are_wired(self):
        page = self.read("index.html")
        styles = self.read("styles.css")
        self.assertIn('id="app"', page)
        self.assertIn('src="./config.js"', page)
        self.assertIn('src="./app.js"', page)
        self.assertIn("NYPD Management", page)
        self.assertIn('./assets/nypd-logo.png', page)
        self.assertTrue((ROOT / "assets" / "nypd-logo.png").is_file())
        self.assertIn("@media (max-width: 720px)", styles)
        self.assertIn("@media print", styles)
        self.assertIn("@media (prefers-reduced-motion: reduce)", styles)

    def test_setup_screen_renders_when_backend_config_is_missing(self):
        app = self.read("app.js")
        self.assertIn("app.innerHTML = renderAuth(state.authMessage);", app)
        self.assertIn('if (!SUPABASE_CONFIGURED) {\n    render();', app)

    def test_requested_branding_and_personnel_flows_are_present(self):
        app = self.read("app.js")
        styles = self.read("styles.css")
        self.assertIn("Add Infraction", app)
        self.assertIn("Add Commendation", app)
        self.assertIn('data-action="adjustment" data-kind="infraction" data-id="${escapeHtml(officer.id)}">− Infraction', app)
        self.assertIn("choose an action beside that officer", app)
        self.assertIn("Print roster / Save as PDF", app)
        self.assertIn('if (action === "print-roster")', app)
        self.assertIn("window.print()", app)
        self.assertNotIn("badge_number", app)
        self.assertIn('const STAR_AWARD_ROLES = ["hr", "shr"]', app)
        self.assertIn('rpc("award_officer_star"', app)
        self.assertIn('data-action="adjustment-cancel"', app)
        self.assertNotIn("stopPropagation", app)
        self.assertIn("My Profile", app)
        self.assertIn('id="profile-form"', app)
        self.assertIn('id="avatar-form"', app)
        self.assertIn("handleProfileSave", app)
        self.assertIn("handleAvatarUpload", app)
        self.assertIn("createSignedUrl", app)
        self.assertIn("reason_id: reason.id", app)
        self.assertNotIn("reason: reason.label", app)
        self.assertNotIn("points: reason.points", app)
        self.assertIn("function renderOfficerDashboard()", app)
        self.assertIn("Infraction history", app)
        self.assertIn("Username", app)
        self.assertIn("Met quota ?", app)
        self.assertIn("commendation-request-form", app)
        self.assertIn('data-action="commendation-review"', app)
        self.assertIn("<th>Percentage</th>", app)
        self.assertIn("assign_profile_to_officer", app)
        self.assertIn("review_commendation_request", app)
        self.assertIn("handleQuotaChange", app)
        self.assertIn("<h1>Welcome!</h1>", app)
        self.assertIn("Please note that the website is still in beta meaning there are still some bugs, If you find any bugs please contact the owner.", app)
        self.assertIn('id="site-pause-form"', app)
        self.assertIn("set_website_pause", app)
        self.assertIn("renderPauseBlocked", app)
        self.assertIn('const { error } = await state.supabase.auth.resend({', app)
        self.assertIn('type: "signup"', app)
        self.assertIn("emailInput.reportValidity()", app)
        self.assertIn('emailRedirectTo: EMAIL_REDIRECT_TO', app)
        self.assertIn('id="resend-message"', app)
        self.assertIn("Supabase rejected the resend (HTTP ${status})", app)
        self.assertIn("await describeInviteFunctionError(error, email)", app)
        self.assertIn("If this account already exists, use Verify invite", app)
        self.assertIn('verifyOtp({ email, token, type: "signup" })', app)
        self.assertIn("Officer is below 85%", app)
        self.assertIn("rank_catalog", app)
        self.assertIn("Change Logs", app)
        self.assertIn("table-name-title", app)
        self.assertIn("PROPERTY OF NYPD", styles)
        self.assertIn("To Serve and Protect", app)
        self.assertIn("nypdmanagment.github", self.read("index.html"))
        self.assertIn('data-theme="dark"', styles)

    def test_browser_never_receives_privileged_key(self):
        app = self.read("app.js")
        config = self.read("config.js")
        invitation = self.read("supabase/functions/manage-invites/index.ts")
        self.assertNotIn("SERVICE_ROLE_KEY", app)
        self.assertNotIn("SERVICE_ROLE_KEY", config)
        self.assertIn("SUPABASE_SERVICE_ROLE_KEY", invitation)
        self.assertIn("auth.admin.createUser", invitation)
        self.assertIn('authorization.slice("Bearer ".length)', invitation)
        self.assertIn("auth.getUser(accessToken)", invitation)

    def test_database_enforces_roles_and_score_policy(self):
        schema = self.read("supabase/schema.sql")
        for table in ("profiles", "rank_catalog", "reason_catalog", "officers", "officer_adjustments", "change_logs"):
            self.assertIn(f"alter table public.{table} enable row level security", schema)
        self.assertIn("public.has_any_role(array['owner','shr','hr']", schema)
        self.assertIn("public.has_any_role(array['owner','shr']", schema)
        self.assertIn("greatest(0, least(100, score_percent + point_change))", schema)
        self.assertIn("new.score_percent := 100", schema)
        self.assertIn("create or replace function public.award_officer_star", schema)
        self.assertIn("revoke update (stars)", schema)
        self.assertIn("Only HR or SHR can award stars.", schema)
        self.assertIn("grant update (display_name, avatar_path)", schema)
        self.assertIn("values ('profile-avatars', 'profile-avatars', false", schema)
        self.assertIn('create policy "profile_avatars_insert_own"', schema)
        self.assertIn('create policy "profiles_update_self"', schema)
        self.assertIn("'infraction', 'Minor policy violation', 5", schema)
        self.assertIn("'commendation', 'Good service', 5", schema)
        self.assertIn("add column if not exists met_quota", schema)
        self.assertIn("create table if not exists public.commendation_requests", schema)
        self.assertIn("profiles_officer_id_unique", schema)
        self.assertIn("create policy \"officers_update_self_quota\"", schema)
        self.assertIn("create policy \"commendation_requests_insert_own\"", schema)
        self.assertIn("Only HR, SHR, or Owner can link portal accounts", schema)
        self.assertIn("if p_status = 'approved' then", schema)
        self.assertIn("Resolve legacy clients that submit a reason label", schema)
        self.assertIn("create table if not exists public.site_control", schema)
        self.assertIn("create or replace function public.set_website_pause", schema)
        self.assertIn("Only the Owner or an SHR can pause or resume the website.", schema)
        self.assertIn("create or replace function public.site_access_allowed", schema)
        self.assertIn("as restrictive for all to authenticated", schema)

    def test_no_demo_officer_seed_or_real_project_credentials(self):
        config = self.read("config.js")
        schema = self.read("supabase/schema.sql").lower()
        self.assertIn("YOUR-PROJECT.supabase.co", config)
        self.assertIn("YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY", config)
        self.assertNotIn("insert into public.officers", schema)
        self.assertNotIn("service_role", config.lower())

    def test_local_windows_path_is_not_in_public_site_files(self):
        public_files = "\n".join(self.read(path) for path in (
            "index.html", "styles.css", "app.js", "config.js", "README.md"
        ))
        self.assertNotIn("C:\\Users\\", public_files)
        self.assertNotIn("yosef", public_files.lower())


if __name__ == "__main__":
    unittest.main()
