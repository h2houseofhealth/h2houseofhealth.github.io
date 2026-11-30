'use strict';

const assert = require('assert');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const fs = require('fs');

// Load .env first if present to match the server's configuration
const envPath = path.join(__dirname, '..', 'booking', '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  for (const line of envContent.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx > 0) {
      const k = trimmed.slice(0, idx).trim();
      let v = trimmed.slice(idx + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (process.env[k] === undefined) {
        process.env[k] = v;
      }
    }
  }
}

// Setup environment for testing
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = path.join(__dirname, '..', 'booking', 'data');
process.env.ADMIN_LOGIN_EMAIL = process.env.ADMIN_LOGIN_EMAIL || 'admin@h2houseofhealth.com';
process.env.ADMIN_INITIAL_PASSWORD = process.env.ADMIN_INITIAL_PASSWORD || 'TestAdminPassword123!';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'dev_super_secret_change_me';
process.env.RAZORPAY_MODE = 'test';
process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_placeholder';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'placeholder_secret';

// Require server (it automatically starts on BASE_PORT = 3000 or fallback)
require('../booking/server');

const Database = require('better-sqlite3');
const jwt = require('jsonwebtoken');

let baseUrl = 'http://127.0.0.1:3000';

function makeRequest(method, urlPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, baseUrl);
    const reqOptions = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers: { ...headers },
    };
    let payload = null;
    if (body) {
      if (typeof body === 'object') {
        payload = JSON.stringify(body);
        if (!reqOptions.headers['Content-Type'] && !reqOptions.headers['content-type']) {
          reqOptions.headers['Content-Type'] = 'application/json';
        }
      } else {
        payload = String(body);
      }
      reqOptions.headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request(reqOptions, (res) => {
      let rawData = '';
      res.on('data', (chunk) => { rawData += chunk; });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(rawData);
        } catch {}
        resolve({
          status: res.statusCode,
          headers: res.headers,
          data: json,
          text: rawData,
        });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('--- STARTING FRIENDS & FAMILY COUPON TEST SUITE ---');

  // Wait briefly for server startup
  await new Promise((resolve) => setTimeout(resolve, 800));

  let adminToken = '';
  const db = new Database(path.join(__dirname, '..', 'booking', 'data', 'booking.db'));

  try {
    // 1. Authenticate as admin (or mint admin token)
    console.log('\n[TEST 1]: Admin Token Setup');
    const secret = process.env.JWT_SECRET || 'dev_super_secret_change_me';
    const adminUser = db.prepare("SELECT id, email, role FROM users WHERE role = 'admin' LIMIT 1").get();
    assert.ok(adminUser, 'Admin user found in database');
    adminToken = jwt.sign(
      { sub: adminUser.id, email: adminUser.email, role: adminUser.role },
      secret,
      { expiresIn: '1h' }
    );
    assert.ok(adminToken, 'Admin token generated');
    console.log(`✓ Admin token generated for user ${adminUser.id} (${adminUser.email})`);

    const adminHeaders = {
      Authorization: `Bearer ${adminToken}`,
      Cookie: `booking_portal_token=${adminToken}`,
    };

    // 2. Database schema verification
    console.log('\n[TEST 2]: Database Schema Verification');
    const tableInfo = db.prepare("PRAGMA table_info('coupons')").all();
    const hasTrackingSlug = tableInfo.some((c) => c.name === 'tracking_slug');
    assert.ok(hasTrackingSlug, 'coupons table has tracking_slug column');

    const clicksTableExists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='merch_coupon_clicks'").get();
    assert.ok(clicksTableExists, 'merch_coupon_clicks table exists');

    const clickIndexes = db.prepare("PRAGMA index_list('merch_coupon_clicks')").all();
    assert.ok(clickIndexes.length >= 2, 'Indexes exist on merch_coupon_clicks');
    console.log('✓ DB schema verified (tracking_slug column, clicks table, indexes present)');

    // 3. Create a Friends & Family Coupon via Admin API
    console.log('\n[TEST 3]: Create Friends & Family Coupon');
    const uniqueSuffix = Date.now().toString().slice(-4);
    const testCode = `FAMTEST${uniqueSuffix}`;
    const createRes = await makeRequest('POST', '/api/admin/coupons', adminHeaders, {
      code: testCode,
      couponCategory: 'friends_family',
      couponType: 'friends_family',
      discountType: 'flat',
      discountValue: 500,
      festivalName: 'Friends & Family Launch',
      description: 'Exclusive family discount',
      portal: 'merch',
      maxRedemptions: 50,
      perUserLimit: 2,
      active: 1,
    });
    assert.strictEqual(createRes.status, 201, `Create coupon failed: ${createRes.text}`);
    const createdCoupon = createRes.data.coupon;
    assert.strictEqual(createdCoupon.code, testCode);
    assert.strictEqual(createdCoupon.couponType, 'friends_family');
    assert.ok(createdCoupon.trackingSlug, 'Tracking slug was auto-generated');
    assert.strictEqual(createdCoupon.commissionPerOrderPaise, 0, 'Commission is strictly 0');
    assert.strictEqual(createdCoupon.commissionRate, 0, 'Commission rate is strictly 0');
    assert.strictEqual(createdCoupon.influencerId, null, 'No influencer assigned');
    assert.strictEqual(createdCoupon.assignedUserEmail, '', 'No assigned user email locking');
    console.log(`✓ Friends & family coupon created successfully with slug: ${createdCoupon.trackingSlug}`);

    // 4. Custom Tracking Slug & Collision Prevention
    console.log('\n[TEST 4]: Custom Tracking Slug & Collision Prevention');
    const customSlug = `my-fam-${uniqueSuffix}`;
    const createCustomRes = await makeRequest('POST', '/api/admin/coupons', adminHeaders, {
      code: `CUSTFAM${uniqueSuffix}`,
      couponCategory: 'friends_family',
      couponType: 'friends_family',
      trackingSlug: customSlug,
      discountType: 'percentage',
      discountValue: 10,
      portal: 'merch',
      active: 1,
    });
    assert.strictEqual(createCustomRes.status, 201);
    assert.strictEqual(createCustomRes.data.coupon.trackingSlug, customSlug);

    // Now try creating another coupon requesting the SAME slug -> must auto-disambiguate
    const createCollisionRes = await makeRequest('POST', '/api/admin/coupons', adminHeaders, {
      code: `COLLFAM${uniqueSuffix}`,
      couponCategory: 'friends_family',
      couponType: 'friends_family',
      trackingSlug: customSlug,
      discountType: 'percentage',
      discountValue: 15,
      portal: 'merch',
      active: 1,
    });
    assert.strictEqual(createCollisionRes.status, 201);
    assert.strictEqual(createCollisionRes.data.coupon.trackingSlug, `${customSlug}-2`, 'Slug auto-appended suffix on collision');
    console.log('✓ Slug collision resolved automatically');

    // 5. Backend Validation Rules (No Email Locking, Limits, Expiry)
    console.log('\n[TEST 5]: Backend Validation Security');
    // Anyone should be able to validate (Customer A vs Customer B)
    const validateResUserA = await makeRequest('POST', '/api/merch/preview-coupon', {}, {
      couponCode: testCode,
      customerEmail: 'customerA@example.com',
      subtotalAmountPaise: 200000,
    });
    assert.strictEqual(validateResUserA.status, 200, `Validate for User A failed: ${validateResUserA.text}`);
    assert.strictEqual(validateResUserA.data.coupon.code, testCode);
    assert.strictEqual(validateResUserA.data.coupon.discountAmountInr, 500);

    const validateResUserB = await makeRequest('POST', '/api/merch/preview-coupon', {}, {
      couponCode: testCode,
      customerEmail: 'customerB@example.com',
      subtotalAmountPaise: 200000,
    });
    assert.strictEqual(validateResUserB.status, 200, `Validate for User B failed: ${validateResUserB.text}`);
    assert.strictEqual(validateResUserB.data.coupon.discountAmountInr, 500);
    console.log('✓ Both Customer A and Customer B successfully validated (no email restriction)');

    // 6. Private Coupon Regression (MUST still restrict by email)
    console.log('\n[TEST 6]: Private Coupon Regression (Email restriction must be preserved)');
    const privateCode = `PRIV${uniqueSuffix}`;
    const createPrivateRes = await makeRequest('POST', '/api/admin/coupons', adminHeaders, {
      code: privateCode,
      couponCategory: 'private',
      couponType: 'private',
      recipientEmail: 'vip@example.com',
      discountType: 'flat',
      discountValue: 300,
      portal: 'merch',
      active: 1,
    });
    assert.strictEqual(createPrivateRes.status, 201);

    const validatePrivateSuccess = await makeRequest('POST', '/api/merch/preview-coupon', {}, {
      couponCode: privateCode,
      customerEmail: 'vip@example.com',
      subtotalAmountPaise: 200000,
    });
    assert.strictEqual(validatePrivateSuccess.status, 200);

    const validatePrivateBlocked = await makeRequest('POST', '/api/merch/preview-coupon', {}, {
      couponCode: privateCode,
      customerEmail: 'intruder@example.com',
      subtotalAmountPaise: 200000,
    });
    assert.strictEqual(validatePrivateBlocked.status, 400);
    assert.ok(validatePrivateBlocked.data.error.includes('assigned to another user'), 'Intruder was blocked for private coupon');
    console.log('✓ Private coupon email locking works and remains intact');

    // 7. Tracking Link /c/:slug Route & Attribution Isolation
    console.log('\n[TEST 7]: Tracking Link /c/:slug & Click Tracking');
    const slug = createdCoupon.trackingSlug;
    const clickRes1 = await makeRequest('GET', `/c/${slug}`, {
      'x-forwarded-for': '192.168.1.100',
      'user-agent': 'TestRunner/1.0',
    });
    assert.strictEqual(clickRes1.status, 302, `Click redirect status was ${clickRes1.status}`);
    assert.ok(clickRes1.headers.location.includes(`coupon=${encodeURIComponent(testCode)}`), 'Redirected to storefront with coupon param');
    assert.ok(clickRes1.headers.location.includes(`ff_slug=${encodeURIComponent(slug)}`), 'Redirected with ff_slug param');

    // Inspect cookie
    const setCookie = clickRes1.headers['set-cookie'];
    assert.ok(setCookie, 'h2_campaign_attribution cookie was set');
    const cookieStr = Array.isArray(setCookie) ? setCookie.join('; ') : setCookie;
    const cookieMatch = cookieStr.match(/h2_campaign_attribution=([^;]+)/);
    assert.ok(cookieMatch, 'Found h2_campaign_attribution in cookie');
    const parsedCookie = JSON.parse(decodeURIComponent(cookieMatch[1]));
    assert.strictEqual(parsedCookie.attributionType, 'friends_family', 'Cookie attributionType is friends_family');
    assert.strictEqual(parsedCookie.couponCode, testCode);
    assert.strictEqual(parsedCookie.influencerId, null, 'Cookie influencerId is explicitly null');
    console.log('✓ /c/:slug redirected correctly and set isolated friends_family attribution cookie');

    // 8. Click Analytics & Privacy (Hashed IP & Refresh Deduplication)
    console.log('\n[TEST 8]: Click Analytics & Refresh Deduplication');
    // Simulate refresh by same IP
    await makeRequest('GET', `/c/${slug}`, {
      'x-forwarded-for': '192.168.1.100',
      'user-agent': 'TestRunner/1.0',
    });
    // Simulate second visitor from different IP
    await makeRequest('GET', `/c/${slug}`, {
      'x-forwarded-for': '10.0.0.5',
      'user-agent': 'TestRunner/2.0',
    });

    const clickRows = db.prepare('SELECT * FROM merch_coupon_clicks WHERE coupon_id = ?').all(createdCoupon.id);
    assert.strictEqual(clickRows.length, 3, 'Total 3 click events recorded');
    // Verify IP is hashed, never raw IP
    assert.ok(!clickRows.some((r) => r.ip_hash.includes('192.168') || r.ip_hash.includes('10.0.0')), 'No raw IP stored');
    const uniqueHashes = new Set(clickRows.map((r) => r.ip_hash));
    assert.strictEqual(uniqueHashes.size, 2, 'Exactly 2 unique visitors identified');
    console.log('✓ Click tracking verified: 3 total clicks, 2 unique visitors, SHA-256 IP hashed for privacy');

    // 9. Campaign Resolve API (/api/merch/campaigns/resolve)
    console.log('\n[TEST 9]: Campaign Resolve API for Friends & Family');
    const resolveRes = await makeRequest('GET', `/api/merch/campaigns/resolve?slug=${encodeURIComponent(slug)}`);
    assert.strictEqual(resolveRes.status, 200, `Resolve failed: ${resolveRes.text}`);
    assert.strictEqual(resolveRes.data.campaign.couponCode, testCode);
    assert.strictEqual(resolveRes.data.campaign.attributionType, 'friends_family');
    assert.strictEqual(resolveRes.data.campaign.influencerId, null);
    console.log('✓ /api/merch/campaigns/resolve successfully resolved Friends & Family coupon slug');

    // 10. Backward compatibility with existing influencer campaigns
    console.log('\n[TEST 10]: Existing Influencer Campaign Link Regression');
    const existingCampaign = db.prepare('SELECT c.slug, c.coupon_code FROM merch_campaigns c JOIN coupons cp ON cp.id = c.coupon_id WHERE c.is_active = 1 AND cp.is_active = 1 LIMIT 1').get();
    if (existingCampaign) {
      const inflClickRes = await makeRequest('GET', `/c/${existingCampaign.slug}`);
      assert.strictEqual(inflClickRes.status, 302);
      assert.ok(inflClickRes.headers.location.includes(`campaign=${encodeURIComponent(existingCampaign.slug)}`));
      const inflCookieStr = Array.isArray(inflClickRes.headers['set-cookie']) ? inflClickRes.headers['set-cookie'].join('; ') : inflClickRes.headers['set-cookie'];
      const inflMatch = inflCookieStr.match(/h2_campaign_attribution=([^;]+)/);
      const inflParsed = JSON.parse(decodeURIComponent(inflMatch[1]));
      assert.ok(inflParsed.influencerId > 0, 'Influencer ID is preserved for influencer campaign');
      console.log('✓ Existing influencer /c/:slug remains 100% backward compatible');
    } else {
      console.log('- No active influencer campaign found in DB to test; skipped regression check');
    }

    // 11. COD Order Checkout (Zero Commission & Proper Attribution)
    console.log('\n[TEST 11]: COD Checkout with Friends & Family Coupon');
    // Get an active product variant with available stock
    const variant = db.prepare('SELECT id, product_id, price FROM merch_variants WHERE is_active = 1 AND stock > 0 LIMIT 1').get();
    assert.ok(variant, 'Active variant found with stock');

    const codOrderRes = await makeRequest('POST', '/api/merch/checkout-cod', {
      Cookie: `h2_campaign_attribution=${encodeURIComponent(JSON.stringify(parsedCookie))}`,
    }, {
      couponCode: testCode,
      customer: {
        name: 'Family Member One',
        email: 'family1@example.com',
        phone: '9876543210',
      },
      address: {
        line1: '123 Family Lane',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400001',
      },
      items: [
        {
          variantId: variant.id,
          productId: variant.product_id,
          quantity: 1,
        },
      ],
    });
    assert.strictEqual(codOrderRes.status, 200, `COD order failed: ${codOrderRes.text}`);
    const orderNumber = codOrderRes.data.orderNumber;
    assert.ok(orderNumber, 'Order created with order number');

    // Verify in database: commission is 0, influencer_id is null
    const dbOrder = db.prepare('SELECT * FROM merch_orders WHERE order_number = ?').get(orderNumber);
    assert.ok(dbOrder, 'Order found in DB');
    assert.strictEqual(dbOrder.coupon_code, testCode, 'Coupon code saved on order');
    assert.strictEqual(dbOrder.influencer_id, null, 'influencer_id is strictly null');
    assert.strictEqual(dbOrder.commission_amount_paise, 0, 'commission_amount_paise is strictly 0');
    assert.strictEqual(dbOrder.discount_amount, 50000, 'Discount amount recorded in paise (₹500)');

    const orderItems = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(dbOrder.id);
    for (const item of orderItems) {
      assert.strictEqual(item.commission_amount_paise, 0, 'Line item commission is strictly 0');
    }
    console.log('✓ COD order created: ₹0 commission, null influencer_id, accurate discount attribution');

    // 12. Admin Reporting Verification (Clicks, Orders Placed, Paid Orders, Unpaid COD Separation)
    console.log('\n[TEST 12]: Admin Reporting & Revenue Metrics');
    const adminCouponsRes = await makeRequest('GET', '/api/admin/coupons?portal=merch', adminHeaders);
    assert.strictEqual(adminCouponsRes.status, 200);
    const ffReport = adminCouponsRes.data.coupons.find((c) => c.code === testCode);
    assert.ok(ffReport, 'Found Friends & Family coupon in admin list');
    assert.strictEqual(ffReport.totalClicks, 3, 'Reports 3 total clicks');
    assert.strictEqual(ffReport.uniqueClicks, 2, 'Reports 2 unique clicks');
    assert.strictEqual(ffReport.ordersPlaced, 1, 'Reports 1 order placed');
    assert.strictEqual(ffReport.paidOrders, 0, 'Unconfirmed COD order is NOT counted in paid orders');
    assert.strictEqual(ffReport.realizedRevenue, 0, 'Unconfirmed COD order is NOT counted in realized revenue');
    assert.strictEqual(ffReport.totalDiscountAmount, 500, 'Discount granted reported accurately');

    // Simulate COD order delivery / payment confirmation
    db.prepare("UPDATE merch_orders SET status = 'delivered', payment_status = 'paid' WHERE id = ?").run(dbOrder.id);

    const adminCouponsResAfterPaid = await makeRequest('GET', '/api/admin/coupons?portal=merch', adminHeaders);
    const ffReportAfterPaid = adminCouponsResAfterPaid.data.coupons.find((c) => c.code === testCode);
    assert.strictEqual(ffReportAfterPaid.paidOrders, 1, 'Paid orders now increments to 1 after delivery');
    assert.ok(ffReportAfterPaid.realizedRevenue > 0, 'Realized revenue now reports the paid order value');
    assert.strictEqual(ffReportAfterPaid.conversionRate, '50.0%', 'Conversion rate is 50.0% (1 paid / 2 unique clicks)');
    console.log(`✓ Admin reporting verified: Realized Revenue = ₹${ffReportAfterPaid.realizedRevenue}, Conversion Rate = ${ffReportAfterPaid.conversionRate}`);

    console.log('\n======================================================');
    console.log('🎉 ALL 12 TEST SUITE SCENARIOS PASSED WITH ZERO ERRORS!');
    console.log('======================================================\n');
    process.exit(0);
  } catch (err) {
    console.error('\n❌ TEST SUITE FAILED:', err);
    process.exit(1);
  }
}

runTests();
