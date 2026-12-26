import { test, expect } from 'playwright/test';
import { SCREENS } from '../../vision/screen-shop.mjs';

// The same application and expectation as the receipt walkthrough.
test('standard shipping keeps the invoice total equal to the subtotal', async ({ page }) => {
  const view = process.env.INJECT_FAULT === 'yes' ? 'product' : 'fixed';
  await page.setContent(SCREENS.invoice(view));

  // Include only the three visible price rows. Never put customer information into the error.
  const receipt = (await page.locator('.sum .row').allInnerTexts()).map(s => s.replace(/\s+/g,' ')).join(' | ');
  const total = page.getByTestId('invoice-total');
  await expect(total, 'Receipt: ' + receipt).toHaveText('$128.00', { timeout: 1000 });
});

test('express delivery includes its fee', async ({ page }) => {
  await page.setContent(SCREENS.invoice('test'));
  await expect(page.getByTestId('invoice-total')).toHaveText('$140.00');
});
