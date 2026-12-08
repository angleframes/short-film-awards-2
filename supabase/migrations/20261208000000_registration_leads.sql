-- Registration leads + Site Activity drill-down.
-- * registration_leads: name / email / phone / city (+ film + category once step 2 is done) saved when a visitor
--   taps "Next" on step 1 of the registration form (the form shows a notice that this happens).
--   Admin-only: RLS on, no grants; written only through save_registration_lead(), read only through site_activity_detail().
--   Never sent to Meta.
-- * site_activity_detail(kind, days): the lists behind each Site Activity card (admin-only).

create table if not exists public.registration_leads (
  id           bigint generated always as identity primary key,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  visitor_id   uuid not null,
  session_id   uuid not null,
  name         text check (char_length(name) <= 120),
  email        text check (char_length(email) <= 160),
  phone        text check (char_length(phone) <= 20),
  city         text check (char_length(city) <= 80),
  film_name    text check (char_length(film_name) <= 160),
  category     text check (char_length(category) <= 40),
  page         text check (char_length(page) <= 120),
  utm_source   text check (char_length(utm_source) <= 80),
  utm_campaign text check (char_length(utm_campaign) <= 120),
  fbclid       boolean not null default false,
  device       text check (device in ('mobile','tablet','desktop')),
  steps        int not null default 1
);
create unique index if not exists registration_leads_visitor_email on public.registration_leads (visitor_id, lower(email));
create index if not exists registration_leads_created on public.registration_leads (created_at desc);
create index if not exists registration_leads_email on public.registration_leads (lower(email));
alter table public.registration_leads enable row level security;
revoke all on public.registration_leads from anon, authenticated;

create or replace function public.save_registration_lead(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_vid uuid; v_sid uuid; v_email text; v_phone text; v_name text; n int;
begin
  begin
    v_vid := (p->>'visitor_id')::uuid; v_sid := (p->>'session_id')::uuid;
  exception when others then return; end;
  if v_vid is null or v_sid is null then return; end if;
  v_email := lower(btrim(coalesce(p->>'email', '')));
  v_phone := left(regexp_replace(coalesce(p->>'phone', ''), '[^0-9+]', '', 'g'), 20);
  v_name  := left(btrim(regexp_replace(coalesce(p->>'name', ''), '[[:cntrl:]]', ' ', 'g')), 120);
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 160 then return; end if;
  if char_length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then v_phone := null; end if;
  -- spam cap: one browser can leave at most 20 leads per day
  select count(*) into n from public.registration_leads where visitor_id = v_vid and created_at > now() - interval '24 hours';
  if n >= 20 and not exists (select 1 from public.registration_leads where visitor_id = v_vid and lower(email) = v_email) then return; end if;
  insert into public.registration_leads as r (visitor_id, session_id, name, email, phone, city, film_name, category, page,
                                              utm_source, utm_campaign, fbclid, device, steps)
  values (v_vid, v_sid, nullif(v_name, ''), v_email, v_phone,
          nullif(left(btrim(coalesce(p->>'city', '')), 80), ''),
          nullif(left(btrim(coalesce(p->>'film_name', '')), 160), ''),
          nullif(left(btrim(coalesce(p->>'category', '')), 40), ''),
          left(nullif(p->>'page', ''), 120),
          left(nullif(p->>'utm_source', ''), 80), left(nullif(p->>'utm_campaign', ''), 120),
          coalesce((p->>'fbclid')::boolean, false),
          case when p->>'device' in ('mobile','tablet','desktop') then p->>'device' end,
          greatest(1, least(5, coalesce((p->>'step')::int, 1))))
  on conflict (visitor_id, lower(email)) do update set
     updated_at = now(), session_id = excluded.session_id,
     name = coalesce(excluded.name, r.name), phone = coalesce(excluded.phone, r.phone), city = coalesce(excluded.city, r.city),
     film_name = coalesce(excluded.film_name, r.film_name), category = coalesce(excluded.category, r.category),
     utm_source = coalesce(r.utm_source, excluded.utm_source), utm_campaign = coalesce(r.utm_campaign, excluded.utm_campaign),
     fbclid = r.fbclid or excluded.fbclid, steps = greatest(r.steps, excluded.steps);
exception when others then return;
end $$;
revoke all on function public.save_registration_lead(jsonb) from public;
grant execute on function public.save_registration_lead(jsonb) to anon, authenticated;

-- status of a lead: matched to film_entries by email or phone (last 10 digits), entries created after the lead started
create or replace function public._lead_status(p_email text, p_phone text, p_since timestamptz)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when bool_or(e.payment_status = 'Paid') then 'Paid' else 'Payment not completed' end
    from public.film_entries e
    where not coalesce(e.archived, false)
      and e.created_at >= p_since - interval '1 day'
      and (lower(btrim(e.email)) = lower(p_email)
           or (p_phone is not null and right(regexp_replace(e.phone, '\D', '', 'g'), 10) = right(regexp_replace(p_phone, '\D', '', 'g'), 10)))
  ), 'Not submitted');
