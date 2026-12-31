import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const workerSecret = Deno.env.get("PUSH_WORKER_SECRET")!;
const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

function retryAt(attempt: number) {
  const minutes = Math.min(60, 5 * (2 ** Math.max(0, attempt - 1)));
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  if (!workerSecret || req.headers.get("x-worker-secret") !== workerSecret) {
    return new Response("Unauthorized", { status: 401 });
  }

  let limit = 50;
  try {
    const payload = await req.json();
    if (Number.isInteger(payload?.limit)) {
      limit = Math.max(1, Math.min(100, payload.limit));
    }
  } catch {
    // An empty request body uses the default batch size.
  }

  const now = new Date();
  const staleAttemptBefore = new Date(now.getTime() - 10 * 60_000).toISOString();
  const { data: deliveries, error: loadError } = await supabase
    .from("notification_deliveries")
    .select("id,notification_id,farm_id,recipient_user_id,status,attempt_count,notifications!inner(id,title,body,category,severity,alert_id,route_schema_version,route_type,route_resource_id)")
    .eq("channel", "push")
    .or(`and(status.eq.pending,next_attempt_at.is.null),and(status.eq.failed,next_attempt_at.lte.${now.toISOString()}),and(status.eq.attempted,last_attempt_at.lte.${staleAttemptBefore})`)
    .order("created_at", { ascending: true })
    .limit(limit);

  if (loadError) {
    console.error("Could not load push deliveries", loadError);
    return Response.json({ error: "Could not load pending deliveries" }, { status: 500 });
  }

  let processed = 0;
  let accepted = 0;
  let suppressed = 0;
  let failed = 0;

  for (const delivery of deliveries ?? []) {
    // Claim with compare-and-swap. Status and attempt count must still match
    // the values read above; only one overlapping worker can claim this row.
    const { data: claimed, error: claimError } = await supabase
      .from("notification_deliveries")
      .update({
        status: "attempted",
        attempt_count: (delivery.attempt_count ?? 0) + 1,
        last_attempt_at: new Date().toISOString(),
        next_attempt_at: null,
        last_error: null,
      })
      .eq("id", delivery.id)
      .eq("channel", "push")
      .eq("status", delivery.status)
      .eq("attempt_count", delivery.attempt_count ?? 0)
      .select("id,attempt_count")
      .maybeSingle();

    if (claimError || !claimed) continue;
    processed += 1;

    const { data: devices, error: deviceError } = await supabase
      .from("user_push_devices")
      .select("id,expo_push_token")
      .eq("user_id", delivery.recipient_user_id)
      .eq("enabled", true);

    if (deviceError) {
      failed += 1;
      await supabase.from("notification_deliveries").update({
        status: "failed",
        last_error: deviceError.message.slice(0, 1000),
        next_attempt_at: retryAt(claimed.attempt_count),
      }).eq("id", delivery.id);
      continue;
    }

    if (!devices?.length) {
      suppressed += 1;
      await supabase.from("notification_deliveries").update({
        status: "suppressed",
        last_error: "No active push device is registered for this user.",
        next_attempt_at: null,
      }).eq("id", delivery.id);
      continue;
    }

    const notification = delivery.notifications;
    const messages = devices.map((device) => ({
      to: device.expo_push_token,
      sound: "default",
      title: notification.title,
      body: notification.body,
      priority: notification.severity === "critical" ? "high" : "default",
      channelId: "smart-farm-alerts",
      data: {
        notificationId: notification.id,
        farmId: delivery.farm_id,
        alertId: notification.alert_id,
        category: notification.category,
        routeSchemaVersion: notification.route_schema_version,
        routeType: notification.route_type,
        routeResourceId: notification.route_resource_id,
      },
    }));

    try {
      const response = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Accept-Encoding": "gzip, deflate",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(messages),
      });

      const result = await response.json();
      const tickets = Array.isArray(result?.data) ? result.data : [];
      const successfulTickets = tickets.filter((ticket: any) => ticket?.status === "ok");
      const invalidTokens = tickets
        .map((ticket: any, index: number) => ({
          token: devices[index]?.expo_push_token,
          error: ticket?.details?.error,
        }))
        .filter((item: any) => item.token && item.error === "DeviceNotRegistered");

      for (const item of invalidTokens) {
        await supabase.from("user_push_devices")
          .update({ enabled: false })
          .eq("expo_push_token", item.token);
      }

      if (response.ok && successfulTickets.length > 0) {
        accepted += 1;
        const errors = tickets
          .filter((ticket: any) => ticket?.status !== "ok")
          .map((ticket: any) => ticket?.message || ticket?.details?.error || "Expo rejected a device token");
        await supabase.from("notification_deliveries").update({
          status: "accepted",
          accepted_at: new Date().toISOString(),
          provider_reference: JSON.stringify(tickets.map((ticket: any) => ticket?.id ?? null)),
          last_error: errors.length ? errors.join("; ").slice(0, 1000) : null,
          next_attempt_at: null,
        }).eq("id", delivery.id);
      } else {
        failed += 1;
        const message = tickets.map((ticket: any) =>
          ticket?.message || ticket?.details?.error || "Expo did not accept the notification"
        ).join("; ") || `Expo Push API returned HTTP ${response.status}`;
        await supabase.from("notification_deliveries").update({
          status: "failed",
          last_error: message.slice(0, 1000),
          next_attempt_at: claimed.attempt_count < 5 ? retryAt(claimed.attempt_count) : null,
        }).eq("id", delivery.id);
      }
    } catch (error) {
      failed += 1;
      await supabase.from("notification_deliveries").update({
        status: "failed",
        last_error: String(error).slice(0, 1000),
        next_attempt_at: claimed.attempt_count < 5 ? retryAt(claimed.attempt_count) : null,
      }).eq("id", delivery.id);
    }
  }

  return Response.json({ processed, accepted, suppressed, failed });
});
