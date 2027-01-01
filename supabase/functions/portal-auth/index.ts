import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, x-supabase-api-version, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" }
  });

const normalizeUsername = (value: unknown) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";
const validUsername = (value: string) => /^[a-z0-9._-]{3,24}$/.test(value);
const syntheticEmail = (username: string) => `${username}@accounts.nypd-erlc.invalid`;
const allowedRoles = ["owner", "shr", "hr", "officer"] as const;
type Role = typeof allowedRoles[number];
type Json = Record<string, unknown>;

function randomHex(bytes: number) {
  const values = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(values, (value) => value.toString(16).padStart(2, "0")).join("");
}

async function hashCode(code: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code.trim()));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

function temporaryPassword() {
  return `${randomHex(16)}aA1!`;
}

function profileForClient(profile: Json) {
  return {
    user_id: profile.user_id,
    username: profile.username,
    display_name: profile.display_name,
    role: profile.role,
    officer_id: profile.officer_id,
    assigned_rank_id: profile.assigned_rank_id,
    must_change_password: profile.must_change_password,
    disabled_at: profile.disabled_at
  };
}

async function parseBody(request: Request): Promise<Json | null> {
  try {
    const value = await request.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
  } catch {
    return null;
  }
}

async function audit(
  admin: SupabaseClient,
  actorId: string,
  target: Json,
  action: string,
  summary: string,
  details: Json = {}
) {
  const { error } = await admin.from("change_logs").insert({
    officer_id: target.officer_id || null,
    actor_id: actorId,
    action,
    summary,
    details: {
      target_user_id: target.user_id || null,
      target_username: target.username || null,
      ...details
    }
  });
  if (error) throw new Error(`The account action completed, but its audit log could not be written: ${error.message}`);
}

