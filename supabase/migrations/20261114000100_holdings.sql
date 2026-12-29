begin;
create table public.holdings (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  ticker text not null check (ticker ~ '^[A-Z0-9^][A-Z0-9.^=-]{0,15}$'),
  broker text not null check (broker = btrim(broker) and length(broker) between 1 and 80),
  shares numeric not null check (shares > 0 and shares <= 1000000000000),
  primary key(owner_id, ticker, broker)
);
alter table public.holdings enable row level security;
revoke all on public.holdings from public, anon, authenticated;
grant select, insert, update(shares), delete on public.holdings to authenticated;
create policy own_holdings on public.holdings for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

-- One atomic statement for guest imports and incremental purchases.
create function public.add_positions(positions jsonb, expected_owner uuid)
returns void language sql security invoker set search_path = '' as $$
  insert into public.holdings(owner_id, ticker, broker, shares)
  select expected_owner, ticker, broker, shares
  from jsonb_to_recordset(positions) as h(ticker text, broker text, shares numeric)
  on conflict (owner_id,ticker,broker) do update
  set shares = public.holdings.shares + excluded.shares;
$$;
revoke execute on function public.add_positions(jsonb,uuid) from public, anon;
grant execute on function public.add_positions(jsonb,uuid) to authenticated;
commit;
