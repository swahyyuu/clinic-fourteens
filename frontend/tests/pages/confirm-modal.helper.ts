export interface ModalLocatorLike {
  waitFor: (options?: { state?: 'visible' | 'hidden' }) => Promise<void>;
  getByRole: (role: string, options?: { name?: string }) => ModalLocatorLike;
  fill: (value: string) => Promise<void>;
  click: () => Promise<void>;
}

export interface ModalPageLike {
  getByRole: (role: string, options?: { name?: string }) => ModalLocatorLike;
}

export function getConfirmDialog(page: ModalPageLike): ModalLocatorLike {
  return page.getByRole('dialog');
}

export async function confirmStandardModal(
  page: ModalPageLike,
  confirmLabel = 'Confirm',
): Promise<void> {
  const dialog = getConfirmDialog(page);
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('button', { name: confirmLabel }).click();
}

export async function confirmTypedPhraseModal(
  page: ModalPageLike,
  phrase: string,
  confirmLabel = 'Confirm',
): Promise<void> {
  const dialog = getConfirmDialog(page);
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('textbox').fill(phrase);
  await dialog.getByRole('button', { name: confirmLabel }).click();
}

export async function cancelConfirmModal(
  page: ModalPageLike,
  cancelLabel = 'Cancel',
): Promise<void> {
  const dialog = getConfirmDialog(page);
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('button', { name: cancelLabel }).click();
}
