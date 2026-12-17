import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const emailOf = (m: string) => `m${m}@adarsh-billing.app`;
const cleanMobile = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-10);
const ROLES = ["owner", "staff", "delivery"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const b = await req.json().catch(() => ({}));
    const action = String(b.action || "");
    const name = String(b.name || "").trim();
    const mobile = cleanMobile(b.mobile);
    const password = String(b.password || "");

    if (action === "bootstrap") {
      const { count } = await admin.from("staff").select("id", { count: "exact", head: true });
      if (count) return json({ error: "The owner account is already set up. Please log in." }, 400);
      const { data: sc } = await admin.from("setup_code").select("code,used_at").eq("id", 1).single();
      if (!sc || sc.used_at || String(b.code || "").trim().toUpperCase() !== sc.code) return json({ error: "Wrong setup code" }, 400);
      if (!name || mobile.length !== 10 || password.length < 6) return json({ error: "Enter name, 10-digit mobile and a password of at least 6 characters" }, 400);
      const { data, error } = await admin.auth.admin.createUser({ email: emailOf(mobile), password, email_confirm: true, user_metadata: { name, mobile } });
      if (error || !data.user) return json({ error: error?.message || "Could not create user" }, 400);
      const { error: e2 } = await admin.from("staff").insert({ id: data.user.id, name, mobile, role: "owner" });
      if (e2) return json({ error: e2.message }, 400);
      await admin.from("setup_code").update({ used_at: new Date().toISOString() }).eq("id", 1);
      return json({ ok: true });
    }

    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return json({ error: "Please log in again" }, 401);
    const { data: me } = await admin.from("staff").select("id,role,active").eq("id", u.user.id).single();
    if (!me || me.role !== "owner" || !me.active) return json({ error: "Only the owner can manage staff" }, 403);

    if (action === "create") {
      if (!name || mobile.length !== 10 || password.length < 6) return json({ error: "Enter name, 10-digit mobile and a password of at least 6 characters" }, 400);
      const { data, error } = await admin.auth.admin.createUser({ email: emailOf(mobile), password, email_confirm: true, user_metadata: { name, mobile } });
      if (error || !data.user) return json({ error: error?.message?.includes("already") ? "This mobile number already has an account" : (error?.message || "Could not create user") }, 400);
      const role = ROLES.includes(b.role) ? b.role : "staff";
      const { error: e2 } = await admin.from("staff").insert({ id: data.user.id, name, mobile, role });
      if (e2) { await admin.auth.admin.deleteUser(data.user.id); return json({ error: e2.message }, 400); }
      return json({ ok: true });
    }
    if (action === "role") {
      const id = String(b.id);
      if (id === me.id) return json({ error: "You cannot change your own role" }, 400);
      if (!ROLES.includes(b.role)) return json({ error: "Unknown role" }, 400);
      const { error } = await admin.from("staff").update({ role: b.role }).eq("id", id);
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }
    if (action === "reset") {
      if (password.length < 6) return json({ error: "Password must be at least 6 characters" }, 400);
      const { error } = await admin.auth.admin.updateUserById(String(b.id), { password });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }
    if (action === "toggle") {
      const id = String(b.id);
      if (id === me.id) return json({ error: "You cannot switch off your own account" }, 400);
      const active = !!b.active;
      const { error } = await admin.from("staff").update({ active }).eq("id", id);
      if (error) return json({ error: error.message }, 400);
      await admin.auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
      return json({ ok: true });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
