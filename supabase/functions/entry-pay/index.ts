// Sharankrishna Short Film Awards — payment link for an unpaid film entry (Deno)
// Actions ("action" in the POST body):
//   createLink { entryId, days }  → admin only. Returns a signed link token for one unpaid entry.
//   view       { token }          → film / applicant summary for the payment page (no phone, masked email).
//   checkout   { token, fresh? }  → Cashfree order for that same entry; returns its payment_session_id.
//
// Nothing here marks an entry Paid. The existing `payment` function (webhook / reconcileOrder) does that,
// after Cashfree confirms ₹1,000 INR SUCCESS for the order id stored on the entry.
//
// The link token is entryId.expiry.signature (HMAC-SHA256, key derived from the service role key), so no
// table is needed. It stops working when it expires, when the entry is Paid, or when the entry is deleted.
//
// Deploy with verify_jwt = false: applicants have no login. Admin actions check the admin session below.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ENV = (Deno.env.get("CASHFREE_ENV") ?? "sandbox").toLowerCase();
const CF_BASE = ENV === "production" ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg";
const SITE_URL = (Deno.env.get("SITE_URL") ?? "https://sharankrishnashortfilmawards.com").replace(/\/$/, "");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const WEBHOOK_URL = Deno.env.get("WEBHOOK_URL") ?? SUPABASE_URL + "/functions/v1/cashfree-webhook";
const PAYMENT_URL = SUPABASE_URL + "/functions/v1/payment";
const ORDER_AMOUNT = 1000;
const ORDER_CURRENCY = "INR";
const LINK_DAYS = [3, 7, 14, 30];

const cfHeaders = {
  "x-client-id": Deno.env.get("CASHFREE_APP_ID") ?? "",
  "x-client-secret": Deno.env.get("CASHFREE_SECRET_KEY") ?? "",
  "x-api-version": "2025-01-01",
  "Content-Type": "application/json",
};
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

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

// ── signed token ─────────────────────────────────────────────────────────
let keyPromise: Promise<CryptoKey> | null = null;
function linkKey() {
  return keyPromise ??= crypto.subtle.importKey(
    "raw", new TextEncoder().encode("sksfa-entry-pay-v1:" + SERVICE_KEY),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function signToken(entryId: number, exp: number) {
  const body = entryId.toString(36) + "." + exp.toString(36);
  const sig = await crypto.subtle.sign("HMAC", await linkKey(), new TextEncoder().encode(body));
  return body + "." + b64url(new Uint8Array(sig));
}
async function readToken(token: unknown): Promise<number> {
  const m = /^([0-9a-z]{1,10})\.([0-9a-z]{1,10})\.([A-Za-z0-9_-]{43})$/.exec(String(token ?? ""));
  if (!m) throw new Fail("This payment link is not valid.", 404, "invalid");
  const ok = await crypto.subtle.verify("HMAC", await linkKey(), unb64url(m[3]), new TextEncoder().encode(m[1] + "." + m[2]));
  if (!ok) throw new Fail("This payment link is not valid.", 404, "invalid");
  if (parseInt(m[2], 36) * 1000 < Date.now()) {
    throw new Fail("This payment link has expired. Please ask the festival team for a new one.", 410, "expired");
  }
  return parseInt(m[1], 36);
}

// ── helpers ──────────────────────────────────────────────────────────────
type Entry = {
  id: number; applicant_name: string | null; email: string | null; phone: string | null; film_name: string | null;
  category: string | null; payment_status: string | null; cashfree_order_id: string | null; archived: boolean;
};
async function loadEntry(id: number): Promise<Entry> {
  const { data, error } = await db.from("film_entries")
    .select("id, applicant_name, email, phone, film_name, category, payment_status, cashfree_order_id, archived")
    .eq("id", id).maybeSingle();
  if (error) throw new Error("Entry lookup failed: " + error.message);
  if (!data || data.archived) throw new Fail("This entry is no longer available. Please contact the festival team.", 404, "invalid");
  return data as Entry;
}
const isPaid = (e: Entry) => String(e.payment_status ?? "").toUpperCase() === "PAID";
function maskEmail(v: string | null) {
  const [u, d] = String(v ?? "").split("@");
  return d ? u.slice(0, 2) + "•••@" + d : "";
}

async function requireAdmin(req: Request) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data?.user) throw new Fail("Please sign in to the admin panel again.", 401);
  const { data: a } = await db.from("admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (!a) throw new Fail("Not authorised.", 403);
}

async function cf(path: string, init: RequestInit = {}) {
  const r = await fetch(CF_BASE + path, { ...init, headers: cfHeaders });
  const body = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body };
}
// Same path the webhook uses; it re-verifies with Cashfree before marking anything Paid.
async function reconcile(orderId: string) {
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? SERVICE_KEY;
  const r = await fetch(PAYMENT_URL, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: anon, Authorization: "Bearer " + anon },
    body: JSON.stringify({ action: "reconcileOrder", orderId }),
  });
  return await r.json().catch(() => ({}));
}

// ── actions ──────────────────────────────────────────────────────────────
async function createLink(req: Request, d: Record<string, unknown>) {
  await requireAdmin(req);
  const id = Number(d.entryId), days = Number(d.days);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Fail("Invalid entry.");
  if (!LINK_DAYS.includes(days)) throw new Fail("Choose how long the link should work.");
  const e = await loadEntry(id);
  if (isPaid(e)) throw new Fail("This entry is already paid.", 409, "paid");
  const exp = Math.floor(Date.now() / 1000) + days * 86400;
  return { url: SITE_URL + "/pay/#" + await signToken(id, exp), expires_at: new Date(exp * 1000).toISOString() };
}

