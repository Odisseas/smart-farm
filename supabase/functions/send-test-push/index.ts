import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const userClient = createClient(supabaseUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return Response.json({ error: "Authentication required" }, { status: 401 });
  }

  const token = authorization.slice("Bearer ".length);
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) {
    return Response.json({ error: "Invalid session" }, { status: 401 });
  }

  const { data: devices, error: deviceError } = await adminClient
    .from("user_push_devices")
    .select("expo_push_token")
    .eq("user_id", userData.user.id)
    .eq("enabled", true);

  if (deviceError) {
    console.error("Could not load user's push devices", deviceError);
    return Response.json({ error: "Could not load registered devices" }, { status: 500 });
  }

  if (!devices?.length) {
    return Response.json({ error: "No active push device is registered." }, { status: 409 });
  }

  const messages = devices.map((device) => ({
    to: device.expo_push_token,
    sound: "default",
    title: "Smart Farm · δοκιμή ειδοποίησης",
    body: "Οι ειδοποιήσεις push είναι συνδεδεμένες με αυτή τη συσκευή.",
    priority: "high",
    channelId: "smart-farm-alerts",
    data: { type: "push_test" },
  }));

  try {
    const response = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(messages),
    });
    const result = await response.json();
    if (!response.ok) {
      return Response.json({ error: "Expo Push API rejected the request", details: result }, { status: 502 });
    }

    const tickets = Array.isArray(result?.data) ? result.data : [];
    const accepted = tickets.filter((ticket: any) => ticket?.status === "ok").length;
    if (!accepted) {
      return Response.json({ error: "Expo did not accept the test notification", tickets }, { status: 502 });
    }

    return Response.json({ accepted, total: tickets.length });
  } catch (error) {
    console.error("Test push failed", error);
    return Response.json({ error: "Could not reach Expo Push Service" }, { status: 502 });
  }
});
