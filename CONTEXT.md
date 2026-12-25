# Financial Tracker — Project Context

> Living document. Update this file whenever significant work is done, new features are added, or decisions are made.  
> Last updated: 2026-12-18 (session 8)

---

## Project Identity

| Field | Value |
|-------|-------|
| **Project Name** | financial-tracker (package: `velzon-ts`) |
| **Version** | 4.3.0 |
| **Owner** | Murtaza (ktradeproduct@gmail.com) |
| **Platform** | Web (desktop-first, responsive) |
| **Type** | Personal Finance Dashboard — Pakistani market focus |
| **Status** | Pre-launch |

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | React 18.3.1 + TypeScript 5.3.3 |
| Build Tool | Create React App (react-scripts 5.0.1) |
| Routing | React Router DOM v6 |
| State Management | Redux Toolkit 2.2.8 + react-redux 9.1.2 |
| Backend / DB | Supabase (PostgreSQL + Auth) |
| Secondary Backend | Firebase 10.14.1 (configured, currently commented out) |
| HTTP Client | Axios 1.7.7 with custom APIClient + interceptors |
| UI Library | Reactstrap 9.2.3 (Bootstrap 5.3.3 wrapper) |
| Forms | Formik 2.4.6 + Yup 1.4.0 |
| Charts | ApexCharts 3.54.0, Chart.js 4.4.4, ECharts 5.5.1 |
| Calendar | FullCalendar v6 |
| Tables | TanStack React Table 8.10.7, Grid.js 6.2.0 |
| Date / Time | Moment.js 2.30.1, react-flatpickr 3.10.13 |
| Drag & Drop | @hello-pangea/dnd 17.0.0 |
| Styling | SCSS / Sass + Bootstrap CSS |
| i18n | i18next 23.15.2 (8 languages) |
| Notifications | react-toastify 10.0.5 |
| Node memory | Build runs with `--max-old-space-size=4096` |

---

## Supabase Configuration

- **Project URL:** https://pcwxttlxwfdofeetddmt.supabase.co
- **Client:** `src/lib/supabase.ts`
- **Auth:** Email/password + Google OAuth via `src/context/AuthContext.tsx`
- **Tables:** `accounts`, `transactions`, `loans`, `loan_repayments`, `budget_rules`, `bills`, `bill_payments`, `recurring_rules`, `recurring_instances`, `outings`, `outing_participants`, `settlements`, `goals`, `goal_contributions`, `emis`, `emi_payments`, `split_people`, `custom_categories`, `profiles`
- **RPC:** `delete_own_account()` — SECURITY DEFINER, scoped to `auth.uid()`; wipes all user data + auth login. Source: `scripts/delete-account-function.sql` (run manually in SQL Editor — no migrations dir).
- **Email/SMTP:** NOT configured — built-in service rate-limits and errors ("Error sending recovery email"). Forgot-password is hidden until SMTP (Resend/Brevo) is added.

---

## Repository Structure

```
financial-tracker/
├── public/                    # Static HTML entry point
├── src/
│   ├── App.tsx                # Root component
│   ├── index.tsx              # Entry point
│   ├── config.ts              # App config
│   ├── i18n.ts                # i18n setup
│   ├── pages/                 # 51 page dirs, 444 TSX files
│   │   ├── Accounts/          # Bank accounts, credit cards, wallets
│   │   ├── Transactions/      # All financial transactions
│   │   ├── CreditCards/       # Credit card bill tracking
│   │   ├── Splits/            # Split expense management
│   │   ├── Loans/             # Loans given and taken
│   │   ├── EMIs/              # EMI tracker
│   │   ├── Goals/             # Savings goals
│   │   ├── Budget/            # Monthly budget rules
│   │   ├── Forecast/          # Financial forecasting
│   │   ├── Recurring/         # Recurring transactions
│   │   ├── FinancialCalendar/ # Calendar view of events
│   │   ├── Settings/          # Categories.tsx
│   │   ├── Authentication/    # Login, Register, ForgotPassword, ResetPassword, Profile
│   │   └── Dashboard*/        # DashboardEcommerce (main) + demo dashboards
│   ├── Components/Common/     # 26 reusable components
│   ├── Layouts/               # Header, Sidebar, Footer, LayoutMenuData
│   ├── Routes/                # allRoutes.tsx (53 routes), index.tsx
│   ├── slices/                # 24 Redux slices (auth, layouts, feature slices)
│   ├── context/               # AuthContext.tsx (Supabase auth)
│   ├── hooks/                 # useCategories.ts
│   ├── lib/                   # supabase.ts, currency.ts (multi-currency helpers), balances.ts
│   ├── helpers/               # api_helper, firebase_helper, url_helper, fakebackend
│   ├── locales/               # en, gr, it, ru, sp, ch, fr, ar JSON files
│   └── assets/                # SCSS, images, fonts
├── .env                       # Supabase URL + anon key
├── .env.production            # DISABLE_ESLINT_PLUGIN, no source maps
├── tsconfig.json              # Target ES5, baseUrl: ./src, strict: true
├── package.json               # Scripts, dependencies
└── CONTEXT.md                 # This file
```