async function view(d: Record<string, unknown>) {
  const e = await loadEntry(await readToken(d.token));
  return {
    film: e.film_name, category: e.category, applicant: e.applicant_name, email: maskEmail(e.email),
    amount: ORDER_AMOUNT, currency: ORDER_CURRENCY, paid: isPaid(e),
  };
}

async function checkout(d: Record<string, unknown>, retry = true): Promise<Record<string, unknown>> {
  if (!cfHeaders["x-client-id"] || !cfHeaders["x-client-secret"]) throw new Fail("Payment gateway not configured.", 503);
  const e = await loadEntry(await readToken(d.token));
  if (isPaid(e)) return { paid: true };
  const mode = ENV === "production" ? "production" : "sandbox";
  const old = e.cashfree_order_id;

  // Settle the entry's current order first, so a payment can never land on an order nobody is linked to.
  if (old) {
    const cur = await cf("/orders/" + encodeURIComponent(old));
    if (cur.ok) {
      const st = String(cur.body.order_status ?? "").toUpperCase();
      if (st === "PAID") {
        const r = await reconcile(old);
        if (r.payment_status === "Paid") return { paid: true, order_id: old };
        throw new Fail("We received a payment for this entry but could not confirm it yet. Please contact the festival team before paying again.", 409, "pending");
      }
      const amountOk = Number(cur.body.order_amount) === ORDER_AMOUNT && String(cur.body.order_currency).toUpperCase() === ORDER_CURRENCY;
      if (st === "ACTIVE") {
        if (!d.fresh && amountOk && cur.body.payment_session_id) {
          return { order_id: old, payment_session_id: cur.body.payment_session_id, mode };
        }
        const t = await cf("/orders/" + encodeURIComponent(old), { method: "PATCH", body: JSON.stringify({ order_status: "TERMINATED" }) });
        const ts = String(t.body.order_status ?? "").toUpperCase();
        if (!t.ok || ts !== "TERMINATED") throw new Fail("An earlier payment attempt is still being closed. Please try again in a few minutes.", 409, "busy");
      } else if (st !== "EXPIRED" && st !== "TERMINATED") {
        throw new Fail("An earlier payment attempt is still being closed. Please try again in a few minutes.", 409, "busy");
      }
    } else if (cur.status !== 404) {
      throw new Fail("Could not reach the payment gateway. Please try again.", 502);
    }
  }

  // Same order id format as the `payment` function: reconcileOrder only accepts this pattern.
  const rnd = (crypto.getRandomValues(new Uint32Array(1))[0] % 100000).toString().padStart(5, "0");
  const orderId = "SKSFA_" + new Date().getFullYear() + "_" + Date.now() + "_" + rnd;
  const digits = String(e.phone ?? "").replace(/\D/g, "").slice(-10);
  const phone = digits.length === 10 ? digits : "9999999999";
  const made = await cf("/orders", {
    method: "POST",
    body: JSON.stringify({
      order_id: orderId, order_amount: ORDER_AMOUNT, order_currency: ORDER_CURRENCY,
      customer_details: {
        customer_id: "SKSFA_" + phone, customer_name: String(e.applicant_name || "Applicant").slice(0, 100),
        customer_email: String(e.email ?? "").trim() || "noemail@example.com", customer_phone: phone,
      },
      order_meta: { return_url: SITE_URL + "/pay/?order_id={order_id}", notify_url: WEBHOOK_URL },
      order_note: "Sharankrishna Short Film Awards 2026 — Entry Fee",
      order_tags: { source: "payment_link", festival: "SKSFA2026", entry_id: String(e.id) },
    }),
  });
  if (!made.ok || !made.body.payment_session_id) {
    console.error("Cashfree order creation failed:", made.status, made.body.message);
    throw new Fail(made.body.message || "Could not start the payment. Please try again.", 502);
  }

  // Attach the order to the entry before the payer sees it; only if nobody changed the entry meanwhile.
  let q = db.from("film_entries").update({ cashfree_order_id: orderId }).eq("id", e.id)
    .or("payment_status.is.null,payment_status.neq.Paid");
  q = old ? q.eq("cashfree_order_id", old) : q.is("cashfree_order_id", null);
  const { data: upd, error } = await q.select("id");
  if (error || !upd?.length) {
    await cf("/orders/" + orderId, { method: "PATCH", body: JSON.stringify({ order_status: "TERMINATED" }) });
    if (error) throw new Error("Could not attach the order: " + error.message);
    if (retry) return checkout({ token: d.token }, false);
    throw new Fail("Please try again.", 409, "busy");
  }
  console.log("Payment link order", orderId, "for entry", e.id);
  return { order_id: orderId, payment_session_id: made.body.payment_session_id, mode };
}

Deno.serve(async (req) => {
  const cors = corsFor(req);
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, message: "Method not allowed" }, 405);
  try {
    const d = await req.json().catch(() => { throw new Fail("Bad request."); }) as Record<string, unknown>;
    if (d.action === "createLink") return json({ ok: true, ...await createLink(req, d) });
    if (d.action === "view") return json({ ok: true, ...await view(d) });
    if (d.action === "checkout") return json({ ok: true, ...await checkout(d) });
    throw new Fail("Unknown action.");
  } catch (err) {
    if (err instanceof Fail) return json({ ok: false, kind: err.kind, message: err.msg }, err.code);
    console.error("entry-pay error:", (err as Error)?.message);
    return json({ ok: false, message: "Something went wrong. Please try again." }, 500);
  }
});
