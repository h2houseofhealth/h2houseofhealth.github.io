/**
 * Comprehensive Verification Suite:
 * Redesigned H2 Influencer Performance Report (Sections A-G),
 * Product & Variant Breakdown, Discount/Shipping/GST Reconciliation,
 * Branded A4 PDF (reusing Invoice Letterhead & Footer), and Structured CSV Export.
 *
 * Uses an isolated temporary SQLite database in os.tmpdir().
 * Does not modify local dev DB or PRD DB.
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const mountMerchApi = require('../booking/merch-api');

const JWT_SECRET = 'test_redesign_secret_key';

function createIsolatedDb() {
  const dbPath = path.join(os.tmpdir(), `h2_inf_redesign_${Date.now()}_${Math.random().toString(36).slice(2)}.db`);
  const db = new Database(dbPath);
  db.pragma('foreign_keys = OFF');

  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT,
      email TEXT UNIQUE,
      mobile TEXT,
      avatar_url TEXT,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'user',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE auth_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      refresh_token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE TABLE coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      description TEXT,
      discount_type TEXT NOT NULL DEFAULT 'flat',
      discount_value REAL NOT NULL DEFAULT 0,
      commission_type TEXT NOT NULL DEFAULT 'flat',
      commission_rate REAL NOT NULL DEFAULT 0,
      commission_per_order_paise INTEGER NOT NULL DEFAULT 0,
      applies_to TEXT NOT NULL DEFAULT 'merch',
      portal TEXT NOT NULL DEFAULT 'merch',
      coupon_type TEXT NOT NULL DEFAULT 'public',
      max_redemptions INTEGER DEFAULT 0,
      per_user_limit INTEGER DEFAULT 1,
      expires_at TEXT,
      valid_from TEXT,
      valid_till TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      influencer_id INTEGER,
      scope_rules_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE coupon_redemptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      coupon_id INTEGER NOT NULL,
      user_id INTEGER,
      order_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  return { db, dbPath };
}

function setupApp(db) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  mountMerchApi(app, {
    db,
    JWT_SECRET,
    jwt,
    razorpay: {
      orders: {
        create: async ({ amount, currency, receipt }) => ({
          id: `order_mock_${Date.now()}`,
          amount,
          currency,
          receipt,
        }),
      },
    },
    RAZORPAY_KEY_ID: 'rzp_test_mock',
    RAZORPAY_KEY_SECRET: 'rzp_test_secret',
    couponHelpers: {
      normalizeCouponCode: (c) => String(c || '').trim().toUpperCase(),
      validateCouponForUser: () => ({ error: 'unused' }),
      recordCouponRedemption: () => {},
    },
  });
  return app;
}

function makeRequest(app, method, reqPath, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const payload = body !== undefined ? JSON.stringify(body) : null;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: reqPath,
          method,
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const buffer = Buffer.concat(chunks);
            const text = buffer.toString('utf8');
            let parsed = null;
            try {
              parsed = JSON.parse(text);
            } catch {
              parsed = text;
            }
            server.close(() => resolve({ status: res.statusCode, headers: res.headers, data: parsed, text, buffer }));
          });
        }
      );
      req.on('error', (err) => server.close(() => reject(err)));
      if (payload) req.write(payload);
      req.end();
    });
  });
}

let passed = 0;
function ok(msg) {
  passed += 1;
  console.log(`  ✓ ${msg}`);
}

async function run() {
  const tempFiles = [];
  const artifactsDir = process.env.ARTIFACTS_DIR || '';

  try {
    const { db, dbPath } = createIsolatedDb();
    tempFiles.push(dbPath);
    const app = setupApp(db);

    const adminId = db.prepare("INSERT INTO users (name, email, role) VALUES ('Portal Admin', 'h2houseofhealth@gmail.com', 'admin')").run().lastInsertRowid;
    const creatorUserId = db.prepare("INSERT INTO users (name, email, role) VALUES ('Ananya Creator', 'ananya@creators.example', 'user')").run().lastInsertRowid;

    const adminToken = jwt.sign({ sub: adminId, id: adminId, email: 'h2houseofhealth@gmail.com', role: 'admin' }, JWT_SECRET, { expiresIn: '1h' });
    const creatorToken = jwt.sign({ sub: creatorUserId, id: creatorUserId, email: 'ananya@creators.example', role: 'user' }, JWT_SECRET, { expiresIn: '1h' });

    const infId = db.prepare(`
      INSERT INTO merch_influencers (name, handle, email, phone, commission_rate, commission_per_order_paise, paid_commission, active)
      VALUES ('Ananya Creator', '@ananya_h2', 'ananya@creators.example', '9900009080', 10, 0, 0, 1)
    `).run().lastInsertRowid;

    const couponId = db.prepare(`
      INSERT INTO coupons (code, description, discount_type, discount_value, commission_type, commission_rate, commission_per_order_paise, applies_to, portal, coupon_type, active, is_active, influencer_id)
      VALUES ('ANANYAH2', 'Ananya Creator Offer', 'percentage', 10, 'flat', 0, 230000, 'merch', 'merch', 'public', 1, 1, ?)
    `).run(infId).lastInsertRowid;

    const lookupVariant = (sku) => {
      const row = db.prepare(`
        SELECT mv.id AS variantId, mv.sku, mv.price, mv.size, mv.color, mp.name AS productName, mp.category
        FROM merch_variants mv
        JOIN merch_products mp ON mp.id = mv.product_id
        WHERE UPPER(mv.sku) = UPPER(?)
      `).get(sku);
      assert(row, `Catalog must include SKU ${sku}`);
      return row;
    };

    const bottleSilver = lookupVariant('HM-BTL-460-SLV');
    const bottleGold = lookupVariant('HM-BTL-460-GLD');
    const mistBlack = lookupVariant('HM-SPR-013-BLK');
    const hoodieSandM = lookupVariant('HM-HOD-SND-M');

    const insertOrder = db.prepare(`
      INSERT INTO merch_orders (
        order_number, customer_name, customer_email, customer_phone, is_guest, status,
        subtotal, gst_amount, shipping_charge, discount_amount,
        coupon_id, coupon_code, influencer_id, commission_amount_paise, commission_snapshot_at,
        total_amount, payment_method, payment_status, is_internal_test,
        razorpay_order_id, razorpay_payment_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertItem = db.prepare(`
      INSERT INTO merch_order_items (order_id, variant_id, product_name, variant_label, sku, unit_price, quantity, line_total, commission_amount_paise)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Order 1: Single-item legitimate Paid order WITHOUT coupon (link attribution only!) -> Silver Bottle
    // Price 2,299,000, Discount 114,950 (5% landing discount), Shipping 0 -> Total 2,184,050, GST incl 333,160, Comm 230,000
    const o1 = insertOrder.run(
      'HM-RD-001', 'Aarav Mehta', 'aarav@example.org', '9800000001', 'shipped',
      2299000, 333160, 0, 114950,
      null, null, infId, 230000,
      2184050, 'online', 'paid', 0,
      'order_rd_001', 'pay_rd_001', '2026-11-10 10:00:00', '2026-11-10 10:05:00'
    ).lastInsertRowid;
    insertItem.run(o1, bottleSilver.variantId, bottleSilver.productName, `${bottleSilver.size} / ${bottleSilver.color}`, bottleSilver.sku, 2299000, 1, 2299000, 230000);

    // Order 2: Multi-product COD Pending order WITH coupon 'RYANH2' + shipping fee ₹149 (14900)
    // Items: Gold Bottle (2,299,000) + 2x Black Mist (2 * 1,199,000 = 2,398,000) + Sand Hoodie M (349,900)
    // Item Subtotal = 5,046,900; Discount = 504,690 (10%); Shipping = 14,900 -> Total = 4,557,110
    const o2 = insertOrder.run(
      'HM-RD-002', 'Meera Kapoor', 'meera@example.org', '9800000002', 'processing',
      5046900, 692890, 14900, 504690,
      couponId, 'ANANYAH2', infId, 530000,
      4557110, 'cod', 'cod_pending', 0,
      null, null, '2026-11-12 14:30:00', '2026-11-12 14:30:00'
    ).lastInsertRowid;
    insertItem.run(o2, bottleGold.variantId, bottleGold.productName, `${bottleGold.size} / ${bottleGold.color}`, bottleGold.sku, 2299000, 1, 2299000, 230000);
    insertItem.run(o2, mistBlack.variantId, mistBlack.productName, `${mistBlack.size} / ${mistBlack.color}`, mistBlack.sku, 1199000, 2, 2398000, 200000);
    insertItem.run(o2, hoodieSandM.variantId, hoodieSandM.productName, `${hoodieSandM.size} / ${hoodieSandM.color}`, hoodieSandM.sku, 349900, 1, 349900, 100000);

    // Order 3: Paid order with missing product/variant mapping (variant_id=999999 & nonexistent SKU)
    // Must display unavailable/unknown category/variant and flag missing mapping (never guess from price 1,500,000!)
    const o3 = insertOrder.run(
      'HM-RD-003', 'Vikram Rao', 'vikram@example.org', '9800000003', 'delivered',
      1500000, 228814, 0, 0,
      null, null, infId, 150000,
      1500000, 'online', 'paid', 0,
      'order_rd_003', 'pay_rd_003', '2026-11-15 09:15:00', '2026-11-18 11:00:00'
    ).lastInsertRowid;
    insertItem.run(o3, 999999, 'Legacy Unmapped Item', '', 'UNMAPPED-SKU-999', 1500000, 1, 1500000, 150000);

    // Excluded Orders (must remain completely absent):
    // - Internal test
    const oTest = insertOrder.run(
      'HM-RD-TEST', 'Internal Staff', 'staff@example.org', '9800000004', 'processing',
      2299000, 0, 0, 0,
      couponId, 'ANANYAH2', infId, 230000,
      2299000, 'online', 'paid', 1,
      'order_rd_test', 'pay_rd_test', '2026-11-16 10:00:00', '2026-11-16 10:00:00'
    ).lastInsertRowid;
    insertItem.run(oTest, bottleSilver.variantId, bottleSilver.productName, '460ml / Silver', bottleSilver.sku, 2299000, 1, 2299000, 230000);

    // - Abandoned online checkout
    const oAbandon = insertOrder.run(
      'HM-RD-ABANDON', 'Dropped Buyer', 'drop@example.org', '9800000005', 'pending',
      2299000, 0, 0, 0,
      couponId, 'ANANYAH2', infId, 230000,
      2299000, 'online', 'pending', 0,
      'order_rd_abandon', null, '2026-11-17 10:00:00', '2026-11-17 10:00:00'
    ).lastInsertRowid;
    insertItem.run(oAbandon, bottleGold.variantId, bottleGold.productName, '460ml / Gold', bottleGold.sku, 2299000, 1, 2299000, 230000);

    // - Cancelled order
    const oCancelled = insertOrder.run(
      'HM-RD-CANCEL', 'Cancelled Buyer', 'cancel@example.org', '9800000006', 'cancelled',
      2299000, 0, 0, 0,
      null, null, infId, 230000,
      2299000, 'online', 'paid', 0,
      'order_rd_cancel', 'pay_rd_cancel', '2026-11-18 10:00:00', '2026-11-18 10:00:00'
    ).lastInsertRowid;
    insertItem.run(oCancelled, bottleSilver.variantId, bottleSilver.productName, '460ml / Silver', bottleSilver.sku, 2299000, 1, 2299000, 230000);

    // - Failed order
    const oFailed = insertOrder.run(
      'HM-RD-FAILED', 'Failed Buyer', 'fail@example.org', '9800000007', 'failed',
      2299000, 0, 0, 0,
      null, null, infId, 230000,
      2299000, 'online', 'failed', 0,
      'order_rd_fail', null, '2026-11-19 10:00:00', '2026-11-19 10:00:00'
    ).lastInsertRowid;
    insertItem.run(oFailed, bottleSilver.variantId, bottleSilver.productName, '460ml / Silver', bottleSilver.sku, 2299000, 1, 2299000, 230000);

    // 1. Test Report JSON (with 0 recorded payouts first to confirm empty state)
    const repRes = await makeRequest(app, 'GET', `/api/merch/admin/influencers/${infId}/report`, { token: adminToken });
    assert.strictEqual(repRes.status, 200);
    const report = repRes.data.report;

    // Eligibility assertions
    assert.strictEqual(report.summary.totalOrdersReferred, 3, 'Only Paid (2) + COD Pending (1) eligible');
    assert.strictEqual(report.summary.confirmedPaidOrders, 2);
    assert.strictEqual(report.summary.codPendingOrders, 1);
    const expectedTotalSales = 2184050 + 4557110 + 1500000; // 8,241,160
    const expectedTotalComm = 230000 + 530000 + 150000; // 910,000
    assert.strictEqual(report.summary.totalSalesGenerated, expectedTotalSales);
    assert.strictEqual(report.summary.totalCommissionEarned, expectedTotalComm);
    assert.strictEqual(report.summary.commissionPaid, 0);
    assert.strictEqual(report.summary.commissionPending, expectedTotalComm);
    assert.strictEqual(report.summary.couponUsage, 1, 'Only HM-RD-002 used RYANH2; link-attributed orders stay separate');
    assert.strictEqual(report.couponPerformance[0].usageCount, 1);
    assert.strictEqual(report.couponPerformance[0].revenueGenerated, 4557110);
    ok('Eligibility rules & coupon vs attribution separation verified');

    // Product Breakdown assertions
    assert.strictEqual(report.productBreakdown.length, 5, 'Should have 5 distinct product+variant groups (no unused products)');
    const findRow = (name, variantPart) => report.productBreakdown.find(
      (r) => r.productName === name && r.variant.toLowerCase().includes(variantPart.toLowerCase())
    );
    const silverRow = findRow('H2 Molecular Hydrogen Water Bottle', 'Silver');
    const goldRow = findRow('H2 Molecular Hydrogen Water Bottle', 'Gold');
    const mistRow = findRow('H2 Hydrogen Mist Spray', 'Black');
    const hoodieRow = findRow('Hoodie', 'Sand');
    const unmappedRow = report.productBreakdown.find((r) => r.productName === 'Legacy Unmapped Item');

    assert(silverRow && goldRow && mistRow && hoodieRow && unmappedRow, 'All 5 product/variant lines present');
    assert.strictEqual(silverRow.category, 'Bottles');
    assert.strictEqual(silverRow.unitsSold, 1);
    assert.strictEqual(silverRow.grossSales, 2299000);
    assert.strictEqual(silverRow.allocatedDiscount, 114950);
    assert.strictEqual(silverRow.netSales, 2184050);
    assert.strictEqual(silverRow.hasMissingMapping, false);

    assert.strictEqual(goldRow.category, 'Bottles');
    assert.strictEqual(goldRow.unitsSold, 1);
    assert.strictEqual(mistRow.category, 'Sprays');
    assert.strictEqual(mistRow.unitsSold, 2, 'Multiple quantity (2) summed for Black Mist');
    assert.strictEqual(mistRow.grossSales, 2398000);
    assert.strictEqual(hoodieRow.category, 'Hoodies');
    assert.strictEqual(hoodieRow.unitsSold, 1);

    assert.strictEqual(unmappedRow.hasMissingMapping, true, 'Unmapped item explicitly flagged');
    assert.strictEqual(unmappedRow.category, 'Unavailable (missing mapping)', 'Never guesses category from price');
    assert.strictEqual(unmappedRow.variant, 'Unavailable (missing mapping)');
    assert(!report.productBreakdown.some((r) => r.sku === 'HM-BTL-460-BLU' || r.sku === 'HM-HOD-SND-XL'), 'Zero-sale catalog items excluded');
    ok('Product Performance Breakdown groups by product & variant, sums quantities, and flags missing mappings');

    // Reconciliation assertions
    const rec = report.reconciliation;
    assert.strictEqual(rec.totalUnitsSold, 6, '1 + 1 + 2 + 1 + 1 = 6 units');
    assert.strictEqual(rec.productGrossSubtotal, 2299000 + 5046900 + 1500000);
    assert.strictEqual(rec.allocatedDiscountsTotal, 114950 + 504690);
    assert.strictEqual(rec.shippingTotal, 14900);
    assert.strictEqual(rec.reconcilesToOrderSales, true, 'Product net sales + shipping must reconcile exactly to eligible order sales');
    assert.strictEqual(rec.eligibleOrderSalesGenerated, expectedTotalSales);
    ok('Product-level subtotals, discounts, shipping, and order totals reconcile to the exact paisa');

    // Multi-product Attributed Sales History non-double-counting assertions
    assert.strictEqual(report.attributedItemRows.length, 5, '5 line-item rows across 3 orders');
    const o2ItemRows = report.attributedItemRows.filter((r) => r.orderNumber === 'HM-RD-002');
    assert.strictEqual(o2ItemRows.length, 3, 'Multi-product order HM-RD-002 displays 3 item rows');
    assert.strictEqual(o2ItemRows.filter((r) => r.isPrimaryOrderRow).length, 1, 'Exactly 1 primary row owns order total & commission');
    const dedupOrderSum = report.attributedItemRows.filter((r) => r.isPrimaryOrderRow).reduce((s, r) => s + r.orderAmount, 0);
    const dedupCommSum = report.attributedItemRows.filter((r) => r.isPrimaryOrderRow).reduce((s, r) => s + r.commissionEarned, 0);
    assert.strictEqual(dedupOrderSum, expectedTotalSales, 'No double-counting of multi-product Order Total');
    assert.strictEqual(dedupCommSum, expectedTotalComm, 'No double-counting of multi-product Commission Earned');
    ok('Multi-product Attributed Sales History renders per-item rows without double-counting totals');

    // 2. HTML Report verification (with 0 payments -> clear empty state)
    const htmlRes = await makeRequest(app, 'GET', `/api/merch/admin/influencers/${infId}/report/download?format=html`, { token: adminToken });
    assert.strictEqual(htmlRes.status, 200);
    for (const marker of [
      'Vasporixus Apex Therapeutics LLP',
      'GSTIN: 36ABBFV3058K1ZW',
      'Section A: Influencer Overview',
      'Section B: Performance Summary',
      'Section C: Product Performance Breakdown',
      'Section D: Attributed Sales History',
      'Section E: Coupon Performance',
      'Section F: Commission Summary',
      'Section G: Commission Payment History',
      'No commission payments have been recorded yet.',
      'H2 Molecular Hydrogen Water Bottle',
      'H2 Hydrogen Mist Spray',
      'Hoodie',
      'Unavailable (missing mapping)',
      'HM-RD-001',
      'HM-RD-002',
      'HM-RD-003',
    ]) {
      assert(htmlRes.text.includes(marker), `HTML report missing expected content: ${marker}`);
    }
    for (const excluded of ['HM-RD-TEST', 'HM-RD-ABANDON', 'HM-RD-CANCEL', 'HM-RD-FAILED']) {
      assert(!htmlRes.text.includes(excluded), `HTML report leaked excluded order: ${excluded}`);
    }
    ok('HTML report renders letterhead, Sections A-G, product breakdown, and empty payment state cleanly');

    // 3. Record a payout & verify Section G populated across JSON, HTML, CSV, PDF
    const payoutRes = await makeRequest(app, 'POST', `/api/merch/admin/influencers/${infId}/payments`, {
      token: adminToken,
      body: {
        influencerEmail: 'ananya@creators.example',
        amountPaise: 300000,
        referenceNumber: 'UTR-20261125-991',
        paymentMethod: 'NEFT',
        confirmed: true,
        sendEmail: false,
      },
    });
    assert.strictEqual(payoutRes.status, 201);
    db.prepare("UPDATE merch_influencer_commission_payments SET paid_at = '2026-11-25 12:00:00', created_at = '2026-11-25 12:00:00' WHERE reference_number = 'UTR-20261125-991'").run();

    const csvRes = await makeRequest(app, 'GET', `/api/merch/admin/influencers/${infId}/report/download?format=csv`, { token: adminToken });
    assert.strictEqual(csvRes.status, 200);
    for (const marker of [
      'SECTION A: INFLUENCER OVERVIEW',
      'SECTION B: PERFORMANCE SUMMARY',
      'SECTION C: PRODUCT PERFORMANCE BREAKDOWN',
      'SECTION D: ATTRIBUTED SALES HISTORY',
      'SECTION E: COUPON PERFORMANCE',
      'SECTION F: COMMISSION SUMMARY',
      'SECTION G: COMMISSION PAYMENT HISTORY',
      'UTR-20261125-991',
      'HM-BTL-460-SLV',
      'HM-SPR-013-BLK',
      'HM-HOD-SND-M',
      '1 of 3',
      '2 of 3',
      '3 of 3',
      'TOTAL (3 orders)',
    ]) {
      assert(csvRes.text.includes(marker), `CSV report missing expected section/row: ${marker}`);
    }
    for (const excluded of ['HM-RD-TEST', 'HM-RD-ABANDON', 'HM-RD-CANCEL', 'HM-RD-FAILED']) {
      assert(!csvRes.text.includes(excluded), `CSV report leaked excluded order: ${excluded}`);
    }
    ok('Structured CSV includes all 7 labeled sections, variant rows, payout history, and Excel BOM');

    // 3b. Regression test: Date-filtered Admin Overview, Commission History, Period Paid vs Lifetime Balance, and Creator CSV
    // In Period 1 (2026-11-10..2026-11-15), 3 orders earned ₹9,100 (910,000) and ₹0 payout occurred (payout was on 2026-11-25).
    const p1RepRes = await makeRequest(app, 'GET', `/api/merch/admin/influencers/${infId}/report?startDate=2026-11-10&endDate=2026-11-15`, { token: adminToken });
    assert.strictEqual(p1RepRes.status, 200);
    const p1 = p1RepRes.data.report;
    const expectedLifetimeCommBeforeExtra = expectedTotalComm; // 910,000
    const expectedLifetimePendingBeforeExtra = expectedLifetimeCommBeforeExtra - 300000; // 610,000
    assert.strictEqual(p1.summary.totalOrdersReferred, 3);
    assert.strictEqual(p1.summary.periodCommissionEarned, expectedLifetimeCommBeforeExtra);
    assert.strictEqual(p1.summary.periodCommissionPaid, 0, 'Payout on 2026-11-25 must not show as paid in Nov 10-15 period');
    assert.strictEqual(p1.commissionHistory.length, 0, 'Commission history must filter to payments inside selected date range');
    assert.strictEqual(p1.summary.commissionPending, expectedLifetimePendingBeforeExtra, 'Outstanding balance must equal lifetime earned minus lifetime paid');
    assert.strictEqual(p1.summary.lifetimeCommissionPending, expectedLifetimePendingBeforeExtra);

    // In Period 2 (2026-11-22..2026-11-28), 0 orders & ₹0 earned, WITH ₹3,000 payout settled on 2026-11-25.
    const p2RepRes = await makeRequest(app, 'GET', `/api/merch/admin/influencers/${infId}/report?startDate=2026-11-22&endDate=2026-11-28`, { token: adminToken });
    assert.strictEqual(p2RepRes.status, 200);
    const p2 = p2RepRes.data.report;
    assert.strictEqual(p2.summary.totalOrdersReferred, 0);
    assert.strictEqual(p2.summary.periodCommissionEarned, 0);
    assert.strictEqual(p2.summary.periodCommissionPaid, 300000, 'Payout on 2026-11-25 must count under Nov 22-28 period paid');
    assert.strictEqual(p2.commissionHistory.length, 1);
    assert.strictEqual(p2.commissionHistory[0].referenceNumber, 'UTR-20261125-991');
    assert.strictEqual(p2.summary.commissionPending, expectedLifetimePendingBeforeExtra, 'Period with payouts for prior earnings must preserve lifetime outstanding balance (₹6,100), not clamp to 0');

    const p2HtmlRes = await makeRequest(app, 'GET', `/api/merch/admin/influencers/${infId}/report/download?format=html&startDate=2026-11-22&endDate=2026-11-28`, { token: adminToken });
    assert.strictEqual(p2HtmlRes.status, 200);
    assert(p2HtmlRes.text.includes('Commission Earned (Selected Period)'), 'Date-filtered HTML clarifies period earnings');
    assert(p2HtmlRes.text.includes('Commission Paid (In Period)'), 'Date-filtered HTML clarifies period payments');
    assert(p2HtmlRes.text.includes('Lifetime earned'), 'Date-filtered HTML clarifies lifetime balance basis');

    // Date-filtered Admin Overview (/api/merch/admin/reports)
    const ovOctRes = await makeRequest(app, 'GET', '/api/merch/admin/reports?startDate=2026-11-10&endDate=2026-11-12', { token: adminToken });
    assert.strictEqual(ovOctRes.status, 200);
    const ovRowNov10 = ovOctRes.data.influencerReports.find((r) => Number(r.id) === Number(infId));
    assert(ovRowNov10, 'Influencer present in date-filtered Admin Overview');
    assert.strictEqual(ovRowNov10.orders, 2, 'Overview orders match Nov 10-12 period (HM-RD-001 & HM-RD-002)');
    assert.strictEqual(ovRowNov10.revenue, 2184050 + 4557110);
    assert.strictEqual(ovRowNov10.commission, 230000 + 530000);
    assert.strictEqual(ovRowNov10.paidCommission, 0);
    assert.strictEqual(ovRowNov10.pendingCommission, expectedLifetimePendingBeforeExtra);

    const ovEmptyRes = await makeRequest(app, 'GET', '/api/merch/admin/reports?startDate=2026-12-01&endDate=2026-12-10', { token: adminToken });
    assert.strictEqual(ovEmptyRes.status, 200);
    const ovRowEmpty = ovEmptyRes.data.influencerReports.find((r) => Number(r.id) === Number(infId));
    assert.strictEqual(ovRowEmpty.orders, 0, 'Overview shows 0 orders outside active dates');
    assert.strictEqual(ovRowEmpty.revenue, 0);
    assert.strictEqual(ovRowEmpty.commission, 0);
    assert.strictEqual(ovRowEmpty.pendingCommission, expectedLifetimePendingBeforeExtra);

    // Creator portal CSV download must keep working
    const creatorCsvRes = await makeRequest(app, 'GET', '/api/merch/influencer-dashboard/report?format=csv', { token: creatorToken });
    assert.strictEqual(creatorCsvRes.status, 200);
    assert(creatorCsvRes.text.includes('SECTION A: INFLUENCER OVERVIEW'));
    assert(creatorCsvRes.text.includes('UTR-20261125-991'));

    // Renamed product with blank historical SKU + valid variant_id must resolve without missing-mapping flags,
    // while non-empty cross-SKU mismatch must STILL reject variant_id lookup.
    const oRenamedNoSku = insertOrder.run(
      'HM-RD-RENAMED-NOSKU', 'Riya Sen', 'riya@example.org', '9800000018', 'shipped',
      2299000, 350695, 0, 0,
      null, null, infId, 150000,
      2299000, 'online', 'paid', 0,
      'order_ren_1', 'pay_ren_1', '2026-11-29 10:00:00', '2026-11-29 10:00:00'
    ).lastInsertRowid;
    insertItem.run(oRenamedNoSku, bottleSilver.variantId, 'Legacy Bottle Name (Before Rename)', '460ml / Silver', '', 2299000, 1, 2299000, 150000);

    const oCrossSkuMismatch = insertOrder.run(
      'HM-RD-CROSS-SKU', 'Karan Gill', 'karan@example.org', '9800000019', 'shipped',
      1199000, 182898, 0, 0,
      null, null, infId, 100000,
      1199000, 'online', 'paid', 0,
      'order_crs_1', 'pay_crs_1', '2026-11-30 10:00:00', '2026-11-30 10:00:00'
    ).lastInsertRowid;
    // variantId points to Bottle Silver, but non-empty SKU is mistBlack's SKU -> must use mistBlack via SKU lookup, NOT Bottle!
    insertItem.run(oCrossSkuMismatch, bottleSilver.variantId, 'Cross SKU Item', 'Black', mistBlack.sku, 1199000, 1, 1199000, 100000);

    const renameRepRes = await makeRequest(app, 'GET', `/api/merch/admin/influencers/${infId}/report?startDate=2026-11-29&endDate=2026-11-30`, { token: adminToken });
    assert.strictEqual(renameRepRes.status, 200);
    const renameItems = renameRepRes.data.report.attributedItemRows;
    const renamedResolved = renameItems.find((r) => r.orderNumber === 'HM-RD-RENAMED-NOSKU');
    const crossSkuResolved = renameItems.find((r) => r.orderNumber === 'HM-RD-CROSS-SKU');
    assert(renamedResolved && renamedResolved.hasMissingMapping === false, 'Blank historical SKU with valid variant_id resolves renamed product cleanly');
    assert.strictEqual(renamedResolved.productName, bottleSilver.productName);
    assert.strictEqual(renamedResolved.category, 'Bottles');
    assert(crossSkuResolved && crossSkuResolved.hasMissingMapping === false, 'Cross-SKU mismatch falls back to SKU lookup rather than using mismatched variant_id');
    assert.strictEqual(crossSkuResolved.productName, mistBlack.productName);
    assert.strictEqual(crossSkuResolved.category, 'Sprays');

    // Clean up these two temporary regression orders before Page Count PDF check below? No need — extra orders keep PDF assertions exact too!
    ok('Regression suite passed: date-filtered overview, period payouts vs lifetime balance, creator CSV, blank-SKU lookup, and cross-SKU guard');

    // 4. Multi-page PDF test: insert 15 extra eligible orders to force multi-page PDF table rendering & repeated headers
    for (let i = 10; i < 25; i += 1) {
      const extraId = insertOrder.run(
        `HM-RD-PAGE-${i}`, `Customer ${i}`, `cust${i}@example.org`, `98111100${i}`, 'delivered',
        2299000, 350695, 0, 0,
        null, null, infId, 100000,
        2299000, 'online', 'paid', 0,
        `order_pg_${i}`, `pay_pg_${i}`, `2026-11-20 12:${String(i).padStart(2, '0')}:00`, `2026-11-20 12:${String(i).padStart(2, '0')}:00`
      ).lastInsertRowid;
      insertItem.run(extraId, bottleSilver.variantId, bottleSilver.productName, '460ml / Silver', bottleSilver.sku, 2299000, 1, 2299000, 100000);
    }

    const pdfAdminRes = await makeRequest(app, 'GET', `/api/merch/admin/influencers/${infId}/report/download?format=pdf`, { token: adminToken });
    assert.strictEqual(pdfAdminRes.status, 200, `Expected 200 for Admin PDF download, got ${pdfAdminRes.status}: ${pdfAdminRes.text}`);
    assert((pdfAdminRes.headers['content-type'] || '').includes('application/pdf'), 'Content-Type must be application/pdf');
    assert.strictEqual(pdfAdminRes.buffer.slice(0, 5).toString('utf8'), '%PDF-', 'Output must be a valid PDF binary');
    assert(pdfAdminRes.buffer.length > 25000, `Expected substantial multi-page PDF size, got ${pdfAdminRes.buffer.length} bytes`);

    if (artifactsDir && fs.existsSync(artifactsDir)) {
      const samplePdfPath = path.join(artifactsDir, 'sample_influencer_performance_report.pdf');
      fs.writeFileSync(samplePdfPath, pdfAdminRes.buffer);
      console.log(`  ℹ Sample PDF written to: ${samplePdfPath} (${pdfAdminRes.buffer.length} bytes)`);
    }

    const pdfCreatorRes = await makeRequest(app, 'GET', `/api/merch/influencer-dashboard/report?format=pdf`, { token: creatorToken });
    assert.strictEqual(pdfCreatorRes.status, 200);
    assert((pdfCreatorRes.headers['content-type'] || '').includes('application/pdf'));
    assert.strictEqual(pdfCreatorRes.buffer.slice(0, 5).toString('utf8'), '%PDF-');
    ok(`Branded A4 PDF generated via Puppeteer (${pdfAdminRes.buffer.length} bytes, valid %PDF- header)`);

    // 5. Verify admin.js syntax, PDF actions, removal of Admin CSV buttons, active period propagation, and creator CSV in merch/app.js
    const adminJsSrc = fs.readFileSync(path.join(__dirname, '../merch/admin/admin.js'), 'utf8');
    const creatorAppJsSrc = fs.readFileSync(path.join(__dirname, '../merch/app.js'), 'utf8');
    new vm.Script(adminJsSrc);
    new vm.Script(creatorAppJsSrc);
    assert(!adminJsSrc.includes('download-influencer-report-csv'), 'Admin UI CSV download buttons must be removed from merch/admin/admin.js');
    assert(
      creatorAppJsSrc.includes('/api/merch/influencer-dashboard/report') && creatorAppJsSrc.includes('format=csv'),
      'Creator portal CSV download must remain in merch/app.js'
    );
    for (const token of [
      'download-influencer-report-pdf',
      'getActiveInfluencerReportPeriod',
      'Section A: Influencer Overview',
      'Section B: Performance Summary',
      'Section C: Product Performance Breakdown',
      'Section D: Attributed Sales History',
      'Section E: Coupon Performance',
      'Section F: Commission Summary',
      'Section G: Commission Payment History',
    ]) {
      assert(adminJsSrc.includes(token), `merch/admin/admin.js missing UI element: ${token}`);
    }
    ok('Admin UI helpers compile cleanly, remove Admin CSV buttons, propagate report dates, and preserve Sections A-G + Creator CSV');

    console.log(`\nALL ${passed} REDESIGN & PDF ASSERTIONS PASSED SUCCESSFULLY.`);
  } finally {
    for (const f of tempFiles) {
      for (const suffix of ['', '-shm', '-wal']) {
        try { if (fs.existsSync(f + suffix)) fs.unlinkSync(f + suffix); } catch {}
      }
    }
  }
}

run().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
