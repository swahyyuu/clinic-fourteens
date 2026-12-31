import { expect, type Page } from '@playwright/test';

export class CheckoutPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/checkout');
    await expect(this.page.getByRole('heading', { name: 'Checkout' })).toBeVisible();
  }

  async selectFulfillment(labelPattern: RegExp): Promise<void> {
    await this.page.getByRole('radio', { name: labelPattern }).check();
  }

  async selectPaymentMethod(labelPattern: RegExp): Promise<void> {
    await this.page.getByRole('radio', { name: labelPattern }).check();
  }

  async swipeToConfirmRatio(ratio: number, useTouch = false): Promise<void> {
    const track = this.page.getByTestId('swipe-to-confirm-track');
    const thumb = this.page.getByRole('slider', { name: /Swipe right to Place Order/i });
    await expect(thumb).toBeVisible();
    // Scroll slider to viewport center so the sticky header never intercepts pointer drag.
    await thumb.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    // Wait for any snap-back transform animation to settle before sampling thumb bounds.
    await expect
      .poll(async () => {
        const tr = await track.boundingBox();
        const th = await thumb.boundingBox();
        if (!tr || !th) return 999;
        return th.x - tr.x;
      })
      .toBeLessThanOrEqual(12);

    const trackBox = await track.boundingBox();
    const thumbBox = await thumb.boundingBox();
    expect(trackBox).not.toBeNull();
    expect(thumbBox).not.toBeNull();

    const startX = thumbBox!.x + thumbBox!.width / 2;
    const startY = thumbBox!.y + thumbBox!.height / 2;
    const maxTravel = trackBox!.width - thumbBox!.width - 8;
    const targetX = startX + maxTravel * ratio;

    if (useTouch) {
      await thumb.evaluate(
        (el, coords) => {
          const makeEvt = (type: string, clientX: number, clientY: number) =>
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerId: 7,
              pointerType: 'touch',
              button: 0,
              clientX,
              clientY,
            });
          el.dispatchEvent(makeEvt('pointerdown', coords.startX, coords.startY));
          for (let i = 1; i <= 8; i++) {
            const x = coords.startX + ((coords.targetX - coords.startX) * i) / 8;
            el.dispatchEvent(makeEvt('pointermove', x, coords.startY));
          }
          el.dispatchEvent(makeEvt('pointerup', coords.targetX, coords.startY));
        },
        { startX, startY, targetX },
      );
      return;
    }

    await this.page.mouse.move(startX, startY);
    await this.page.mouse.down();
    await this.page.mouse.move(targetX, startY, { steps: 10 });
    await this.page.mouse.up();
  }

  async dismissThankYouModal(): Promise<void> {
    const dialog = this.page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await expect(dialog).toContainText(/Thank you/i);
    await dialog.getByRole('button', { name: /Close|Dismiss/i }).first().click();
    await expect(dialog).toBeHidden();
  }

  async placeOrderAndConfirmPaidFinality(useTouch = false): Promise<void> {
    await expect(this.page.getByRole('button', { name: 'Place Order & Pay' })).toHaveCount(0);
    await this.swipeToConfirmRatio(0.95, useTouch);
    await this.dismissThankYouModal();
  }

  async expectGrandTotalContains(text: string): Promise<void> {
    await expect(this.page.getByTestId('checkout-grand-total')).toContainText(text);
  }
}
