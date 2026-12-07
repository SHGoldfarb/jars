import { expect, type Page } from '@playwright/test';

export const movementsPageConstructor = (page: Page) => {
  const createTransactionButton = page.getByRole('link', { name: 'Add transaction' });
  const createTransferButton = page.getByRole('link', { name: 'Add transfer' });
  const createAllocationButton = page.getByRole('link', { name: 'Add allocation' });
  const bookmarksButton = page.getByRole('link', { name: 'Bookmarks', exact: true });
  const getMovement = (description: string) =>
    page.getByRole('link', { name: new RegExp(description, 'i') });
  // Every row says which kind of movement it is, so a kind that should not be in the list can
  // be asserted absent without knowing which row would have carried it. Looked for inside the
  // lists only: the add tiles above them are labelled with the same words.
  const movementKind = (kind: 'Transaction' | 'Transfer' | 'Allocation') =>
    page.getByRole('list').getByText(kind, { exact: true });
  // The heading a day's movements are listed under, like "Wed, May 20".
  const dayHeading = (day: string) => page.getByRole('heading', { name: day, exact: true });

  const monthSelect = page.getByRole('combobox', { name: 'Month' });
  const previousMonthButton = page.getByRole('button', { name: 'Previous month' });
  const nextMonthButton = page.getByRole('button', { name: 'Next month' });

  const selectMonth = async (month: string) => {
    await monthSelect.click();
    await page.getByRole('option', { name: month, exact: true }).click();
  };

  const expectMonthOptionToExist = async (month: string) => {
    await monthSelect.click();
    await expect(page.getByRole('option', { name: month, exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
  };

  const expectMonthOptionToNotExist = async (month: string) => {
    await monthSelect.click();
    await expect(page.getByRole('option', { name: month, exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
  };

  // The selected month's totals, each figure under its label. Labels and figures are asserted as
  // two aligned lists, so a figure is always checked against the label it sits under.
  const monthTotals = page.getByRole('region', { name: 'Month totals' });
  const expectMonthTotals = async (totals: { income: string; expenses: string; net: string }) => {
    await expect(monthTotals.getByRole('term')).toHaveText(['Income', 'Expenses', 'Net']);
    await expect(monthTotals.getByRole('definition')).toHaveText([
      totals.income,
      totals.expenses,
      totals.net,
    ]);
  };

  const expectMovementToExist = async (description: string) => {
    await expect(getMovement(description)).toBeVisible();
  };

  const expectMovementToNotExist = async (description: string) => {
    await expect(getMovement(description)).not.toBeVisible();
  };

  return {
    monthSelect,
    previousMonthButton,
    nextMonthButton,
    selectMonth,
    expectMonthOptionToExist,
    expectMonthOptionToNotExist,
    createTransactionButton,
    createTransferButton,
    createAllocationButton,
    bookmarksButton,
    getMovement,
    movementKind,
    dayHeading,
    expectMonthTotals,
    expectMovementToExist,
    expectMovementToNotExist,
  };
};

export type MovementsPage = ReturnType<typeof movementsPageConstructor>;
