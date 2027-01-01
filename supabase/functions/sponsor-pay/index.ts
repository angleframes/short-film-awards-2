// Sharankrishna Short Film Awards — sponsor payment links (Deno)
// Own table (sponsor_payments), own order prefix (SKSP_), own webhook path. Same Cashfree account as `payment`.
// Actions ("action" in the POST body):
//   view     { token }          → what the sponsor sees: company, purpose, amount, paid or not
//   checkout { token, fresh? }  → Cashfree order for the amount stored in the database
//   status   { token }          → asks Cashfree again and returns the same as view
//   recheck  { id }             → admin only: the same check from the admin panel
// Webhook: POST …/sponsor-pay/webhook (Cashfree-signed; the payload is never trusted, Cashfree is asked again)
//
// A payment is recorded only when Cashfree reports the order PAID, in INR, for exactly the stored amount, with a
// SUCCESS payment of that amount. Deploy with verify_jwt = false: sponsors have no login.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ENV = (Deno.env.get("CASHFREE_ENV") ?? "sandbox").toLowerCase();
const CF_BASE = ENV === "production" ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg";
const SITE_URL = (Deno.env.get("SITE_URL") ?? "https://sharankrishnashortfilmawards.com").replace(/\/$/, "");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const cfHeaders = {
  "x-client-id": Deno.env.get("CASHFREE_APP_ID") ?? "",
  "x-client-secret": Deno.env.get("CASHFREE_SECRET_KEY") ?? "",
  "x-api-version": "2025-01-01",
  "Content-Type": "application/json",
};
const db = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const ORDER_RE = /^SKSP_\d{13}_[0-9a-f]{12}$/;
const ORIGINS = new Set([SITE_URL, "https://www.sharankrishnashortfilmawards.com"]);
function corsFor(req: Request) {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.has(o) ? o : SITE_URL,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
class Fail extends Error {
  constructor(public msg: string, public code = 400, public kind = "error") { super(msg); }
}
type Row = {
  id: string; token: string; company_name: string; contact_name: string; phone: string; email: string; purpose: string;
  amount_inr: number; is_active: boolean; cf_order_id: string | null; cf_payment_id: string | null; paid_at: string | null;
  payment_method: string | null; address: string; gstin: string;
};
const paise = (v: unknown) => Math.round(Number(v) * 100);

async function find(col: "token" | "id" | "cf_order_id", v: string): Promise<Row | null> {
  const { data, error } = await db.from("sponsor_payments").select("*").eq(col, v).maybeSingle();
  if (error) throw new Error("Lookup failed: " + error.message);
  return data as Row | null;
}
async function byToken(token: unknown): Promise<Row> {
  const t = String(token ?? "");
  const r = /^[0-9a-f]{64}$/.test(t) ? await find("token", t) : null;
  if (!r) throw new Fail("This payment link is not valid.", 404, "invalid");
  if (!r.is_active && !r.paid_at) throw new Fail("This payment link has been stopped. Please contact the festival team.", 410, "stopped");
  return r;
}
const show = (r: Row) => ({
  company: r.company_name, contact: r.contact_name, purpose: r.purpose, amount: r.amount_inr, currency: "INR",
  paid: !!r.paid_at, paid_at: r.paid_at, order_id: r.paid_at ? r.cf_order_id : null, payment_id: r.cf_payment_id,
  ...(r.paid_at ? { payment_method: r.payment_method, address: r.address, gstin: r.gstin } : {}), // for the receipt
});

async function cf(path: string, init: RequestInit = {}) {
  const r = await fetch(CF_BASE + path, { ...init, headers: cfHeaders });
  return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
}

// Asks Cashfree about the row's current order and records the payment if it is confirmed. Idempotent.
async function settle(r: Row): Promise<{ row: Row; status: string; session?: string; amountOk?: boolean }> {
  if (r.paid_at || !r.cf_order_id) return { row: r, status: "" };
  const path = "/orders/" + encodeURIComponent(r.cf_order_id);
  const o = await cf(path);
  if (o.status === 404) return { row: r, status: "NONE" };
  if (!o.ok || !o.body.order_status) throw new Fail("Could not reach the payment gateway. Please try again.", 502);
  const status = String(o.body.order_status).toUpperCase();
  const want = paise(r.amount_inr);
  const amountOk = paise(o.body.order_amount) === want && String(o.body.order_currency).toUpperCase() === "INR";
  if (status === "PAID") {
    const p = await cf(path + "/payments");
    const pays = (Array.isArray(p.body) ? p.body : []) as Record<string, unknown>[];
    const good = pays.find((x) => String(x.payment_status).toUpperCase() === "SUCCESS" && paise(x.payment_amount) === want &&
      String(x.payment_currency ?? "INR").toUpperCase() === "INR");
    if (!amountOk || !good) {
      console.error("PAID order failed checks", r.cf_order_id, o.body.order_amount, o.body.order_currency, !!good);
      return { row: r, status, amountOk };
    }
    const { error } = await db.from("sponsor_payments").update({
      paid_at: String(good.payment_completion_time ?? good.payment_time ?? new Date().toISOString()),
      cf_payment_id: String(good.cf_payment_id ?? "") || null,
      payment_method: String(good.payment_group ?? "") || null,
    }).eq("id", r.id).eq("cf_order_id", r.cf_order_id).is("paid_at", null);
    if (error) throw new Error("Could not record the payment: " + error.message);
    console.log("Sponsor payment recorded", r.cf_order_id);
    return { row: (await find("id", r.id))!, status };
  }
  return { row: r, status, session: o.body.payment_session_id, amountOk };
}

async function checkout(d: Record<string, unknown>, retry = true): Promise<Record<string, unknown>> {
  if (!cfHeaders["x-client-id"] || !cfHeaders["x-client-secret"]) throw new Fail("Payments are not available right now.", 503);
  const mode = ENV === "production" ? "production" : "sandbox";
  const s = await settle(await byToken(d.token)), r = s.row, old = r.cf_order_id;
  if (r.paid_at) return show(r);

  // Close the earlier order before opening another, so the sponsor can never pay twice.
  if (s.status === "PAID") throw new Fail("We received a payment but could not confirm it yet. Please contact the festival team before paying again.", 409, "pending");
  if (s.status === "ACTIVE") {
    if (!d.fresh && s.amountOk && s.session) return { order_id: old, payment_session_id: s.session, mode };
    const t = await cf("/orders/" + encodeURIComponent(old!), { method: "PATCH", body: JSON.stringify({ order_status: "TERMINATED" }) });
    if (!t.ok || String(t.body.order_status ?? "").toUpperCase() !== "TERMINATED") throw new Fail("An earlier payment attempt is still being closed. Please try again in a few minutes.", 409, "busy");
  } else if (old && !["EXPIRED", "TERMINATED", "NONE"].includes(s.status)) {
    throw new Fail("An earlier payment attempt is still being closed. Please try again in a few minutes.", 409, "busy");
  }

  const orderId = "SKSP_" + Date.now() + "_" + [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const made = await cf("/orders", {
    method: "POST",
    body: JSON.stringify({
      order_id: orderId, order_amount: r.amount_inr, order_currency: "INR",
      customer_details: {
        customer_id: "SKSP_" + r.phone, customer_name: (r.contact_name || r.company_name).slice(0, 100), customer_phone: r.phone,
        ...(r.email ? { customer_email: r.email } : {}),
      },
      order_meta: { return_url: SITE_URL + "/sponsor/?order_id={order_id}", notify_url: SUPABASE_URL + "/functions/v1/sponsor-pay/webhook" },
      order_note: ("Sponsorship: " + r.company_name).slice(0, 200),
      order_tags: { source: "sponsor" },
    }),
  });
  if (!made.ok || !made.body.payment_session_id) {
    console.error("Cashfree order creation failed:", made.status, made.body.message);
    throw new Fail("Could not start the payment. Please try again, or contact the festival team.", 502);
  }
  // Attach only if nothing changed meanwhile (another tab, a new amount, or the link was stopped).
  let q = db.from("sponsor_payments").update({ cf_order_id: orderId }).eq("id", r.id)
    .is("paid_at", null).eq("amount_inr", r.amount_inr).eq("is_active", true);
  q = old ? q.eq("cf_order_id", old) : q.is("cf_order_id", null);
  const { data: upd, error } = await q.select("id");
  if (error || !upd?.length) {
    await cf("/orders/" + orderId, { method: "PATCH", body: JSON.stringify({ order_status: "TERMINATED" }) });
    if (error) throw new Error("Could not attach the order: " + error.message);
    if (retry) return checkout({ token: d.token }, false);
    throw new Fail("Please try again.", 409, "busy");
  }
  return { order_id: orderId, payment_session_id: made.body.payment_session_id, mode };
}

async function recheck(req: Request, d: Record<string, unknown>) {
  const { data, error } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
  if (error || !data?.user) throw new Fail("Please sign in to the admin panel again.", 401);
  const { data: a } = await db.from("admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (!a) throw new Fail("Not authorised.", 403);
  const id = String(d.id ?? "");
  const r = /^[0-9a-f-]{36}$/.test(id) ? await find("id", id) : null;
  if (!r) throw new Fail("Payment not found.", 404);
  const s = await settle(r);
  return { paid: !!s.row.paid_at, order_status: s.status };
}

async function webhook(req: Request) {
  const raw = await req.text(), ts = req.headers.get("x-webhook-timestamp") ?? "", sig = req.headers.get("x-webhook-signature") ?? "";
  const secret = Deno.env.get("CASHFREE_WEBHOOK_SECRET") || cfHeaders["x-client-secret"];
  if (!secret) return new Response("misconfigured", { status: 500 });
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  let bytes = new Uint8Array();
  try { bytes = Uint8Array.from(atob(sig), (c) => c.charCodeAt(0)); } catch { /* not base64: fails below */ }
  if (!ts || !(await crypto.subtle.verify("HMAC", key, bytes, new TextEncoder().encode(ts + raw)))) return new Response("forbidden", { status: 403 });
  const ev = JSON.parse(raw);
  const orderId = String(ev?.data?.order?.order_id ?? "");
  const r = ORDER_RE.test(orderId) ? await find("cf_order_id", orderId) : null;
  if (r) await settle(r); // an error here returns 500, so Cashfree sends the event again
  return Response.json({ received: true });
}

Deno.serve(async (req) => {
  const cors = corsFor(req);
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, message: "Method not allowed" }, 405);
  try {
    if (new URL(req.url).pathname.endsWith("/webhook")) return await webhook(req);
    const d = await req.json().catch(() => { throw new Fail("Bad request."); }) as Record<string, unknown>;
    if (d.action === "view") return json({ ok: true, ...show(await byToken(d.token)) });
    if (d.action === "checkout") return json({ ok: true, ...await checkout(d) });
    if (d.action === "status") return json({ ok: true, ...show((await settle(await byToken(d.token))).row) });
    if (d.action === "recheck") return json({ ok: true, ...await recheck(req, d) });
    throw new Fail("Unknown action.");
  } catch (err) {
    if (err instanceof Fail) return json({ ok: false, kind: err.kind, message: err.msg }, err.code);
    console.error("sponsor-pay error:", (err as Error)?.message);
    return json({ ok: false, message: "Something went wrong. Please try again." }, 500);
  }
});
