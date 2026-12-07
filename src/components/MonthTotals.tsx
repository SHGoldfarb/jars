import type { MonthTotals as MonthTotalsValue } from 'src/services/finance';
import { formatSignedCurrencyAmount } from 'src/presentation/formatters/currencyFormatter';
import { BalanceAmount } from './BalanceAmount';

// What the selected month's transactions add up to, signed and coloured the way the rows below
// are. Until the totals arrive each figure holds a blank line, so the list does not jump when
// they land.
export const MonthTotals = ({ totals }: { totals: MonthTotalsValue | undefined }) => (
  <section aria-label="Month totals" className="mx-auto w-full max-w-lg px-4 pb-3">
    <dl className="grid grid-cols-3 gap-2 text-center">
      <div>
        <dt className="text-xs text-muted-foreground">Income</dt>
        <dd className="text-sm font-medium tabular-nums text-emerald-600 dark:text-emerald-400">
          {totals ? formatSignedCurrencyAmount(totals.income, 'in') : ' '}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Expenses</dt>
        <dd className="text-sm font-medium tabular-nums">
          {totals ? formatSignedCurrencyAmount(totals.expense, 'out') : ' '}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Net</dt>
        <dd className="text-sm">{totals ? <BalanceAmount balance={totals.net} /> : ' '}</dd>
      </div>
    </dl>
  </section>
);
