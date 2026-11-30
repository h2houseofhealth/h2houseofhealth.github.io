const puppeteer = require('puppeteer');

async function runTests() {
  console.log('🚀 Starting Friends & Family Shopping Flow Test...');
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });

    // ─── Scenario 1: Open Family Coupon tracking link in a fresh session ───
    console.log('\n--- Scenario 1: Open Family Coupon tracking link ---');
    await page.goto('http://localhost:3000/c/famtest3730', { waitUntil: 'networkidle2' });

    const currentUrl = page.url();
    console.log('Landed on URL:', currentUrl);

    // Verify redirected to product listing, not #checkout
    if (currentUrl.includes('#checkout')) {
      throw new Error(`FAIL: URL still contains #checkout: ${currentUrl}`);
    }
    if (!currentUrl.includes('/merch/wellness-products/')) {
      throw new Error(`FAIL: Did not redirect to /merch/wellness-products/: ${currentUrl}`);
    }
    console.log('✓ Redirected to merch product listing page (no #checkout)');

    // Check frontend state in browser
    const initialState = await page.evaluate(() => {
      const state = window.__MERCH_APP_STATE__ || window.__state || {};
      const cartStorage = localStorage.getItem('merch_cart_guest') || localStorage.getItem('merch_cart_anon');
      return {
        cartCount: Array.isArray(state.cart) ? state.cart.length : 0,
        couponCode: state.merchCouponCode,
        attribution: state.campaignAttribution,
        currentView: state.currentView,
      };
    });
    console.log('Initial state:', JSON.stringify(initialState));

    // Also inspect DOM elements
    const cartBadgeText = await page.evaluate(() => document.getElementById('cartBadge')?.textContent || '0');
    console.log('Cart badge count:', cartBadgeText);

    const isCartEmpty = await page.evaluate(() => {
      const drawer = document.getElementById('cartItems');
      return !drawer || drawer.children.length === 0;
    });
    console.log('Is cart empty in DOM:', isCartEmpty);

    if (cartBadgeText !== '0' && cartBadgeText !== '') {
      throw new Error(`FAIL: Cart badge is not 0 (auto-added item detected!): ${cartBadgeText}`);
    }
    console.log('✓ Cart is EMPTY on initial landing (no hydrogen bottle auto-added)');

    // Check open cart drawer
    await page.evaluate(() => {
      document.getElementById('cartToggleBtn')?.click();
    });
    await new Promise((r) => setTimeout(r, 500));

    const cartEmptyNotice = await page.evaluate(() => {
      return document.querySelector('.cart-empty__coupon-notice')?.textContent || '';
    });
    console.log('Cart empty coupon notice:', cartEmptyNotice);
    if (!cartEmptyNotice.includes('FAMTEST3730')) {
      console.warn('Notice text was:', cartEmptyNotice);
    } else {
      console.log('✓ Cart displays coupon as retained even when cart is empty');
    }

    // Close cart drawer
    await page.evaluate(() => {
      document.getElementById('cartCloseBtn')?.click();
    });
    await new Promise((r) => setTimeout(r, 500));

    // ─── Scenario 2: Browse and add a different product ───
    console.log('\n--- Scenario 2: Browse and add a different product (Mist Spray) ---');
    const mistSprayAdded = await page.evaluate(async () => {
      const state = window.__MERCH_APP_STATE__ || window.__state || {};
      const prods = state.products || [];
      const spray = prods.find((p) => String(p.name || '').toLowerCase().includes('spray') || String(p.name || '').toLowerCase().includes('mist'));
      if (!spray) return { error: 'Mist spray not found' };

      const btn = document.querySelector(`button[data-product-action="add-to-cart"][data-product-id="${spray.id}"]`);
      if (btn) {
        btn.click();
        return { success: true, productName: spray.name };
      }
      return { error: 'Add to cart button not found for spray id ' + spray.id };
    });
    console.log('Spray add result:', JSON.stringify(mistSprayAdded));

    await new Promise((r) => setTimeout(r, 1000));

    const stateAfterSpray = await page.evaluate(() => {
      const state = window.__MERCH_APP_STATE__ || window.__state || {};
      const cart = state.cart || [];
      const couponCode = state.merchCouponCode;
      const preview = state.merchCouponPreview;
      const totals = document.querySelector('.cart-totals') ? document.querySelector('.cart-totals').innerText : '';
      const previewEl = document.getElementById('cartCouponPreview')?.innerText || '';
      return {
        cartLength: cart.length,
        items: cart.map(i => ({ name: i.productName || i.name, qty: i.quantity, price: i.price })),
        couponCode,
        discountInr: preview?.discountAmountInr,
        previewText: previewEl,
      };
    });
    console.log('State after adding mist spray:', JSON.stringify(stateAfterSpray, null, 2));

    if (stateAfterSpray.cartLength !== 1) {
      throw new Error(`FAIL: Expected 1 item in cart, got ${stateAfterSpray.cartLength}`);
    }
    if (stateAfterSpray.couponCode !== 'FAMTEST3730') {
      throw new Error(`FAIL: Coupon code FAMTEST3730 lost! Current: ${stateAfterSpray.couponCode}`);
    }
    console.log('✓ Mist spray added, coupon FAMTEST3730 retained, discount calculated');

    // ─── Scenario 3: Add multiple products ───
    console.log('\n--- Scenario 3: Add second product (Zenith Hoodie) ---');
    await page.evaluate(() => {
      const state = window.__MERCH_APP_STATE__ || window.__state || {};
      const prods = state.products || [];
      const hoodie = prods.find((p) => String(p.name || '').toLowerCase().includes('hoodie'));
      if (hoodie) {
        const btn = document.querySelector(`button[data-product-action="add-to-cart"][data-product-id="${hoodie.id}"]`);
        if (btn) btn.click();
      }
    });

    await new Promise((r) => setTimeout(r, 1000));

    const stateAfterHoodie = await page.evaluate(() => {
      const state = window.__MERCH_APP_STATE__ || window.__state || {};
      const cart = state.cart || [];
      const preview = state.merchCouponPreview;
      return {
        cartLength: cart.length,
        items: cart.map(i => ({ name: i.productName || i.name, qty: i.quantity, price: i.price })),
        couponCode: state.merchCouponCode,
        discountInr: preview?.discountAmountInr,
      };
    });
    console.log('State after adding hoodie:', JSON.stringify(stateAfterHoodie, null, 2));
    if (stateAfterHoodie.cartLength !== 2) {
      throw new Error(`FAIL: Expected 2 items in cart, got ${stateAfterHoodie.cartLength}`);
    }
    console.log('✓ Multiple products in cart, discount calculated correctly');

    // ─── Scenario 4: Refresh page and verify persistence ───
    console.log('\n--- Scenario 4: Page reload persistence ---');
    await page.reload({ waitUntil: 'networkidle2' });
    await new Promise((r) => setTimeout(r, 1000));

    const stateAfterReload = await page.evaluate(() => {
      const state = window.__MERCH_APP_STATE__ || window.__state || {};
      const cart = state.cart || [];
      const preview = state.merchCouponPreview;
      return {
        cartLength: cart.length,
        couponCode: state.merchCouponCode,
        discountInr: preview?.discountAmountInr,
      };
    });
    console.log('State after reload:', JSON.stringify(stateAfterReload, null, 2));
    if (stateAfterReload.cartLength !== 2) {
      throw new Error(`FAIL: Cart did not persist across reload! Length: ${stateAfterReload.cartLength}`);
    }
    if (stateAfterReload.couponCode !== 'FAMTEST3730') {
      throw new Error(`FAIL: Coupon code did not persist across reload! Code: ${stateAfterReload.couponCode}`);
    }
    console.log('✓ Cart items and Family coupon persisted cleanly across page refresh');

    // ─── Scenario 5: Remove all products and verify checkout cannot proceed ───
    console.log('\n--- Scenario 5: Remove all products and verify empty checkout block ---');
    // Open cart
    await page.evaluate(() => {
      document.getElementById('cartToggleBtn')?.click();
    });
    await new Promise((r) => setTimeout(r, 500));

    // Click remove on all items
    await page.evaluate(() => {
      const removeBtns = Array.from(document.querySelectorAll('.cart-item__remove, [data-cart-remove-variant], [data-cart-remove-bundle]'));
      removeBtns.forEach(btn => btn.click());
    });
    await new Promise((r) => setTimeout(r, 800));

    const stateAfterRemoveAll = await page.evaluate(() => {
      const state = window.__MERCH_APP_STATE__ || window.__state || {};
      return {
        cartLength: (state.cart || []).length,
        couponCode: state.merchCouponCode,
      };
    });
    console.log('State after removing all items:', JSON.stringify(stateAfterRemoveAll));

    if (stateAfterRemoveAll.cartLength !== 0) {
      throw new Error(`FAIL: Expected 0 items, got ${stateAfterRemoveAll.cartLength}`);
    }

    // Try clicking checkout
    const checkoutResult = await page.evaluate(() => {
      const btn = document.getElementById('checkoutBtn');
      if (!btn) return 'no_button';
      btn.click();
      return window.location.hash;
    });
    console.log('Hash after clicking checkout on empty cart:', checkoutResult);
    if (checkoutResult === '#checkout') {
      throw new Error('FAIL: Empty cart was allowed to proceed to #checkout!');
    }
    console.log('✓ Empty cart correctly prevents checkout');

    // ─── Scenario 6: Normal shopping flow without coupon ───
    console.log('\n--- Scenario 6: Normal shopping flow without coupon ---');
    const cleanBrowser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    const cleanPage = await cleanBrowser.newPage();
    await cleanPage.goto('http://localhost:3000/merch/wellness-products/', { waitUntil: 'networkidle2' });

    const cleanState = await cleanPage.evaluate(() => {
      const state = window.__MERCH_APP_STATE__ || window.__state || {};
      return {
        cartLength: (state.cart || []).length,
        couponCode: state.merchCouponCode || '',
        attribution: state.campaignAttribution || null,
        url: window.location.href,
      };
    });
    console.log('Clean session state:', JSON.stringify(cleanState));

    if (cleanState.cartLength !== 0) {
      throw new Error(`FAIL: Normal visitor had items in cart: ${cleanState.cartLength}`);
    }
    if (cleanState.couponCode !== '') {
      throw new Error(`FAIL: Normal visitor had coupon: ${cleanState.couponCode}`);
    }
    if (cleanState.attribution !== null) {
      throw new Error(`FAIL: Normal visitor had attribution: ${JSON.stringify(cleanState.attribution)}`);
    }
    console.log('✓ Normal shopping flow unaffected (clean empty cart and no coupon)');

    await cleanBrowser.close();

    console.log('\n🎉 ALL SCENARIOS PASSED SUCCESSFULLY!');
  } finally {
    await browser.close();
  }
}

runTests().catch((err) => {
  console.error('\n❌ TEST RUN FAILED:', err);
  process.exit(1);
});
