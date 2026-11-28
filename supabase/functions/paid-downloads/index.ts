// Sharankrishna Short Film Awards — Paid Downloads edge function (Deno)
//
// Sells admin-uploaded PDFs through public share links. Separate from the ₹1,000 film-entry
// payment flow: own tables (pd_*), own order prefix (SKPD_), own webhook path. Same Cashfree
// account/credentials as the `payment` function.
//
// Public actions (POST JSON, no login):
//   doc      { slug }                          → title / description / price / size (published only)
//   create   { slug, name, email, phone }      → Cashfree order for the DB price + one-time purchase token
//   status   { orderId, token }                → re-verifies with Cashfree; PAID unlocks for THIS token only
//   download { orderId, token }                → 2-minute signed URL (only for a verified PAID order)
//   recover  { orderId, email }                → new purchase token for a PAID order (lost link / new device)
// Admin action (Supabase admin JWT + is_admin()):
//   recheck  { orderId }                       → re-verify a pending order with Cashfree
// Webhook: POST …/paid-downloads/webhook (Cashfree-signed; payload never trusted — Cashfree is re-queried)
//
// Unlock rule (server only): Cashfree order PAID, order_amount == amount stored when the order was
// created (taken from pd_documents.price_inr, never from the browser), currency INR, and a payment
// with payment_status SUCCESS for that same amount. Failed / cancelled / pending / expired never unlock.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ENV = (Deno.env.get("CASHFREE_ENV") ?? "sandbox").toLowerCase();
const CF_BASE = ENV === "production" ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg";
const CF_VERSION = "2025-01-01";
const SITE_URL = (Deno.env.get("SITE_URL") ?? "https://sharankrishnashortfilmawards.com").replace(/\/$/, "");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const FN_URL = SUPABASE_URL + "/functions/v1/paid-downloads";
const BUCKET = "paid-documents";
const SIGNED_URL_TTL = 120; // seconds

const cfHeaders = {
  "x-client-id": Deno.env.get("CASHFREE_APP_ID") ?? "",
  "x-client-secret": Deno.env.get("CASHFREE_SECRET_KEY") ?? "",
  "x-api-version": CF_VERSION,
  "Content-Type": "application/json",
};

