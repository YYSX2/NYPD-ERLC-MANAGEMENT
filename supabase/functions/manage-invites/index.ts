import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return reply(405, { ok: false, error: "Method not allowed." });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceRoleKey) {
    return reply(500, { ok: false, error: "The invitation function is missing required Supabase secrets." });
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return reply(401, { ok: false, error: "Sign in as an Owner or SHR to invite an account." });
  }
  const accessToken = authorization.slice("Bearer ".length);

  const requesterClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const adminClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { data: userData, error: userError } = await requesterClient.auth.getUser(accessToken);
  if (userError || !userData.user) {
    return reply(401, { ok: false, error: "Your session could not be verified. Sign in again." });
  }
  const { data: requester, error: profileError } = await adminClient
    .from("profiles")
    .select("role")
    .eq("user_id", userData.user.id)
    .single();
  if (profileError || !requester || !["owner", "shr"].includes(requester.role)) {
    return reply(403, { ok: false, error: "Only Owner or SHR accounts can invite staff." });
  }

  let input: { action?: string; email?: string; role?: string };
  try {
    input = await request.json();
  } catch {
    return reply(400, { ok: false, error: "Request body must be valid JSON." });
  }
  if (input.action !== "invite" || typeof input.email !== "string" || typeof input.role !== "string") {
    return reply(400, { ok: false, error: "Provide an invitation action, email address, and role." });
  }
  const email = input.email.trim().toLowerCase();
  const allowedRoles = requester.role === "owner" ? ["owner", "shr", "hr", "officer"] : ["hr", "officer"];
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return reply(400, { ok: false, error: "Enter a valid staff email address." });
  }
  if (!allowedRoles.includes(input.role)) {
    return reply(403, { ok: false, error: "Your role cannot create the requested account role." });
  }

  const displayName = email.split("@")[0].slice(0, 100) || "Staff member";
  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email,
    email_confirm: false
  });
  if (createError || !created.user) {
    return reply(409, { ok: false, error: createError?.message || "The account could not be created." });
  }

  const { error: profileInsertError } = await adminClient.from("profiles").insert({
    user_id: created.user.id,
    display_name: displayName,
    role: input.role
  });
  if (profileInsertError) {
    const { error: cleanupError } = await adminClient.auth.admin.deleteUser(created.user.id);
    return reply(500, {
      ok: false,
      error: cleanupError
        ? `Profile setup failed and the unprovisioned Auth account could not be removed: ${profileInsertError.message}; ${cleanupError.message}`
        : `Profile setup failed. The unprovisioned Auth account was removed: ${profileInsertError.message}`
    });
  }

  return reply(200, { ok: true, userId: created.user.id, role: input.role });
});
