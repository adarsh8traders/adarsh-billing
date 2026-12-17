import { createClient } from "npm:@supabase/supabase-js@2";
// One-time copy of the owner's item photos from SalesOn's storage into this project's item-images bucket.
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const ALLOWED = /^https:\/\/sales-on\.s3\.ap-south-1\.amazonaws\.com\/product\//;
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const b = await req.json().catch(() => ({}));
    const { data: ic } = await admin.from("import_code").select("code,expires_at").eq("id", 1).single();
    if (!ic || ic.code !== b.code || new Date(ic.expires_at) < new Date()) return json({ error: "Wrong or expired code" }, 403);
    const items: { id: number; url: string }[] = Array.isArray(b.items) ? b.items.slice(0, 25) : [];
    const out: { id: number; ok: boolean; err?: string }[] = [];
    for (const it of items) {
      try {
        if (!ALLOWED.test(String(it.url))) throw new Error("not a SalesOn photo link");
        const { data: row } = await admin.from("items").select("id,image_url").eq("id", it.id).maybeSingle();
        if (!row) throw new Error("item not in app");
        if (row.image_url && !b.overwrite) { out.push({ id: it.id, ok: true, err: "already has photo" }); continue; }
        const r = await fetch(it.url);
        if (!r.ok) throw new Error("download " + r.status);
        const type = (r.headers.get("content-type") || "image/jpeg").split(";")[0];
        if (!/^image\/(jpeg|png|webp)$/.test(type)) throw new Error("not an image: " + type);
        const buf = new Uint8Array(await r.arrayBuffer());
        if (buf.byteLength > 2_000_000) throw new Error("photo too large");
        const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
        const path = `${it.id}/saleson.${ext}`;
        const up = await admin.storage.from("item-images").upload(path, buf, { contentType: type, upsert: true });
        if (up.error) throw up.error;
        const url = admin.storage.from("item-images").getPublicUrl(path).data.publicUrl;
        const u2 = await admin.from("items").update({ image_url: url }).eq("id", it.id);
        if (u2.error) throw u2.error;
        out.push({ id: it.id, ok: true });
      } catch (e) { out.push({ id: it.id, ok: false, err: String((e as Error)?.message || e) }); }
    }
    return json({ done: out });
  } catch (e) { return json({ error: String((e as Error)?.message || e) }, 500); }
});