---

## Feature Map

### Core Finance Features (Custom-Built)

| Route | Page | Description |
|-------|------|-------------|
| `/dashboard` | DashboardEcommerce | Full overview — net worth, budget bars, loans, goals, EMIs, splits, bills, recent tx |
| `/accounts` | Accounts | Bank accounts, credit cards, cash wallets |
| `/transactions` | Transactions | Income / expense / transfer / EMI / loan with splits & recurring |
| `/credit-cards` | CreditCards | Credit card bill tracking, due dates |
| `/splits` | Splits | Split expense management with people tracking |
| `/loans-given` | Loans | Money lent to others, repayment tracking |
| `/loans-taken` | Loans | Money borrowed, repayment tracking |
| `/emis` | EMIs | Equated Monthly Instalments tracker |
| `/goals` | Goals | Financial goals and savings targets |
| `/budget` | Budget | Monthly budget rules and spend limits |
| `/forecast` | Forecast | Financial projections |
| `/recurring` | Recurring | Recurring transaction automation |
| `/financial-calendar` | FinancialCalendar | Calendar view of all financial events |
| `/settings/categories` | Settings/Categories | Custom transaction categories |
| `/profile` | Authentication/user-profile | User profile management |

### Auth Routes (Public)

| Route | Description |
|-------|-------------|
| `/login` | Main login |
| `/register` | User registration |
| `/forgot-password` | Password recovery |
| `/reset-password` | Password reset (token-based via Supabase) |
| `/logout` | Session termination |

---

## Data Models

### accounts
```ts
{
  id: string
  user_id: string
  name: string
  bank_name: string
  type: 'bank_savings' | 'bank_current' | 'credit_card' | 'cash' | 'custom_wallet'
  balance: number           // bank/cash: money held · credit_card: outstanding owed (limit − available)
  credit_limit?: number     // credit cards only
  billing_date?: number     // credit cards only
  due_date?: number         // credit cards only
  last_four?: string        // card last 4 digits
  currency: string          // 'PKR' | 'USD' | … — fixed once created (scripts/add-multi-currency.sql)
  is_archived: boolean
  created_at: timestamp
}
```

### transactions
```ts
{
  id: string
  user_id: string
  account_id: string
  to_account_id?: string    // transfers only
  date: date
  amount: number
  type: 'expense' | 'income' | 'transfer' | 'atm_withdrawal' |
        'reimbursement_received' | 'loan_given' | 'loan_received' |
        'emi_payment' | 'goal_contribution'
  category: string
  note: string
  currency: string          // = account's currency, stamped by DB trigger on insert
  to_amount?: number        // transfers between currencies: amount received, in the destination's currency
  trip?: string             // free-text trip tag, e.g. 'UK Nov 2026' (scripts/add-transaction-trip.sql)
  created_at: timestamp
}
```

### loans
```ts
{
  id: string
  user_id: string
  direction: 'given' | 'taken'
  person_name: string
  person_id?: string      // FK -> split_people(id), ON DELETE SET NULL. When set,
                          // the loan rolls into that contact's Splits net balance
                          // and is settled together. Null = one-off person.
  principal: number
  date: date
  due_date?: date
  account_id: string
  outstanding: number
  status: 'active' | 'closed'
  notes?: string
}
```

