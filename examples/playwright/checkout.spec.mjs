import { test, expect } from 'playwright/test';
import { SCREENS } from '../../vision/screen-shop.mjs';

// The same application and expectation as the receipt walkthrough.
test('standard shipping keeps the invoice total equal to the subtotal', async ({ page }) => {
  await page.setContent(SCREENS.invoice(process.env.INJECT_FAULT === 'yes' ? 'product' : 'fixed'));
  await expect(page.getByTestId('invoice-total')).toHaveText('$128.00', { timeout: 1000 });
});

test('express delivery includes its fee', async ({ page }) => {
  await page.setContent(SCREENS.invoice('test'));
  await expect(page.getByTestId('invoice-total')).toHaveText('$140.00');
});
