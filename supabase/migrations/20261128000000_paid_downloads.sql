-- Paid Downloads (2026-11-28)
-- Admin uploads PDFs to a PRIVATE bucket, sells each one through its own share link.
-- Completely separate from film_entries / registration payments (own tables, own order-id prefix SKPD_).
--
-- Access model
--   anon           : nothing. The public page talks only to the `paid-downloads` edge function
--                    (service role), which reads the price from the DB and verifies with Cashfree.
--   admin (is_admin): manage documents + settings, read orders / verification log / downloads,
--                    upload/delete files in the `paid-documents` bucket.
--   Buyers never get a storage URL until the edge function has confirmed a PAID order for that
--   document, and then only a short-lived signed URL.

-- ── settings (single row) ───────────────────────────────────────────────
create table if not exists public.pd_settings (
  id smallint primary key default 1 check (id = 1),
  default_price_inr integer not null default 50 check (default_price_inr between 1 and 100000),
  updated_at timestamptz not null default now()
);
insert into public.pd_settings (id, default_price_inr) values (1, 50) on conflict (id) do nothing;

-- ── documents ───────────────────────────────────────────────────────────
create table if not exists public.pd_documents (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  description text not null default '' check (char_length(description) <= 2000),
  price_inr integer not null check (price_inr between 1 and 100000),
  storage_path text not null unique check (storage_path ~ '^docs/[0-9a-f-]{36}\.pdf$'),
  file_name text,
  file_size bigint check (file_size is null or file_size > 0),
  -- unguessable public slug: /download/<share_slug>
  share_slug text not null unique
    default replace(replace(rtrim(encode(extensions.gen_random_bytes(15), 'base64'), '='), '+', '-'), '/', '_')
    check (share_slug ~ '^[A-Za-z0-9_-]{16,64}$'),
  is_published boolean not null default false,
  deleted_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pd_documents_live_idx on public.pd_documents (created_at desc) where deleted_at is null;

-- ── orders = payment orders + per-buyer entitlement ─────────────────────
-- One row per checkout attempt. status='paid' is set ONLY by the edge function after Cashfree
-- confirms PAID + exact amount + INR + a SUCCESS payment. access_hash = sha256(purchase token);
-- the token itself is only ever held by the buyer, so one buyer's payment unlocks nothing for others.
create table if not exists public.pd_orders (
  id uuid primary key default gen_random_uuid(),
  order_id text not null unique check (order_id ~ '^SKPD_[0-9]{13}_[0-9a-f]{12}$'),
  document_id uuid not null references public.pd_documents(id) on delete restrict,
  amount_inr numeric(10,2) not null check (amount_inr >= 1),
  currency text not null default 'INR' check (currency = 'INR'),
  customer_name text not null check (char_length(customer_name) between 1 and 100),
  customer_email text not null check (char_length(customer_email) between 3 and 160),
  customer_phone text not null check (customer_phone ~ '^[0-9]{10}$'),
  status text not null default 'created' check (status in ('created', 'pending', 'paid', 'failed', 'expired')),
  cf_order_status text,
  cf_payment_id text,
  payment_method text,
  paid_at timestamptz,
  verified_at timestamptz,
  access_hash text not null check (access_hash ~ '^[0-9a-f]{64}$'),
  access_rotated_at timestamptz,
  download_count integer not null default 0,
  last_download_at timestamptz,
  recover_fails integer not null default 0,
  recover_locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pd_orders_doc_idx on public.pd_orders (document_id, status);
create index if not exists pd_orders_created_idx on public.pd_orders (created_at desc);
create index if not exists pd_orders_email_idx on public.pd_orders (lower(customer_email));

-- ── verification log (every Cashfree check: return, status poll, webhook, admin re-check) ──
create table if not exists public.pd_payment_events (
  id bigint generated always as identity primary key,
  order_id text not null,
  source text not null check (source in ('verify', 'webhook', 'admin_recheck', 'recover')),
  cf_order_status text,
  payment_status text,
  amount numeric(10,2),
  cf_payment_id text,
  result text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists pd_payment_events_order_idx on public.pd_payment_events (order_id, created_at desc);

-- ── download history ────────────────────────────────────────────────────
create table if not exists public.pd_downloads (
  id bigint generated always as identity primary key,
  order_id text not null references public.pd_orders(order_id) on delete cascade,
  document_id uuid not null references public.pd_documents(id) on delete restrict,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists pd_downloads_doc_idx on public.pd_downloads (document_id, created_at desc);

-- ── updated_at ──────────────────────────────────────────────────────────
create or replace function public.pd_touch() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists pd_documents_touch on public.pd_documents;
create trigger pd_documents_touch before update on public.pd_documents for each row execute function public.pd_touch();
drop trigger if exists pd_orders_touch on public.pd_orders;
create trigger pd_orders_touch before update on public.pd_orders for each row execute function public.pd_touch();
drop trigger if exists pd_settings_touch on public.pd_settings;
create trigger pd_settings_touch before update on public.pd_settings for each row execute function public.pd_touch();

-- A PAID order can never be downgraded, and its amount/document can never change.
create or replace function public.pd_orders_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if old.status = 'paid' and new.status <> 'paid' then
    raise exception 'paid orders cannot change status';
  end if;
  if new.amount_inr <> old.amount_inr or new.document_id <> old.document_id or new.order_id <> old.order_id then
    raise exception 'order amount/document/id are immutable';
  end if;
  return new;
end $$;
drop trigger if exists pd_orders_guard on public.pd_orders;
create trigger pd_orders_guard before update on public.pd_orders for each row execute function public.pd_orders_guard();

-- ── RLS ─────────────────────────────────────────────────────────────────
alter table public.pd_settings enable row level security;
alter table public.pd_documents enable row level security;
alter table public.pd_orders enable row level security;
alter table public.pd_payment_events enable row level security;
alter table public.pd_downloads enable row level security;

revoke all on public.pd_settings, public.pd_documents, public.pd_orders, public.pd_payment_events, public.pd_downloads from anon;

drop policy if exists pd_settings_admin_read on public.pd_settings;
create policy pd_settings_admin_read on public.pd_settings for select to authenticated using (public.is_admin());
drop policy if exists pd_settings_admin_update on public.pd_settings;
create policy pd_settings_admin_update on public.pd_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists pd_documents_admin_all on public.pd_documents;
create policy pd_documents_admin_all on public.pd_documents for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- orders / events / downloads: admins read only. All writes come from the edge function (service role).
drop policy if exists pd_orders_admin_read on public.pd_orders;
create policy pd_orders_admin_read on public.pd_orders for select to authenticated using (public.is_admin());
drop policy if exists pd_payment_events_admin_read on public.pd_payment_events;
create policy pd_payment_events_admin_read on public.pd_payment_events for select to authenticated using (public.is_admin());
drop policy if exists pd_downloads_admin_read on public.pd_downloads;
create policy pd_downloads_admin_read on public.pd_downloads for select to authenticated using (public.is_admin());

-- ── private bucket for the PDFs ─────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('paid-documents', 'paid-documents', false, 52428800, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- admins upload / replace / delete / list; nobody else has any storage policy on this bucket
-- (buyers get a 2-minute signed URL from the edge function after a verified payment).
drop policy if exists paid_documents_admin_read on storage.objects;
create policy paid_documents_admin_read on storage.objects for select to authenticated
  using (bucket_id = 'paid-documents' and public.is_admin());
drop policy if exists paid_documents_admin_insert on storage.objects;
create policy paid_documents_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'paid-documents' and public.is_admin());
drop policy if exists paid_documents_admin_delete on storage.objects;
create policy paid_documents_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'paid-documents' and public.is_admin());