### loan_repayments
```ts
{ id, loan_id, amount, date, transaction_id? }
```

### budget_rules
```ts
{ id, user_id, category, monthly_limit, month }  // month: 'YYYY-MM'
```

### bills (Credit Card)
```ts
{
  id, user_id, account_id,
  due_date: date
  status: 'pending' | 'paid'
  statement_amount: number
  total_paid: number
  month: string
}
```

### split_people
```ts
{ id, user_id, name }
```

### custom_categories
```ts
{ id, user_id, name }
```

### Default Categories (19)
Grocery, Restaurant & Food, Fuel, Utility Bills, Mobile & Internet, Medical, Transport, Shopping, Education, Rent, Salary, Freelance Income, Business Income, Reimbursement, Family, Entertainment, Travel, Office Expense, Other

---

## Authentication

- **Provider:** Supabase Auth (email + password)
- **Context:** `src/context/AuthContext.tsx`
- **Methods:** `signIn`, `signUp`, `signOut`, `resetPassword`
- **Session:** Retrieved via `supabase.auth.getSession()` on load; `onAuthStateChange` listener keeps it live
- **Route protection:** `Routes/AuthProtected` wraps all private routes; unauthenticated users are redirected to `/login`
- **Password reset:** Email with link to `${window.location.origin}/reset-password`

---

## Sidebar / Navigation

File: `src/Layouts/LayoutMenuData.tsx`

**Current Menu Structure:**
- **Dashboard** — `/dashboard`
- **Accounts & Cards** — `/accounts`
- **Transactions** — `/transactions`
- *(header)* **Track**
- **Credit Card Bills** — `/credit-cards`
- **Splits & Recoveries** — `/splits`
- **Loans** — `/loans-given` + `/loans-taken`
- **EMI Tracker** — `/emis`
- *(header)* **Plan**
- **Goals** — `/goals`
- **Budget** — `/budget`
- **Forecast** — `/forecast`
- *(header)* **More**
- **Recurring** — `/recurring`
- **Financial Calendar** — `/financial-calendar`
- **Custom Categories** — `/settings/categories`

> **Note (2026-05-01):** "Notifications" menu item and "Settings" header were removed from LayoutMenuData.tsx (uncommitted change). The `/notification-settings` route is no longer in the sidebar.

---

## Internationalization

- **Supported Languages:** English, Greek, Italian, Russian, Spanish, Chinese, French, Arabic
- **Storage:** `I18N_LANGUAGE` in localStorage
- **Fallback:** English
- **Switcher component:** `src/Components/Common/LanguageDropdown.tsx`

---

## Theming

- Light / Dark mode toggled via Redux layout slice
- Layout variants: Vertical (default), Horizontal, Two-Column
- Sidebar variants configurable
- Theme state persisted via Redux

---

## Pakistani Bank Support

- **Status:** 14 Pakistani bank accounts pre-configured in the accounts dropdown
- **Commit:** `ab57e2d35` — "Pakistani banks dropdown, 14 accounts ready, pre-launch"

---

## Known Issues / Decisions

| Date | Item | Status |
|------|------|--------|
| 2026-10-21 | Loans + Splits computed the new account balance from page-load state — now fetch the balance fresh at submit | ✅ Fixed |
| 2026-07-23 | No SMTP configured — forgot-password disabled; set up Resend/Brevo before launch, then un-hide the link | ⚠️ Open |
| 2026-07-23 | Supabase Site URL + Google redirect URIs point at `localhost:3000` — switch to real domain at launch | ⚠️ Open |
| 2026-07-23 | 4 commits local, not yet pushed | ✅ Pushed |
| 2026-05-01 | Notifications menu item + Settings header removed from sidebar | ✅ Committed (`2451f29`) |
| — | Firebase configured but commented out | Intentional — Supabase is primary |
| — | ~40 Velzon template page dirs in `src/pages/` (CRM, Crypto, Ecommerce, etc.) — none routed | ✅ Removed (`bb9276d7e`) |
| — | 14 `/auth-*` template routes registered in `allRoutes.tsx` but not used in real flow | ✅ Removed (`bb9276d7e`) |

