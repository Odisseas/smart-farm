import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const authorization = request.headers.get("Authorization");
  const bearerMatch = authorization?.match(/^Bearer\s+(.+)$/i);
  if (!bearerMatch) {
    return jsonResponse({ error: "Authentication required." }, 401);
  }

  let payload: { farmId?: unknown; email?: unknown; roles?: unknown };
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "A valid JSON request body is required." }, 400);
  }

  const farmId = typeof payload.farmId === "string" ? payload.farmId.trim() : "";
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const roles = Array.isArray(payload.roles) ? payload.roles : [];

  if (!farmId || !email || roles.length === 0) {
    return jsonResponse({ error: "Farm, email and at least one role are required." }, 400);
  }

  if (
    roles.some((role) =>
      typeof role !== "string" ||
      !["owner", "manager", "operator", "viewer"].includes(role)
    )
  ) {
    return jsonResponse({ error: "The invitation contains an unsupported role." }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Invitation endpoint is missing its Supabase server configuration.");
    return jsonResponse({ error: "Invitation service is not configured." }, 500);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Verify the caller's bearer token with Auth. Never accept an actor ID from
  // the request body: the actor is derived only from this verified user.
  const { data: authData, error: authError } = await admin.auth.getUser(bearerMatch[1]);
  if (authError || !authData.user) {
    return jsonResponse({ error: "Your session is invalid or has expired." }, 401);
  }

  const { data, error } = await admin.rpc("create_farm_invitation", {
    p_actor_id: authData.user.id,
    p_farm_id: farmId,
    p_email: email,
    p_roles: roles,
  });

  if (error) {
    const status = error.code === "42501" ? 403
      : error.code === "23505" ? 409
      : error.code === "P0002" ? 404
      : 400;
    return jsonResponse({ error: error.message || "The invitation could not be created." }, status);
  }

  const invitation = Array.isArray(data) ? data[0] : null;
  if (!invitation?.invitation_id || !invitation?.expires_at) {
    console.error("Invitation RPC returned an unexpected result.");
    return jsonResponse({ error: "The invitation could not be confirmed." }, 500);
  }

  // The database returns a raw acceptance token to this service-role caller.
  // Deliberately do not return it to the mobile client. Acceptance is bound
  // to the invitee's verified email address by respond_to_farm_invitation.
  return jsonResponse({
    invitationId: invitation.invitation_id,
    expiresAt: invitation.expires_at,
  }, 201);
});
