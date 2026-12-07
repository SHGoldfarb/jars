import { financeQueries } from 'src/services/finance';
import { useQuery } from '@tanstack/react-query';
import type { YearMonthKey } from 'src/lib/yearMonth';

// Undefined until the totals arrive, so the view can hold their place instead of flashing zeros
// on every month change.
export const useMonthTotals = (month: YearMonthKey) => {
  const { data } = useQuery({
    queryKey: ['financeQueries.transactionTotals', month],
    queryFn: () => financeQueries.transactions.totals({ month }),
  });

  return data;
};
