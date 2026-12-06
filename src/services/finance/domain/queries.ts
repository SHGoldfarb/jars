import {
  Account,
  Allocation,
  Bookmark,
  Category,
  Jar,
  Movement,
  type Nameable,
  Subcategory,
  Transaction,
  Transfer,
} from '../model';
import { yearMonth, type YearMonthKey } from 'src/lib/yearMonth';
import { currency, type CurrencyAmount } from 'src/services/shared';
import type { MovementOrderItem } from './repositories';

// Named entities are shown alphabetically everywhere they are listed - a page or a form
// selector - so the place a name sits does not depend on when it was created. Exported for the
// callers that add an entity to one of the lists below - a form selector keeping the archived
// entity its movement still points at - and have to place it.
export const byName = (a: Nameable, b: Nameable) => a.name.localeCompare(b.name);

const listJars = (jars: Jar[], params: { includeArchived?: boolean }) => {
  const { includeArchived = false } = params;
  return jars.filter((jar) => includeArchived || !jar.archivedAtISO).sort(byName);
};

const listCategories = (categories: Category[], params: { includeArchived?: boolean }) => {
  const { includeArchived = false } = params;
  return categories.filter((category) => includeArchived || !category.archivedAtISO).sort(byName);
};

interface SubcategoryListParams {
  includeArchived?: boolean;
  categoryId?: string;
}

// A subcategory is only ever available through its category, so deleting a category takes its
// subcategories with it without a single write: the parent an archived category left behind is
// not in `activeCategories`, and neither are its children in this list. A subcategory whose
// category is gone entirely is dropped the same way.
const listSubcategories = (
  subcategories: Subcategory[],
  categories: Category[],
  params: SubcategoryListParams
) => {
  const { includeArchived = false, categoryId } = params;
  const availableCategoryIds = new Set(
    listCategories(categories, { includeArchived }).map(({ id }) => id)
  );

  return subcategories
    .filter((subcategory) => includeArchived || !subcategory.archivedAtISO)
    .filter((subcategory) => availableCategoryIds.has(subcategory.categoryId))
    .filter((subcategory) => !categoryId || subcategory.categoryId === categoryId)
    .sort(byName);
};

const listAccounts = (accounts: Account[], params: { includeArchived?: boolean }) => {
  const { includeArchived = false } = params;
  return accounts.filter((account) => includeArchived || !account.archivedAtISO).sort(byName);
};

const orderMovements = (a: Movement, b: Movement, orderItem: MovementOrderItem) => {
  let result: number | undefined = undefined;
  if (orderItem.dateISO === 'asc') {
    result = a.dateISO.localeCompare(b.dateISO);
  }
  if (orderItem.dateISO === 'desc') {
    result = b.dateISO.localeCompare(a.dateISO);
  }

  return result ?? 0;
};

const compareByOrderBy = (a: Movement, b: Movement, orderBy: MovementOrderItem[]) => {
  for (const orderItem of orderBy) {
    const result = orderMovements(a, b, orderItem);
    if (result !== 0) {
      return result;
    }
  }

  return 0;
};

interface MovementListParams {
  includeArchived?: boolean;
  orderBy?: MovementOrderItem[];
  month?: YearMonthKey;
}

// ISO instants all come from toISOString(): same length, same offset, so the month bounds can be
// compared as strings - the property compareByOrderBy already relies on.
const isInRange = (movement: Movement, range: { fromISO: string; untilISO: string } | undefined) =>
  !range || (movement.dateISO >= range.fromISO && movement.dateISO < range.untilISO);

// Every movement kind is listed the same way: drop the archived ones unless asked for, keep the
// selected month if there is one, then order by the shared Movement fields. The kind only decides
// the element type.
const listMovementsOfType = <T extends Movement>(items: T[], params: MovementListParams): T[] => {
  const { includeArchived = false, orderBy = [{ dateISO: 'desc' }], month } = params;
  const monthRange = month ? yearMonth.toRangeISO(month) : undefined;

  return items
    .filter((item) => includeArchived || !item.archivedAtISO)
    .filter((item) => isInRange(item, monthRange))
    .sort((a, b) => compareByOrderBy(a, b, orderBy));
};

const listTransactions = (transactions: Transaction[], params: MovementListParams) =>
  listMovementsOfType(transactions, params);

