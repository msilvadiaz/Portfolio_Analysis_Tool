-- Run in an isolated development project after the migration.
begin;
insert into auth.users (id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222');
set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
select public.add_positions('[{"ticker":"AAPL","broker":"Alpha","shares":1.25}]', auth.uid());
select public.add_positions('[{"ticker":"AAPL","broker":"Alpha","shares":1.25}]', auth.uid());
do $$ begin
 if (select shares from public.holdings where ticker='AAPL') is distinct from 2.5 then
   raise exception 'Increment failed';
 end if;
end $$;
set local request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
do $$ begin
 if exists(select from public.holdings) then raise exception 'Read crossed accounts'; end if;
 delete from public.holdings;
 if found then raise exception 'Delete crossed accounts'; end if;
 begin
   perform public.add_positions('[{"ticker":"AAPL","broker":"Alpha","shares":1}]','11111111-1111-4111-8111-111111111111');
   raise exception 'Insert crossed accounts';
 exception when insufficient_privilege then null;
 end;
end $$;
rollback;