---

## Work Log

### 2026-12-18 — Session 8 (no SQL needed)
- **Amount sums** — amount boxes take `1550+50+200+900` (also `-`, `*`/`x`, `/`, brackets; commas ignored) and show "= Rs. 2,700" under the box; Enter replaces the sum with the total. Parser in `src/lib/amountExpr.ts` (`evalAmount`, no `eval`), input in `src/Components/Common/AmountInput.tsx`. Used for Add Transaction amount, "Amount received" and every Bulk Add row.
- **Bulk Add** (`src/pages/Transactions/BulkAddModal.tsx`) — sheet of rows: date, account, type (expense / income / reimbursement only), amount, category, note, split (pick people per row). "Date / Account for all rows" fill every row not changed by hand (hand-changed rows get a blue border and keep their value). Shared trip field. Rows are validated before anything saves; then saved one by one; on a failure the saved rows leave the sheet and the failed row is highlighted, so retrying can't double-save.
- Save logic for one transaction moved into `recordTransaction(NewTx)` in `Transactions/index.tsx`, shared by Add Transaction and Bulk Add.
- Amount sums and Bulk Add **tested live by Murtaza (2026-12-22)**. Edit tested live (4,000 → 400 on Bank Alfalah salary, balance corrected). Goal-contribution delete and Reconcile not yet tested live.
- **Edit transaction** (`src/pages/Transactions/EditTransactionModal.tsx`, pencil on each row) — date, amount (sums ok), account, category, note, trip; transfers also destination + amount received; type can switch between expense / income / reimbursement (not when split). Balances: undo the old effect and apply the new one on fresh balances, each account written once — `rebalance()` in `src/lib/txEffects.ts` (unit-tested). Account choices limited to the transaction's currency. A split transaction's outing gets the new date and its total / your share / everyone's share scaled to the new amount. Money is locked (only date/category/note/trip editable) for card payments, loans, EMIs, goal contributions and anything with a `loan_repayments` row, since their amount is tied to records on those pages.
- **Fixed: deleting a goal contribution** from Transactions only refunded the paying account. Now it also takes the money back out of the goal's savings account (`to_account_id`), lowers `goals.current_amount` (status back to active if under target) and removes the `goal_contributions` row. Delete now uses the same `rebalance()` rules as edit (skips accounts that no longer exist). Goal contributions deleted before this fix left the savings account and goal progress too high — correct those by hand if any.
- **Reconcile account** (`src/pages/Accounts/ReconcileModal.tsx`, "Reconcile" on each account card) — enter the actual balance from the bank app (cards: actual *available limit*; cards without a limit: outstanding). Shows the gap and the last 8 entries on the account. Default records the gap as an **expense** (less money than the portal) or **income** (more) in new default category `Unaccounted` (editable), dated today, then sets the balance; or "Only correct the balance" for a wrong opening balance (no transaction). Works from the fresh stored balance at save time. Note: an upward gap recorded as income counts in income totals.
- **Card instalment plans from card balance / SBS (2026-12-25; requires `scripts/add-emi-from-card-balance.sql`)** — the bank moves existing card outstanding into a 3/6/12-month plan ("SBS Funds Transfer −86,341", then "Regular -Tenure 3 … 29,653.15" each month). The purchases were already expenses, so instalments must not count again. EMI form: when the account is a card, tick "Converted from balance already on this card" → `emis.from_card_balance = true` (sent only when ticked). Mark Paid on such a plan debits no account and records only that month's markup (`markupForMonth` in `src/lib/cardInstalment.ts`, unit-tested: (instalment × tenure − principal) spread evenly, last month takes the rounding) as an `expense` (category Other) on the card, raising its outstanding; the instalment itself is repaid via the card bill. Statement Recon labels "SBS Funds Transfer" / "Tenure N" lines **Instalment** (`isInstalmentLine`), so Add All skips them; processing fee, service charges and excise still show as Missing and are added as expenses.
- **Bill settled by SBS (2026-12-25)** — Log Payment has "Paid by: Moved into an instalment plan (SBS)". It saves a `bill_payments` row with no account and note `[sbs] …`, counts toward the bill's `total_paid`/status, and does **not** lower the card balance (the converted amount is still owed through the plan). Removing it reverses nothing. EMI Mark Paid never touches bills: the instalment is paid by paying the next bill.
- **Fixed (2026-12-25): Splits balance summary repeated settled items** — a net settlement (they owe 20,044, you owe 3,900, paid 16,144) left the offset 3,900 listed on both sides forever; the net was right. First fix (`d694d7956`) only worked if a settlement hit exactly zero, which real data missed. Now `openSplits` (`src/lib/splitLedger.ts`, unit-tested) replays entries in saved order and at every settlement cancels what is open on both sides; the message says how much was adjusted. Message only; no data or balance change.
- **Pruned template Redux slices** — removed 21 slice folders (42 files: CRM, crypto, ecommerce, chat, mailbox, dashboards, etc.) that no page read. `src/slices/index.ts` / `thunks.ts` keep only `Layout` and the auth slices (`Login`, `Account`, `ForgetPassword`, `Profile`). Main JS bundle 1,540 KB → 1,492 KB; build warnings unchanged.

