const CONFIG = window.ERLC_SUPABASE_CONFIG || {};
const SUPABASE_CONFIGURED =
  typeof CONFIG.url === "string" &&
  /^https:\/\/[^/]+\.supabase\.co$/i.test(CONFIG.url) &&
  typeof CONFIG.anonKey === "string" &&
  CONFIG.anonKey.length > 24 &&
  !CONFIG.anonKey.includes("YOUR_");

const VIEWS = {
  dashboard: { title: "Dashboard", label: "Dashboard", glyph: "⌂" },
  officers: { title: "Officer directory", label: "Officers", glyph: "♙" },
  logs: { title: "Change logs", label: "Change Logs", glyph: "↻" },
  profile: { title: "My profile", label: "My Profile", glyph: "●" },
  settings: { title: "Portal settings", label: "Settings", glyph: "⚙" }
};
const MANAGER_ROLES = ["owner", "shr", "hr"];
const ADMIN_ROLES = ["owner", "shr"];
const STAR_AWARD_ROLES = ["hr", "shr"];
const ROLE_LABELS = { owner: "Owner", shr: "SHR", hr: "HR", officer: "Officer" };
const state = {
  supabase: null,
  user: null,
  profile: null,
  profileAvatarError: "",
  profileSchemaReady: true,
  siteStatus: { paused: false, reason: "" },
  siteStatusAvailable: true,
  siteAccessBlocked: false,
  authMessage: "",
  authMessageType: "error",
  view: "dashboard",
  officers: [],
  ranks: [],
  reasons: [],
  logs: [],
  adjustments: [],
  commendationRequests: [],
  staffProfiles: [],
  invites: [],
  inviteFunctionError: "",
  newInviteCode: "",
  newInvite: null,
  temporaryPassword: "",
  temporaryPasswordUsername: "",
  adjustmentsWeekCount: 0,
  search: "",
  statusFilter: "all",
  selectedOfficer: null
};

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
const titleCase = (value) => String(value || "").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const isManager = () => MANAGER_ROLES.includes(state.profile?.role);
const isAdmin = () => ADMIN_ROLES.includes(state.profile?.role);
const canAwardStars = () => STAR_AWARD_ROLES.includes(state.profile?.role);
const canInvite = () => isAdmin();
const initials = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
const scoreState = (score) => Number(score) < 85 ? "low" : Number(score) < 95 ? "medium" : "";
const fmtDate = (value, withTime = false) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, withTime
    ? { dateStyle: "medium", timeStyle: "short" }
    : { dateStyle: "medium" }).format(date);
};
const toast = (message, type = "success") => {
  const stack = document.querySelector(".toast-stack");
  if (!stack) return;
  const item = document.createElement("div");
  item.className = `toast ${type}`;
  item.textContent = message;
  stack.append(item);
  window.setTimeout(() => item.remove(), 4200);
};
const reportError = (error, fallback = "The request could not be completed.") => {
  const message = error?.message || fallback;
  toast(message, "error");
  return message;
};
const normalizeUsername = (value) => String(value || "").trim().toLowerCase();
const validUsername = (value) => /^[a-z0-9._-]{3,24}$/.test(value);
async function invokePortalAuth(body) {
  const { data, error } = await state.supabase.functions.invoke("portal-auth", { body });
  if (error) {
    const status = Number(error?.context?.status || 0);
    let detail = error?.message || "The secure account service could not be reached.";
    if (error?.context && typeof error.context.clone === "function") {
      try {
        const response = error.context.clone();
        const payload = await response.json();
        detail = payload?.error || payload?.message || detail;
      } catch {
        // Retain the SDK's message when the Edge Function response is not JSON.
      }
    }
    if (status === 404 || /function.*(not found|unavailable)/i.test(detail)) {
      throw new Error("Username authentication is not deployed yet. An Owner must deploy supabase/functions/portal-auth and apply the latest supabase/schema.sql.");
    }
    throw new Error(detail);
  }
  if (!data?.ok) throw new Error(data?.error || "The account request could not be completed.");
  return data;
}
const selectedRole = (role) => state.profile?.role === role;
const profileAvatar = (name, url, className = "avatar") => url
  ? `<img class="${className} image-avatar" src="${escapeHtml(url)}" alt="${escapeHtml(name)} profile picture">`
  : `<div class="${className}">${escapeHtml(initials(name))}</div>`;

function appFrame() {
  const navigation = Object.entries(VIEWS)
    .filter(([key]) => key !== "officers" || isManager())
    .filter(([key]) => key !== "logs" || isManager())
    .filter(([key]) => key !== "settings" || isAdmin())
    .map(([key, item]) => `<button class="nav-link ${state.view === key ? "active" : ""}" data-action="navigate" data-view="${key}">
      <span class="nav-glyph" aria-hidden="true">${item.glyph}</span><span>${item.label}</span></button>`).join("");
  const profileName = state.profile?.display_name || state.profile?.username || "Member";
  return `<div class="app-shell">
    <aside class="sidebar" id="sidebar">
      <div class="sidebar-brand"><div class="sidebar-logo-box"><img class="sidebar-logo-image" src="./assets/nypd-logo.png" alt="NYPD logo"></div>
        <div><div class="sidebar-brand-title">NYPD MANAGEMENT</div><div class="sidebar-brand-sub">Personnel Services</div></div>
      </div>
      <div class="nav-heading">Workspace</div><nav class="nav-list" aria-label="Main navigation">${navigation}</nav>
      <div class="sidebar-spacer"></div>
      <div class="sidebar-footer"><strong>To Serve and Protect</strong><span>New York City • ERLC Roleplay</span></div>
    </aside>
    <main class="app-main">
      <header class="topbar">
        <div style="display:flex;align-items:center;gap:12px">
          <button class="button icon mobile-menu" data-action="menu" aria-label="Open navigation">☰</button>
          <div><div class="eyebrow">NYPD Personnel Services</div><h1 class="topbar-title">${VIEWS[state.view]?.title || "Personnel Services"}</h1></div>
        </div>
        <div class="topbar-actions">
          <button class="button icon" data-action="theme" aria-label="Toggle dark or light theme" title="Toggle theme">${document.documentElement.dataset.theme === "dark" ? "☼" : "☾"}</button>
          <div class="user-chip">${profileAvatar(profileName, state.profile?.avatar_url)}<div><div class="user-name">${escapeHtml(profileName)}</div><div class="user-role">${escapeHtml(ROLE_LABELS[state.profile?.role] || "Member")}</div></div></div>
          <button class="button secondary small-button" data-action="signout">Sign out</button>
        </div>
      </header>
      <section class="content" id="view-root">${renderBetaNotice()}${renderPauseNotice()}${renderCurrentView()}</section>
    </main>
    <div id="overlay-root"></div><div class="toast-stack" aria-live="polite"></div>
  </div>`;
}

function renderAuth(message = "") {
  const configuredNotice = SUPABASE_CONFIGURED
    ? ""
    : `<div class="notice info" style="margin-bottom:16px"><strong>Backend setup required</strong><br>Set the public Supabase project URL and anon/publishable key in <code>config.js</code> after configuring the project. Sign-in stays disabled until then.</div>`;
  return `<div class="auth-layout">
    <section class="auth-brand">
      <div class="brand-lockup"><div class="brand-logo-box"><img class="brand-logo-image" src="./assets/nypd-logo.png" alt="NYPD logo"></div><div><div class="brand-name">NYPD MANAGEMENT</div><div class="brand-subtitle">Personnel Services • ERLC</div></div></div>
      <div class="auth-hero"><div class="eyebrow" style="color:#c7dfef">Secure staff portal</div><h1>Welcome!</h1><p>Please note that the website is still in beta meaning there are still some bugs, If you find any bugs please contact the owner.</p></div>
      <div class="auth-brand-foot">To Serve and Protect · Authorized department personnel only</div>
    </section>
    <section class="auth-panel">
      <div class="auth-card">
        <div class="brand-lockup"><div class="brand-logo-box"><img class="brand-logo-image" src="./assets/nypd-logo.png" alt="NYPD logo"></div><div><div class="brand-name">NYPD MANAGEMENT</div><div class="brand-subtitle">Personnel Services</div></div></div>
        ${configuredNotice}
        ${renderPauseNotice()}
        <div id="auth-message" class="${message ? `notice ${state.authMessageType}` : "hidden"}" role="status">${escapeHtml(message)}</div>
        <div class="auth-switch" role="tablist" aria-label="Account access">
          <button type="button" role="tab" aria-selected="true" data-action="auth-tab" data-tab="signin">Sign in</button>
          <button type="button" role="tab" aria-selected="false" data-action="auth-tab" data-tab="invite">Activate invite</button>
        </div>
        <section id="signin-panel">
          <h2>Welcome back</h2><p>Sign in with your department username and password.</p>
          <form id="login-form" class="form-stack">
            <div class="field"><label for="login-username">Username</label><input id="login-username" name="username" type="text" autocomplete="username" required minlength="3" maxlength="24" pattern="[A-Za-z0-9._-]{3,24}" placeholder="department.username"></div>
            <div class="field"><label for="login-password">Password</label><input id="login-password" name="password" type="password" autocomplete="current-password" required placeholder="Enter your password"></div>
            <button class="button auth-submit" type="submit" ${SUPABASE_CONFIGURED ? "" : "disabled"}>Sign in</button>
          </form>
          <p class="auth-help">New account? Ask an Owner or SHR for your username and single-use invite code. No email is sent.</p>
        </section>
        <section id="invite-panel" class="hidden">
          <h2>Activate your invite</h2><p>Enter the pre-assigned username and single-use code from an Owner or SHR.</p>
          <form id="verify-form" class="form-stack">
            <div class="field"><label for="invite-username">Username</label><input id="invite-username" name="username" type="text" autocomplete="username" required minlength="3" maxlength="24" pattern="[A-Za-z0-9._-]{3,24}" placeholder="department.username"></div>
            <div class="field"><label for="invite-code">Invite code</label><input id="invite-code" name="invite_code" type="text" autocomplete="one-time-code" required maxlength="128" placeholder="Paste your single-use code"></div>
            <div class="field"><label for="invite-display-name">Display name</label><input id="invite-display-name" name="display_name" type="text" maxlength="100" placeholder="Name shown in the portal"></div>
            <div class="field"><label for="invite-contact">Contact handle (optional)</label><input id="invite-contact" name="contact_handle" type="text" maxlength="120" placeholder="Optional way to contact you"></div>
            <div class="field"><label for="invite-discord">Discord handle (optional)</label><input id="invite-discord" name="discord_handle" type="text" maxlength="80" placeholder="Discord username"></div>
            <div class="field"><label for="invite-roblox">Roblox username (optional)</label><input id="invite-roblox" name="roblox_username" type="text" maxlength="80" placeholder="Roblox username"></div>
            <div class="field"><label for="invite-password">Create password</label><input id="invite-password" name="password" type="password" autocomplete="new-password" required minlength="10" placeholder="At least 10 characters"></div>
            <div class="field"><label for="invite-confirm-password">Confirm password</label><input id="invite-confirm-password" name="confirm_password" type="password" autocomplete="new-password" required minlength="10" placeholder="Re-enter password"></div>
            <button class="button auth-submit" type="submit" ${SUPABASE_CONFIGURED ? "" : "disabled"}>Create account</button>
          </form>
          <p class="auth-help">Accounts are created only with a valid, unexpired invite. Supabase does not send email for this flow.</p>
        </section>
        <div class="notice info" style="margin-top:16px">If username sign-in or invite activation reports that <code>portal-auth</code> is unavailable, an Owner must deploy that Edge Function and apply the latest <code>supabase/schema.sql</code>.</div>
        <div class="auth-footer">Property of NYPD · To Serve and Protect</div>
      </div>
    </section>
  </div>`;
}

