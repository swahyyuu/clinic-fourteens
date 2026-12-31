import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { CartPage } from '../pages/CartPage';
import { CatalogPage } from '../pages/CatalogPage';
import { LoginPage } from '../pages/LoginPage';
import { ProductDetailPage } from '../pages/ProductDetailPage';
import { WishlistPage } from '../pages/WishlistPage';

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BANNED_COPY_RE = /\b(sandbox|mock|fake)\b/i;

async function assertNoOverflow(page: Page): Promise<void> {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, `Horizontal overflow: ${scrollWidth} > ${innerWidth}`).toBeLessThanOrEqual(
    innerWidth,
  );
}

async function assertCleanCopy(page: Page): Promise<void> {
  const text = await page.evaluate(() => document.body.innerText);
  expect(EMOJI_RE.test(text), 'Unexpected raw Unicode emoji in rendered UI').toBe(false);
  expect(BANNED_COPY_RE.test(text), 'Forbidden sandbox/mock/fake copy detected').toBe(false);
}

async function assertAxeClean(page: Page): Promise<void> {
  await page.evaluate(() => {
    const finite = document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    return Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
  });
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(
    blocking,
    blocking.map((v) => `${v.impact}: ${v.id} (${v.nodes.length} nodes)`).join('; '),
  ).toEqual([]);
}

