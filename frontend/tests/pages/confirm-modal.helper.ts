import type { Locator, Page } from '@playwright/test';

export function getConfirmDialog(page: Page): Locator {
  return page.getByRole('dialog').last();
}

export async function confirmStandardModal(
  page: Page,
  confirmLabel = 'Confirm',
): Promise<void> {
  const dialog = getConfirmDialog(page);
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('button', { name: confirmLabel }).click();
}

export async function confirmTypedPhraseModal(
  page: Page,
  phrase: string,
  confirmLabel = 'Confirm',
): Promise<void> {
  const dialog = getConfirmDialog(page);
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('textbox').fill(phrase);
  await dialog.getByRole('button', { name: confirmLabel }).click();
}

export async function cancelConfirmModal(
  page: Page,
  cancelLabel = 'Cancel',
): Promise<void> {
  const dialog = getConfirmDialog(page);
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('button', { name: cancelLabel }).click();
}