function renderAccountGate(mode) {
  const isPasswordChange = mode === "password";
  const username = state.profile?.username || "";
  return `<main class="pause-screen"><section class="auth-card pause-card">
    <div class="brand-name">NYPD MANAGEMENT</div>
    <h2>${isPasswordChange ? "Change your password" : "Set your department username"}</h2>
    <p>${isPasswordChange
      ? "An Owner or SHR reset your password. Choose a new password before accessing the portal."
      : "This existing account needs a username before using the updated sign-in system."}</p>
    <form id="${isPasswordChange ? "forced-password-form" : "legacy-migration-form"}" class="form-stack">
      ${isPasswordChange
        ? `<div class="field"><label for="gate-current-password">Current password${state.profile?.must_change_password ? " (temporary)" : ""}</label><input id="gate-current-password" name="current_password" type="password" autocomplete="current-password" ${state.profile?.must_change_password ? "" : "required"} minlength="1"></div>`
        : `<div class="field"><label for="migration-username">Choose username</label><input id="migration-username" name="username" type="text" required minlength="3" maxlength="24" pattern="[A-Za-z0-9._-]{3,24}" autocomplete="username" placeholder="department.username"></div>`}
      ${isPasswordChange ? `<div class="field"><label for="gate-new-password">New password</label><input id="gate-new-password" name="new_password" type="password" autocomplete="new-password" required minlength="10" placeholder="At least 10 characters"></div>
      <div class="field"><label for="gate-confirm-password">Confirm new password</label><input id="gate-confirm-password" name="confirm_password" type="password" autocomplete="new-password" required minlength="10" placeholder="Re-enter the new password"></div>` : ""}
      <div id="gate-error" class="hidden" role="status"></div>
      <button class="button auth-submit" type="submit">${isPasswordChange ? "Save password" : "Set username"}</button>
    </form>
    <button class="button secondary" style="margin-top:10px" data-action="signout">Sign out</button>
  </section><div class="toast-stack" aria-live="polite"></div></main>`;
}

function renderBetaNotice() {
  return `<article class="notice beta-notice"><strong>Welcome!</strong><br>Please note that the website is still in beta meaning there are still some bugs, If you find any bugs please contact the owner.</article>`;
}

function renderPauseNotice() {
  if (!state.siteStatus.paused) return "";
  return `<article class="notice pause-notice"><strong>Website is paused</strong><br>${escapeHtml(state.siteStatus.reason || "The owner or SHR has temporarily paused access.")}</article>`;
}

function renderPauseBlocked() {
  return `<main class="pause-screen"><div class="auth-card pause-card">${renderPauseNotice()}<p>Only Owners and SHRs can access the website while it is paused.</p><button class="button secondary" data-action="signout">Sign out</button></div></main>`;
}

function scoreMarkup(score, large = false) {
  const value = Math.max(0, Math.min(100, Number(score ?? 0)));
  const status = scoreState(value);
  return `<span class="score ${status}" ${large ? 'style="font-size:22px"' : ""}>${value.toFixed(0)}%</span>`;
}

function emptyState(title, copy, icon = "⌕") {
  return `<div class="empty-state"><div class="empty-icon">${icon}</div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(copy)}</p></div>`;
}

function statCard(label, value, foot, glyph, extraClass = "") {
  return `<article class="card stat-card"><div><div class="stat-label">${escapeHtml(label)}</div><div class="stat-value ${extraClass}">${escapeHtml(value)}</div><div class="stat-foot">${escapeHtml(foot)}</div></div><div class="stat-icon" aria-hidden="true">${glyph}</div></article>`;
}

function officerRows(officers) {
  if (!officers.length) return `<tr><td colspan="7">${emptyState("No officers found", state.officers.length ? "Try a different search or status filter." : "Add an officer record to begin building your department roster.", "♙")}</td></tr>`;
  return officers.map((officer) => {
    const status = String(officer.status || "Active");
    const stars = Number(officer.stars || 0);
    const badgeClass = status.toLowerCase() === "active" ? "green" : status.toLowerCase() === "on leave" ? "amber" : "";
    return `<tr>
      <td><div class="table-name"><div class="mini-avatar">${escapeHtml(initials(officer.name))}</div><div class="table-name-copy"><div class="table-name-title"><button data-action="officer-detail" data-id="${escapeHtml(officer.id)}">${escapeHtml(officer.name)}</button></div><small>${escapeHtml(officer.callsign || "No callsign")}</small></div></div></td>
      <td>${escapeHtml(officer.rank?.name || "Unranked")}</td>
      <td>${escapeHtml(officer.unit || "—")}</td>
      <td><span class="badge ${badgeClass}">${escapeHtml(status)}</span></td>
      <td>${"★".repeat(Math.min(5, Math.max(0, Number(officer.stars || 0)))) || "—"}</td>
      <td>${scoreMarkup(officer.score_percent)}</td>
      <td><div class="row-actions"><button class="button secondary small-button" data-action="officer-detail" data-id="${escapeHtml(officer.id)}">View</button>${isManager() ? `<button class="button secondary small-button" data-action="officer-edit" data-id="${escapeHtml(officer.id)}">Edit</button><button class="button secondary small-button" data-action="adjustment" data-kind="infraction" data-id="${escapeHtml(officer.id)}">− Infraction</button><button class="button small-button" data-action="adjustment" data-kind="commendation" data-id="${escapeHtml(officer.id)}">＋ Commendation</button>${canAwardStars() ? `<button class="button secondary small-button" data-action="star-award" data-id="${escapeHtml(officer.id)}" ${stars >= 5 ? "disabled title=\"Maximum of five stars\"" : ""}>★ Award star</button>` : ""}` : ""}</div></td>
    </tr>`;
  }).join("");
}

