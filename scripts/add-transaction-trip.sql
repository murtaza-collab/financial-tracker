-- Tag transactions with a trip (e.g. "UK Nov 2026") so travel spend can be
-- totalled on its own, while the transaction still counts normally in
-- balances, budget, dashboard and category reports.
--
-- Nullable free text: untagged transactions are unaffected.
--
-- Run manually in the Supabase SQL Editor (no migrations dir in this project).

alter table public.transactions
  add column if not exists trip text;

create index if not exists transactions_user_trip_idx
  on public.transactions(user_id, trip)
  where trip is not null;

-- Verify
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'transactions' and column_name = 'trip';