### 2026-12-04 — Session 7 (requires manual SQL: `scripts/add-multi-currency.sql` — run BEFORE using this version)
- **Multi-currency** — accounts/wallets/cards each have a currency; totals are shown **one line per currency, never converted** (Net worth: Rs. 300,000 · $ 500). No exchange-rate table.
  - **Schema:** `accounts.currency` (not null, default PKR). `currency` on `transactions`, `loans`, `emis`, `settlements`, `recurring_rules`, `goals`, `bills`, `outings`, `budget_rules`. A `before insert` trigger (`stamp_currency_from_account` / `_from_transaction` for outings) fills it from the row's account when the app doesn't send it, so no insert can save a USD amount as PKR. `transactions.to_amount` for cross-currency transfers. Existing rows backfilled PKR.
  - **Default currency:** `profiles.currency` (Profile page). New accounts start in it; `split_people.opening_balance` is in it. Hook: `src/hooks/useDefaultCurrency.ts`.
  - **Helpers:** `src/lib/currency.ts` — `formatCurrency(amount, currency)`, `curOf(row)`, `sumByCurrency`, `addTo`, `mergeTotals`, `formatTotals`, `Totals` type. `<CurrencyTotals totals={…}/>` (`src/Components/Common/CurrencyTotals.tsx`) renders one line per currency. Any new aggregate must use these — never `reduce` amounts across rows of different currencies.
  - **Transfers / ATM:** PKR → USD and USD → PKR. When the two accounts differ in currency the form asks "Amount received", shows the implied rate, saves it as `to_amount`; delete reverses the destination by `to_amount`.
  - **Same-currency rule:** repaying a loan, paying an EMI, contributing to a goal, paying a card bill, confirming a recurring rule and settling a split only list accounts in that item's currency.
  - **Splits:** person balance is per currency; settle picks a currency (loan-first allocation and FIFO pool only within it). Group outings without a transaction have a currency select.
  - **Budget:** rules have a currency; only same-category **and** same-currency expenses count. The SQL widens a `(user_id, category, month)` unique constraint to include currency if one exists.
  - **Forecast / Calendar / Dashboard:** every aggregate per currency; savings rate per currency.
- **Recurring from Add Transaction** — "Next Due Date" defaulted to today, so the rule for a transaction just recorded showed as already due (looked like a duplicate). Now defaults to transaction date + one cycle (1/7/30 days, same as the Recurring page) unless edited.
- Not yet tested live (no browser run); `tsc`, eslint and `npm run build` pass.

### 2026-11-17 — Session 6 (requires manual SQL: `scripts/add-transaction-trip.sql`)
- **Trip tagging** — `transactions.trip` (nullable text). A tagged transaction still counts normally everywhere (balances, budget, category); the tag only adds a separate travel-spend view.
  - Add Transaction has a "Trip (optional)" field with suggestions from existing trips. The last trip used is remembered in localStorage (`ft_active_trip`) so entries stay pre-tagged while travelling; clearing the field ends it.
  - Each row has a plane button to tag/re-tag/untag existing transactions (tag only, no balance change). A trip badge on the row filters to that trip.
  - "All Trips" filter; when a trip is selected, a Trip spend card shows the total of its **expense** transactions across all pages, date range and per-category breakdown.
  - The insert only sends `trip` when filled, so the app still works before the SQL is run.