function officerTable(officers, compact = false) {
  if (!officers.length) return emptyState("No officers yet", "Officer records will appear here after an authorized manager adds them.", "♙");
  const visible = compact ? officers.slice(0, 5) : officers;
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Officer</th><th>Rank</th><th>Unit</th><th>Status</th><th>Stars</th><th>Percentage</th><th></th></tr></thead><tbody>${officerRows(visible)}</tbody></table></div>`;
}

function renderDashboard() {
  if (state.profile?.role === "officer") return renderOfficerDashboard();
  const active = state.officers.filter((officer) => String(officer.status).toLowerCase() === "active").length;
  const lowScore = state.officers.filter((officer) => Number(officer.score_percent) < 85).length;
  const stars = state.officers.reduce((sum, officer) => sum + Number(officer.stars || 0), 0);
  const currentWeek = state.adjustmentsWeekCount;
  const latestLogs = state.logs.slice(0, 5);
  const low = state.officers.filter((officer) => Number(officer.score_percent) < 85).sort((a, b) => Number(a.score_percent) - Number(b.score_percent)).slice(0, 5);
  return `<div class="page-heading"><div><div class="eyebrow">Department snapshot</div><h2>Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 18 ? "afternoon" : "evening"}, ${escapeHtml((state.profile?.display_name || "Officer").split(/\s+/)[0])}</h2><p>Here’s the latest overview of your NYPD roleplay department.</p></div>
    ${isManager() ? `<div class="heading-actions"><button class="button" data-action="officer-add">＋ Add officer</button></div>` : ""}
  </div>
  <div class="stats-grid">${statCard("Total officers", state.officers.length, `${active} active on roster`, "♙")}${statCard("Below 85%", lowScore, lowScore ? "Review personnel records" : "No officers below threshold", "!", lowScore ? "score low" : "")}${statCard("Stars awarded", stars, "Across all officer records", "★")}${statCard("Recent adjustments", currentWeek, "Infractions + commendations, 7 days", "↕")}</div>
  <div class="dashboard-grid">
    ${renderCommendationRequestReviews()}
    <article class="card"><div class="card-title-row"><div><h3>Officer roster</h3><p>Current department personnel</p></div><button class="button secondary small-button" data-action="navigate" data-view="officers">View all</button></div>${officerTable(state.officers, true)}</article>
    <article class="card"><div class="card-title-row"><div><h3>Performance watch</h3><p>Officers below the 85% threshold</p></div></div>${low.length ? `<div class="list-stack">${low.map((officer) => `<div class="list-row"><div class="list-main"><strong>${escapeHtml(officer.name)}</strong><small>${escapeHtml(officer.callsign || "No callsign")} · ${escapeHtml(officer.rank?.name || "Unranked")}</small></div>${scoreMarkup(officer.score_percent)}</div>`).join("")}</div>` : emptyState("All clear", "No officer currently scores below 85%.", "✓")}</article>
    <article class="card"><div class="card-title-row"><div><h3>Recent change logs</h3><p>Latest roster and points activity</p></div>${isManager() ? `<button class="button secondary small-button" data-action="navigate" data-view="logs">View logs</button>` : ""}</div>${latestLogs.length ? `<div class="list-stack">${latestLogs.map((log) => `<div class="list-row"><div class="list-main"><strong>${escapeHtml(log.summary || titleCase(log.action))}</strong><small>${escapeHtml(log.officer?.name || "Department")} · ${escapeHtml(log.actor?.display_name || "Staff")}</small></div><span class="muted small">${escapeHtml(fmtDate(log.created_at))}</span></div>`).join("")}</div>` : emptyState("No changes recorded", "Officer and adjustment activity will be recorded here.", "↻")}</article>
    <article class="card"><div class="card-title-row"><div><h3>Department standards</h3><p>Personnel score guidelines</p></div></div><div class="notice info"><strong>Performance threshold: 85%</strong><br>Scores start at 100%. Authorized staff apply configured infraction deductions and commendation points. Scores are capped from 0% to 100%.</div><div class="list-row"><div class="list-main"><strong>Department rank list</strong><small>${state.ranks.length} ${state.ranks.length === 1 ? "rank" : "ranks"} configured</small></div>${isAdmin() ? `<button class="button secondary small-button" data-action="navigate" data-view="settings">Manage</button>` : ""}</div></article>
  </div>`;
}

function renderOfficerDashboard() {
  const officer = state.officers.find((item) => item.id === state.profile?.officer_id);
  if (!officer) {
    return `<div class="page-heading"><div><div class="eyebrow">Personnel workspace</div><h2>Officer dashboard</h2><p>Welcome, ${escapeHtml(state.profile?.display_name || state.profile?.username || "Officer")}.</p></div></div>
      <article class="card"><h3>Officer record not linked</h3><p class="muted">Ask HR or an SHR to link your portal account to your officer record. Your percentage, rank, and infraction history will appear here once linked.</p></article>`;
  }
  const infractions = state.adjustments.filter((item) => item.officer_id === officer.id && item.action_type === "infraction");
  const requests = state.commendationRequests.filter((item) => item.officer_id === officer.id);
  const reasons = state.reasons.filter((item) => item.kind === "commendation");
  const infractionRows = infractions.length
    ? `<div class="list-stack">${infractions.map((item) => `<div class="list-row"><div class="list-main"><strong>${escapeHtml(item.reason || "Infraction")}</strong><small>${escapeHtml(fmtDate(item.created_at, true))}</small></div><span class="badge red">−${escapeHtml(item.points)} points</span></div>`).join("")}</div>`
    : emptyState("No infractions", "Your infraction history will appear here.", "✓");
  const requestRows = requests.length
    ? `<div class="list-stack">${requests.map((request) => `<div class="list-row"><div class="list-main"><strong>${escapeHtml(request.reason?.label || "Commendation request")}</strong><small>${escapeHtml(request.details || "No details provided")} · ${escapeHtml(fmtDate(request.created_at))}</small></div><span class="badge ${request.status === "approved" ? "green" : request.status === "rejected" ? "red" : "amber"}">${escapeHtml(titleCase(request.status))}</span></div>`).join("")}</div>`
    : emptyState("No requests yet", "Submit a commendation request for your recent service.", "★");
  return `<div class="page-heading"><div><div class="eyebrow">Personnel workspace</div><h2>Officer dashboard</h2><p>Your account and personnel status.</p></div></div>
    <div class="officer-dashboard-grid">
      <article class="card officer-identity-card">
        <div class="officer-card-header">${profileAvatar(officer.name, state.profile?.avatar_url, "officer-avatar")}<div><h3>${escapeHtml(officer.name)}</h3><p>${escapeHtml(officer.callsign || "No callsign")}</p></div><span class="badge ${String(officer.status).toLowerCase() === "active" ? "green" : ""}">${escapeHtml(officer.status || "Active")}</span></div>
        <div class="detail-grid officer-identity-details">
          <div class="detail-item"><label>Username</label><strong>@${escapeHtml(state.profile?.username || "—")}</strong><small>${escapeHtml(state.profile?.display_name || "Officer")}</small></div>
          <div class="detail-item"><label>Rank</label><strong>${escapeHtml(officer.rank?.name || "Unranked")}</strong></div>
          <div class="detail-item"><label>Personnel percentage</label><strong>${scoreMarkup(officer.score_percent, true)}</strong></div>
          <label class="quota-toggle"><input type="checkbox" data-action="met-quota" data-id="${escapeHtml(officer.id)}" ${officer.met_quota ? "checked" : ""}><span><strong>Met quota ?</strong><small>Mark your quota status for this period.</small></span></label>
        </div>
      </article>
      <article class="card"><div class="card-title-row"><div><h3>Infraction history</h3><p>Your recorded infractions</p></div><span class="badge">${infractions.length} total</span></div>${infractionRows}</article>
      <article class="card"><div class="card-title-row"><div><h3>Request a commendation</h3><p>Choose a reason and describe the service.</p></div></div>
        ${reasons.length ? `<form id="commendation-request-form" class="form-stack">
          <div class="field"><label for="request-reason">Commendation reason *</label><select id="request-reason" name="reason_id" required><option value="">Choose a reason</option>${reasons.map((reason) => `<option value="${escapeHtml(reason.id)}">${escapeHtml(reason.label)} (+${escapeHtml(reason.points)} points)</option>`).join("")}</select></div>
          <div class="field"><label for="request-details">Details</label><textarea id="request-details" name="details" maxlength="500" placeholder="Describe the service you are requesting recognition for"></textarea></div>
          <button class="button" type="submit">Submit request</button>
        </form>` : `<div class="notice info">No commendation reasons are configured. Ask HR or an SHR to add one.</div>`}
      </article>
      <article class="card"><div class="card-title-row"><div><h3>My commendation requests</h3><p>Request status and history</p></div></div>${requestRows}</article>
    </div>`;
}

function renderCommendationRequestReviews() {
  if (!isManager()) return "";
  const pending = state.commendationRequests.filter((request) => request.status === "pending");
  const rows = pending.length
    ? `<div class="list-stack">${pending.map((request) => `<div class="list-row">
        <div class="list-main"><strong>${escapeHtml(request.officer?.name || "Officer")} · ${escapeHtml(request.reason?.label || "Commendation")}</strong><small>${escapeHtml(request.details || "No details provided")} · requested ${escapeHtml(fmtDate(request.created_at))}</small></div>
        <div class="heading-actions"><button class="button small-button" data-action="commendation-review" data-id="${escapeHtml(request.id)}" data-status="approved">Approve</button><button class="button secondary small-button" data-action="commendation-review" data-id="${escapeHtml(request.id)}" data-status="rejected">Decline</button></div>
      </div>`).join("")}</div>`
    : emptyState("No pending requests", "New officer commendation requests will appear here.", "✓");
  return `<article class="card"><div class="card-title-row"><div><h3>Commendation requests</h3><p>Approval records the configured commendation and updates the officer’s percentage.</p></div><span class="badge">${pending.length} pending</span></div>${rows}</article>`;
}

function filteredOfficers() {
  const query = state.search.trim().toLowerCase();
  return state.officers.filter((officer) => {
    const matchesStatus = state.statusFilter === "all" || String(officer.status || "").toLowerCase() === state.statusFilter;
    const fields = [officer.name, officer.callsign, officer.rank?.name, officer.unit, officer.status].join(" ").toLowerCase();
    return matchesStatus && (!query || fields.includes(query));
  }).sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

function renderOfficers() {
  return `<div class="page-heading"><div><div class="eyebrow">Personnel records</div><h2>Officer directory</h2><p>Choose an officer, then use Infraction or Commendation on their row to adjust points.</p></div><div class="heading-actions"><button class="button secondary" data-action="print-roster">▤ Print roster / Save as PDF</button>${isManager() ? `<button class="button" data-action="officer-add">＋ Add officer</button>` : ""}</div></div>
    <article class="card"><div class="toolbar">
      <div class="search"><span aria-hidden="true">⌕</span><input class="toolbar-control" id="officer-search" type="search" value="${escapeHtml(state.search)}" placeholder="Search name, callsign, rank or unit" aria-label="Search officers"></div>
      <select class="toolbar-control" id="status-filter" aria-label="Filter by status"><option value="all" ${state.statusFilter === "all" ? "selected" : ""}>All statuses</option><option value="active" ${state.statusFilter === "active" ? "selected" : ""}>Active</option><option value="on leave" ${state.statusFilter === "on leave" ? "selected" : ""}>On leave</option><option value="inactive" ${state.statusFilter === "inactive" ? "selected" : ""}>Inactive</option></select>
    </div><div id="officer-results">${officerTable(filteredOfficers())}</div></article>`;
}

function renderLogs() {
  if (!isManager()) return `<div class="access-denied">You do not have permission to view change logs.</div>`;
  return `<div class="page-heading"><div><div class="eyebrow">Accountability</div><h2>Change Logs</h2><p>Officer record changes, infraction deductions, and commendation points.</p></div></div>
    <article class="card"><div class="card-title-row"><div><h3>Activity history</h3><p>Most recent activity appears first.</p></div></div>
      ${state.logs.length ? `<div class="list-stack">${state.logs.map((log) => `<div class="log-entry"><div class="log-icon">${log.action === "infraction" ? "−" : log.action === "commendation" ? "+" : log.action === "star_award" ? "★" : "↻"}</div><div class="log-body"><strong>${escapeHtml(log.summary || titleCase(log.action))}</strong><p>${escapeHtml(log.officer?.name || "Department")} ${log.officer?.callsign ? `(${escapeHtml(log.officer.callsign)})` : ""} · by ${escapeHtml(log.actor?.display_name || "Staff")}</p><time>${escapeHtml(fmtDate(log.created_at, true))}</time></div></div>`).join("")}</div>` : emptyState("No change logs", "Activity will appear here when staff update officers or record point adjustments.", "↻")}
    </article>`;
}

function renderAccountManagement() {
  if (!isAdmin()) return "";
  const accountRows = state.staffProfiles.map((profile) => {
    const disabled = Boolean(profile.disabled_at);
    const statusBadges = [
      profile.must_change_password ? '<span class="badge amber">Password reset required</span>' : "",
      disabled ? '<span class="badge red">Disabled</span>' : "",
      !profile.username ? '<span class="badge amber">Username setup needed</span>' : ""
    ].filter(Boolean).join(" ");
    const actions = profile.user_id === state.user.id
      ? '<span class="muted small">Manage your password in My Profile</span>'
      : !profile.username
        ? `<button class="button small-button" data-action="legacy-invite" data-id="${escapeHtml(profile.user_id)}">Issue activation code</button>`
        : `<div class="row-actions">
            <button class="button secondary small-button" data-action="account-reset" data-id="${escapeHtml(profile.user_id)}">Reset password</button>
            <button class="button secondary small-button" data-action="account-signout" data-id="${escapeHtml(profile.user_id)}">Force sign out</button>
            <button class="button ${disabled ? "" : "danger"} small-button" data-action="account-disable" data-id="${escapeHtml(profile.user_id)}" data-disabled="${disabled}">${disabled ? "Reactivate" : "Disable"}</button>
          </div>`;
    return `<div class="account-row"><div class="account-identity"><strong>${escapeHtml(profile.display_name || profile.username || "Staff account")}</strong><small>${profile.username ? `@${escapeHtml(profile.username)}` : "Legacy account"} · ${escapeHtml(ROLE_LABELS[profile.role] || profile.role)}</small><div class="account-badges">${statusBadges}</div><small>Last active: ${escapeHtml(fmtDate(profile.last_active_at, true))}</small></div>${actions}</div>`;
  }).join("");
  const inviteRows = state.invites.filter((invite) => !invite.used_at && !invite.revoked_at).map((invite) => {
    const expired = new Date(invite.expires_at).getTime() <= Date.now();
    return `<div class="account-row"><div class="account-identity"><strong>@${escapeHtml(invite.username)} · ${escapeHtml(ROLE_LABELS[invite.role] || invite.role)}</strong><small>${invite.rank_id ? "Rank pre-assigned" : "No rank pre-assigned"} · expires ${escapeHtml(fmtDate(invite.expires_at, true))}${expired ? " · Expired" : ""}</small></div><button class="button secondary small-button" data-action="invite-revoke" data-id="${escapeHtml(invite.id)}" ${expired ? "disabled" : ""}>Revoke</button></div>`;
  }).join("");
  return `<article class="card settings-span"><div class="card-title-row"><div><h3>Accounts and invitations</h3><p>Reset passwords, revoke sessions, disable accounts, and manage one-time invite codes.</p></div></div>
    ${state.inviteFunctionError ? `<div class="notice info">${escapeHtml(state.inviteFunctionError)} Check that <code>portal-auth</code> is deployed and the latest schema is applied.</div>` : ""}
    ${state.newInviteCode ? `<div class="notice success"><strong>Invite code for @${escapeHtml(state.newInvite.username)}</strong><br><code class="invite-code">${escapeHtml(state.newInviteCode)}</code> <button class="button secondary small-button" data-action="invite-copy">Copy invite</button><br>Share this code securely. It is shown only once and expires ${escapeHtml(fmtDate(state.newInvite.expires_at, true))}.</div>` : ""}
    ${state.temporaryPassword ? `<div class="notice success"><strong>Temporary password for @${escapeHtml(state.temporaryPasswordUsername)}</strong><br><code class="invite-code">${escapeHtml(state.temporaryPassword)}</code> <button class="button secondary small-button" data-action="password-copy">Copy password</button><br>Share securely; the next sign-in requires a password change.</div>` : ""}
    <div class="account-list">${accountRows || '<p class="muted small">No portal accounts found.</p>'}</div>
    <h4>Active invite codes</h4><div class="account-list">${inviteRows || '<p class="muted small">No active invite codes.</p>'}</div>
  </article>`;
}

function renderSettings() {
  if (!isAdmin()) return `<div class="access-denied">You do not have permission to manage portal settings.</div>`;
  const rankItems = state.ranks.map((rank) => `<div class="catalog-item"><div><strong>${escapeHtml(rank.name)}</strong><small>Order ${escapeHtml(rank.sort_order ?? 0)}</small></div><button class="button secondary small-button" data-action="rank-delete" data-id="${escapeHtml(rank.id)}" aria-label="Remove ${escapeHtml(rank.name)}">Remove</button></div>`).join("");
  const infractionOptions = state.reasons.filter((reason) => reason.kind === "infraction").map((reason) => `<div class="catalog-item"><div><strong>${escapeHtml(reason.label)}</strong><small>−${escapeHtml(reason.points)} points</small></div><button class="button secondary small-button" data-action="reason-delete" data-id="${escapeHtml(reason.id)}">Remove</button></div>`).join("");
  const commendationOptions = state.reasons.filter((reason) => reason.kind === "commendation").map((reason) => `<div class="catalog-item"><div><strong>${escapeHtml(reason.label)}</strong><small>+${escapeHtml(reason.points)} points</small></div><button class="button secondary small-button" data-action="reason-delete" data-id="${escapeHtml(reason.id)}">Remove</button></div>`).join("");
  const rankOptions = state.ranks.map((rank) => `<option value="${escapeHtml(rank.id)}">${escapeHtml(rank.name)}</option>`).join("");
  return `<div class="page-heading"><div><div class="eyebrow">Administration</div><h2>Portal settings</h2><p>Configure staff invites and accounts, officer ranks, and point reason lists. To apply points, open Officers and choose an action beside that officer.</p></div></div>
    <div class="settings-grid">
      <article class="card settings-span"><div class="card-title-row"><div><h3>Website access</h3><p>Pause access for everyone except Owners and SHRs.</p></div><span class="badge ${state.siteStatusAvailable ? state.siteStatus.paused ? "amber" : "green" : ""}">${state.siteStatusAvailable ? state.siteStatus.paused ? "Paused" : "Online" : "Setup required"}</span></div>
        ${!state.siteStatusAvailable ? `<div class="notice info">Run the latest <code>supabase/schema.sql</code> to enable secure website pause controls.</div>` : `
        ${state.siteStatus.paused ? `<div class="notice pause-notice"><strong>Website is paused</strong><br>${escapeHtml(state.siteStatus.reason)}</div><button class="button" data-action="site-resume">Resume website</button>` : `
        <form id="site-pause-form" class="form-stack"><div class="field"><label for="site-pause-reason">Reason shown while paused *</label><textarea id="site-pause-reason" name="reason" required maxlength="500" placeholder="Explain why access is temporarily paused"></textarea></div><button class="button danger" type="submit">Pause website</button></form>`}
        `}
      </article>
      <article class="card settings-span"><div class="card-title-row"><div><h3>Create invite code</h3><p>Single-use account codes; no email is sent. Choose a username and role before sharing.</p></div></div>
        <form id="invite-form" class="form-inline">
          <div class="field"><label for="invite-username">Username</label><input id="invite-username" name="username" type="text" required minlength="3" maxlength="24" pattern="[A-Za-z0-9._-]{3,24}" placeholder="department.username"></div>
          <div class="field"><label for="invite-role">Role</label><select id="invite-role" name="role"><option value="officer">Officer</option><option value="hr">HR</option>${selectedRole("owner") ? '<option value="shr">SHR</option><option value="owner">Owner</option>' : ""}</select></div>
          <div class="field"><label for="invite-rank">Pre-assign rank (optional)</label><select id="invite-rank" name="rank_id"><option value="">No rank</option>${rankOptions}</select></div>
          <div class="field"><label for="invite-expiry">Expires in</label><select id="invite-expiry" name="expiry_days"><option value="1">1 day</option><option value="3">3 days</option><option value="7" selected>7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></div>
          <button class="button" type="submit">Create invite</button></form>
        <div class="notice info role-note">SHR can invite HR and Officer accounts. Owner can invite any role. Codes can be copied once and revoked before use.</div>
      </article>
      ${renderAccountManagement()}
      <article class="card"><div class="card-title-row"><div><h3>Officer ranks</h3><p>Manage the rank options in officer records.</p></div></div>
        <form id="rank-form" class="form-inline"><div class="field"><label for="rank-name">Rank name</label><input id="rank-name" name="name" required maxlength="60" placeholder="e.g. Sergeant"></div><div class="field"><label for="rank-order">Display order</label><input id="rank-order" name="sort_order" type="number" min="0" max="999" value="0"></div><button class="button" type="submit">Add rank</button></form>
        <div class="catalog-list">${rankItems || `<div class="muted small">No ranks added yet. Add the department’s rank options above.</div>`}</div>
      </article>
      <article class="card"><div class="card-title-row"><div><h3>Infraction reasons</h3><p>Each selected infraction deducts its configured points.</p></div></div>
        <form id="infraction-form" class="form-inline"><div class="field"><label for="infraction-label">Reason</label><input id="infraction-label" name="label" required maxlength="90" placeholder="e.g. Unprofessional conduct"></div><div class="field"><label for="infraction-points">Points to remove</label><input id="infraction-points" name="points" type="number" min="1" max="100" required placeholder="5"></div><button class="button" type="submit">Add reason</button></form>
        <div class="catalog-list">${infractionOptions || `<div class="muted small">No infraction reasons configured.</div>`}</div>
      </article>
      <article class="card settings-span"><div class="card-title-row"><div><h3>Commendation reasons</h3><p>Each selected commendation adds its configured points.</p></div></div>
        <form id="commendation-form" class="form-inline"><div class="field"><label for="commendation-label">Reason</label><input id="commendation-label" name="label" required maxlength="90" placeholder="e.g. Excellent service"></div><div class="field"><label for="commendation-points">Points to add</label><input id="commendation-points" name="points" type="number" min="1" max="100" required placeholder="5"></div><button class="button" type="submit">Add reason</button></form>
        <div class="catalog-list">${commendationOptions || `<div class="muted small">No commendation reasons configured.</div>`}</div>
      </article>
      <article class="card settings-span"><div class="card-title-row"><div><h3>Score policy</h3><p>Every officer starts at 100%; changes are capped at 0–100%.</p></div></div><div class="notice info">Officers with a score strictly below 85% are flagged. An officer at exactly 85% is not below the threshold. Supabase enforces the score changes and staff permissions.</div></article>
    </div>`;
}

function renderProfile() {
  const profile = state.profile;
  const displayName = profile?.display_name || "";
  return `<div class="page-heading"><div><div class="eyebrow">Account</div><h2>My profile</h2><p>Update the name and picture shown in the personnel portal.</p></div></div>
    <div class="profile-grid">
      <article class="card profile-card">
        <div class="profile-preview">${profileAvatar(displayName, profile?.avatar_url, "profile-avatar")}<div><strong>${escapeHtml(displayName)}</strong><small>${escapeHtml(ROLE_LABELS[profile?.role] || "Member")} · @${escapeHtml(profile?.username || "")}</small></div></div>
        ${!state.profileSchemaReady ? '<div class="notice info">Profile editing needs the latest Supabase schema. An Owner must run <code>supabase/schema.sql</code>.</div>' : `
        ${state.profileAvatarError ? `<div class="notice error">${escapeHtml(state.profileAvatarError)}</div>` : ""}
        <form id="profile-form" class="form-stack">
          <div class="field"><label for="profile-display-name">Display name</label><input id="profile-display-name" name="display_name" required maxlength="100" value="${escapeHtml(displayName)}" autocomplete="name"></div>
          <div class="field"><label for="profile-contact">Contact handle (optional)</label><input id="profile-contact" name="contact_handle" maxlength="120" value="${escapeHtml(profile?.contact_handle || "")}" placeholder="Optional contact"></div>
          <div class="field"><label for="profile-discord">Discord handle (optional)</label><input id="profile-discord" name="discord_handle" maxlength="80" value="${escapeHtml(profile?.discord_handle || "")}" placeholder="Discord username"></div>
          <div class="field"><label for="profile-roblox">Roblox username (optional)</label><input id="profile-roblox" name="roblox_username" maxlength="80" value="${escapeHtml(profile?.roblox_username || "")}" placeholder="Roblox username"></div>
          <button class="button" type="submit">Save profile</button>
        </form>
        `}
      </article>
      <article class="card profile-card">
        <div class="card-title-row"><div><h3>Change my password</h3><p>Enter your current password to set a new one. You’ll sign in again after saving.</p></div></div>
        <form id="password-change-form" class="form-stack">
          <div class="field"><label for="current-password">Current password</label><input id="current-password" name="current_password" type="password" autocomplete="current-password" required></div>
          <div class="field"><label for="profile-new-password">New password</label><input id="profile-new-password" name="new_password" type="password" autocomplete="new-password" required minlength="10" placeholder="At least 10 characters"></div>
          <div class="field"><label for="profile-confirm-password">Confirm new password</label><input id="profile-confirm-password" name="confirm_password" type="password" autocomplete="new-password" required minlength="10"></div>
          <div id="profile-password-error" class="hidden" role="status"></div>
          <button class="button" type="submit">Change password</button>
        </form>
      </article>
      <article class="card profile-card">
        <div class="card-title-row"><div><h3>Profile picture</h3><p>Choose a JPG, PNG, or WebP image up to 3 MB.</p></div></div>
        ${state.profileSchemaReady ? `
        <form id="avatar-form" class="form-stack">
          <div class="field"><label for="profile-avatar-file">Upload a picture</label><input id="profile-avatar-file" name="avatar" type="file" accept="image/jpeg,image/png,image/webp" required><small>Your picture is stored privately and visible to signed-in portal users.</small></div>
          <button class="button" type="submit">Change profile picture</button>
        </form>
        ` : '<div class="muted small">Unavailable until the Supabase schema is updated.</div>'}
      </article>
    </div>`;
}

function renderCurrentView() {
  switch (state.view) {
    case "officers": return renderOfficers();
    case "logs": return renderLogs();
    case "profile": return renderProfile();
    case "settings": return renderSettings();
    default: return renderDashboard();
  }
}

function render() {
  const app = document.getElementById("app");
  if (state.user && state.siteAccessBlocked) {
    app.innerHTML = renderPauseBlocked();
    return;
  }
  if (!state.user || !state.profile) {
    app.innerHTML = renderAuth(state.authMessage);
    return;
  }
  if (state.profile.must_change_password) {
    app.innerHTML = renderAccountGate("password");
    return;
  }
  if (!state.profile.username) {
    app.innerHTML = renderAccountGate("username");
    return;
  }
  if (state.profile?.role === "officer" && ["officers", "logs", "settings"].includes(state.view)) state.view = "dashboard";
  if (state.view === "settings" && !isAdmin()) state.view = "dashboard";
  if (state.view === "logs" && !isManager()) state.view = "dashboard";
  app.innerHTML = appFrame();
  bindViewEvents();
}

async function fetchAppData() {
  const client = state.supabase;
  const siteStatusResult = await client.rpc("get_site_status");
  if (siteStatusResult.error) {
    const missingPauseSchema = ["PGRST202", "42883"].includes(siteStatusResult.error.code);
    if (!missingPauseSchema) throw siteStatusResult.error;
    state.siteStatus = { paused: false, reason: "" };
    state.siteStatusAvailable = false;
    state.siteAccessBlocked = false;
  } else {
    state.siteStatusAvailable = true;
    const siteStatus = Array.isArray(siteStatusResult.data) ? siteStatusResult.data[0] : siteStatusResult.data;
    state.siteStatus = { paused: Boolean(siteStatus?.paused), reason: siteStatus?.reason || "" };
    state.siteAccessBlocked = state.siteStatus.paused && !siteStatus?.access_allowed;
    if (state.siteAccessBlocked) {
      state.profile = null;
      render();
      return;
    }
  }
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const profileResult = await client.from("profiles")
    .select("user_id,username,display_name,role,avatar_path,officer_id,assigned_rank_id,contact_handle,discord_handle,roblox_username,must_change_password,disabled_at,last_active_at")
    .eq("user_id", state.user.id).single();
  state.profileSchemaReady = true;
  if (profileResult.error) throw profileResult.error;
  state.profile = profileResult.data;
  const manager = isManager();
  const officerFilterId = state.profile.officer_id || "00000000-0000-0000-0000-000000000000";
  let officersQuery = client.from("officers").select("*, rank:rank_catalog(id,name,sort_order)").order("name");
  let adjustmentsQuery = client.from("officer_adjustments").select("id,officer_id,action_type,reason,points,created_at").order("created_at", { ascending: false }).limit(100);
  let adjustmentCountQuery = client.from("officer_adjustments").select("id", { count: "exact", head: true }).gte("created_at", weekAgo);
  if (!manager) {
    officersQuery = officersQuery.eq("id", officerFilterId);
    adjustmentsQuery = adjustmentsQuery.eq("officer_id", officerFilterId);
    adjustmentCountQuery = adjustmentCountQuery.eq("officer_id", officerFilterId);
  }
  const [officersResult, ranksResult, reasonsResult, logsResult, adjustmentsResult, adjustmentCountResult, requestsResult, staffProfilesResult] = await Promise.all([
    officersQuery,
    client.from("rank_catalog").select("id,name,sort_order").order("sort_order").order("name"),
    client.from("reason_catalog").select("id,kind,label,points").order("kind").order("label"),
    manager
      ? client.from("change_logs").select("id,officer_id,actor_id,action,summary,created_at,officer:officers(name,callsign),actor:profiles!change_logs_actor_id_fkey(display_name)").order("created_at", { ascending: false }).limit(30)
      : Promise.resolve({ data: [], error: null }),
    adjustmentsQuery,
    adjustmentCountQuery,
    client.from("commendation_requests").select("id,officer_id,requester_id,reason_id,details,status,created_at,officer:officers(name,callsign),reason:reason_catalog(label,points)").order("created_at", { ascending: false }).limit(100),
    manager
      ? client.from("profiles").select("user_id,username,display_name,role,officer_id,assigned_rank_id,must_change_password,disabled_at,last_active_at,created_at").order("display_name")
      : Promise.resolve({ data: [], error: null })
  ]);
  const requiredResults = [officersResult, ranksResult, reasonsResult, logsResult, adjustmentsResult, adjustmentCountResult, requestsResult, staffProfilesResult];
  const failure = requiredResults.find((result) => result.error);
  if (failure) throw failure.error;
  state.profile = { ...profileResult.data, avatar_url: "" };
  state.profileAvatarError = "";
  if (state.profile.avatar_path) {
    try {
      const { data, error } = await client.storage.from("profile-avatars").createSignedUrl(state.profile.avatar_path, 86400);
      if (error) throw error;
      state.profile.avatar_url = data.signedUrl;
    } catch (error) {
      state.profileAvatarError = `Profile picture could not be loaded. ${error.message || ""}`;
    }
  }
  state.officers = officersResult.data || [];
  state.ranks = ranksResult.data || [];
  state.reasons = reasonsResult.data || [];
  state.logs = logsResult.data || [];
  state.adjustments = adjustmentsResult.data || [];
  state.commendationRequests = requestsResult.data || [];
  state.staffProfiles = staffProfilesResult.data || [];
  state.adjustmentsWeekCount = adjustmentCountResult.count || 0;
  state.inviteFunctionError = "";
  state.invites = [];
  if (isAdmin()) {
    try {
      const result = await invokePortalAuth({ action: "list_invites" });
      state.invites = result.invites || [];
    } catch (error) {
      state.inviteFunctionError = error.message || "The secure account service is unavailable.";
    }
  }
  render();
}

async function startAuthenticatedApp(user) {
  state.user = user;
  state.authMessage = "";
  state.authMessageType = "error";
  try {
    await fetchAppData();
  } catch (error) {
    state.user = null;
    state.profile = null;
    const { error: signOutError } = await state.supabase.auth.signOut();
    state.authMessage = "Your account is not provisioned for this portal or the backend policy setup is incomplete. Contact an Owner.";
    render();
    if (signOutError) toast(signOutError.message, "error");
  }
}

async function refreshData() {
  await fetchAppData();
}

async function syncSiteStatus() {
  if (!state.supabase || !state.siteStatusAvailable) return;
  const { data, error } = await state.supabase.rpc("get_site_status");
  if (error) {
    console.error("Could not refresh website access status:", error);
    return;
  }
  const status = Array.isArray(data) ? data[0] : data;
  const nextStatus = { paused: Boolean(status?.paused), reason: status?.reason || "" };
  const blocked = nextStatus.paused && !status?.access_allowed;
  const changed = nextStatus.paused !== state.siteStatus.paused
    || nextStatus.reason !== state.siteStatus.reason
    || blocked !== state.siteAccessBlocked;
  state.siteStatus = nextStatus;
  state.siteAccessBlocked = blocked;
  if (!changed) return;
  if (blocked) {
    state.profile = null;
    render();
  } else if (state.user && !state.profile) {
    await fetchAppData();
  } else if (state.user) {
    render();
  } else {
    render();
  }
}

function bindViewEvents() {
  const search = document.getElementById("officer-search");
  const filter = document.getElementById("status-filter");
  if (search) search.addEventListener("input", () => {
    state.search = search.value;
    const results = document.getElementById("officer-results");
    if (results) results.innerHTML = officerTable(filteredOfficers());
  });
  if (filter) filter.addEventListener("change", () => {
    state.statusFilter = filter.value;
    const results = document.getElementById("officer-results");
    if (results) results.innerHTML = officerTable(filteredOfficers());
  });
}

function showDialog(title, subtitle, content, options = {}) {
  const root = document.getElementById("overlay-root");
  if (!root) return;
  root.innerHTML = `<div class="dialog-backdrop" data-action="backdrop"><section class="dialog ${options.wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
    <div class="dialog-head"><div><h2 id="dialog-title">${escapeHtml(title)}</h2><p>${escapeHtml(subtitle)}</p></div><button class="dialog-close" data-action="dialog-close" aria-label="Close dialog">×</button></div>${content}</section></div>`;
}

function closeDialog() {
  const root = document.getElementById("overlay-root");
  if (root) root.innerHTML = "";
}

function officerForm(officer = null) {
  if (!isManager()) return;
  const ranks = state.ranks.map((rank) => `<option value="${escapeHtml(rank.id)}" ${officer?.rank_id === rank.id ? "selected" : ""}>${escapeHtml(rank.name)}</option>`).join("");
  const linkedProfile = state.staffProfiles.find((profile) => profile.officer_id === officer?.id);
  const profileOptions = state.staffProfiles.filter((profile) => profile.role === "officer" && (!profile.officer_id || profile.officer_id === officer?.id))
    .map((profile) => `<option value="${escapeHtml(profile.user_id)}" ${linkedProfile?.user_id === profile.user_id ? "selected" : ""}>${escapeHtml(profile.display_name)} · ${escapeHtml(ROLE_LABELS[profile.role] || "Member")}</option>`).join("");
  showDialog(officer ? "Edit officer" : "Add officer", "Maintain a department personnel record.", `<form id="officer-form" class="form-grid">
    <div class="field"><label for="officer-name">Full name *</label><input id="officer-name" name="name" required maxlength="120" value="${escapeHtml(officer?.name)}" placeholder="Officer name"></div>
    <div class="field"><label for="officer-callsign">Callsign *</label><input id="officer-callsign" name="callsign" required maxlength="32" value="${escapeHtml(officer?.callsign)}" placeholder="e.g. 1-Adam-12"></div>
    <div class="field"><label for="officer-rank">Rank</label><select id="officer-rank" name="rank_id"><option value="">Select a rank</option>${ranks}</select>${state.ranks.length ? "" : `<small>Add rank options in Settings first.</small>`}</div>
    <div class="field"><label for="officer-unit">Unit / division</label><input id="officer-unit" name="unit" maxlength="80" value="${escapeHtml(officer?.unit)}" placeholder="e.g. Patrol"></div>
    <div class="field"><label for="officer-status">Status</label><select id="officer-status" name="status">${["Active","On Leave","Inactive"].map((status) => `<option value="${status}" ${String(officer?.status || "Active") === status ? "selected" : ""}>${status}</option>`).join("")}</select></div>
    <div class="field"><label for="officer-portal-user">Linked portal account</label><select id="officer-portal-user" name="portal_user_id"><option value="">No linked account</option>${profileOptions}</select><small>Links a sign-in account to this officer dashboard.</small></div>
    <div class="field full"><label for="officer-notes">Personnel notes</label><textarea id="officer-notes" name="notes" maxlength="2000" placeholder="Optional roleplay personnel notes">${escapeHtml(officer?.notes)}</textarea></div>
    <div class="dialog-actions full"><button type="button" class="button secondary" data-action="dialog-close">Cancel</button><button class="button" type="submit">${officer ? "Save changes" : "Add officer"}</button></div>
  </form>`, { wide: true });
  const form = document.getElementById("officer-form");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const payload = {
      name: String(data.get("name") || "").trim(),
      callsign: String(data.get("callsign") || "").trim(),
      rank_id: String(data.get("rank_id") || "") || null,
      unit: String(data.get("unit") || "").trim() || null,
      status: String(data.get("status") || "Active"),
      notes: String(data.get("notes") || "").trim() || null
    };
    const portalUserId = String(data.get("portal_user_id") || "") || null;
    if (!payload.name || !payload.callsign) {
      toast("Enter an officer name and callsign.", "error");
      return;
    }
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    let savedOfficerId = null;
    try {
      const result = officer
        ? await state.supabase.from("officers").update(payload).eq("id", officer.id).select("id").single()
        : await state.supabase.from("officers").insert(payload).select("id").single();
      if (result.error) throw result.error;
      savedOfficerId = result.data.id;
      const { error: linkError } = await state.supabase.rpc("assign_profile_to_officer", {
        p_user_id: portalUserId,
        p_officer_id: savedOfficerId
      });
      if (linkError) throw linkError;
      closeDialog();
      try {
        await refreshData();
      } catch (error) {
        return reportError(error, "Officer record saved, but the latest data could not be refreshed. Reload the page to see it.");
      }
      toast(officer ? "Officer record updated." : "Officer added.");
    } catch (error) {
      submit.disabled = false;
      if (savedOfficerId) {
        closeDialog();
        try {
          await refreshData();
        } catch (refreshError) {
          return reportError(refreshError, "Officer saved, but account linking failed and the roster could not refresh.");
        }
        return reportError(error, "Officer saved, but the portal account was not linked. Edit the record to retry.");
      }
      reportError(error, "Could not save the officer record.");
    }
  });
}

function officerDetail(officerId) {
  const officer = state.officers.find((item) => item.id === officerId);
  if (!officer) return;
  const linkedProfile = state.staffProfiles.find((profile) => profile.officer_id === officer.id);
  const score = Number(officer.score_percent || 0);
  const adjustments = state.adjustments.filter((item) => item.officer_id === officer.id).slice(0, 6);
  const adjustmentHistory = adjustments.length ? `<div class="list-stack">${adjustments.map((item) => `<div class="list-row"><div class="list-main"><strong>${escapeHtml(item.reason || titleCase(item.action_type))}</strong><small>${escapeHtml(titleCase(item.action_type))} · ${escapeHtml(fmtDate(item.created_at))}</small></div><span class="badge ${item.action_type === "infraction" ? "red" : "green"}">${item.action_type === "infraction" ? "−" : "+"}${escapeHtml(item.points)}</span></div>`).join("")}</div>` : `<div class="muted small">No adjustments recorded.</div>`;
  showDialog(officer.name, `${officer.callsign || "No callsign"} · ${officer.rank?.name || "Unranked"}`, `<div class="officer-card-header"><div class="officer-avatar">${escapeHtml(initials(officer.name))}</div><div><h3>${escapeHtml(officer.name)}</h3><p>${escapeHtml(officer.callsign || "No callsign")}</p></div><span class="badge ${String(officer.status).toLowerCase() === "active" ? "green" : ""}">${escapeHtml(officer.status || "Active")}</span></div>
    <div class="officer-score-card"><div><div class="eyebrow">Personnel score</div>${scoreMarkup(score, true)}<div class="small ${score < 85 ? "score low" : "muted"}">Officer is below 85%: <strong>${score < 85 ? "Yes" : "No"}</strong></div></div><div class="score-meter"><span class="${scoreState(score)}" style="width:${Math.max(0, Math.min(100, score))}%"></span></div></div>
    <div class="detail-grid">
      <div class="detail-item"><label>Rank</label><strong>${escapeHtml(officer.rank?.name || "Unranked")}</strong></div><div class="detail-item"><label>Unit / division</label><strong>${escapeHtml(officer.unit || "—")}</strong></div>
      <div class="detail-item"><label>Stars awarded</label><strong>${"★".repeat(Number(officer.stars || 0)) || "—"}</strong>${canAwardStars() ? `<button class="button secondary small-button" data-action="star-award" data-id="${escapeHtml(officer.id)}" ${Number(officer.stars || 0) >= 5 ? "disabled title=\"Maximum of five stars\"" : ""}>★ Award star</button>` : `<small>Stars are awarded by HR or SHR.</small>`}</div><div class="detail-item"><label>Record updated</label><strong>${escapeHtml(fmtDate(officer.updated_at, true))}</strong></div>
      <div class="detail-item" style="grid-column:1/-1"><label>Personnel notes</label><strong>${escapeHtml(officer.notes || "No notes.")}</strong></div>
    </div>
    ${isAdmin() && linkedProfile ? `<div class="account-row"><div class="account-identity"><strong>Portal account: @${escapeHtml(linkedProfile.username || "username not set")}</strong><small>${escapeHtml(ROLE_LABELS[linkedProfile.role] || linkedProfile.role)} · Last active ${escapeHtml(fmtDate(linkedProfile.last_active_at, true))}</small>${linkedProfile.must_change_password ? '<span class="badge amber">Password reset required</span>' : ""}${linkedProfile.disabled_at ? '<span class="badge red">Disabled</span>' : ""}</div><div class="row-actions">${linkedProfile.username ? `<button class="button secondary small-button" data-action="account-reset" data-id="${escapeHtml(linkedProfile.user_id)}">Reset password</button><button class="button secondary small-button" data-action="account-signout" data-id="${escapeHtml(linkedProfile.user_id)}">Force sign out</button><button class="button ${linkedProfile.disabled_at ? "" : "danger"} small-button" data-action="account-disable" data-id="${escapeHtml(linkedProfile.user_id)}" data-disabled="${Boolean(linkedProfile.disabled_at)}">${linkedProfile.disabled_at ? "Reactivate" : "Disable"}</button>` : `<button class="button small-button" data-action="legacy-invite" data-id="${escapeHtml(linkedProfile.user_id)}">Issue activation code</button>`}</div></div>` : ""}
    <div style="margin-top:20px"><div class="card-title-row"><div><h3>Infraction and commendation history</h3><p>Recent point adjustments</p></div>${isManager() ? `<div class="heading-actions"><button class="button secondary small-button" data-action="adjustment" data-kind="infraction" data-id="${escapeHtml(officer.id)}">Add Infraction</button><button class="button small-button" data-action="adjustment" data-kind="commendation" data-id="${escapeHtml(officer.id)}">Add Commendation</button></div>` : ""}</div>${adjustmentHistory}</div>
    ${isManager() ? `<div class="dialog-actions"><button class="button secondary" data-action="dialog-close">Close</button><button class="button" data-action="officer-edit" data-id="${escapeHtml(officer.id)}">Edit officer</button></div>` : `<div class="dialog-actions"><button class="button secondary" data-action="dialog-close">Close</button></div>`}
  `, { wide: true });
}

function adjustmentForm(officerId, kind, returnToDetail = false) {
  if (!isManager()) return;
  const officer = state.officers.find((item) => item.id === officerId);
  const reasons = state.reasons.filter((item) => item.kind === kind);
  if (!officer) return;
  if (!reasons.length) {
    closeDialog();
    if (returnToDetail) officerDetail(officerId);
    toast(`No ${kind} reasons are configured. Ask an Owner or SHR to add them in Settings.`, "error");
    return;
  }
  showDialog(kind === "infraction" ? "Add Infraction" : "Add Commendation", `${officer.name} · ${officer.callsign || "No callsign"}`, `<form id="adjustment-form" class="form-stack">
    <div class="notice ${kind === "infraction" ? "error" : "success"}">${kind === "infraction" ? "Points will be removed from" : "Points will be added to"} this officer’s current score. Score changes are capped at 0–100%.</div>
    <div class="field"><label for="adjustment-reason">Select a ${kind} reason *</label><select id="adjustment-reason" name="reasonId" required><option value="">Choose a reason</option>${reasons.map((reason) => `<option value="${escapeHtml(reason.id)}">${escapeHtml(reason.label)} · ${kind === "infraction" ? "−" : "+"}${escapeHtml(reason.points)} points</option>`).join("")}</select></div>
    <div class="dialog-actions"><button type="button" class="button secondary" data-action="adjustment-cancel" data-id="${escapeHtml(officerId)}" data-return-detail="${returnToDetail}">Cancel</button><button class="button" type="submit">Record ${kind === "infraction" ? "infraction" : "commendation"}</button></div>
  </form>`);
  document.getElementById("adjustment-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const reasonId = new FormData(event.currentTarget).get("reasonId");
    const reason = reasons.find((item) => item.id === reasonId);
    if (!reason) {
      toast("Choose a valid reason from the list.", "error");
      return;
    }
    const submit = event.currentTarget.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const { error } = await state.supabase.from("officer_adjustments").insert({
        officer_id: officerId,
        action_type: kind,
        reason_id: reason.id
      });
      if (error) throw error;
      closeDialog();
      try {
        await refreshData();
      } catch (error) {
        return reportError(error, "Adjustment saved, but the latest data could not be refreshed. Reload the page to see it.");
      }
      if (returnToDetail) officerDetail(officerId);
      toast(kind === "infraction" ? "Infraction recorded and score updated." : "Commendation recorded and score updated.");
    } catch (error) {
      submit.disabled = false;
      reportError(error, `Could not record the ${kind}.`);
    }
  });
}

async function awardStar(officerId, returnToDetail = false) {
  if (!canAwardStars()) {
    toast("Only HR or SHR can award stars.", "error");
    return;
  }
  const officer = state.officers.find((item) => item.id === officerId);
  if (!officer) return;
  if (Number(officer.stars || 0) >= 5) {
    toast("This officer already has the maximum of five stars.", "error");
    return;
  }
  try {
    const { error } = await state.supabase.rpc("award_officer_star", { p_officer_id: officerId });
    if (error) throw error;
    try {
      await refreshData();
    } catch (error) {
      return reportError(error, "Star awarded, but the latest data could not be refreshed. Reload the page to see it.");
    }
    if (returnToDetail) officerDetail(officerId);
    toast(`A star was awarded to ${officer.name}.`);
  } catch (error) {
    reportError(error, "Could not award a star.");
  }
}

async function sendInvite(form) {
  if (!canInvite()) return;
  const data = new FormData(form);
  const username = normalizeUsername(data.get("username"));
  const role = String(data.get("role") || "");
  const rankId = String(data.get("rank_id") || "") || null;
  const expiryDays = Number(data.get("expiry_days") || 7);
  if (!validUsername(username) || !["officer", "hr", ...(state.profile.role === "owner" ? ["shr", "owner"] : [])].includes(role)) {
    toast("Enter a valid username and role.", "error");
    return;
  }
  if (rankId && role !== "officer") {
    toast("Only Officer accounts can be assigned an officer rank.", "error");
    return;
  }
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const result = await invokePortalAuth({
      action: "create_invite",
      username,
      role,
      rank_id: rankId,
      expiry_days: expiryDays
    });
    state.newInviteCode = result.invite_code;
    state.newInvite = result.invite;
    form.reset();
    await refreshData();
    toast(`Single-use invite created for @${username}. Copy the code before leaving Settings.`);
  } catch (error) {
    reportError(error, "Could not create the invitation.");
  } finally {
    submit.disabled = false;
  }
}

function legacyInviteForm(userId) {
  if (!isAdmin()) return;
  const profile = state.staffProfiles.find((item) => item.user_id === userId);
  if (!profile || profile.username) return;
  const ranks = state.ranks.map((rank) => `<option value="${escapeHtml(rank.id)}" ${profile.assigned_rank_id === rank.id ? "selected" : ""}>${escapeHtml(rank.name)}</option>`).join("");
  showDialog("Issue legacy activation code", `Set a username for ${profile.display_name || "this existing account"}. Its existing role and officer link will be kept.`, `<form id="legacy-invite-form" class="form-stack">
    <div class="field"><label for="legacy-username">Username *</label><input id="legacy-username" name="username" required minlength="3" maxlength="24" pattern="[A-Za-z0-9._-]{3,24}" placeholder="department.username"></div>
    <div class="field"><label>Assigned role</label><input value="${escapeHtml(ROLE_LABELS[profile.role] || profile.role)}" disabled></div>
    ${profile.role === "officer" ? `<div class="field"><label for="legacy-rank">Pre-assign rank (optional)</label><select id="legacy-rank" name="rank_id"><option value="">Keep current officer rank</option>${ranks}</select></div>` : ""}
    <div class="field"><label for="legacy-expiry">Expires in</label><select id="legacy-expiry" name="expiry_days"><option value="1">1 day</option><option value="3">3 days</option><option value="7" selected>7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></div>
    <div class="dialog-actions"><button type="button" class="button secondary" data-action="dialog-close">Cancel</button><button class="button" type="submit">Create code</button></div>
  </form>`);
  const form = document.getElementById("legacy-invite-form");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const username = normalizeUsername(data.get("username"));
    if (!validUsername(username)) return toast("Enter a valid username.", "error");
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const result = await invokePortalAuth({
        action: "create_invite",
        username,
        role: profile.role,
        rank_id: String(data.get("rank_id") || "") || null,
        expiry_days: Number(data.get("expiry_days") || 7),
        target_user_id: userId
      });
      state.newInviteCode = result.invite_code;
      state.newInvite = result.invite;
      closeDialog();
      await refreshData();
      toast(`Activation code created for @${username}. Share it securely.`);
    } catch (error) {
      submit.disabled = false;
      reportError(error, "Could not create the legacy account activation code.");
    }
  });
}

async function managePortalAccount(action, userId, disabled = false) {
  if (!isAdmin()) return;
  const profile = state.staffProfiles.find((item) => item.user_id === userId);
  const username = profile?.username || "this account";
  let message;
  let body;
  if (action === "account-reset") {
    message = `Reset the password for @${username}? A temporary password will be shown once and all sessions will be revoked.`;
    body = { action: "reset_password", target_user_id: userId };
  } else if (action === "account-signout") {
    message = `Revoke all current sessions for @${username}?`;
    body = { action: "force_signout", target_user_id: userId };
  } else {
    const nextDisabled = !disabled;
    message = `${nextDisabled ? "Disable" : "Reactivate"} @${username}?`;
    body = { action: "set_disabled", target_user_id: userId, disabled: nextDisabled };
  }
  if (!window.confirm(message)) return;
  try {
    const result = await invokePortalAuth(body);
    if (result.temporary_password) {
      state.temporaryPassword = result.temporary_password;
      state.temporaryPasswordUsername = result.username;
    } else {
      if (action === "account-reset") toast(`Password reset for @${result.username}.`);
      else if (action === "account-signout") toast(`All sessions revoked for @${username}.`);
      else toast(body.disabled ? `@${username} disabled.` : `@${username} reactivated.`);
    }
    await refreshData();
  } catch (error) {
    reportError(error, "Could not update this account.");
  }
}

async function addCatalogEntry(kind, form) {
  if (!isAdmin()) return;
  const data = new FormData(form);
  const label = String(data.get("label") || data.get("name") || "").trim();
  const points = Number(data.get("points"));
  if (!label || (kind !== "rank" && (!Number.isInteger(points) || points < 1 || points > 100))) {
    toast("Enter a valid name and point amount.", "error");
    return;
  }
  const payload = kind === "rank"
    ? { name: label, sort_order: Number(data.get("sort_order") || 0) }
    : { kind, label, points };
  try {
    const { error } = await state.supabase.from(kind === "rank" ? "rank_catalog" : "reason_catalog").insert(payload);
    if (error) throw error;
    try {
      await refreshData();
    } catch (error) {
      return reportError(error, "Setting saved, but the latest data could not be refreshed. Reload the page to see it.");
    }
    toast(kind === "rank" ? "Rank added." : `${kind === "infraction" ? "Infraction" : "Commendation"} reason added.`);
  } catch (error) {
    reportError(error, "Could not save this setting.");
  }
}

async function deleteCatalogEntry(table, id, label) {
  if (!isAdmin() || !window.confirm(`Remove "${label}" from the available list? Existing officer records and history will remain.`)) return;
  try {
    const { error } = await state.supabase.from(table).delete().eq("id", id);
    if (error) throw error;
    try {
      await refreshData();
    } catch (error) {
      return reportError(error, "List item removed, but the latest data could not be refreshed. Reload the page to see it.");
    }
    toast("List item removed.");
  } catch (error) {
    reportError(error, "Could not remove this list item.");
  }
}

function setTheme() {
  const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("nyc-erlc-theme", theme);
  render();
}

async function copySecret(value, label) {
  try {
    await navigator.clipboard.writeText(value);
    toast(`${label} copied.`);
  } catch {
    toast(`Copy was blocked by the browser. Select and copy the ${label.toLowerCase()} shown on screen.`, "error");
  }
}

async function handleClick(event) {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const { action, view, tab, id, kind, status } = target.dataset;
  if (action === "theme") return setTheme();
  if (action === "menu") return document.getElementById("sidebar")?.classList.toggle("open");
  if (action === "navigate") {
    state.view = view;
    render();
    return;
  }
  if (action === "print-roster") {
    window.print();
    return;
  }
  if (action === "auth-tab") {
    document.querySelectorAll(".auth-switch [role=tab]").forEach((button) => button.setAttribute("aria-selected", String(button === target)));
    document.getElementById("signin-panel")?.classList.toggle("hidden", tab !== "signin");
    document.getElementById("invite-panel")?.classList.toggle("hidden", tab !== "invite");
    document.getElementById("auth-message")?.classList.add("hidden");
    return;
  }
  if (action === "invite-copy") return state.newInviteCode && copySecret(state.newInviteCode, "Invite code");
  if (action === "password-copy") return state.temporaryPassword && copySecret(state.temporaryPassword, "Temporary password");
  if (action === "legacy-invite") return legacyInviteForm(id);
  if (action === "account-reset" || action === "account-signout") return managePortalAccount(action, id);
  if (action === "account-disable") return managePortalAccount(action, id, target.dataset.disabled === "true");
  if (action === "invite-revoke") {
    const invite = state.invites.find((item) => item.id === id);
    if (!invite || !window.confirm(`Revoke the unused invite code for @${invite.username}?`)) return;
    try {
      await invokePortalAuth({ action: "revoke_invite", invite_id: id });
      state.newInviteCode = "";
      state.newInvite = null;
      await refreshData();
      toast(`Invite for @${invite.username} revoked.`);
    } catch (error) {
      reportError(error, "Could not revoke this invite.");
    }
    return;
  }
  if (action === "signout") {
    const { error } = await state.supabase.auth.signOut();
    if (error) return reportError(error, "Could not sign out.");
    state.user = null;
    state.profile = null;
    state.authMessage = "";
    render();
    return;
  }
  if (action === "officer-add") return officerForm();
  if (action === "officer-edit") {
    const officer = state.officers.find((item) => item.id === id);
    closeDialog();
    return officerForm(officer);
  }
  if (action === "officer-detail") {
    closeDialog();
    return officerDetail(id);
  }
  if (action === "adjustment") return adjustmentForm(id, kind, Boolean(target.closest(".dialog")));
  if (action === "adjustment-cancel") {
    closeDialog();
    if (target.dataset.returnDetail === "true") officerDetail(id);
    return;
  }
  if (action === "star-award") return awardStar(id, Boolean(target.closest(".dialog")));
  if (action === "commendation-review") return reviewCommendationRequest(id, status);
  if (action === "site-resume") return setWebsitePause(false);
  if (action === "rank-delete") {
    const rank = state.ranks.find((item) => item.id === id);
    if (rank) return deleteCatalogEntry("rank_catalog", id, rank.name);
  }
  if (action === "reason-delete") {
    const reason = state.reasons.find((item) => item.id === id);
    if (reason) return deleteCatalogEntry("reason_catalog", id, reason.label);
  }
  if (action === "dialog-close") return closeDialog();
  if (action === "backdrop" && event.target === target) return closeDialog();
}

async function handleLogin(form) {
  const data = new FormData(form);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  const message = document.getElementById("auth-message");
  try {
    const result = await invokePortalAuth({
      action: "login",
      username: normalizeUsername(data.get("username")),
      password: String(data.get("password") || "")
    });
    const { data: session, error } = await state.supabase.auth.setSession(result.session);
    if (error) throw error;
    state.user = session.user;
    state.profile = result.profile;
    if (result.must_change_password) return render();
    await startAuthenticatedApp(session.user);
  } catch (error) {
    message.textContent = error.message || "Sign-in failed.";
    message.className = "notice error";
  } finally {
    button.disabled = false;
  }
}

async function handleVerify(form) {
  const data = new FormData(form);
  const username = normalizeUsername(data.get("username"));
  const inviteCode = String(data.get("invite_code") || "").trim();
  const password = String(data.get("password") || "");
  const confirmation = String(data.get("confirm_password") || "");
  const message = document.getElementById("auth-message");
  if (!validUsername(username)) {
    message.textContent = "Username must be 3–24 characters using letters, numbers, dots, underscores, or hyphens.";
    message.className = "notice error";
    return;
  }
  if (!inviteCode) {
    message.textContent = "Enter your invite code.";
    message.className = "notice error";
    return;
  }
  if (password.length < 10 || password !== confirmation) {
    message.textContent = password !== confirmation ? "Passwords do not match." : "Choose a password with at least 10 characters.";
    message.className = "notice error";
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await invokePortalAuth({
      action: "redeem_invite",
      username,
      invite_code: inviteCode,
      password,
      display_name: String(data.get("display_name") || "").trim(),
      contact_handle: String(data.get("contact_handle") || "").trim(),
      discord_handle: String(data.get("discord_handle") || "").trim(),
      roblox_username: String(data.get("roblox_username") || "").trim()
    });
    if (!result.session) {
      state.authMessage = result.message || "Account activated. Sign in with your new username and password.";
      state.authMessageType = "success";
      document.querySelectorAll(".auth-switch [role=tab]").forEach((item) => item.setAttribute("aria-selected", String(item.dataset.tab === "signin")));
      document.getElementById("signin-panel")?.classList.remove("hidden");
      document.getElementById("invite-panel")?.classList.add("hidden");
      message.textContent = state.authMessage;
      message.className = "notice success";
      return;
    }
    const { data: session, error } = await state.supabase.auth.setSession(result.session);
    if (error) throw error;
    await startAuthenticatedApp(session.user);
  } catch (error) {
    message.textContent = error.message || "Invite activation failed.";
    message.className = "notice error";
  } finally {
    button.disabled = false;
  }
}

async function handleSelfMigration(form) {
  const data = new FormData(form);
  const username = normalizeUsername(data.get("username"));
  const error = document.getElementById("gate-error");
  if (!validUsername(username)) {
    error.textContent = "Username must be 3–24 characters using letters, numbers, dots, underscores, or hyphens.";
    error.className = "notice error";
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await invokePortalAuth({ action: "migrate_self", username });
    state.profile = result.profile;
    await fetchAppData();
    toast(`Username @${username} is ready. Your existing password is unchanged.`);
  } catch (caught) {
    error.textContent = caught.message || "Could not update this account.";
    error.className = "notice error";
  } finally {
    button.disabled = false;
  }
}

async function handlePasswordChange(form, forced = false) {
  const data = new FormData(form);
  const currentPassword = String(data.get("current_password") || "");
  const newPassword = String(data.get("new_password") || "");
  const confirmation = String(data.get("confirm_password") || "");
  const error = document.getElementById(forced ? "gate-error" : "profile-password-error");
  if ((!forced || !state.profile?.must_change_password) && !currentPassword) {
    error.textContent = "Enter your current password.";
    error.className = "notice error";
    return;
  }
  if (newPassword.length < 10 || newPassword.length > 200) {
    error.textContent = "Choose a password with at least 10 characters.";
    error.className = "notice error";
    return;
  }
  if (newPassword !== confirmation) {
    error.textContent = "New passwords do not match.";
    error.className = "notice error";
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await invokePortalAuth({
      action: "change_password",
      current_password: currentPassword,
      new_password: newPassword
    });
    await state.supabase.auth.signOut({ scope: "local" });
    state.user = null;
    state.profile = null;
    state.authMessage = result.message || "Password changed. Sign in again with your username and new password.";
    state.authMessageType = "success";
    render();
  } catch (caught) {
    error.textContent = caught.message || "Could not change the password.";
    error.className = "notice error";
  } finally {
    button.disabled = false;
  }
}

async function handleProfileSave(form) {
  const data = new FormData(form);
  const displayName = String(data.get("display_name") || "").trim();
  if (!displayName) return toast("Enter a display name.", "error");
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const { data: updatedProfile, error } = await state.supabase.from("profiles")
      .update({
        display_name: displayName,
        contact_handle: String(data.get("contact_handle") || "").trim() || null,
        discord_handle: String(data.get("discord_handle") || "").trim() || null,
        roblox_username: String(data.get("roblox_username") || "").trim() || null
      })
      .eq("user_id", state.user.id)
      .select("display_name,contact_handle,discord_handle,roblox_username")
      .single();
    if (error) throw error;
    state.profile = { ...state.profile, ...updatedProfile };
    render();
    toast("Display name updated.");
  } catch (error) {
    reportError(error, "Could not update your display name.");
  } finally {
    button.disabled = false;
  }
}

async function handleAvatarUpload(form) {
  const file = new FormData(form).get("avatar");
  if (!(file instanceof File) || !file.size) return toast("Choose an image first.", "error");
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return toast("Choose a JPG, PNG, or WebP image.", "error");
  if (file.size > 3 * 1024 * 1024) return toast("The image must be 3 MB or smaller.", "error");

  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const path = `${state.user.id}/avatar`;
    const bucket = state.supabase.storage.from("profile-avatars");
    const { error: uploadError } = await bucket.upload(path, file, {
      cacheControl: "3600",
      contentType: file.type,
      upsert: true
    });
    if (uploadError) throw uploadError;
    const { error: profileError } = await state.supabase.from("profiles")
      .update({ avatar_path: path })
      .eq("user_id", state.user.id);
    if (profileError) throw profileError;
    state.profile.avatar_path = path;
    state.profileAvatarError = "";
    try {
      const { data, error } = await bucket.createSignedUrl(path, 86400);
      if (error) throw error;
      state.profile.avatar_url = data.signedUrl;
    } catch (error) {
      state.profileAvatarError = `Picture saved, but could not be previewed. ${error.message || ""}`;
    }
    render();
    toast("Profile picture updated.");
  } catch (error) {
    reportError(error, "Could not update your profile picture.");
  } finally {
    button.disabled = false;
  }
}

async function handleQuotaChange(event) {
  const checkbox = event.target;
  if (!(checkbox instanceof HTMLInputElement) || checkbox.dataset.action !== "met-quota") return;
  const officer = state.officers.find((item) => item.id === checkbox.dataset.id);
  if (!officer || state.profile?.role !== "officer" || state.profile.officer_id !== officer.id) {
    checkbox.checked = Boolean(officer?.met_quota);
    return;
  }
  const previousValue = Boolean(officer.met_quota);
  checkbox.disabled = true;
  try {
    const { error } = await state.supabase.from("officers")
      .update({ met_quota: checkbox.checked })
      .eq("id", officer.id);
    if (error) throw error;
    officer.met_quota = checkbox.checked;
    toast("Quota status updated.");
  } catch (error) {
    checkbox.checked = previousValue;
    reportError(error, "Could not update your quota status.");
  } finally {
    checkbox.disabled = false;
  }
}

async function submitCommendationRequest(form) {
  if (state.profile?.role !== "officer" || !state.profile.officer_id) {
    return toast("Your officer account is not linked to an officer record.", "error");
  }
  const data = new FormData(form);
  const reasonId = String(data.get("reason_id") || "");
  if (!state.reasons.some((reason) => reason.id === reasonId && reason.kind === "commendation")) {
    return toast("Choose a valid commendation reason.", "error");
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const { error } = await state.supabase.from("commendation_requests").insert({
      officer_id: state.profile.officer_id,
      requester_id: state.user.id,
      reason_id: reasonId,
      details: String(data.get("details") || "").trim() || null
    });
    if (error) throw error;
    await refreshData();
    toast("Commendation request submitted.");
  } catch (error) {
    button.disabled = false;
    reportError(error, "Could not submit the commendation request.");
  }
}

async function reviewCommendationRequest(requestId, status) {
  if (!isManager() || !["approved", "rejected"].includes(status)) return;
  const request = state.commendationRequests.find((item) => item.id === requestId);
  if (!request) return;
  const verb = status === "approved" ? "approve and award the configured commendation to" : "decline the commendation request from";
  if (!window.confirm(`Are you sure you want to ${verb} ${request.officer?.name || "this officer"}?`)) return;
  try {
    const { error } = await state.supabase.rpc("review_commendation_request", {
      p_request_id: requestId,
      p_status: status
    });
    if (error) throw error;
    await refreshData();
    toast(status === "approved" ? "Request approved and commendation awarded." : "Request declined.");
  } catch (error) {
    reportError(error, "Could not review the commendation request.");
  }
}

async function setWebsitePause(paused, form = null) {
  if (!isAdmin()) return toast("Only the Owner or an SHR can change website access.", "error");
  const reason = paused ? String(new FormData(form).get("reason") || "").trim() : null;
  if (paused && !reason) return toast("Enter a reason before pausing the website.", "error");
  const confirmation = paused
    ? "Pause the website for everyone except Owners and SHRs?"
    : "Resume the website for everyone?";
  if (!window.confirm(confirmation)) return;
  const button = paused
    ? form.querySelector('button[type="submit"]')
    : document.querySelector('[data-action="site-resume"]');
  if (button) button.disabled = true;
  try {
    const { error } = await state.supabase.rpc("set_website_pause", {
      p_paused: paused,
      p_reason: reason
    });
    if (error) throw error;
    state.siteStatus = { paused, reason: paused ? reason : "" };
    render();
    toast(paused ? "Website paused. Owners and SHRs still have access." : "Website resumed.");
  } catch (error) {
    if (button) button.disabled = false;
    reportError(error, "Could not update website access.");
  }
}

async function init() {
  const savedTheme = localStorage.getItem("nyc-erlc-theme");
  if (savedTheme === "dark" || savedTheme === "light") document.documentElement.dataset.theme = savedTheme;
  if (!SUPABASE_CONFIGURED) {
    render();
    document.addEventListener("click", handleClick);
    return;
  }
  try {
    const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
    state.supabase = createClient(CONFIG.url, CONFIG.anonKey, {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: false }
    });
    const { data: statusData, error: statusError } = await state.supabase.rpc("get_site_status");
    if (!statusError) {
      state.siteStatusAvailable = true;
      const status = Array.isArray(statusData) ? statusData[0] : statusData;
      state.siteStatus = { paused: Boolean(status?.paused), reason: status?.reason || "" };
    } else if (["PGRST202", "42883"].includes(statusError.code)) {
      state.siteStatusAvailable = false;
    } else {
      throw statusError;
    }
    if (state.siteStatusAvailable) {
      window.setInterval(syncSiteStatus, 15000);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") syncSiteStatus();
      });
    }
    document.addEventListener("click", handleClick);
    document.addEventListener("change", handleQuotaChange);
    document.addEventListener("submit", async (event) => {
      if (event.target.id === "login-form") {
        event.preventDefault();
        await handleLogin(event.target);
      } else if (event.target.id === "verify-form") {
        event.preventDefault();
        await handleVerify(event.target);
      } else if (event.target.id === "forced-password-form") {
        event.preventDefault();
        await handlePasswordChange(event.target, true);
      } else if (event.target.id === "legacy-migration-form") {
        event.preventDefault();
        await handleSelfMigration(event.target);
      } else if (event.target.id === "profile-form") {
        event.preventDefault();
        await handleProfileSave(event.target);
      } else if (event.target.id === "password-change-form") {
        event.preventDefault();
        await handlePasswordChange(event.target);
      } else if (event.target.id === "avatar-form") {
        event.preventDefault();
        await handleAvatarUpload(event.target);
      } else if (event.target.id === "commendation-request-form") {
        event.preventDefault();
        await submitCommendationRequest(event.target);
      } else if (event.target.id === "site-pause-form") {
        event.preventDefault();
        await setWebsitePause(true, event.target);
      } else if (event.target.id === "invite-form") {
        event.preventDefault();
        await sendInvite(event.target);
      } else if (event.target.id === "rank-form") {
        event.preventDefault();
        await addCatalogEntry("rank", event.target);
      } else if (event.target.id === "infraction-form") {
        event.preventDefault();
        await addCatalogEntry("infraction", event.target);
      } else if (event.target.id === "commendation-form") {
        event.preventDefault();
        await addCatalogEntry("commendation", event.target);
      }
    });
    const { data, error } = await state.supabase.auth.getSession();
    if (error) throw error;
    if (data.session?.user) {
      try {
        const portalSession = await invokePortalAuth({ action: "session" });
        state.user = data.session.user;
        state.profile = portalSession.profile;
        if (portalSession.must_change_password || !portalSession.profile?.username) render();
        else await startAuthenticatedApp(data.session.user);
      } catch (sessionError) {
        await state.supabase.auth.signOut({ scope: "local" });
        state.user = null;
        state.profile = null;
        state.authMessage = sessionError.message || "Your session could not be restored.";
        state.authMessageType = "error";
        render();
      }
    } else render();
  } catch (error) {
    console.error("Supabase initialization failed:", error);
    state.authMessage = `Could not initialize Supabase. Check the project URL/key and network access. ${error.message || ""}`;
    state.authMessageType = "error";
    render();
  }
}

init();