test('Wave 1.3: catalog filters, product detail, Obat Keras guard, wishlist, cart & OTC coupon', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      // Allow expected 422 response when testing server-side stock-limit warning
      if (msg.text().includes('422 (Unprocessable Entity)')) return;
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  const isMobile = testInfo.project.name === 'mobile-390x844';
  const customerEmail = isMobile
    ? 'siti.rahma@clinicfourteens.local'
    : 'budi.santoso@clinicfourteens.local';
  const screenshotDir = '../tmp/wave-1.3-screenshots';
  const tag = isMobile ? 'mobile' : 'desktop';

  const catalog = new CatalogPage(page);
  const detail = new ProductDetailPage(page);
  const login = new LoginPage(page);
  const wishlist = new WishlistPage(page);
  const cart = new CartPage(page);

  // 1. Public Catalog quick filters (category + Obat Bebas)
  await catalog.goto();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);
  await page.screenshot({ path: `${screenshotDir}/${tag}-catalog.png`, fullPage: false });

  await catalog.selectQuickChip('Demam & Nyeri');
  await expect(catalog.productCard('Paracetamol 500mg')).toBeVisible();
  await catalog.selectQuickChip('Obat Bebas');
  await expect(catalog.productCard('Paracetamol 500mg')).toBeVisible();
  await expect(catalog.productCard('Ibuprofen 200mg')).toHaveCount(0);

  // 2. Obat Bebas Terbatas Product Detail (Blue-dot warning + BPOM/CPOB + 7 clinical fields)
  await detail.goto('ibuprofen-200mg');
  await detail.expectObatBebasTerbatasWarning();
  await detail.expectProvenanceAndClinicalSpecs();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);
  await page.screenshot({ path: `${screenshotDir}/${tag}-detail-terbatas.png`, fullPage: false });

  // 3. Obat Keras Product Detail (disabled Add to Cart + Red K + Consult Specialist discounted rates)
  await detail.goto('amoxicillin-500mg');
  await detail.expectObatKerasGuarded();
  await detail.expectProvenanceAndClinicalSpecs();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);
  await page.screenshot({ path: `${screenshotDir}/${tag}-detail-keras.png`, fullPage: false });

  // 4. Sign in as seeded customer and reset cart/wishlist cleanly
  await login.goto();
  await login.loginWithPassword(customerEmail, 'ClinicFourteens#2026');
  await page.waitForURL((url) => url.pathname === '/account/profile' || url.pathname === '/');

  await wishlist.goto();
  await wishlist.clearAllIfNonEmpty();
  await cart.goto();
  await cart.clearCartIfNonEmpty();

  // 5. Wishlist both OTC (Vitamin C 500mg) & Obat Keras (Amoxicillin 500mg)
  await detail.goto('vitamin-c-500mg');
  await detail.saveToWishlist();

  await detail.goto('amoxicillin-500mg');
  await detail.saveToWishlist();

  await wishlist.goto();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);
  await wishlist.expectMoveToCartState('Vitamin C 500mg', true);
  await wishlist.expectMoveToCartState('Amoxicillin 500mg', false);
  await page.screenshot({ path: `${screenshotDir}/${tag}-wishlist.png`, fullPage: false });

  // Move OTC to cart from wishlist
  await wishlist.moveToCart('Vitamin C 500mg');

  // 6. Add Paracetamol (near expiry, 25 units) and test coupon rules + stock-limit warning + CrudConfirmModal removal
  await detail.goto('paracetamol-500mg');
  await detail.setQuantityAndAddToCart(2); // 2x12k = 24k + 1x25k = 49k (< 50k min OTC spend)

  await cart.goto();
  await assertNoOverflow(page);
  await assertCleanCopy(page);
  await assertAxeClean(page);
  await page.screenshot({ path: `${screenshotDir}/${tag}-cart.png`, fullPage: false });

  // Below min spend (Rp 49.000 < Rp 50.000) shows clear validation error
  await cart.applyCoupon('SEHATOTC10');
  await expect(page.getByRole('alert').filter({ hasText: /Minimum OTC spend/i })).toBeVisible();

  // Increase Vitamin C to 2x (total Rp 74.000) -> SEHATOTC10 applies cleanly (discount Rp 7.400)
  await cart.increaseQuantity('Vitamin C 500mg');
  await expect(page.getByTestId('cart-qty-vitamin-c-500mg')).toHaveText('2');

  await cart.applyCoupon('SEHATOTC10');
  await expect(page.getByRole('button', { name: 'Remove coupon SEHATOTC10' })).toBeVisible();
  await expect(page.getByTestId('cart-grand-subtotal')).toContainText('66.600');

  // Remove coupon
  await cart.removeCoupon('SEHATOTC10');
  await expect(page.getByTestId('cart-grand-subtotal')).toContainText('74.000');

  // Stock/quantity limit warning: bump Paracetamol to min(availableFefoStock, 99), reload, click + -> 422 banner
  const targetParaQty = await page.evaluate(async () => {
    const csrfMatch = document.cookie
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith('cf_csrf='));
    const csrf = csrfMatch ? decodeURIComponent(csrfMatch.slice('cf_csrf='.length)) : '';
    const cartRes = await fetch('/api/cart', { credentials: 'include' });
    const data = (await cartRes.json()) as {
      items: Array<{ itemId: string; slug: string; availableFefoStock: number }>;
    };
    const para = data.items.find((i) => i.slug === 'paracetamol-500mg');
    if (!para) return 0;
    const qty = Math.min(para.availableFefoStock, 99);
    const patchRes = await fetch(`/api/cart/items/${para.itemId}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ quantity: qty }),
    });
    if (!patchRes.ok) throw new Error(`PATCH failed with ${patchRes.status}`);
    return qty;
  });
  expect(targetParaQty).toBeGreaterThan(0);
  await cart.goto();
  await expect(page.getByTestId('cart-qty-paracetamol-500mg')).toHaveText(String(targetParaQty));
  await cart.increaseQuantity('Paracetamol 500mg');
  await expect(
    page
      .getByRole('alert')
      .filter({ hasText: /unit\(s\) currently available|between 1 and 99|Maximum quantity/i }),
  ).toBeVisible();

  // Remove item via CrudConfirmModal
  await cart.removeItem('Paracetamol 500mg');
  await expect(page.getByTestId('cart-grand-subtotal')).toContainText('50.000');

  // Cleanup so repeat runs start cleanly
  await cart.clearCartIfNonEmpty();
  await wishlist.goto();
  await wishlist.clearAllIfNonEmpty();

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
