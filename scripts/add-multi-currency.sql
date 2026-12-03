-- ============================================================
--  Multi-currency — run once in the Supabase SQL Editor
--  BEFORE using the multi-currency version of the app.
-- ============================================================
-- Every account gets a currency (existing ones become PKR). Every money row
-- carries the currency of the account it belongs to; a trigger stamps it on
-- insert, so the app can never save a USD expense as PKR by mistake.
--
-- Totals are never converted between currencies — the app shows one total
-- per currency (Rs. 300,000 · $ 500).
--
-- Cross-currency transfers (PKR bank -> USD wallet, or back) store the amount
-- that arrived in transactions.to_amount, in the destination account's currency.
--
-- Safe to re-run.
-- ============================================================

-- 0. Your default currency (profiles.currency already exists; make sure) ---
-- New accounts start in this currency; you can still pick another per account.
alter table public.profiles add column if not exists currency text;
update public.profiles set currency = 'PKR' where currency is null;
alter table public.profiles alter column currency set default 'PKR';

-- 1. Accounts ---------------------------------------------------------------
alter table public.accounts add column if not exists currency text;
update public.accounts set currency = 'PKR' where currency is null;
alter table public.accounts alter column currency set default 'PKR';
alter table public.accounts alter column currency set not null;

-- 2. Currency columns on money rows (filled from the account by trigger) ------
alter table public.transactions    add column if not exists currency text;
alter table public.transactions    add column if not exists to_amount numeric;
alter table public.loans           add column if not exists currency text;
alter table public.emis            add column if not exists currency text;
alter table public.settlements     add column if not exists currency text;
alter table public.recurring_rules add column if not exists currency text;
alter table public.goals           add column if not exists currency text;
alter table public.bills           add column if not exists currency text;
alter table public.outings         add column if not exists currency text;
alter table public.budget_rules    add column if not exists currency text not null default 'PKR';

-- 3. Trigger: currency = the row's account currency, unless the app sent one --
create or replace function public.stamp_currency_from_account()
returns trigger language plpgsql as $$
begin
  if new.currency is null and new.account_id is not null then
    select a.currency into new.currency from public.accounts a where a.id = new.account_id;
  end if;
  new.currency := upper(coalesce(new.currency, 'PKR'));
  return new;
end $$;

-- Outings have no account: take the currency of the linked transaction.
create or replace function public.stamp_currency_from_transaction()
returns trigger language plpgsql as $$
begin
  if new.currency is null and new.transaction_id is not null then
    select t.currency into new.currency from public.transactions t where t.id = new.transaction_id;
  end if;
  new.currency := upper(coalesce(new.currency, 'PKR'));
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['transactions','loans','emis','settlements','recurring_rules','goals','bills'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_stamp_currency', t);
    execute format(
      'create trigger %I before insert on public.%I for each row execute function public.stamp_currency_from_account()',
      t || '_stamp_currency', t);
  end loop;
end $$;

drop trigger if exists outings_stamp_currency on public.outings;
create trigger outings_stamp_currency before insert on public.outings
  for each row execute function public.stamp_currency_from_transaction();

-- 4. Backfill existing rows (all PKR today) ----------------------------------
update public.transactions    set currency = 'PKR' where currency is null;
update public.loans           set currency = 'PKR' where currency is null;
update public.emis            set currency = 'PKR' where currency is null;
update public.settlements     set currency = 'PKR' where currency is null;
update public.recurring_rules set currency = 'PKR' where currency is null;
update public.goals           set currency = 'PKR' where currency is null;
update public.bills           set currency = 'PKR' where currency is null;
update public.outings         set currency = 'PKR' where currency is null;

alter table public.transactions    alter column currency set not null;
alter table public.loans           alter column currency set not null;
alter table public.emis            alter column currency set not null;
alter table public.settlements     alter column currency set not null;
alter table public.recurring_rules alter column currency set not null;
alter table public.goals           alter column currency set not null;
alter table public.bills           alter column currency set not null;
alter table public.outings         alter column currency set not null;

-- 5. Budget: one rule per category per month per currency --------------------
-- (Only if a unique constraint on (user_id, category, month) exists; widen it.)
do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.budget_rules'::regclass and contype = 'u'
    and pg_get_constraintdef(oid) ilike '%category%month%'
    and pg_get_constraintdef(oid) not ilike '%currency%';
  if c is not null then
    execute format('alter table public.budget_rules drop constraint %I', c);
    alter table public.budget_rules
      add constraint budget_rules_user_category_month_currency_key unique (user_id, category, month, currency);
  end if;
end $$;

-- 6. Verify: every row below should say PKR (or the currencies you use) -------
select 'accounts' as tbl, currency, count(*) from public.accounts group by currency
union all select 'transactions', currency, count(*) from public.transactions group by currency
union all select 'loans', currency, count(*) from public.loans group by currency
union all select 'emis', currency, count(*) from public.emis group by currency
union all select 'outings', currency, count(*) from public.outings group by currency
order by 1, 2;