const db = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const ORIGINS = new Set([
  SITE_URL, "https://www.sharankrishnashortfilmawards.com",
  ...(Deno.env.get("PD_EXTRA_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
]);
function corsFor(req: Request) {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : SITE_URL,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

const SLUG_RE = /^[A-Za-z0-9_-]{16,64}$/;
const ORDER_RE = /^SKPD_\d{13}_[0-9a-f]{12}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,100}\.[^\s@]{2,24}$/;

class Fail extends Error {
  constructor(public msg: string, public code = 400) { super(msg); }
}

// ── helpers ──────────────────────────────────────────────────────────────
function b64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomToken() { return b64url(crypto.getRandomValues(new Uint8Array(32))); } // 43 chars
function randomHex(n: number) {
  return [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
const money = (v: unknown) => Math.round(Number(v) * 100);

async function publishedDoc(slug: string) {
  if (!SLUG_RE.test(slug)) throw new Fail("This download link is not valid.", 404);
  const { data, error } = await db.from("pd_documents")
    .select("id, title, description, price_inr, file_size, share_slug, is_published, deleted_at")
    .eq("share_slug", slug).maybeSingle();
  if (error) throw new Fail("Could not load the document. Please try again.", 500);
  if (!data || data.deleted_at || !data.is_published) throw new Fail("This document is not available right now.", 404);
  return data;
}

async function orderWithToken(orderId: string, token: string) {
  if (!ORDER_RE.test(orderId) || !TOKEN_RE.test(token)) throw new Fail("Purchase not found.", 404);
  const { data: o } = await db.from("pd_orders").select("*").eq("order_id", orderId).maybeSingle();
  if (!o || !safeEqual(o.access_hash, await sha256Hex(token))) throw new Fail("Purchase not found.", 404);
  return o;
}

async function docMeta(id: string) {
  const { data } = await db.from("pd_documents")
    .select("id, title, description, price_inr, file_size, share_slug, storage_path, file_name, is_published, deleted_at")
    .eq("id", id).single();
  return data;
}

// ── Cashfree verification ────────────────────────────────────────────────
type Check = {
  ok: boolean; orderStatus: string; amount: number; currency: string;
  paid: boolean; state: "paid" | "pending" | "failed" | "expired" | "created";
  payment: Record<string, unknown> | null; reason: string;
};

async function cashfreeCheck(order: { order_id: string; amount_inr: number | string }): Promise<Check> {
  const r = await fetch(CF_BASE + "/orders/" + encodeURIComponent(order.order_id), { headers: cfHeaders });
  const o = await r.json().catch(() => ({}));
  if (!r.ok || !o.order_status) {
    return { ok: false, orderStatus: "", amount: 0, currency: "", paid: false, state: "created", payment: null, reason: "lookup_failed" };
  }
  let pays: Record<string, unknown>[] = [];
  try {
    const pr = await fetch(CF_BASE + "/orders/" + encodeURIComponent(order.order_id) + "/payments", { headers: cfHeaders });
    const pj = await pr.json();
    if (Array.isArray(pj)) pays = pj;
  } catch (_) { /* treated as no payments */ }

  const want = money(order.amount_inr);
  const status = String(o.order_status).toUpperCase();
  const currency = String(o.order_currency ?? "").toUpperCase();
  const success = pays.find((p) => String(p.payment_status ?? "").toUpperCase() === "SUCCESS");
  const amountOk = money(o.order_amount) === want;
  const payOk = !!success && money(success.payment_amount) === want &&
    String(success.payment_currency ?? "INR").toUpperCase() === "INR";
  const paid = status === "PAID" && amountOk && currency === "INR" && payOk;

  let state: Check["state"] = "created";
  let reason = "";
  if (paid) state = "paid";
  else if (status === "PAID") { state = "pending"; reason = "paid_but_mismatch"; }
  else if (status === "EXPIRED" || status === "TERMINATED") state = "expired";
  else {
    const latest = [...pays].sort((a, b) =>
      String(b.payment_time ?? b.payment_completion_time ?? "").localeCompare(String(a.payment_time ?? a.payment_completion_time ?? "")))[0];
    const ps = String(latest?.payment_status ?? "").toUpperCase();
    if (ps === "PENDING") state = "pending";
    else if (["FAILED", "USER_DROPPED", "CANCELLED", "VOID"].includes(ps)) state = "failed";
  }
  if (status === "PAID" && !paid) console.error("PAID order failed checks", order.order_id, o.order_amount, currency, !!success);
  return { ok: true, orderStatus: status, amount: Number(o.order_amount), currency, paid, state, payment: success ?? pays[0] ?? null, reason };
}

// Records the check and moves the order forward. Never downgrades a paid order (DB trigger also enforces).
async function applyCheck(order: Record<string, unknown>, chk: Check, source: string) {
  await db.from("pd_payment_events").insert({
    order_id: order.order_id, source, cf_order_status: chk.orderStatus || null,
    payment_status: chk.payment ? String(chk.payment.payment_status ?? "") : null,
    amount: chk.ok ? chk.amount : null,
    cf_payment_id: chk.payment ? String(chk.payment.cf_payment_id ?? "") || null : null,
    result: chk.ok ? chk.state + (chk.reason ? ":" + chk.reason : "") : "lookup_failed",
    details: {},
  });
  if (!chk.ok || order.status === "paid") return order.status as string;

  if (chk.paid) {
    const p = chk.payment ?? {};
    const { data, error } = await db.from("pd_orders").update({
      status: "paid", cf_order_status: chk.orderStatus,
      cf_payment_id: String(p.cf_payment_id ?? "") || null,
      payment_method: String(p.payment_group ?? "") || null,
      paid_at: (p.payment_completion_time ?? p.payment_time ?? new Date().toISOString()) as string,
      verified_at: new Date().toISOString(),
    }).eq("order_id", order.order_id).neq("status", "paid").select("status");
    if (error) throw new Fail("Could not record the payment. Please try again.", 500);
    if (data && data.length) console.log("Paid download unlocked", order.order_id);
    return "paid";
  }
  if (chk.state !== order.status) {
    await db.from("pd_orders").update({ status: chk.state, cf_order_status: chk.orderStatus })
      .eq("order_id", order.order_id).neq("status", "paid");
  }
  return chk.state;
}

// ── actions ──────────────────────────────────────────────────────────────
async function actDoc(b: Record<string, unknown>) {
  const d = await publishedDoc(String(b.slug ?? ""));
  return { title: d.title, description: d.description, price: d.price_inr, file_size: d.file_size };
}

async function actCreate(b: Record<string, unknown>) {
  if (!cfHeaders["x-client-id"] || !cfHeaders["x-client-secret"]) throw new Fail("Payments are not available right now.", 503);
  const d = await publishedDoc(String(b.slug ?? ""));
  const name = String(b.name ?? "").trim().replace(/\s+/g, " ").slice(0, 100);
  const email = String(b.email ?? "").trim().toLowerCase();
  const phone = String(b.phone ?? "").replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  if (name.length < 2) throw new Fail("Please enter your name.");
  if (!EMAIL_RE.test(email)) throw new Fail("Please enter a valid email address.");
  if (!/^[6-9]\d{9}$/.test(phone)) throw new Fail("Please enter a valid 10-digit mobile number.");

  // light abuse guard: at most 8 checkouts per email per document per hour
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("pd_orders").select("id", { count: "exact", head: true })
    .eq("document_id", d.id).eq("customer_email", email).gte("created_at", since);
  if ((count ?? 0) >= 8) throw new Fail("Too many attempts. Please wait a while and try again.", 429);

  const orderId = "SKPD_" + Date.now() + "_" + randomHex(6);
  const token = randomToken();
  const amount = d.price_inr; // price comes from the database only

  const { error: insErr } = await db.from("pd_orders").insert({
    order_id: orderId, document_id: d.id, amount_inr: amount, customer_name: name,
    customer_email: email, customer_phone: phone, access_hash: await sha256Hex(token),
  });
  if (insErr) { console.error("order insert", insErr.message); throw new Fail("Could not start the payment. Please try again.", 500); }

  const r = await fetch(CF_BASE + "/orders", {
    method: "POST", headers: cfHeaders,
    body: JSON.stringify({
      order_id: orderId, order_amount: amount, order_currency: "INR",
      customer_details: { customer_id: "SKPD_" + phone, customer_name: name, customer_email: email, customer_phone: phone },
      order_meta: {
        return_url: SITE_URL + "/download/?d=" + encodeURIComponent(d.share_slug) + "&order_id={order_id}",
        notify_url: FN_URL + "/webhook",
      },
      order_note: ("Paid download: " + d.title).slice(0, 200),
      order_tags: { source: "paid_download", document: String(d.id) },
    }),
  });
  const cf = await r.json().catch(() => ({}));
  if (!r.ok || !cf.payment_session_id) {
    console.error("Cashfree create failed", orderId, cf.message);
    await db.from("pd_orders").update({ status: "failed", cf_order_status: "CREATE_FAILED" }).eq("order_id", orderId);
    throw new Fail("Could not open the payment gateway. Please try again.", 502);
  }
  return { order_id: orderId, payment_session_id: cf.payment_session_id, token, amount, mode: ENV === "production" ? "production" : "sandbox" };
}

async function paidView(order: Record<string, unknown>) {
  const d = await docMeta(order.document_id as string);
  return {
    status: "paid", order_id: order.order_id, amount: Number(order.amount_inr),
    title: d?.title ?? "", slug: d?.share_slug ?? "", available: !!d && !d.deleted_at,
    paid_at: order.paid_at, cf_payment_id: order.cf_payment_id,
  };
}

async function actStatus(b: Record<string, unknown>) {
  let o = await orderWithToken(String(b.orderId ?? ""), String(b.token ?? ""));
  if (o.status !== "paid") {
    const st = await applyCheck(o, await cashfreeCheck(o), "verify");
    if (st === "paid") o = (await db.from("pd_orders").select("*").eq("order_id", o.order_id).single()).data!;
    else return { status: st, order_id: o.order_id, amount: Number(o.amount_inr) };
  }
  return await paidView(o);
}

async function actDownload(b: Record<string, unknown>, req: Request) {
  const o = await orderWithToken(String(b.orderId ?? ""), String(b.token ?? ""));
  if (o.status !== "paid") throw new Fail("Payment not confirmed for this purchase.", 403);
  const d = await docMeta(o.document_id);
  if (!d || d.deleted_at) throw new Fail("This document has been withdrawn. Please contact the festival team.", 410);
  const fname = (d.title.replace(/[^\w\s.-]+/g, "").trim().replace(/\s+/g, "_").slice(0, 80) || "document") + ".pdf";
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(d.storage_path, SIGNED_URL_TTL, { download: fname });
  if (error || !data?.signedUrl) { console.error("sign", error?.message); throw new Fail("Download is not available right now. Please try again.", 500); }
  await db.from("pd_downloads").insert({ order_id: o.order_id, document_id: d.id, user_agent: (req.headers.get("user-agent") ?? "").slice(0, 300) });
  await db.from("pd_orders").update({ download_count: (o.download_count ?? 0) + 1, last_download_at: new Date().toISOString() }).eq("order_id", o.order_id);
  return { url: data.signedUrl, expires_in: SIGNED_URL_TTL, file_name: fname };
}

async function actRecover(b: Record<string, unknown>) {
  const orderId = String(b.orderId ?? "").trim();
  const email = String(b.email ?? "").trim().toLowerCase();
  const generic = new Fail("We couldn't find a paid purchase with those details.", 404);
  if (!ORDER_RE.test(orderId) || !EMAIL_RE.test(email)) throw generic;
  const { data: o } = await db.from("pd_orders").select("*").eq("order_id", orderId).maybeSingle();
  if (!o) throw generic;
  if (o.recover_locked_until && new Date(o.recover_locked_until) > new Date()) throw new Fail("Too many attempts. Please try again later.", 429);
  if (o.customer_email !== email) {
    const fails = (o.recover_fails ?? 0) + 1;
    await db.from("pd_orders").update({
      recover_fails: fails, recover_locked_until: fails >= 5 ? new Date(Date.now() + 30 * 60_000).toISOString() : null,
    }).eq("order_id", orderId);
    throw generic;
  }
  let status = o.status;
  if (status !== "paid") status = await applyCheck(o, await cashfreeCheck(o), "recover");
  if (status !== "paid") throw generic;
  const token = randomToken();
  await db.from("pd_orders").update({ access_hash: await sha256Hex(token), access_rotated_at: new Date().toISOString(), recover_fails: 0, recover_locked_until: null }).eq("order_id", orderId);
  const fresh = (await db.from("pd_orders").select("*").eq("order_id", orderId).single()).data!;
  return { ...(await paidView(fresh)), token };
}

async function actRecheck(b: Record<string, unknown>, req: Request) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const user = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { persistSession: false }, global: { headers: { Authorization: "Bearer " + jwt } },
  });
  const { data: isAdmin } = await user.rpc("is_admin");
  if (isAdmin !== true) throw new Fail("Not allowed.", 403);
  const orderId = String(b.orderId ?? "");
  if (!ORDER_RE.test(orderId)) throw new Fail("Invalid order id.");
  const { data: o } = await db.from("pd_orders").select("*").eq("order_id", orderId).maybeSingle();
  if (!o) throw new Fail("Order not found.", 404);
  if (o.status === "paid") return { status: "paid" };
  return { status: await applyCheck(o, await cashfreeCheck(o), "admin_recheck") };
}

// ── webhook ──────────────────────────────────────────────────────────────
async function verifySignature(ts: string, raw: string, sig: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ts + raw));
  return safeEqual(btoa(String.fromCharCode(...new Uint8Array(mac))), sig);
}

