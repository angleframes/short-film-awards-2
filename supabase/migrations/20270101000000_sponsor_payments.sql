-- Sponsor payments: Admin → Sponsor Payments creates a row, the sponsor pays it at /sponsor/#<token>.
--   anon          : no access at all (the public page only talks to the `sponsor-pay` edge function)
--   admin (login) : sees everything; may write company details, amount and on/off. Cannot write payment columns.
--   service role  : the edge function; the only one that can record a payment, after Cashfree confirms it.
-- New table only. Nothing existing is changed.

create table if not exists public.sponsor_payments (
  id             uuid primary key default gen_random_uuid(),
  token          text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  company_name   text not null check (char_length(btrim(company_name)) between 2 and 160),
  contact_name   text not null default '' check (char_length(contact_name) <= 120),
  phone          text not null check (phone ~ '^[6-9][0-9]{9}$'),
  email          text not null default '' check (char_length(email) <= 160),
  address        text not null default '' check (char_length(address) <= 400),
  gstin          text not null default '' check (gstin = '' or gstin ~ '^[0-9A-Z]{15}$'),
  purpose        text not null default '' check (char_length(purpose) <= 200),
  amount_inr     integer not null check (amount_inr between 1 and 10000000),
  is_active      boolean not null default true,
  cf_order_id    text unique,
  cf_payment_id  text,
  payment_method text,
  paid_at        timestamptz,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

alter table public.sponsor_payments enable row level security;
revoke all on public.sponsor_payments from anon, authenticated;
grant select, delete on public.sponsor_payments to authenticated;
grant insert (company_name, contact_name, phone, email, address, gstin, purpose, amount_inr) on public.sponsor_payments to authenticated;
grant update (company_name, contact_name, phone, email, address, gstin, purpose, amount_inr, is_active) on public.sponsor_payments to authenticated;
grant all on public.sponsor_payments to service_role;

drop policy if exists sponsor_payments_admin on public.sponsor_payments;
create policy sponsor_payments_admin on public.sponsor_payments for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- The amount is fixed once the sponsor has opened a checkout; a recorded payment can never be changed or deleted.
create or replace function public.sponsor_payments_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.cf_order_id is not null then
      raise exception 'The sponsor has already opened this payment, so it cannot be deleted. Stop the link instead.';
    end if;
    return old;
  end if;
  if old.cf_order_id is not null and new.amount_inr <> old.amount_inr then
    raise exception 'The sponsor has already opened this payment, so the amount cannot change. Stop this link and create a new one.';
  end if;
  if old.paid_at is not null and (new.paid_at, new.cf_order_id, new.cf_payment_id, new.company_name)
     is distinct from (old.paid_at, old.cf_order_id, old.cf_payment_id, old.company_name) then
    raise exception 'This payment is already recorded and cannot be changed.';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists sponsor_payments_guard on public.sponsor_payments;
create trigger sponsor_payments_guard before update or delete on public.sponsor_payments
  for each row execute function public.sponsor_payments_guard();
