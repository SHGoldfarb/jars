# Movements: month totals

Backlog item: "Month totals" (`docs/product/epics.md`, Small features backlog).

## Goal

The Movements page shows, for the month picked in the month selector, three figures:

- **Income** — the sum of that month's income transactions.
- **Expenses** — the sum of that month's expense transactions.
- **Net** — income minus expenses.

The figures follow the selector: stepping to another month (arrows or dropdown) shows that
month's totals, and an empty month shows zeros.

## Decisions

- **Only transactions count.** Transfers move money between the user's own accounts and
  allocations move it between jars, so neither is income or expense. Counting them would
  double-count money that never entered or left.
- **Archived (deleted) transactions do not count**, the same as the list: the totals are
  computed over exactly the transactions the page lists for that month.
- **Same month rule as the list.** Months are UTC and half-open (`yearMonth.toRangeISO`); the
  totals reuse the list's month filter instead of re-implementing it, so a transaction is never
  listed in one month and counted in another.
- **Single currency.** Every amount is CLP today and `currency.sum` throws on mismatched
  currencies; the totals start from `currency.new(0, 'CLP')` like the balances do. Multi-currency
  is an epic of its own and will have to revisit this, along with every other total in the app.
- **Lives in the finance context.** The totals are an aggregation over the finance context's own
  transactions filtered by the same month rule, not an account or jar balance, so they sit beside
  `listMovements` in `finance/domain/queries.ts` rather than in `balances`.

## Steps

Each step is one commit / PR, typechecks on its own (`pnpm exec tsc -b`), and leaves the app
working.

### Step 1 — Domain query: totals for a month

`src/services/finance/domain/queries.ts`

- Add a `MonthTotals` type: `{ income: CurrencyAmount; expense: CurrencyAmount; net: CurrencyAmount }`.
  Expense is kept positive (the amount spent), and `net = income − expense`.
- Add `transactionTotals(transactions: Transaction[], params: { month: YearMonthKey }): MonthTotals`.
  It calls `listTransactions(transactions, { month, orderBy: [] })` so archived and out-of-month
  filtering is the list's own, then folds the result with `currency.sum`, splitting on
  `transaction.kind` (an exhaustive check on the `'income' | 'expense'` union).
- Expose it as `financeDomainQueries.transactions.totals`.

Not wired to anything yet: reviewable purely as domain logic.

### Step 2 — Application query

`src/services/finance/application/queries.ts`

- Add `financeQueries.transactions.totals({ month })`, reading `deps.transactions.list()` and
  passing it to the domain query. No caching layer: `movements.list` reads the same table
  uncached on every month change already, and CONTRIBUTING asks for measured need first.
- Export the `MonthTotals` type through `domain/index.ts` and the `finance/index.ts` barrel so
  the UI can name it.

### Step 3 — Hook

`src/hooks/useMonthTotals.ts`

- `useMonthTotals(month: YearMonthKey)` wraps `useQuery` with key
  `['financeQueries.transactionTotals', month]`, matching `useMovements`.
- Returns `MonthTotals | undefined` (undefined while loading), like `useJarsTotal`, so the
  component can hold its space without flashing zeros.

### Step 4 — Presentational component

`src/components/MonthTotals.tsx` (one component per file)

- Props: `{ totals: MonthTotals | undefined }`.
- Markup: a `<section aria-label="Month totals">` holding a `<dl>` of three `dt`/`dd` pairs —
  "Income", "Expenses", "Net" — so e2e tests can find each figure by its visible label.
- Formatting reuses what the list rows already use, so the totals read the same way as the rows:
  - Income: `formatSignedCurrencyAmount(income, 'in')` in the emerald income colour.
  - Expenses: `formatSignedCurrencyAmount(expense, 'out')`.
  - Net: `<BalanceAmount balance={net} />` — muted when zero, red when negative.
- Layout: three columns in a `max-w-lg mx-auto` row, matching `MonthSelector`'s width; small
  muted labels over `tabular-nums` figures. While `totals` is undefined, render the same row
  with a non-breaking space in each figure so the list below does not jump when it loads.

Not mounted yet: reviewable as UI in isolation.

### Step 5 — Mount it on Movements

`src/components/Movements.tsx`

- Call `useMonthTotals(month)` and render `<MonthTotals totals={totals} />` between
  `<MonthSelector>` and `<MovementActions>`, so the figures sit directly under the month they
  describe.
- Always rendered, including for an empty month (it shows zeros above the "No movements in …"
  message).

### Step 6 — End-to-end test

`src/tests/e2e/pages/movements.page.ts`, `src/tests/e2e/movements.spec.ts`

- Page object: add `monthTotal(label: 'Income' | 'Expenses' | 'Net')`, locating the `dd` by its
  `dt` text inside the `Month totals` region (role/visible text only, no CSS or `data-*`
  selectors).
- Test: extend `'the list is browsed one month at a time'` in the `movements month selector`
  describe — it is the existing use case for "what the page shows for the selected month". Seed
  it with explicit `amount`/`type` values and assert hardcoded expected strings (never computed
  with the app's formatter):
  - This month: one income `1000`, two expenses `300` and `50`, plus a transfer and an
    allocation of `999` and one archived expense of `999`, none of which may count →
    Income `+$1,000`, Expenses `−$350`, Net `$650`.
  - Last month: one expense larger than its income → a negative Net, proving the sign.
  - The empty next month → `$0` across the board.
  - Picking a month from the dropdown updates the totals too.
- Run only this spec: `pnpm exec playwright test src/tests/e2e/movements.spec.ts`.

If seeding a transfer and allocation makes the existing test noticeably longer, add them to a
separate small test `'month totals count only the month's transactions'` instead, rather than
touching any timeout (see AGENTS.md).

### Step 7 — Mark the backlog item done (human)

Tick `- [ ] Month totals` in `docs/product/epics.md`. Docs are human-maintained, so this is left
to the reviewer rather than done by an agent.

## Out of scope

- Totals per category, jar or account (that belongs to the "Statistics" epic).
- Multi-currency totals.
- Including transfers or allocations in any figure.