### 2026-10-20/21 — Session 5 (`95905be75`, `aa89d4c60`, `bca3995df`)
- **Card vs bank balance direction** — A card's `balance` is debt, so it moves opposite to a bank: spending raises it, payments/refunds lower it. Most screens treated cards like banks (e.g. a Transfer *to* the HBL card raised its outstanding instead of lowering it). Now centralised in `src/lib/balances.ts` → `balanceAfter(balance, type, 'out' | 'in', amount)`, used by Transactions (create + delete, incl. transfer/ATM), Splits settlements, Loans, Recurring confirm and Goals. Any new code that changes a balance should use it.
- **Card EMIs** — paying an EMI from a card no longer changes the card balance (the plan is already blocked in limit − available), consistent with the Dashboard's liability math.
- **Card payments** — can't be deleted from Transactions any more (the bill, both balances and `total_paid` would drift); remove them on the Credit Cards page. Removing one there now deletes only its own `credit_card_payment` transaction, not every same-amount one.
- **Recurring from Transactions** — the `recurring_rules` insert was nested inside the split block, so rules only saved for split transactions. Fixed; failures now surface; toggle limited to income/expense. Earlier lost rules must be re-added by hand. *Not yet tested live.*
- **Available limit** — Credit Cards bill card shows Available Limit; every account dropdown (`accountOptionLabel()`) shows cards as `Available: limit − outstanding`.
- **Data fix** — HBL card outstanding was corrected by hand after the bug; don't delete pre-fix card transactions (the now-correct reversal would skew it).

### 2026-08-08 — Session 4 (requires manual SQL: `scripts/add-loan-split-person.sql`)
- **Loans ↔ Splits rollup** — A loan can now be attached to a Splits contact so both debts settle as one figure, instead of the loan being added by hand at settlement time.
  - **Schema:** `loans.person_id` → `split_people(id)`, `ON DELETE SET NULL`, plus an index and a one-time backfill that links existing loans by exact (trimmed, case-insensitive) `person_name` match — skipping ambiguous names. Nullable, so one-off loans are unaffected.
  - **Loans page** — "Lent To" / "Borrowed From" is now a Splits-contact dropdown with a "Someone else — type a name…" escape hatch. Picking a contact fills `person_name` from it, so every other screen keeps reading a plain name. Linked loans show a `Splits` badge.
  - **Splits page** — `getPersonTab()` adds outstanding loans to the net balance (`given` = they owe you, `taken` = you owe them). Person cards, the settle modal, and the WhatsApp summary each show loans as their own line.
  - **Settlement allocation** — `handleSettle()` clears outstanding loans first (oldest first), writes a `loan_repayments` row per loan and draws down `outstanding`; only the **remainder** becomes a `settlements` row. This is what stops double-counting: a 20,000 payment against 10,000 splits + 10,000 loan lands as one 20,000 transaction, a 10,000 repayment, and a 10,000 settlement — net balance 0. A "Clear outstanding loans first" toggle (default on) opts out, and the modal previews the split before saving.
  - Loans are listed *outside* the `fifoUnpaid()` pool in the summary — their `outstanding` is already net of repayments, so the settlement pool must not consume them again.

