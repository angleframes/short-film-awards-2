-- Site activity log: every Meta Pixel event the public site fires is also stored here so the
-- Admin Panel can show visits / funnel without a Meta token.
-- * No personal data: random visitor/session ids from the browser, page path, referrer HOST only,
--   UTM tags, device class. No IP, no name/email/phone, no full referrer URL.
-- * Browsers cannot read or write the table; they can only call track_event() (validated, capped).
-- * Admins read aggregates through site_activity_summary() (is_admin()).

create table if not exists public.site_events (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  event         text not null check (event in ('PageView','ViewContent','Lead','InitiateCheckout','Purchase')),
  path          text check (char_length(path) <= 300),
  referrer_host text check (char_length(referrer_host) <= 120),
  visitor_id    uuid not null,
  session_id    uuid not null,
  utm_source    text check (char_length(utm_source) <= 80),
  utm_medium    text check (char_length(utm_medium) <= 80),
  utm_campaign  text check (char_length(utm_campaign) <= 120),
  fbclid        boolean not null default false,
  device        text check (device in ('mobile','tablet','desktop')),
  content       text check (char_length(content) <= 120),
  value         numeric(12,2) check (value is null or (value >= 0 and value <= 10000000)),
  currency      text check (currency is null or currency = 'INR'),
  event_id      text check (char_length(event_id) <= 80)      -- same id sent to Meta (dedup with a future Conversions API)
);
create index if not exists site_events_created_idx on public.site_events (created_at desc);
create index if not exists site_events_session_idx on public.site_events (session_id, created_at);
create index if not exists site_events_event_idx on public.site_events (event, created_at desc);

alter table public.site_events enable row level security;
revoke all on public.site_events from anon, authenticated;     -- no direct access at all

create or replace function public.track_event(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_event text := p->>'event';
  v_vid uuid; v_sid uuid; v_val numeric; n int;
  clip text;
begin
  if v_event not in ('PageView','ViewContent','Lead','InitiateCheckout','Purchase') then return; end if;
  begin
    v_vid := (p->>'visitor_id')::uuid;
    v_sid := (p->>'session_id')::uuid;
    v_val := nullif(p->>'value','')::numeric;
  exception when others then return;
  end;
  if v_vid is null or v_sid is null then return; end if;
  if v_val is not null and (v_val < 0 or v_val > 10000000) then v_val := null; end if;
  -- spam cap: a single session logs at most 300 events per 24 h
  select count(*) into n from public.site_events where session_id = v_sid and created_at > now() - interval '24 hours';
  if n >= 300 then return; end if;
  insert into public.site_events (event, path, referrer_host, visitor_id, session_id, utm_source, utm_medium, utm_campaign,
                                  fbclid, device, content, value, currency, event_id)
  values (v_event,
          left(nullif(p->>'path',''), 300),
          left(nullif(lower(p->>'referrer_host'),''), 120),
          v_vid, v_sid,
          left(nullif(p->>'utm_source',''), 80), left(nullif(p->>'utm_medium',''), 80), left(nullif(p->>'utm_campaign',''), 120),
          coalesce((p->>'fbclid')::boolean, false),
          case when p->>'device' in ('mobile','tablet','desktop') then p->>'device' end,
          left(nullif(p->>'content',''), 120),
          case when v_event = 'Purchase' or v_event = 'InitiateCheckout' then v_val end,
          case when v_val is not null then 'INR' end,
          left(nullif(p->>'event_id',''), 80));
exception when others then return;          -- tracking must never surface an error to the site
end $$;

revoke all on function public.track_event(jsonb) from public;
grant execute on function public.track_event(jsonb) to anon, authenticated;

-- Admin dashboard data. p_days: 1..365. Verified figures come from film_entries (server-confirmed payments).
create or replace function public.site_activity_summary(p_days int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d int := greatest(1, least(coalesce(p_days, 30), 365)); since timestamptz;
begin
  if not public.is_admin() then return jsonb_build_object('ok', false, 'error', 'not_authorized'); end if;
  since := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' - make_interval(days => d - 1);
  return jsonb_build_object(
    'ok', true, 'days', d, 'since', since,
    'totals', (select jsonb_build_object(
        'pageviews', count(*) filter (where event = 'PageView'),
        'visitors',  count(distinct visitor_id),
        'sessions',  count(distinct session_id),
        'leads',     count(distinct session_id) filter (where event = 'Lead'),
        'checkouts', count(distinct session_id) filter (where event = 'InitiateCheckout'),
        'purchases', count(distinct coalesce(event_id, session_id::text)) filter (where event = 'Purchase'),
        'purchase_value', coalesce(sum(value) filter (where event = 'Purchase'), 0),
        'from_meta_ads', count(distinct session_id) filter (where fbclid or utm_source in ('facebook','fb','instagram','ig','meta')))
      from public.site_events where created_at >= since),
    'verified', (select jsonb_build_object('paid_entries', count(*), 'paid_amount', coalesce(sum(amount), 0))
      from public.film_entries where payment_status = 'Paid' and coalesce(paid_at, created_at) >= since),
    'daily', coalesce((select jsonb_agg(x order by x->>'day') from (
        select jsonb_build_object('day', to_char(g.day, 'YYYY-MM-DD'),
               'pageviews', count(e.id) filter (where e.event = 'PageView'),
               'visitors', count(distinct e.visitor_id),
               'purchases', count(e.id) filter (where e.event = 'Purchase')) x
        from generate_series((since at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date, interval '1 day') g(day)
        left join public.site_events e on (e.created_at at time zone 'Asia/Kolkata')::date = g.day::date
        group by g.day) s), '[]'::jsonb),
    'pages', coalesce((select jsonb_agg(jsonb_build_object('path', path, 'views', v, 'visitors', u) order by v desc) from (
        select coalesce(path, '/') path, count(*) v, count(distinct visitor_id) u from public.site_events
        where event = 'PageView' and created_at >= since group by 1 order by 2 desc limit 12) s), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('source', src, 'sessions', n) order by n desc) from (
        select coalesce(nullif(utm_source, ''),
                        case when fbclid then 'facebook / instagram ads' end,
                        nullif(referrer_host, ''), 'direct') src, count(distinct session_id) n
        from public.site_events where created_at >= since group by 1 order by 2 desc limit 10) s), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object('campaign', c, 'sessions', n) order by n desc) from (
        select utm_campaign c, count(distinct session_id) n from public.site_events
        where created_at >= since and utm_campaign is not null group by 1 order by 2 desc limit 8) s), '[]'::jsonb),
    'devices', coalesce((select jsonb_object_agg(coalesce(device, 'unknown'), n) from (
        select device, count(distinct session_id) n from public.site_events where created_at >= since group by 1) s), '{}'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('at', created_at, 'event', event, 'path', path, 'device', device,
               'source', coalesce(utm_source, case when fbclid then 'fb ads' end, referrer_host, 'direct'), 'value', value) order by created_at desc) from (
        select * from public.site_events where created_at >= since order by created_at desc limit 40) s), '[]'::jsonb)
  );
end $$;

revoke all on function public.site_activity_summary(int) from public, anon;
grant execute on function public.site_activity_summary(int) to authenticated;
