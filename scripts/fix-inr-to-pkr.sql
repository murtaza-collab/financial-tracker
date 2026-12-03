-- ============================================================
--  Fix INR -> PKR  —  run once in the Supabase SQL Editor
-- ============================================================
-- profiles.currency was seeded as 'INR' when the project started, and
-- add-multi-currency.sql only filled empty values. The app used it as the
-- default currency, so Splits opening balances, new group outings and any
-- account created since were treated as INR. This app has never offered INR,
-- so every INR value here is a mistake: turn it into PKR.
-- Safe to re-run.
-- ============================================================

-- STEP 1 (look first): what is INR right now?
select 'profiles' as tbl, count(*) from public.profiles where currency = 'INR'
union all select 'accounts', count(*) from public.accounts where currency = 'INR'
union all select 'transactions', count(*) from public.transactions where currency = 'INR'
union all select 'outings', count(*) from public.outings where currency = 'INR'
union all select 'settlements', count(*) from public.settlements where currency = 'INR'
union all select 'loans', count(*) from public.loans where currency = 'INR'
union all select 'emis', count(*) from public.emis where currency = 'INR'
union all select 'goals', count(*) from public.goals where currency = 'INR'
union all select 'bills', count(*) from public.bills where currency = 'INR'
union all select 'recurring_rules', count(*) from public.recurring_rules where currency = 'INR'
union all select 'budget_rules', count(*) from public.budget_rules where currency = 'INR';

-- STEP 2: fix it
update public.profiles        set currency = 'PKR' where currency = 'INR';
update public.accounts        set currency = 'PKR' where currency = 'INR';
update public.transactions    set currency = 'PKR' where currency = 'INR';
update public.outings         set currency = 'PKR' where currency = 'INR';
update public.settlements     set currency = 'PKR' where currency = 'INR';
update public.loans           set currency = 'PKR' where currency = 'INR';
update public.emis            set currency = 'PKR' where currency = 'INR';
update public.goals           set currency = 'PKR' where currency = 'INR';
update public.bills           set currency = 'PKR' where currency = 'INR';
update public.recurring_rules set currency = 'PKR' where currency = 'INR';
update public.budget_rules    set currency = 'PKR' where currency = 'INR';

alter table public.profiles alter column currency set default 'PKR';

-- STEP 3: does the sign-up trigger write 'INR' for new users? If this shows
-- 'INR' inside the function body, paste the result to Claude to fix it.
select p.proname, position('INR' in pg_get_functiondef(p.oid)) > 0 as writes_inr
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'handle_new_user';