### 2026-07-23 — Session 3 (uncommitted push: 4 commits local, not yet pushed)
- **Self-service account deletion** (`8bb59d7`) — Profile page "Danger Zone" card + confirm modal requiring the user to type `DELETE`. Calls `delete_own_account()` RPC, signs out, redirects to `/login`. Requires the SQL function in `scripts/delete-account-function.sql` to be run once in Supabase (SECURITY DEFINER, scoped to `auth.uid()`, deletes all 19 tables + `auth.users`). **Confirmed working** (test user gone from `profiles` and `auth.users`).
- **Google OAuth login** (`42b1b39`) — Added `signInWithGoogle()` to AuthContext + "Continue with Google" button on Login/Register. Chosen over SMTP because no email provider is configured. Google provider enabled in Supabase; redirect URI `https://pcwxttlxwfdofeetddmt.supabase.co/auth/v1/callback`. **Confirmed working** — Google user created, logged in, profiles row auto-created (a `handle_new_user` trigger exists).
- **Hid Forgot Password link** (`1cf369e`) — Removed from Login form since no SMTP → "Error sending recovery email". Route still exists, just unlinked. Un-hide once SMTP is set up.
- **Transactions category filter** (`01631a1`) — Added "All Categories" dropdown (from `useCategories`) beside the type/account filters; server-side `.eq('category', ...)`, combines with other filters.
- **Helper scripts (untracked):** `scripts/delete-user.sql` (delete one user by email via SQL), `scripts/delete-account-function.sql` (the RPC).
- **Verified (no code change):** credit-card bill payment does NOT double-count expenses. Bill payment is saved as `credit_card_payment` type, which Budget/Dashboard/Forecast all exclude from expense totals. Food-on-card expense counts once; the payment is a debt settlement.
- **Password reset without SMTP:** for a forgotten account, reset directly in SQL Editor: `update auth.users set encrypted_password = crypt('NewPass', gen_salt('bf')) where email = '...'`.

### 2026-05-01 — Session 2
- **Transaction delete with reversal** (`72c896f`) — Trash icon on every row; confirms via modal; reverses account balances, cleans linked `loan_repayments` (restores outstanding), `outing_participants` + `outings` (split links), then deletes the transaction
- **Dashboard full redesign** (`df604b4`) — 5-row layout: position stats, this-month stats (with savings rate), budget progress bars + loans, goals + EMIs + splits-to-recover, bills + accounts + recent transactions. All 9 data sources fetched in parallel. Fixed month-stats accuracy (was capped at 10 transactions).
- **CONTEXT.md updated** this session

### 2026-05-01 — Session 1
- Full project audit performed; CONTEXT.md created
- Removed "Notifications" and "Settings" header from `LayoutMenuData.tsx`
- Updated caniuse-lite browserslist (`3dc8712`)
- All committed in `2451f29`

### Commit History (chronological)
| Hash | Description |
|------|-------------|
| `8f31da67d` | Version 1 complete — auth, accounts, transactions |
| `4aad58c67` | Version 1 complete — auth, accounts, transactions |
| `4a9dbc37b` | Remove node_modules, add proper .gitignore |
| `33c0fbf3f` | Remove node_modules, add proper .gitignore |
| `16647bfcb` | Fix build memory and babel dependency |
| `1d678a547` | Disable CI strict mode for build |
| `f59c3b5eb` | Fix LayoutMenuData useEffect |
| `a68d92914` | Version 4 — Splits, Outings, Loans |
| `1db56988c` | Version 5 — EMI Tracker and Savings Goals |
| `28b782eed` | Version 7 — Budget and Forecast |
| `aa01c1c72` | Version 8 — Custom categories, recurring transactions |
| `68ab84b1a` | Fix credit card bill auto-creation bug |
| `aaf0b0319` | Profile, forgot password, reset password, branding polish |
| `a47de3995` | Financial Calendar, login page polish, branding |
| `ab57e2d35` | Pakistani banks dropdown, 14 accounts ready, pre-launch |

---

## Next Steps / Backlog

> Add items here as they come up during development.

- [x] **Remove Velzon template page directories + `/auth-*` routes** — done in `bb9276d7e`
- [x] **Remove unimported template files** — 565 files (~22 MB): template images, unused `Components/Common`, demo data, locales/`i18n.ts`. Build output unchanged.
- [x] **Prune template Redux slices** — 21 unused slices removed (session 8); store keeps only `Layout` + auth slices.
- [ ] Push to production / finalize launch

---

## Template Cleanup

Done. Template pages/routes went in `bb9276d7e`; unimported assets, components, demo data and locales in the 2026-10-21 cleanup (verified: production build output identical before/after). Only the template Redux slices remain — see Backlog.

---

*Update this file after every session with what changed and what's pending.*