async function webhook(req: Request) {
  const raw = await req.text();
  const ts = req.headers.get("x-webhook-timestamp") ?? "";
  const sig = req.headers.get("x-webhook-signature") ?? "";
  const secret = Deno.env.get("CASHFREE_WEBHOOK_SECRET") || Deno.env.get("CASHFREE_SECRET_KEY") || "";
  if (!secret) return new Response("misconfigured", { status: 500 });
  if (!ts || !sig || !(await verifySignature(ts, raw, sig, secret))) return new Response("forbidden", { status: 403 });
  let ev: Record<string, any> = {};
  try { ev = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
  const orderId = String(ev?.data?.order?.order_id ?? ev?.data?.payment?.order_id ?? "");
  if (!ORDER_RE.test(orderId)) return Response.json({ received: true, ignored: true });
  const { data: o } = await db.from("pd_orders").select("*").eq("order_id", orderId).maybeSingle();
  if (!o) return Response.json({ received: true, ignored: true });
  if (o.status === "paid") return Response.json({ received: true, status: "paid" });
  try {
    const chk = await cashfreeCheck(o); // payload is never trusted: re-query Cashfree
    if (!chk.ok) throw new Error("cashfree lookup failed");
    const st = await applyCheck(o, chk, "webhook");
    return Response.json({ received: true, status: st });
  } catch (e) {
    console.error("webhook reconcile failed", orderId, (e as Error).message);
    return new Response("retry", { status: 500 }); // Cashfree retries
  }
}

// ── router ───────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === "POST" && url.pathname.endsWith("/webhook")) return await webhook(req);

  const cors = corsFor(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { return reply({ error: "Bad request" }, 400); }
  try {
    switch (b.action) {
      case "doc": return reply(await actDoc(b));
      case "create": return reply(await actCreate(b));
      case "status": return reply(await actStatus(b));
      case "download": return reply(await actDownload(b, req));
      case "recover": return reply(await actRecover(b));
      case "recheck": return reply(await actRecheck(b, req));
      default: return reply({ error: "Unknown action" }, 400);
    }
  } catch (e) {
    if (e instanceof Fail) return reply({ error: e.msg }, e.code);
    console.error("paid-downloads error", (e as Error).message);
    return reply({ error: "Something went wrong. Please try again." }, 500);
  }
});