function responseError(error: unknown, status = 400) {
  const message = error instanceof Error ? error.message : "The account request could not be completed.";
  return reply(status, { ok: false, error: message });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return reply(405, { ok: false, error: "Method not allowed." });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceRoleKey) {
    return reply(500, { ok: false, error: "Username authentication is not configured. An Owner must deploy portal-auth with the required Supabase secrets." });
  }

  const authorization = request.headers.get("Authorization");
  const accessToken = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : "";
  const anonymous = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const requester = createClient(url, anonKey, {
    global: accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {},
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const input = await parseBody(request);
  if (!input || typeof input.action !== "string") {
    return reply(400, { ok: false, error: "Provide a valid account action." });
  }

  if (input.action === "login") {
    const username = normalizeUsername(input.username);
    const password = typeof input.password === "string" ? input.password : "";
    if (!validUsername(username) || !password || password.length > 200) {
      return reply(400, { ok: false, error: "Enter a valid username and password." });
    }
    const { data: lock, error: lockError } = await admin
      .from("portal_login_limits")
      .select("locked_until")
      .eq("username", username)
      .maybeSingle();
    if (lockError) return reply(503, { ok: false, error: "Login protection is not ready. An Owner must run the latest supabase/schema.sql." });
    if (lock?.locked_until && new Date(lock.locked_until).getTime() > Date.now()) {
      return reply(429, { ok: false, error: "Too many failed attempts. Try again in 15 minutes." });
    }

    const { data: signedIn, error: signInError } = await anonymous.auth.signInWithPassword({
      email: syntheticEmail(username),
      password
    });
    if (signInError || !signedIn.session || !signedIn.user) {
      const { error: failureError } = await admin.rpc("register_portal_login_failure", { p_username: username });
      if (failureError) return reply(503, { ok: false, error: "Login protection is unavailable. An Owner must run the latest supabase/schema.sql." });
      return reply(401, { ok: false, error: "Invalid username or password." });
    }

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("user_id,username,display_name,role,officer_id,assigned_rank_id,must_change_password,disabled_at")
      .eq("user_id", signedIn.user.id)
      .maybeSingle();
    if (profileError || !profile || profile.disabled_at || profile.username !== username) {
      await anonymous.auth.signOut();
      return reply(401, { ok: false, error: "Invalid username or password." });
    }
    const { error: activeError } = await admin.from("profiles")
      .update({ last_active_at: new Date().toISOString() })
      .eq("user_id", signedIn.user.id);
    if (activeError) {
      await anonymous.auth.signOut();
      return reply(503, { ok: false, error: "The account profile is not ready. An Owner must run the latest supabase/schema.sql." });
    }
    const { error: clearError } = await admin.rpc("clear_portal_login_failures", { p_username: username });
    if (clearError) {
      await anonymous.auth.signOut();
      return reply(503, { ok: false, error: "Login protection is unavailable. An Owner must run the latest supabase/schema.sql." });
    }
    return reply(200, {
      ok: true,
      session: {
        access_token: signedIn.session.access_token,
        refresh_token: signedIn.session.refresh_token
      },
      profile: profileForClient(profile),
      must_change_password: Boolean(profile.must_change_password)
    });
  }

  if (input.action === "redeem_invite") {
    const username = normalizeUsername(input.username);
    const inviteCode = typeof input.invite_code === "string" ? input.invite_code.trim() : "";
    const password = typeof input.password === "string" ? input.password : "";
    if (!validUsername(username) || !inviteCode || inviteCode.length > 128 || password.length < 10 || password.length > 200) {
      return reply(400, { ok: false, error: "Enter the invited username, invite code, and a password of at least 10 characters." });
    }
    const codeHash = await hashCode(inviteCode);
    const { data: invite, error: inviteError } = await admin.from("portal_invites")
      .select("id,username,role,rank_id,target_user_id,created_by,expires_at,used_at,revoked_at")
      .eq("code_hash", codeHash)
      .maybeSingle();
    if (inviteError) return reply(503, { ok: false, error: "Invite codes are not configured. An Owner must run the latest supabase/schema.sql." });
    if (!invite || invite.username !== username || invite.used_at || invite.revoked_at || new Date(invite.expires_at).getTime() <= Date.now()) {
      return reply(400, { ok: false, error: "That invite code is invalid, expired, or already used." });
    }

    const email = syntheticEmail(username);
    let userId = invite.target_user_id as string | null;
    let createdNewUser = false;
    if (userId) {
      const { data: existing, error: getUserError } = await admin.auth.admin.getUserById(userId);
      if (getUserError || !existing.user) return reply(409, { ok: false, error: "The existing account could not be found. Ask an Owner or SHR to issue a new invite." });
      const { data: legacyProfile, error: legacyProfileError } = await admin.from("profiles")
        .select("disabled_at")
        .eq("user_id", userId)
        .maybeSingle();
      if (legacyProfileError || !legacyProfile || legacyProfile.disabled_at) {
        return reply(403, { ok: false, error: "This legacy account is disabled or unavailable. Ask an Owner to review its account status." });
      }
      const { error: updateError } = await admin.auth.admin.updateUserById(userId, {
        email,
        email_confirm: true,
        password,
        ban_duration: "none"
      });
      if (updateError) return reply(409, { ok: false, error: "The username is already in use or the existing account could not be activated." });
    } else {
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        password
      });
      if (createError || !created.user) {
        return reply(409, { ok: false, error: "The username is already in use or the account could not be created." });
      }
      userId = created.user.id;
      createdNewUser = true;
    }

    const displayName = typeof input.display_name === "string" ? input.display_name.trim() : "";
    const { data: completed, error: completeError } = await admin.rpc("complete_portal_invite", {
      p_code_hash: codeHash,
      p_user_id: userId,
      p_display_name: displayName,
      p_contact_handle: typeof input.contact_handle === "string" ? input.contact_handle.trim() : null,
      p_discord_handle: typeof input.discord_handle === "string" ? input.discord_handle.trim() : null,
      p_roblox_username: typeof input.roblox_username === "string" ? input.roblox_username.trim() : null
    });
    if (completeError) {
      if (createdNewUser) await admin.auth.admin.deleteUser(userId);
      return reply(400, { ok: false, error: completeError.message || "The invite could not be redeemed." });
    }

    if (invite.target_user_id) {
      const { error: revokeError } = await admin.rpc("revoke_portal_sessions", { p_user_id: userId });
      if (revokeError) return reply(500, { ok: false, error: "The account was activated, but its previous sessions could not be revoked. Ask an Owner or SHR to force sign out." });
    }
    const { data: signedIn, error: signInError } = await anonymous.auth.signInWithPassword({ email, password });
    if (signInError || !signedIn.session) {
      return reply(200, {
        ok: true,
        profile: completed?.[0] || null,
        message: "Account activated. Sign in with your new username and password."
      });
    }
    const { data: profile } = await admin.from("profiles")
      .select("user_id,username,display_name,role,officer_id,assigned_rank_id,must_change_password,disabled_at")
      .eq("user_id", userId)
      .single();
    return reply(200, {
      ok: true,
      session: {
        access_token: signedIn.session.access_token,
        refresh_token: signedIn.session.refresh_token
      },
      profile: profile ? profileForClient(profile) : null,
      must_change_password: false
    });
  }

  if (!accessToken) return reply(401, { ok: false, error: "Sign in to continue." });
  const { data: callerData, error: callerError } = await requester.auth.getUser(accessToken);
  if (callerError || !callerData.user) return reply(401, { ok: false, error: "Your session could not be verified. Sign in again." });
  const { data: sessionExists, error: sessionError } = await requester.rpc("portal_auth_session_exists");
  if (sessionError || !sessionExists) return reply(401, { ok: false, error: "This session has been revoked. Sign in again." });
  const { data: caller, error: callerProfileError } = await admin.from("profiles")
    .select("user_id,username,display_name,role,officer_id,assigned_rank_id,must_change_password,disabled_at")
    .eq("user_id", callerData.user.id)
    .maybeSingle();
  if (callerProfileError || !caller || caller.disabled_at) return reply(403, { ok: false, error: "This account is disabled or not configured for the portal." });

  if (input.action === "session") {
    return reply(200, { ok: true, profile: profileForClient(caller), must_change_password: Boolean(caller.must_change_password) });
  }

  if (input.action === "migrate_self") {
    const username = normalizeUsername(input.username);
    if (!validUsername(username)) return reply(400, { ok: false, error: "Username must be 3–24 lowercase letters, numbers, dots, underscores, or hyphens." });
    if (caller.username) return reply(409, { ok: false, error: "This account already has a username." });
    const { data: collision, error: collisionError } = await admin.from("profiles")
      .select("user_id").eq("username", username).maybeSingle();
    if (collisionError) return responseError(collisionError, 503);
    if (collision) return reply(409, { ok: false, error: "That username is already in use." });
    const { data: currentAuth, error: getAuthError } = await admin.auth.admin.getUserById(caller.user_id as string);
    if (getAuthError || !currentAuth.user) return reply(500, { ok: false, error: "The current account could not be updated." });
    const { error: authUpdateError } = await admin.auth.admin.updateUserById(caller.user_id as string, {
      email: syntheticEmail(username),
      email_confirm: true
    });
    if (authUpdateError) return reply(409, { ok: false, error: "That username is already in use." });
    const { data: updated, error: profileUpdateError } = await admin.from("profiles")
      .update({ username, last_active_at: new Date().toISOString() })
      .eq("user_id", caller.user_id as string)
      .is("username", null)
      .select("user_id,username,display_name,role,officer_id,assigned_rank_id,must_change_password,disabled_at")
      .maybeSingle();
    if (profileUpdateError || !updated) {
      await admin.auth.admin.updateUserById(caller.user_id as string, {
        email: currentAuth.user.email,
        email_confirm: Boolean(currentAuth.user.email_confirmed_at)
      });
      return reply(409, { ok: false, error: "The username could not be saved. Please try again or ask an Owner." });
    }
    try {
      await audit(admin, caller.user_id as string, updated, "account_username_migrated", `Legacy account migrated: ${username}`);
    } catch (error) {
      return responseError(error, 500);
    }
    return reply(200, { ok: true, profile: profileForClient(updated) });
  }

  if (input.action === "change_password") {
    const currentPassword = typeof input.current_password === "string" ? input.current_password : "";
    const newPassword = typeof input.new_password === "string" ? input.new_password : "";
    if (newPassword.length < 10 || newPassword.length > 200) return reply(400, { ok: false, error: "Choose a password with at least 10 characters." });
    if (caller.must_change_password !== true && !currentPassword) return reply(400, { ok: false, error: "Enter your current password." });
    if (!caller.username) return reply(409, { ok: false, error: "Set a username for this legacy account before changing its password." });
    if (caller.must_change_password !== true) {
      const { error: verifyError } = await anonymous.auth.signInWithPassword({
        email: syntheticEmail(caller.username as string),
        password: currentPassword
      });
      if (verifyError) return reply(401, { ok: false, error: "Your current password is incorrect." });
    }
    const { error: passwordError } = await admin.auth.admin.updateUserById(caller.user_id as string, { password: newPassword });
    if (passwordError) return responseError(passwordError, 400);
    const { error: profileUpdateError } = await admin.from("profiles")
      .update({ must_change_password: false })
      .eq("user_id", caller.user_id as string);
    if (profileUpdateError) return reply(500, { ok: false, error: "Password changed, but the forced-change flag could not be cleared. Ask an Owner or SHR." });
    const { error: revokeError } = await admin.rpc("revoke_portal_sessions", { p_user_id: caller.user_id });
    if (revokeError) return reply(500, { ok: false, error: "Password changed, but sessions could not be revoked. Ask an Owner or SHR." });
    try {
      await audit(admin, caller.user_id as string, caller, "password_changed", `Password changed: ${caller.username}`);
    } catch (error) {
      return responseError(error, 500);
    }
    return reply(200, { ok: true, message: "Password changed. Sign in again with your username and new password." });
  }

  if (!["owner", "shr"].includes(String(caller.role)) || caller.must_change_password) {
    return reply(403, { ok: false, error: "Only Owner or SHR accounts can manage accounts, and forced password changes must be completed first." });
  }

  if (input.action === "create_invite") {
    const username = normalizeUsername(input.username);
    const role = typeof input.role === "string" ? input.role : "";
    const rankId = typeof input.rank_id === "string" && input.rank_id ? input.rank_id : null;
    const targetUserId = typeof input.target_user_id === "string" ? input.target_user_id : null;
    const expiryDays = Number(input.expiry_days || 7);
    if (!validUsername(username)) return reply(400, { ok: false, error: "Username must be 3–24 characters: a–z, 0–9, dot, underscore, or hyphen." });
    if (!allowedRoles.includes(role as Role) || (caller.role === "shr" && !["hr", "officer"].includes(role))) {
      return reply(403, { ok: false, error: "Your role cannot create the requested account role." });
    }
    if (!Number.isInteger(expiryDays) || expiryDays < 1 || expiryDays > 30) return reply(400, { ok: false, error: "Invite expiry must be 1–30 days." });
    if (rankId && role !== "officer") return reply(400, { ok: false, error: "Only Officer invites can include a rank." });
    if (targetUserId) {
      const { data: target, error: targetError } = await admin.from("profiles")
        .select("user_id,username,role,officer_id,disabled_at")
        .eq("user_id", targetUserId)
        .maybeSingle();
      if (targetError) return responseError(targetError, 503);
      if (!target || target.username || target.disabled_at || target.role !== role) return reply(409, { ok: false, error: "Choose an active legacy account without a username and keep its current role." });
    } else {
      const { data: existing, error: existingError } = await admin.from("profiles")
        .select("user_id").eq("username", username).maybeSingle();
      if (existingError) return responseError(existingError, 503);
      if (existing) return reply(409, { ok: false, error: "That username is already in use." });
    }
    if (rankId) {
      const { data: rank, error: rankError } = await admin.from("rank_catalog").select("id").eq("id", rankId).maybeSingle();
      if (rankError || !rank) return reply(400, { ok: false, error: "Choose a rank from the current rank list." });
    }
    const { error: expireError } = await admin.from("portal_invites")
      .update({ revoked_at: new Date().toISOString() })
      .eq("username", username)
      .is("used_at", null)
      .is("revoked_at", null)
      .lte("expires_at", new Date().toISOString());
    if (expireError) return responseError(expireError, 500);
    const { error: revokeOldUsernameError } = await admin.from("portal_invites")
      .update({ revoked_at: new Date().toISOString() })
      .eq("username", username)
      .is("used_at", null)
      .is("revoked_at", null);
    if (revokeOldUsernameError) return responseError(revokeOldUsernameError, 500);
    if (targetUserId) {
      const { error: revokeOldTargetError } = await admin.from("portal_invites")
        .update({ revoked_at: new Date().toISOString() })
        .eq("target_user_id", targetUserId)
        .is("used_at", null)
        .is("revoked_at", null);
      if (revokeOldTargetError) return responseError(revokeOldTargetError, 500);
    }
    const code = randomHex(24);
    const { data: createdInvite, error: inviteCreateError } = await admin.from("portal_invites").insert({
      code_hash: await hashCode(code),
      username,
      role,
      rank_id: rankId,
      target_user_id: targetUserId,
      created_by: caller.user_id,
      expires_at: new Date(Date.now() + expiryDays * 86400000).toISOString()
    }).select("id,username,role,rank_id,expires_at").single();
    if (inviteCreateError) return responseError(inviteCreateError, 409);
    try {
      await audit(admin, caller.user_id as string, {
        user_id: targetUserId,
        username,
        officer_id: null
      }, "account_invite_created", `Invite created for ${username} (${role})`, {
        invite_id: createdInvite.id,
        role,
        rank_id: rankId,
        target_user_id: targetUserId,
        expires_at: createdInvite.expires_at
      });
    } catch (error) {
      await admin.from("portal_invites").update({ revoked_at: new Date().toISOString() }).eq("id", createdInvite.id);
      return responseError(error, 500);
    }
    return reply(200, { ok: true, invite: createdInvite, invite_code: code });
  }

  if (input.action === "list_invites") {
    const { data, error } = await admin.from("portal_invites")
      .select("id,username,role,rank_id,target_user_id,created_by,used_by,created_at,expires_at,used_at,revoked_at")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) return responseError(error, 503);
    return reply(200, { ok: true, invites: data });
  }

  if (input.action === "revoke_invite") {
    const inviteId = typeof input.invite_id === "string" ? input.invite_id : "";
    const { data: invite, error: findError } = await admin.from("portal_invites")
      .select("id,username,role,rank_id,target_user_id,created_by,used_at,revoked_at")
      .eq("id", inviteId)
      .maybeSingle();
    if (findError) return responseError(findError, 503);
    if (!invite || invite.used_at || invite.revoked_at) return reply(409, { ok: false, error: "This invite is no longer active." });
    const { error: revokeError } = await admin.from("portal_invites")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", inviteId)
      .is("used_at", null)
      .is("revoked_at", null);
    if (revokeError) return responseError(revokeError, 500);
    try {
      await audit(admin, caller.user_id as string, {
        user_id: invite.target_user_id,
        username: invite.username,
        officer_id: null
      }, "account_invite_revoked", `Invite revoked for ${invite.username}`, { invite_id: invite.id, role: invite.role });
    } catch (error) {
      return responseError(error, 500);
    }
    return reply(200, { ok: true });
  }

  if (input.action === "migrate_account") {
    const targetUserId = typeof input.target_user_id === "string" ? input.target_user_id : "";
    const username = normalizeUsername(input.username);
    if (!validUsername(username)) return reply(400, { ok: false, error: "Username must be 3–24 lowercase letters, numbers, dots, underscores, or hyphens." });
    if (targetUserId === caller.user_id) return reply(400, { ok: false, error: "Use the account migration form for your own account." });
    const { data: target, error: targetError } = await admin.from("profiles")
      .select("user_id,username,display_name,role,officer_id,assigned_rank_id,must_change_password,disabled_at")
      .eq("user_id", targetUserId)
      .maybeSingle();
    if (targetError) return responseError(targetError, 503);
    if (!target || target.username || target.disabled_at) return reply(409, { ok: false, error: "This account is not an active legacy account without a username." });
    const { data: collision, error: collisionError } = await admin.from("profiles").select("user_id").eq("username", username).maybeSingle();
    if (collisionError) return responseError(collisionError, 503);
    if (collision) return reply(409, { ok: false, error: "That username is already in use." });
    const temporary = temporaryPassword();
    const { error: authUpdateError } = await admin.auth.admin.updateUserById(targetUserId, {
      email: syntheticEmail(username),
      email_confirm: true,
      password: temporary
    });
    if (authUpdateError) return reply(409, { ok: false, error: "That username is already in use or the existing account could not be updated." });
    const { data: updated, error: profileError } = await admin.from("profiles")
      .update({ username, must_change_password: true, sessions_revoked_at: new Date().toISOString() })
      .eq("user_id", targetUserId)
      .is("username", null)
      .select("user_id,username,display_name,role,officer_id,assigned_rank_id,must_change_password,disabled_at")
      .maybeSingle();
    if (profileError || !updated) return reply(500, { ok: false, error: "The password was reset, but the username profile could not be saved. Contact the system administrator." });
    const { error: revokeError } = await admin.rpc("revoke_portal_sessions", { p_user_id: targetUserId });
    if (revokeError) return reply(500, { ok: false, error: "The account was updated, but its old sessions could not be revoked. Ask an Owner or SHR." });
    try {
      await audit(admin, caller.user_id as string, updated, "legacy_account_migrated", `Legacy account migrated: ${username}`, { temporary_password_issued: true });
    } catch (error) {
      return responseError(error, 500);
    }
    return reply(200, { ok: true, username, temporary_password: temporary });
  }

  const targetUserId = typeof input.target_user_id === "string" ? input.target_user_id : "";
  if (!targetUserId || targetUserId === caller.user_id) return reply(400, { ok: false, error: "Choose another account to manage." });
  const { data: target, error: targetError } = await admin.from("profiles")
    .select("user_id,username,display_name,role,officer_id,assigned_rank_id,must_change_password,disabled_at")
    .eq("user_id", targetUserId)
    .maybeSingle();
  if (targetError) return responseError(targetError, 503);
  if (!target) return reply(404, { ok: false, error: "Portal account not found." });
  if (!target.username) return reply(409, { ok: false, error: "Migrate this legacy account and assign its username first." });

  if (input.action === "reset_password") {
    const temporary = temporaryPassword();
    const { error: profileError } = await admin.from("profiles")
      .update({ must_change_password: true })
      .eq("user_id", targetUserId);
    if (profileError) return responseError(profileError, 500);
    const { error: passwordError } = await admin.auth.admin.updateUserById(targetUserId, { password: temporary });
    if (passwordError) {
      await admin.from("profiles").update({ must_change_password: false }).eq("user_id", targetUserId);
      return responseError(passwordError, 500);
    }
    const { error: revokeError } = await admin.rpc("revoke_portal_sessions", { p_user_id: targetUserId });
    if (revokeError) return reply(500, { ok: false, error: "The temporary password was set, but existing sessions could not be revoked. Ask an Owner or SHR." });
    try {
      await audit(admin, caller.user_id as string, target, "password_reset", `Password reset for ${target.username}`, { temporary_password_issued: true });
    } catch (error) {
      return responseError(error, 500);
    }
    return reply(200, { ok: true, username: target.username, temporary_password: temporary });
  }

  if (input.action === "force_signout") {
    const { error: revokeError } = await admin.rpc("revoke_portal_sessions", { p_user_id: targetUserId });
    if (revokeError) return responseError(revokeError, 500);
    try {
      await audit(admin, caller.user_id as string, target, "sessions_revoked", `All sessions revoked for ${target.username}`);
    } catch (error) {
      return responseError(error, 500);
    }
    return reply(200, { ok: true });
  }

  if (input.action === "set_disabled") {
    const disabled = input.disabled === true;
    if (input.disabled !== true && input.disabled !== false) return reply(400, { ok: false, error: "Choose whether to disable or reactivate the account." });
    const { error: profileError } = await admin.from("profiles")
      .update({ disabled_at: disabled ? new Date().toISOString() : null })
      .eq("user_id", targetUserId);
    if (profileError) return responseError(profileError, 500);
    const { error: authError } = await admin.auth.admin.updateUserById(targetUserId, {
      ban_duration: disabled ? "876000h" : "none"
    });
    if (authError) {
      await admin.from("profiles")
        .update({ disabled_at: disabled ? null : new Date().toISOString() })
        .eq("user_id", targetUserId);
      return responseError(authError, 500);
    }
    if (disabled) {
      const { error: revokeError } = await admin.rpc("revoke_portal_sessions", { p_user_id: targetUserId });
      if (revokeError) return responseError(revokeError, 500);
    }
    try {
      await audit(admin, caller.user_id as string, target, disabled ? "account_disabled" : "account_reactivated", `${disabled ? "Account disabled" : "Account reactivated"}: ${target.username}`);
    } catch (error) {
      return responseError(error, 500);
    }
    return reply(200, { ok: true, disabled });
  }

  return reply(400, { ok: false, error: "Unknown account action." });
});