$$;
revoke all on function public._lead_status(text, text, timestamptz) from public, anon, authenticated;

create or replace function public.site_activity_detail(p_kind text, p_days int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d int := greatest(1, least(coalesce(p_days, 30), 365)); since timestamptz; rows jsonb;
begin
  if not public.is_admin() then return jsonb_build_object('ok', false, 'error', 'not_authorized'); end if;
  since := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' - make_interval(days => d - 1);

  if p_kind = 'visitors' then
    select coalesce(jsonb_agg(x order by x->>'last_seen' desc), '[]') into rows from (
      select jsonb_build_object(
        'visitor', left(v.visitor_id::text, 8), 'first_seen', min(v.created_at), 'last_seen', max(v.created_at),
        'visits', count(distinct v.session_id), 'pageviews', count(*) filter (where v.event = 'PageView'),
        'pages', (select string_agg(distinct coalesce(p.path, '/'), ', ') from public.site_events p where p.visitor_id = v.visitor_id and p.created_at >= since and p.event = 'PageView'),
        'source', coalesce(max(v.utm_source), case when bool_or(v.fbclid) then 'Meta ad' end, max(v.referrer_host), 'direct'),
        'campaign', max(v.utm_campaign), 'device', max(v.device),
        'did', concat_ws(', ', case when bool_or(v.event = 'Lead') then 'started registration' end,
                              case when bool_or(v.event = 'InitiateCheckout') then 'started payment' end,
                              case when bool_or(v.event = 'Purchase') then 'paid' end),
        'name', l.name, 'phone', l.phone, 'email', l.email) x
      from public.site_events v
      left join lateral (select name, phone, email from public.registration_leads r where r.visitor_id = v.visitor_id order by updated_at desc limit 1) l on true
      where v.created_at >= since
      group by v.visitor_id, l.name, l.phone, l.email
      order by max(v.created_at) desc limit 500) s;

  elsif p_kind = 'pageviews' then
    select coalesce(jsonb_agg(x order by x->>'at' desc), '[]') into rows from (
      select jsonb_build_object('at', e.created_at, 'page', coalesce(e.path, '/'), 'visitor', left(e.visitor_id::text, 8),
        'source', coalesce(e.utm_source, case when e.fbclid then 'Meta ad' end, e.referrer_host, 'direct'),
        'campaign', e.utm_campaign, 'device', e.device,
        'name', (select name from public.registration_leads r where r.visitor_id = e.visitor_id order by updated_at desc limit 1)) x
      from public.site_events e where e.event = 'PageView' and e.created_at >= since
      order by e.created_at desc limit 500) s;

  elsif p_kind = 'leads' then
    select coalesce(jsonb_agg(x order by x->>'at' desc), '[]') into rows from (
      select jsonb_build_object('at', r.created_at, 'updated', r.updated_at, 'name', r.name, 'phone', r.phone, 'email', r.email,
        'city', r.city, 'film', r.film_name, 'category', r.category, 'page', r.page, 'steps', r.steps,
        'source', coalesce(r.utm_source, case when r.fbclid then 'Meta ad' end, 'direct / other'), 'campaign', r.utm_campaign,
        'device', r.device, 'status', public._lead_status(r.email, r.phone, r.created_at)) x
      from public.registration_leads r where r.updated_at >= since
      order by r.created_at desc limit 500) s;

  elsif p_kind = 'checkouts' then
    select coalesce(jsonb_agg(x order by x->>'at' desc), '[]') into rows from (
      select jsonb_build_object('at', e.created_at, 'value', e.value, 'category', e.content, 'device', e.device,
        'source', coalesce(e.utm_source, case when e.fbclid then 'Meta ad' end, e.referrer_host, 'direct'), 'campaign', e.utm_campaign,
        'name', l.name, 'phone', l.phone, 'email', l.email,
        'status', case when l.email is null then 'Unknown visitor' else public._lead_status(l.email, l.phone, e.created_at - interval '1 day') end) x
      from public.site_events e
      left join lateral (select name, phone, email from public.registration_leads r where r.visitor_id = e.visitor_id order by updated_at desc limit 1) l on true
      where e.event = 'InitiateCheckout' and e.created_at >= since
      order by e.created_at desc limit 500) s;

  elsif p_kind = 'paid' then
    select coalesce(jsonb_agg(x order by x->>'at' desc), '[]') into rows from (
      select jsonb_build_object('at', coalesce(f.paid_at, f.created_at), 'name', f.applicant_name, 'phone', f.phone, 'email', f.email,
        'city', f.city, 'film', f.film_name, 'category', f.category, 'amount', f.amount, 'method', f.payment_method, 'order', f.cashfree_order_id,
        'source', (select coalesce(r.utm_source, case when r.fbclid then 'Meta ad' end) from public.registration_leads r
                   where lower(r.email) = lower(btrim(f.email)) order by r.created_at limit 1),
        'campaign', (select r.utm_campaign from public.registration_leads r where lower(r.email) = lower(btrim(f.email)) order by r.created_at limit 1)) x
      from public.film_entries f
      where f.payment_status = 'Paid' and not coalesce(f.archived, false) and coalesce(f.paid_at, f.created_at) >= since
      order by coalesce(f.paid_at, f.created_at) desc limit 500) s;

  elsif p_kind = 'meta' then
    select coalesce(jsonb_agg(x order by x->>'at' desc), '[]') into rows from (
      select jsonb_build_object('at', min(e.created_at), 'visitor', left(e.visitor_id::text, 8),
        'source', coalesce(max(e.utm_source), 'Meta ad'), 'campaign', max(e.utm_campaign), 'device', max(e.device),
        'pageviews', count(*) filter (where e.event = 'PageView'),
        'pages', string_agg(distinct coalesce(e.path, '/'), ', ') filter (where e.event = 'PageView'),
        'did', concat_ws(', ', case when bool_or(e.event = 'Lead') then 'started registration' end,
                              case when bool_or(e.event = 'InitiateCheckout') then 'started payment' end,
                              case when bool_or(e.event = 'Purchase') then 'paid' end),
        'name', (select name from public.registration_leads r where r.visitor_id = e.visitor_id order by updated_at desc limit 1),
        'phone', (select phone from public.registration_leads r where r.visitor_id = e.visitor_id order by updated_at desc limit 1)) x
      from public.site_events e
      where e.created_at >= since and (e.fbclid or e.utm_source in ('facebook','fb','instagram','ig','meta'))
      group by e.session_id, e.visitor_id
      order by min(e.created_at) desc limit 500) s;
  else
    return jsonb_build_object('ok', false, 'error', 'unknown_kind');
  end if;
  return jsonb_build_object('ok', true, 'kind', p_kind, 'days', d, 'rows', rows);
end $$;
revoke all on function public.site_activity_detail(text, int) from public, anon;
grant execute on function public.site_activity_detail(text, int) to authenticated;
