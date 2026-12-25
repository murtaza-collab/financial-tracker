-- Card instalment plans made from balance already on the card (e.g. SBS:
-- the bank moves part of the outstanding into a 3/6/12-month plan).
-- The purchases were already recorded as expenses, so the monthly instalment
-- must not count as spending again: only its markup (instalments × tenure −
-- amount converted) is a new cost.
--
-- Default false: existing EMIs are unaffected.
--
-- Run manually in the Supabase SQL Editor (no migrations dir in this project).

alter table public.emis
  add column if not exists from_card_balance boolean not null default false;

-- Verify
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'emis' and column_name = 'from_card_balance';