// What a month's transactions add up to. Expense is the amount spent, kept positive, and net is
// what is left once it is taken from income.
export interface MonthTotals {
  income: CurrencyAmount;
  expense: CurrencyAmount;
  net: CurrencyAmount;
}

// Only transactions are income or expense: transfers and allocations move money between the
// user's own accounts and jars. The month and archived filtering is the list's own, so a
// transaction is counted in exactly the month it is listed in.
const transactionTotals = (
  transactions: Transaction[],
  params: { month: YearMonthKey }
): MonthTotals => {
  // Keyed by kind, so a new transaction kind fails to typecheck here instead of going uncounted.
  const byKind: Record<Transaction['kind'], CurrencyAmount> = {
    income: currency.new(0, 'CLP'),
    expense: currency.new(0, 'CLP'),
  };

  for (const transaction of listTransactions(transactions, { month: params.month, orderBy: [] })) {
    byKind[transaction.kind] = currency.sum(byKind[transaction.kind], transaction.amount);
  }

  return {
    income: byKind.income,
    expense: byKind.expense,
    net: currency.sum(byKind.income, currency.negate(byKind.expense)),
  };
};

const listTransfers = (transfers: Transfer[], params: MovementListParams) =>
  listMovementsOfType(transfers, params);

const listAllocations = (allocations: Allocation[], params: MovementListParams) =>
  listMovementsOfType(allocations, params);

// The descriptions movements of one kind already carry, for a form to suggest: each once, the
// most recently dated first, leaving out the deleted movements and the ones without one.
const listMovementDescriptions = (movements: Movement[]): string[] => [
  ...new Set(
    listMovementsOfType(movements, {})
      .map(({ description }) => description)
      .filter((description) => description !== '')
  ),
];

export type MovementListEntry =
  | ({ movementType: 'transaction' } & Transaction)
  | ({ movementType: 'transfer' } & Transfer)
  | ({ movementType: 'allocation' } & Allocation);

interface MovementsByKind {
  transactions: Transaction[];
  transfers: Transfer[];
  allocations: Allocation[];
}

const listMovements = (
  { transactions, transfers, allocations }: MovementsByKind,
  params: MovementListParams
): MovementListEntry[] => {
  const { orderBy = [{ dateISO: 'desc' }] } = params;

  const entries: MovementListEntry[] = [
    ...listTransactions(transactions, params).map((transaction) => ({
      movementType: 'transaction' as const,
      ...transaction,
    })),
    ...listTransfers(transfers, params).map((transfer) => ({
      movementType: 'transfer' as const,
      ...transfer,
    })),
    ...listAllocations(allocations, params).map((allocation) => ({
      movementType: 'allocation' as const,
      ...allocation,
    })),
  ];

  return entries.sort((a, b) => compareByOrderBy(a, b, orderBy));
};

// The months a movement actually falls in, newest first. What a month selector can offer without
// inventing a range: every other month is reachable by stepping to it.
const listMovementMonths = (
  movements: MovementsByKind,
  params: { includeArchived?: boolean }
): YearMonthKey[] => {
  const months = new Set(
    // orderBy: [] is intentional to avoid needless sorting
    listMovements(movements, { ...params, orderBy: [] }).map((movement) =>
      yearMonth.fromISO(movement.dateISO)
    )
  );

  return [...months].sort(yearMonth.compareDescending);
};

// Newest first: the bookmark just saved is the one most likely to be wanted next.
const listBookmarks = (bookmarks: Bookmark[], params: { includeArchived?: boolean }) => {
  const { includeArchived = false } = params;
  return bookmarks
    .filter((bookmark) => includeArchived || !bookmark.archivedAtISO)
    .sort((a, b) => b.createdAtISO.localeCompare(a.createdAtISO));
};

export const financeDomainQueries = {
  transactions: {
    list: listTransactions,
    totals: transactionTotals,
  },
  accounts: {
    list: listAccounts,
  },
  categories: {
    list: listCategories,
  },
  subcategories: {
    list: listSubcategories,
  },
  jars: {
    list: listJars,
  },
  transfers: {
    list: listTransfers,
  },
  allocations: {
    list: listAllocations,
  },
  movements: {
    list: listMovements,
    months: listMovementMonths,
    descriptions: listMovementDescriptions,
  },
  bookmarks: {
    list: listBookmarks,
  },
};
