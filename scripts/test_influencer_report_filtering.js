/**
 * Verification Suite: Influencer Report Internal Test & Abandoned Checkout Filtering
 * Tests schema migration, admin audit classification endpoint, centralized eligibility
 * across dashboard/HTML/CSV/admin/email/WhatsApp/reports, all 9 test cases,
 * PRD-mirror Ryan Fernando calculations, and normal non-influencer checkout.
 *
 * Uses an isolated temporary SQLite database in os.tmpdir() so neither local dev DB
 * nor PRD DB is modified.
 */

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

const JWT_SECRET = 'test_influencer_filter_secret';

function createIsolatedDb({ legacyWithoutInternalTestCols = false } = {}) {
  const dbPath = path.join(os.tmpdir(), `h2_inf_filter_${Date.now()}_${Math.random().toString(36).slice(2)}.db`);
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

  if (legacyWithoutInternalTestCols) {
    // Simulate existing PRD merch_orders table prior to this migration
    db.exec(`
      CREATE TABLE merch_influencers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        handle TEXT NOT NULL,
        email TEXT,
        phone TEXT,
        notes TEXT,
        avatar_url TEXT,
        bio TEXT,
        social_links_json TEXT,
        preferred_payment_details TEXT,
        commission_rate REAL NOT NULL DEFAULT 10,
        commission_per_order_paise INTEGER NOT NULL DEFAULT 0,
        paid_commission INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE merch_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_number TEXT NOT NULL UNIQUE,
        customer_name TEXT NOT NULL,
        customer_email TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        guest_name TEXT,
        guest_email TEXT,
        guest_phone TEXT,
        is_guest INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        subtotal INTEGER NOT NULL,
        gst_amount INTEGER NOT NULL DEFAULT 0,
        shipping_charge INTEGER NOT NULL DEFAULT 0,
        discount_amount INTEGER NOT NULL DEFAULT 0,
        coupon_id INTEGER,
        coupon_code TEXT,
        influencer_id INTEGER,
        commission_amount_paise INTEGER NOT NULL DEFAULT 0,
        commission_snapshot_at TEXT,
        total_amount INTEGER NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'online',
        payment_status TEXT NOT NULL DEFAULT 'pending',
        stock_deducted INTEGER NOT NULL DEFAULT 0,
        razorpay_order_id TEXT,
        razorpay_payment_id TEXT,
        shipping_address TEXT,
        billing_address TEXT,
        tracking_number TEXT,
        carrier_name TEXT,
        delivered_at TEXT,
        customer_user_id INTEGER,
        customer_id INTEGER,
        campaign_id INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
  }

  return { db, dbPath };
}

function setupServer(db) {
  const sentEmails = [];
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
    RAZORPAY_KEY_ID: 'rzp_test_mock_key',
    RAZORPAY_KEY_SECRET: 'mock_secret',
    sendMerchEmail: async ({ to, subject, text, html }) => {
      sentEmails.push({ to, subject, text, html });
      return { messageId: `mock-msg-${sentEmails.length}` };
    },
    couponHelpers: {
      normalizeCouponCode: (c) => String(c || '').trim().toUpperCase().replace(/\s+/g, ''),
      recordCouponRedemption: () => {},
      validateCouponForUser: ({ code, subtotalAmountPaise }) => {
        const row = db.prepare('SELECT * FROM coupons WHERE UPPER(code) = UPPER(?) LIMIT 1').get(code);
        if (!row) return { error: 'Invalid coupon' };
        const discountAmountPaise = row.discount_type === 'percent'
          ? Math.round((subtotalAmountPaise * Number(row.discount_value || 0)) / 100)
          : Math.round(Number(row.discount_value || 0) * 100);
        return {
          coupon: {
            ...row,
            isActive: Boolean(row.is_active && row.active),
            appliesTo: row.applies_to,
            discountType: row.discount_type,
            discountValue: row.discount_value,
            influencerId: row.influencer_id,
          },
          couponCode: row.code,
          discountAmountPaise,
          finalAmountPaise: Math.max(0, subtotalAmountPaise - discountAmountPaise),
          originalAmountPaise: subtotalAmountPaise,
        };
      },
    },
  });

  return { app, sentEmails };
}

function makeRequest(app, method, url, { body = null, token = '' } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const payload = body != null ? JSON.stringify(body) : null;
      const headers = {};
      if (payload) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = Buffer.byteLength(payload);
      }
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: url,
        method,
        headers,
      }, (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          server.close();
          let data = null;
          try { data = JSON.parse(raw); } catch {}
          resolve({ status: res.statusCode, headers: res.headers, raw, data });
        });
      });
      req.on('error', (err) => {
        server.close();
        reject(err);
      });
      if (payload) req.write(payload);
      req.end();
    });
  });
}

function assertNoLeakyStrings(label, payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload || {});
  const forbidden = ['ashish', 'ashish.kumarkasani21', '9553046444', 'HM-20261118-4ADF5E', 'HM-20261122-E61272'];
  for (const token of forbidden) {
    assert(
      !text.toLowerCase().includes(token.toLowerCase()),
      `${label} must NOT contain "${token}"`
    );
  }
}

async function run() {
  const tempFiles = [];
  let passed = 0;
  function ok(msg) {
    passed += 1;
    console.log(`  ✓ ${msg}`);
  }

  try {
    console.log('\n=== TEST SUITE 1: Idempotent Migration, Audit Endpoint & PRD-Mirror Ryan Report ===');
    const { db, dbPath } = createIsolatedDb({ legacyWithoutInternalTestCols: true });
    tempFiles.push(dbPath);

    // Pre-seed legacy rows before mountMerchApi runs migrate()
    const adminId = db.prepare(`
      INSERT INTO users (name, email, mobile, role) VALUES ('Portal Admin', 'admin@h2houseofhealth.com', '9999999999', 'admin')
    `).run().lastInsertRowid;
    const ryanUserId = db.prepare(`
      INSERT INTO users (name, email, mobile, role) VALUES ('Ryan Fernando', 'ryan@quahealth.com', '9900009080', 'user')
    `).run().lastInsertRowid;
    const customerUserId = db.prepare(`
      INSERT INTO users (name, email, mobile, role) VALUES ('Regular Buyer', 'buyer@gmail.com', '9876500001', 'user')
    `).run().lastInsertRowid;

    // Seed legacy Ryan influencer id=1 BEFORE migration
    db.prepare(`
      INSERT INTO merch_influencers (id, name, handle, email, phone, commission_rate, active)
      VALUES (1, 'Ryan Fernando', 'ryan_nutrition_coach', 'ryan@quahealth.com', '9900009080', 10, 1)
    `).run();

    // Seed verified PRD-mirror orders (IDs 6, 9, 11, 12) + potential non-Ryan record #10
    const insertLegacyOrder = db.prepare(`
      INSERT INTO merch_orders (
        id, order_number, customer_name, customer_email, customer_phone,
        guest_name, guest_email, is_guest, status, subtotal, gst_amount, shipping_charge, discount_amount,
        coupon_id, coupon_code, influencer_id, commission_amount_paise, commission_snapshot_at,
        total_amount, payment_method, payment_status, stock_deducted, razorpay_order_id, razorpay_payment_id,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, NULL, NULL, ?, ?, '2026-11-22 12:00:00', ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertLegacyOrder.run(
      6, 'HM-20261118-4ADF5E', 'ashish k', 'ashish.kumarkasani21@gmail.com', '9553046444',
      'ashish k', 'ashish.kumarkasani21@gmail.com', 1, 'pending', 2299000, 114950,
      1, 230000, 2184050, 'online', 'pending', 0, 'order_U1XmcybtrGaXkO', null,
      '2026-11-18 06:45:12', '2026-11-18 06:45:12'
    );
    insertLegacyOrder.run(
      9, 'HM-20261120-DFD507', 'Somya Saxena', 'somya.max96@gmail.com', '9148836071',
      'Somya Saxena', 'somya.max96@gmail.com', 1, 'shipped', 2299000, 114950,
      1, 230000, 2184050, 'online', 'paid', 1, 'order_U2YR1feCKGOaG2', 'pay_U2YREOJzqUFV6i',
      '2026-11-20 20:02:26', '2026-11-20 20:02:26'
    );
    insertLegacyOrder.run(
      11, 'HM-20261122-E61272', 'NISHITTA GHAATGE', 'nishitta1911@gmail.com', '9823081618',
      null, null, 0, 'pending', 3498000, 524700,
      1, 330000, 2973300, 'online', 'pending', 0, 'order_U3CDDSRRwIPJTo', null,
      '2026-11-22 10:57:06', '2026-11-22 10:57:06'
    );
    insertLegacyOrder.run(
      12, 'HM-20261122-F1BD71', 'NISHITTA GHAATGE', 'nishitta1911@gmail.com', '9823081618',
      null, null, 0, 'shipped', 2299000, 114950,
      1, 230000, 2184050, 'online', 'paid', 1, 'order_U3CHvqB4BHzkv0', 'pay_U3CHzCWtLi3Vqz',
      '2026-11-22 11:01:34', '2026-11-22 11:01:34'
    );

    const { app, sentEmails } = setupServer(db);
    // Re-mounting simulates server reboot & tests idempotency
    setupServer(db);

    const cols = db.prepare('PRAGMA table_info(merch_orders)').all().map((c) => c.name);
    for (const col of ['is_internal_test', 'internal_test_reason', 'internal_test_marked_by', 'internal_test_marked_at']) {
      assert(cols.includes(col), `Expected column ${col} on merch_orders`);
    }
    ok('Migration added all 4 internal_test columns idempotently without modifying existing order amounts/statuses');

    // Add items for orders 6, 9, 11, 12
    const insertItem = db.prepare(`
      INSERT INTO merch_order_items (order_id, variant_id, product_name, variant_label, sku, unit_price, quantity, line_total, commission_amount_paise)
      VALUES (?, 1, ?, 'Silver', 'HM-BTL-SLV', 2299000, ?, ?, 0)
    `);
    insertItem.run(6, 'H2 Molecular Hydrogen Water Bottle', 1, 2299000);
    insertItem.run(9, 'H2 Molecular Hydrogen Water Bottle', 1, 2299000);
    insertItem.run(11, 'H2 Hydrogen Mist Spray', 1, 1199000);
    insertItem.run(12, 'H2 Molecular Hydrogen Water Bottle', 1, 2299000);

    const adminToken = jwt.sign({ sub: adminId, email: 'admin@h2houseofhealth.com', role: 'admin' }, JWT_SECRET, { expiresIn: '1h' });
    const ryanToken = jwt.sign({ sub: ryanUserId, email: 'ryan@quahealth.com', role: 'user' }, JWT_SECRET, { expiresIn: '1h' });
    const userToken = jwt.sign({ sub: customerUserId, email: 'buyer@gmail.com', role: 'user' }, JWT_SECRET, { expiresIn: '1h' });

    // Non-admin cannot mark internal test
    const unauthPatch = await makeRequest(app, 'PATCH', '/api/merch/admin/orders/6/internal-test', {
      token: userToken,
      body: { isInternalTest: true, reason: 'Unauthorized attempt' },
    });
    assert.strictEqual(unauthPatch.status, 403);
    ok('PATCH /api/merch/admin/orders/:id/internal-test enforces requireAdmin (403 for non-admin)');

    // Admin cannot mark without audit reason
    const missingReasonPatch = await makeRequest(app, 'PATCH', '/api/merch/admin/orders/6/internal-test', {
      token: adminToken,
      body: { isInternalTest: true, reason: '   ' },
    });
    assert.strictEqual(missingReasonPatch.status, 400);
    ok('PATCH /api/merch/admin/orders/:id/internal-test requires audit reason when marking');

    // Mark Order #6 as internal test
    const markRes = await makeRequest(app, 'PATCH', '/api/merch/admin/orders/6/internal-test', {
      token: adminToken,
      body: { isInternalTest: true, reason: 'Verified internal team test checkout by Ashish K.' },
    });
    assert.strictEqual(markRes.status, 200);
    assert.strictEqual(markRes.data.order.isInternalTest, true);
    assert.strictEqual(markRes.data.order.internalTestMarkedBy, 'admin@h2houseofhealth.com');
    assert(markRes.data.order.internalTestMarkedAt, 'internalTestMarkedAt recorded');
    ok('Admin marked Order #6 as internal test with audit reason and actor recorded');

    // Verify original order #6 fields are preserved untouched in DB
    const order6Db = db.prepare('SELECT * FROM merch_orders WHERE id = 6').get();
    assert.strictEqual(order6Db.total_amount, 2184050);
    assert.strictEqual(order6Db.payment_status, 'pending');
    assert.strictEqual(order6Db.customer_name, 'ashish k');
    assert.strictEqual(order6Db.razorpay_order_id, 'order_U1XmcybtrGaXkO');
    ok('Original Order #6 record and payment metadata preserved intact in DB');

    // Verify Orders #9 and #12 remain completely unchanged
    const order9Db = db.prepare('SELECT * FROM merch_orders WHERE id = 9').get();
    const order12Db = db.prepare('SELECT * FROM merch_orders WHERE id = 12').get();
    assert.strictEqual(order9Db.is_internal_test, 0);
    assert.strictEqual(order9Db.payment_status, 'paid');
    assert.strictEqual(order9Db.total_amount, 2184050);
    assert.strictEqual(order12Db.is_internal_test, 0);
    assert.strictEqual(order12Db.payment_status, 'paid');
    assert.strictEqual(order12Db.total_amount, 2184050);
    ok('Legitimate Orders #9 and #12 remain unchanged');

    // Verify Admin Audit views can still inspect #6 and #11 while default orders view excludes them
    const defaultOrdersRes = await makeRequest(app, 'GET', '/api/merch/admin/orders', { token: adminToken });
    assert.strictEqual(defaultOrdersRes.status, 200);
    const defaultIds = defaultOrdersRes.data.orders.map((o) => o.id);
    assert(!defaultIds.includes(6), 'Default admin orders hides internal test #6');
    assert(!defaultIds.includes(11), 'Default admin orders hides unpaid abandoned #11');
    assert(defaultIds.includes(9) && defaultIds.includes(12), 'Default admin orders shows #9 and #12');

    const auditOrdersRes = await makeRequest(app, 'GET', '/api/merch/admin/orders?includeTests=true&includeUnconfirmed=true', { token: adminToken });
    assert.strictEqual(auditOrdersRes.status, 200);
    const auditIds = auditOrdersRes.data.orders.map((o) => o.id);
    assert(auditIds.includes(6) && auditIds.includes(11) && auditIds.includes(9) && auditIds.includes(12), 'Audit orders includes #6 and #11 for admin inspection');
    const order6DetailAudit = await makeRequest(app, 'GET', '/api/merch/admin/orders/6?includeTests=true&includeUnconfirmed=true', { token: adminToken });
    assert.strictEqual(order6DetailAudit.status, 200);
    assert.strictEqual(order6DetailAudit.data.order.isInternalTest, true);
    ok('Internal admin audit visibility preserved separately from client-facing reports');

    // Verify ALL Ryan Fernando reporting surfaces
    const infDash = await makeRequest(app, 'GET', '/api/merch/influencer-dashboard', { token: ryanToken });
    assert.strictEqual(infDash.status, 200);
    assert.strictEqual(infDash.data.summary.totalOrdersReferred, 2);
    assert.strictEqual(infDash.data.summary.confirmedPaidOrders, 2);
    assert.strictEqual(infDash.data.summary.codPendingOrders, 0);
    assert.strictEqual(infDash.data.summary.totalSalesGenerated, 4368100);
    assert.strictEqual(infDash.data.summary.totalCommissionEarned, 460000);
    assert.strictEqual(infDash.data.summary.commissionPending, 460000);
    assert.strictEqual(infDash.data.summary.conversionRate, 100);
    assert.strictEqual(infDash.data.analytics.repeatCustomerPercentage, 0);
    assert.strictEqual(infDash.data.analytics.topProducts.length, 1);
    assert.strictEqual(infDash.data.analytics.topProducts[0].name, 'H2 Molecular Hydrogen Water Bottle');
    assert.strictEqual(infDash.data.analytics.topProducts[0].quantity, 2);
    assert.deepStrictEqual(
      infDash.data.salesHistory.items.map((o) => o.orderNumber),
      ['HM-20261122-F1BD71', 'HM-20261120-DFD507']
    );
    assertNoLeakyStrings('GET /api/merch/influencer-dashboard', infDash.data);
    ok('Ryan /api/merch/influencer-dashboard excludes #6 and #11 across KPIs, trends, topProducts, repeatRate, and salesHistory');

    const infCsv = await makeRequest(app, 'GET', '/api/merch/influencer-dashboard/report?format=csv', { token: ryanToken });
    assert.strictEqual(infCsv.status, 200);
    assertNoLeakyStrings('GET /api/merch/influencer-dashboard/report?format=csv', infCsv.raw);

    const adminInfReport = await makeRequest(app, 'GET', '/api/merch/admin/influencers/1/report', { token: adminToken });
    assert.strictEqual(adminInfReport.status, 200);
    assert.strictEqual(adminInfReport.data.report.summary.totalOrdersReferred, 2);
    assert.strictEqual(adminInfReport.data.report.summary.totalSalesGenerated, 4368100);
    assertNoLeakyStrings('GET /api/merch/admin/influencers/1/report', adminInfReport.data);

    const adminCsv = await makeRequest(app, 'GET', '/api/merch/admin/influencers/1/report/download?format=csv', { token: adminToken });
    assert.strictEqual(adminCsv.status, 200);
    assertNoLeakyStrings('GET /api/merch/admin/influencers/1/report/download?format=csv', adminCsv.raw);

    const adminHtml = await makeRequest(app, 'GET', '/api/merch/admin/influencers/1/report/download?format=html', { token: adminToken });
    assert.strictEqual(adminHtml.status, 200);
    assertNoLeakyStrings('GET /api/merch/admin/influencers/1/report/download?format=html', adminHtml.raw);

    const adminEmail = await makeRequest(app, 'POST', '/api/merch/admin/influencers/1/report/email', {
      token: adminToken,
      body: { email: 'audit-capture@example.com' },
    });
    assert.strictEqual(adminEmail.status, 200);
    assert.strictEqual(sentEmails.length, 1);
    assert(sentEmails[0].text.includes('Orders: 2'), 'Email text shows Orders: 2');
    assert(sentEmails[0].text.includes('43,681'), 'Email text shows ₹43,681 revenue');
    assertNoLeakyStrings('Email report text', sentEmails[0].text);
    assertNoLeakyStrings('Email report HTML', sentEmails[0].html);

    const adminWa = await makeRequest(app, 'POST', '/api/merch/admin/influencers/1/report/whatsapp', {
      token: adminToken,
      body: {},
    });
    assert.strictEqual(adminWa.status, 200);
    assert(adminWa.data.text.includes('*Orders Referred:* 2'), 'WhatsApp text shows 2 orders');
    assertNoLeakyStrings('WhatsApp text', adminWa.data.text);
    assertNoLeakyStrings('WhatsApp shareUrl', adminWa.data.shareUrl);

    const adminInfList = await makeRequest(app, 'GET', '/api/merch/admin/influencers', { token: adminToken });
    const ryanSummary = adminInfList.data.influencers.find((i) => i.id === 1);
    assert.strictEqual(ryanSummary.totalOrders, 2);
    assert.strictEqual(ryanSummary.revenue, 4368100);
    assert.strictEqual(ryanSummary.commission, 460000);
    assert.strictEqual(ryanSummary.monthlySales.length, 1);
    assert.strictEqual(ryanSummary.monthlySales[0].orders, 2);
    assert.strictEqual(ryanSummary.monthlySales[0].revenue, 4368100);

    const adminReports = await makeRequest(app, 'GET', '/api/merch/admin/reports', { token: adminToken });
    const ryanReportRow = adminReports.data.influencerReports.find((i) => i.id === 1);
    const ryanMonthlyRow = adminReports.data.monthlyInfluencerReports.find((r) => r.influencerId === 1);
    assert.strictEqual(ryanReportRow.orders, 2);
    assert.strictEqual(ryanReportRow.revenue, 4368100);
    assert.strictEqual(ryanMonthlyRow.orders, 2);
    assert.strictEqual(ryanMonthlyRow.revenue, 4368100);
    ok('All 7 Ryan reporting surfaces (Dashboard, CSV, HTML, Admin Modal, Email, WhatsApp, Admin Reports) agree and leak zero Ashish/Order #6/#11 data');

    // Test unmarking audit action toggles back cleanly
    const unmarkRes = await makeRequest(app, 'PATCH', '/api/merch/admin/orders/6/internal-test', {
      token: adminToken,
      body: { isInternalTest: false, reason: 'QA verification of unmark endpoint' },
    });
    assert.strictEqual(unmarkRes.status, 200);
    assert.strictEqual(unmarkRes.data.order.isInternalTest, false);
    // Even if unmarked, #6 is ALSO an unpaid abandoned online checkout so it STILL does not leak into client-facing report!
    const dashAfterUnmark = await makeRequest(app, 'GET', '/api/merch/influencer-dashboard', { token: ryanToken });
    assert.strictEqual(dashAfterUnmark.data.summary.totalOrdersReferred, 2);
    assertNoLeakyStrings('Dashboard after unmarking abandoned #6', dashAfterUnmark.data);
    ok('Unmarking internal-test works cleanly, and unpaid abandoned checkout rule still keeps #6 out of client report');

    console.log('\n=== TEST SUITE 2: All 9 Controlled Test Cases & Non-Influencer Checkout ===');
    const cDbInfo = createIsolatedDb({ legacyWithoutInternalTestCols: false });
    tempFiles.push(cDbInfo.dbPath);
    const cDb = cDbInfo.db;
    const { app: cApp, sentEmails: cSentEmails } = setupServer(cDb);
    const cCols = cDb.prepare('PRAGMA table_info(merch_orders)').all().map((c) => c.name);
    if (!cCols.includes('currency')) cDb.exec("ALTER TABLE merch_orders ADD COLUMN currency TEXT DEFAULT 'INR'");
    if (!cCols.includes('exchange_rate')) cDb.exec('ALTER TABLE merch_orders ADD COLUMN exchange_rate REAL DEFAULT 1');
    if (!cCols.includes('original_inr_amount')) cDb.exec('ALTER TABLE merch_orders ADD COLUMN original_inr_amount INTEGER');
    if (!cCols.includes('charged_amount')) cDb.exec('ALTER TABLE merch_orders ADD COLUMN charged_amount REAL');

    const cAdminId = cDb.prepare(`
      INSERT INTO users (name, email, mobile, role) VALUES ('Admin User', 'admin2@h2houseofhealth.com', '9000000000', 'admin')
    `).run().lastInsertRowid;
    const creatorUserId = cDb.prepare(`
      INSERT INTO users (name, email, mobile, role) VALUES ('Priya Creator', 'priya@creators.com', '9888877777', 'user')
    `).run().lastInsertRowid;
    const shopperUserId = cDb.prepare(`
      INSERT INTO users (name, email, mobile, role) VALUES ('Normal Shopper', 'shopper@gmail.com', '9777766666', 'user')
    `).run().lastInsertRowid;

    const cAdminToken = jwt.sign({ sub: cAdminId, email: 'admin2@h2houseofhealth.com', role: 'admin' }, JWT_SECRET, { expiresIn: '1h' });
    const creatorToken = jwt.sign({ sub: creatorUserId, email: 'priya@creators.com', role: 'user' }, JWT_SECRET, { expiresIn: '1h' });
    const shopperToken = jwt.sign({ sub: shopperUserId, email: 'shopper@gmail.com', role: 'user' }, JWT_SECRET, { expiresIn: '1h' });

    const priyaId = cDb.prepare(`
      INSERT INTO merch_influencers (name, handle, email, phone, commission_rate, commission_per_order_paise, active)
      VALUES ('Priya Creator', 'priya_wellness', 'priya@creators.com', '9888877777', 10, 150000, 1)
    `).run().lastInsertRowid;

    const priyaCouponId = cDb.prepare(`
      INSERT INTO coupons (code, description, discount_type, discount_value, applies_to, portal, coupon_type, influencer_id, active, is_active)
      VALUES ('PRIYA10', 'Priya 10% off', 'percent', 10, 'merch', 'merch', 'public', ?, 1, 1)
    `).run(priyaId).lastInsertRowid;

    const priyaCampaignId = cDb.prepare(`
      INSERT INTO merch_campaigns (slug, name, influencer_id, coupon_id, coupon_code, target_product_id, is_active)
      VALUES ('priya-story', 'Priya Story', ?, ?, 'PRIYA10', 11, 1)
    `).run(priyaId, priyaCouponId).lastInsertRowid;

    // Seed 2 campaign clicks for click-through check
    cDb.prepare(`INSERT INTO merch_campaign_clicks (campaign_id, influencer_id, ip_address) VALUES (?, ?, '1.1.1.1')`).run(priyaCampaignId, priyaId);
    cDb.prepare(`INSERT INTO merch_campaign_clicks (campaign_id, influencer_id, ip_address) VALUES (?, ?, '1.1.1.2')`).run(priyaCampaignId, priyaId);

    const addCaseOrder = cDb.prepare(`
      INSERT INTO merch_orders (
        order_number, customer_name, customer_email, customer_phone, is_guest,
        status, subtotal, gst_amount, shipping_charge, discount_amount,
        coupon_id, coupon_code, influencer_id, campaign_id, commission_amount_paise, commission_snapshot_at,
        total_amount, payment_method, payment_status, stock_deducted,
        is_internal_test, internal_test_reason, razorpay_order_id, razorpay_payment_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 0, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, '2026-11-25 10:00:00', ?, ?, ?, 1, ?, ?, ?, ?, '2026-11-25 10:00:00', '2026-11-25 10:00:00')
    `);

    // Case 1: Paid legitimate influencer order -> INCLUDE
    const o1 = addCaseOrder.run(
      'HM-CASE1-PAID', 'Ananya Rao', 'ananya@gmail.com', '9111111111',
      'processing', 2000000, priyaCouponId, 'PRIYA10', priyaId, priyaCampaignId, 150000,
      2000000, 'online', 'paid', 0, null, 'order_live_1', 'pay_live_1'
    ).lastInsertRowid;

    // Case 2: Valid COD order (cod_pending) -> INCLUDE and distinguish from Paid
    const o2 = addCaseOrder.run(
      'HM-CASE2-COD', 'Vikram Patel', 'vikram@gmail.com', '9222222222',
      'processing', 1500000, priyaCouponId, 'PRIYA10', priyaId, priyaCampaignId, 150000,
      1500000, 'cod', 'cod_pending', 0, null, null, null
    ).lastInsertRowid;

    // Case 3: Explicitly flagged internal test order (even though paid) -> EXCLUDE
    const o3 = addCaseOrder.run(
      'HM-CASE3-INT', 'Colleague Internal', 'colleague@zaynlevi.com', '9333333333',
      'processing', 2000000, priyaCouponId, 'PRIYA10', priyaId, priyaCampaignId, 150000,
      2000000, 'online', 'paid', 1, 'Team internal QA checkout', 'order_live_3', 'pay_live_3'
    ).lastInsertRowid;

    // Case 4: Unpaid abandoned Razorpay checkout -> EXCLUDE
    const o4 = addCaseOrder.run(
      'HM-CASE4-ABANDON', 'Dropped User', 'dropped@gmail.com', '9444444444',
      'pending', 2000000, priyaCouponId, 'PRIYA10', priyaId, priyaCampaignId, 150000,
      2000000, 'online', 'pending', 0, null, 'order_live_4', null
    ).lastInsertRowid;

    // Case 5: Cancelled order -> EXCLUDE
    const o5 = addCaseOrder.run(
      'HM-CASE5-CANCEL', 'Cancelled User', 'cancelled@gmail.com', '9555555555',
      'cancelled', 2000000, priyaCouponId, 'PRIYA10', priyaId, priyaCampaignId, 150000,
      2000000, 'online', 'paid', 0, null, 'order_live_5', 'pay_live_5'
    ).lastInsertRowid;

    // Case 6: Failed payment -> EXCLUDE
    const o6 = addCaseOrder.run(
      'HM-CASE6-FAIL', 'Failed User', 'failed@gmail.com', '9666666666',
      'failed', 2000000, priyaCouponId, 'PRIYA10', priyaId, priyaCampaignId, 150000,
      2000000, 'online', 'failed', 0, null, 'order_live_6', null
    ).lastInsertRowid;

    // Case 7: Refunded order -> EXCLUDE
    const o7 = addCaseOrder.run(
      'HM-CASE7-REFUND', 'Refunded User', 'refunded@gmail.com', '9777777777',
      'refunded', 2000000, priyaCouponId, 'PRIYA10', priyaId, priyaCampaignId, 150000,
      2000000, 'online', 'refunded', 0, null, 'order_live_7', 'pay_live_7'
    ).lastInsertRowid;

    // Case 8: Legitimate customer order WITHOUT influencer attribution -> EXCLUDE from influencer metrics
    const o8 = addCaseOrder.run(
      'HM-CASE8-NOINF', 'Direct Customer', 'direct@gmail.com', '9888888888',
      'shipped', 2500000, null, null, null, null, 0,
      2500000, 'online', 'paid', 0, null, 'order_live_8', 'pay_live_8'
    ).lastInsertRowid;

    const addCaseItem = cDb.prepare(`
      INSERT INTO merch_order_items (order_id, variant_id, product_name, variant_label, sku, unit_price, quantity, line_total)
      VALUES (?, 1, ?, 'Standard', 'SKU-1', 1000000, 1, ?)
    `);
    addCaseItem.run(o1, 'Legit Bottle', 2000000);
    addCaseItem.run(o2, 'Legit Mist', 1500000);
    addCaseItem.run(o3, 'Excluded Internal Bottle', 2000000);
    addCaseItem.run(o4, 'Excluded Abandoned Bottle', 2000000);
    addCaseItem.run(o5, 'Excluded Cancelled Bottle', 2000000);
    addCaseItem.run(o6, 'Excluded Failed Bottle', 2000000);
    addCaseItem.run(o7, 'Excluded Refunded Bottle', 2000000);
    addCaseItem.run(o8, 'Direct Store Product', 2500000);

    // Check Dashboard
    const cDash = await makeRequest(cApp, 'GET', '/api/merch/influencer-dashboard', { token: creatorToken });
    assert.strictEqual(cDash.status, 200);
    assert.strictEqual(cDash.data.summary.totalOrdersReferred, 2, 'Only Cases 1 (Paid) & 2 (Valid COD) count');
    assert.strictEqual(cDash.data.summary.confirmedPaidOrders, 1);
    assert.strictEqual(cDash.data.summary.codPendingOrders, 1);
    assert.strictEqual(cDash.data.summary.totalSalesGenerated, 3500000, '₹20,000 + ₹15,000 = ₹35,000');
    assert.strictEqual(cDash.data.summary.paidSalesGenerated, 2000000);
    assert.strictEqual(cDash.data.summary.codPendingSalesValue, 1500000);
    assert.strictEqual(cDash.data.summary.totalCommissionEarned, 300000, '₹1,500 * 2 = ₹3,000');
    assert.strictEqual(cDash.data.summary.commissionPending, 300000);
    assert.strictEqual(cDash.data.summary.conversionRate, 100);
    assert.strictEqual(cDash.data.summary.couponUsage, 2);
    assert.strictEqual(cDash.data.couponPerformance[0].usageCount, 2);
    assert.strictEqual(cDash.data.campaigns[0].ordersCount, 2);
    assert.strictEqual(cDash.data.campaigns[0].revenuePaise, 3500000);
    assert.strictEqual(cDash.data.analytics.monthlyTrend[0].orders, 2);
    assert.strictEqual(cDash.data.analytics.monthlyTrend[0].sales, 3500000);
    assert.strictEqual(cDash.data.analytics.topProducts.length, 2);
    assert(cDash.data.analytics.topProducts.every((p) => p.name.startsWith('Legit')));
    assert.deepStrictEqual(
      cDash.data.salesHistory.items.map((o) => o.orderNumber).sort(),
      ['HM-CASE1-PAID', 'HM-CASE2-COD']
    );
    const codRow = cDash.data.salesHistory.items.find((o) => o.orderNumber === 'HM-CASE2-COD');
    assert.strictEqual(codRow.paymentStatus, 'cod_pending');
    assert.strictEqual(codRow.isCodPending, true);
    assert(codRow.paymentLabel.includes('COD Pending'), 'COD order clearly distinguished from paid');
    ok('Cases 1-8 validated on Dashboard JSON');

    // Verify Admin Influencer list, Admin Report, HTML, CSV, Email, WhatsApp, Campaigns, and Reports match
    const cAdminInf = await makeRequest(cApp, 'GET', `/api/merch/admin/influencers`, { token: cAdminToken });
    const priyaAdminRow = cAdminInf.data.influencers.find((i) => i.id === Number(priyaId));
    assert.strictEqual(priyaAdminRow.totalOrders, 2);
    assert.strictEqual(priyaAdminRow.confirmedPaidOrders, 1);
    assert.strictEqual(priyaAdminRow.codPendingOrders, 1);
    assert.strictEqual(priyaAdminRow.revenue, 3500000);
    assert.strictEqual(priyaAdminRow.commission, 300000);

    const cAdminCampaigns = await makeRequest(cApp, 'GET', '/api/merch/admin/campaigns', { token: cAdminToken });
    const priyaCampRow = cAdminCampaigns.data.campaigns.find((c) => c.id === Number(priyaCampaignId));
    assert.strictEqual(priyaCampRow.orders, 2);
    assert.strictEqual(priyaCampRow.revenue, 3500000);

    const cHtml = await makeRequest(cApp, 'GET', `/api/merch/admin/influencers/${priyaId}/report/download?format=html`, { token: cAdminToken });
    assert(cHtml.raw.includes('1 Paid, 1 COD Pending'), 'HTML summary distinguishes Paid vs COD Pending');
    assert(cHtml.raw.includes('COD Pending (Awaiting Collection)'), 'HTML table distinguishes COD Pending');
    for (const excluded of ['HM-CASE3-INT', 'HM-CASE4-ABANDON', 'HM-CASE5-CANCEL', 'HM-CASE6-FAIL', 'HM-CASE7-REFUND', 'HM-CASE8-NOINF']) {
      assert(!cHtml.raw.includes(excluded), `HTML report must exclude ${excluded}`);
    }

    const cCsv = await makeRequest(cApp, 'GET', `/api/merch/admin/influencers/${priyaId}/report/download?format=csv`, { token: cAdminToken });
    assert(cCsv.raw.includes('Confirmed Paid Orders,1'));
    assert(cCsv.raw.includes('COD Pending Orders (Awaiting Collection),1'));
    assert(cCsv.raw.includes('PRIYA10,percent,2,'));
    assert(cCsv.raw.includes('HM-CASE1-PAID'));
    assert(cCsv.raw.includes('HM-CASE2-COD'));
    for (const excluded of ['HM-CASE3-INT', 'HM-CASE4-ABANDON', 'HM-CASE5-CANCEL', 'HM-CASE6-FAIL', 'HM-CASE7-REFUND', 'HM-CASE8-NOINF']) {
      assert(!cCsv.raw.includes(excluded), `CSV report must exclude ${excluded}`);
    }

    // Record partial payout ₹1,000 (100000 paise) and verify zero double-counting of earned/paid/pending across all surfaces
    const payoutRes = await makeRequest(cApp, 'POST', `/api/merch/admin/influencers/${priyaId}/payments`, {
      token: cAdminToken,
      body: {
        influencerEmail: 'priya@creators.com',
        amountPaise: 100000,
        referenceNumber: 'UTR-TEST-001',
        paymentMethod: 'Bank Transfer',
        confirmed: true,
        sendEmail: false,
      },
    });
    assert.strictEqual(payoutRes.status, 201, `Payout failed: ${payoutRes.raw}`);
    const dashAfterPay = await makeRequest(cApp, 'GET', '/api/merch/influencer-dashboard', { token: creatorToken });
    assert.strictEqual(dashAfterPay.data.summary.totalCommissionEarned, 300000);
    assert.strictEqual(dashAfterPay.data.summary.commissionPaid, 100000);
    assert.strictEqual(dashAfterPay.data.summary.commissionPending, 200000);
    const reportsAfterPay = await makeRequest(cApp, 'GET', '/api/merch/admin/reports', { token: cAdminToken });
    const priyaReportAfterPay = reportsAfterPay.data.influencerReports.find((i) => i.id === Number(priyaId));
    assert.strictEqual(priyaReportAfterPay.commission, 300000);
    assert.strictEqual(priyaReportAfterPay.paidCommission, 100000);
    assert.strictEqual(priyaReportAfterPay.pendingCommission, 200000);
    const htmlAfterPay = await makeRequest(cApp, 'GET', `/api/merch/admin/influencers/${priyaId}/report/download?format=html`, { token: cAdminToken });
    assert(htmlAfterPay.raw.includes('Commission Pending (Awaiting Payout)'), 'HTML includes Commission Pending card');
    assert(htmlAfterPay.raw.includes('2,000'), 'HTML displays ₹2,000 pending payout balance');
    ok('Payout reconciliation verified: commissionEarned=₹3,000, commissionPaid=₹1,000, commissionPending=₹2,000 across all surfaces without double-counting');

    const cEmail = await makeRequest(cApp, 'POST', `/api/merch/admin/influencers/${priyaId}/report/email`, {
      token: cAdminToken,
      body: { email: 'priya@creators.com' },
    });
    assert.strictEqual(cEmail.status, 200);
    assert(cSentEmails[0].text.includes('Orders: 2 (1 Paid, 1 COD Pending)'));

    const cWa = await makeRequest(cApp, 'POST', `/api/merch/admin/influencers/${priyaId}/report/whatsapp`, {
      token: cAdminToken,
      body: {},
    });
    assert.strictEqual(cWa.status, 200);
    assert(cWa.data.text.includes('2 (1 Paid, 1 COD Pending)'));
    ok('Admin Inf list, Campaigns, HTML, CSV, Email, and WhatsApp all show identical filtered counts & COD distinction');

    // Case 9: Normal non-influencer shopping & checkout -> unchanged
    const productsListRes = await makeRequest(cApp, 'GET', '/api/merch/products');
    assert.strictEqual(productsListRes.status, 200);
    const catalogProducts = Array.isArray(productsListRes.data) ? productsListRes.data : (productsListRes.data?.products || []);
    const firstProduct = catalogProducts.find((p) => Array.isArray(p.variants) && p.variants.length > 0 && Number(p.variants[0].stock || 0) > 0)
      || catalogProducts[0];
    assert(firstProduct, 'Catalog contains active product for normal checkout test');
    const firstVariant = firstProduct.variants[0];
    if (Number(firstVariant.stock || 0) < 2) {
      cDb.prepare('UPDATE merch_variants SET stock = 10 WHERE id = ?').run(firstVariant.id);
    }

    const normalCheckout = await makeRequest(cApp, 'POST', '/api/merch/checkout-cod', {
      token: shopperToken,
      body: {
        customer: {
          name: 'Normal Shopper',
          email: 'shopper@gmail.com',
          phone: '9777766666',
        },
        address: {
          line1: '123 Wellness St',
          city: 'Hyderabad',
          state: 'Telangana',
          postalCode: '500033',
          country: 'India',
        },
        items: [
          {
            variantId: firstVariant.id,
            sku: firstVariant.sku,
            quantity: 1,
          },
        ],
      },
    });
    assert([200, 201].includes(normalCheckout.status), `Expected 200/201 on normal COD checkout, got ${normalCheckout.status}: ${normalCheckout.raw}`);
    const createdOrderId = normalCheckout.data?.order?.id || normalCheckout.data?.orderId;
    assert(createdOrderId, 'Created order id returned by checkout-cod');
    const createdOrderDb = cDb.prepare('SELECT influencer_id, payment_status FROM merch_orders WHERE id = ?').get(createdOrderId);
    assert.strictEqual(createdOrderDb.influencer_id, null);
    assert.strictEqual(createdOrderDb.payment_status, 'cod_pending');

    // Ensure influencer metrics remained 2 after non-influencer checkout
    const cDashAfterNormal = await makeRequest(cApp, 'GET', '/api/merch/influencer-dashboard', { token: creatorToken });
    assert.strictEqual(cDashAfterNormal.data.summary.totalOrdersReferred, 2);
    ok('Case 9: Normal non-influencer shopping & checkout succeeds unchanged and does not affect influencer metrics');

    // Verify Frontend helper parity from actual merch/app.js & merch/admin/admin.js source snippets
    const appJsSrc = fs.readFileSync(path.join(__dirname, '../merch/app.js'), 'utf8');
    const adminJsSrc = fs.readFileSync(path.join(__dirname, '../merch/admin/admin.js'), 'utf8');
    const appFnMatch = appJsSrc.match(/function isReportableInfluencerOrderRow\(row\) \{[\s\S]*?\n  \}/);
    const adminTestFnMatch = adminJsSrc.match(/function isTestMerchOrderRecord\(order\) \{[\s\S]*?\n  \}/);
    const adminFnMatch = adminJsSrc.match(/function isReportableInfluencerOrder\(order\) \{[\s\S]*?\n  \}/);
    assert(appFnMatch && adminTestFnMatch && adminFnMatch, 'Frontend eligibility functions exist in app.js & admin.js');
    const feSandbox = {};
    vm.runInNewContext(`${appFnMatch[0]}\n${adminTestFnMatch[0]}\n${adminFnMatch[0]}\nthis.appCheck = isReportableInfluencerOrderRow; this.adminCheck = isReportableInfluencerOrder;`, feSandbox);
    assert.strictEqual(feSandbox.appCheck({ orderStatus: 'pending', paymentStatus: 'pending', paymentMethod: 'online', paymentReference: '' }), false);
    assert.strictEqual(feSandbox.appCheck({ orderStatus: 'processing', paymentStatus: 'paid', isInternalTest: true }), false);
    assert.strictEqual(feSandbox.appCheck({ orderStatus: 'processing', paymentStatus: 'cod_pending', paymentMethod: 'cod' }), true);
    assert.strictEqual(feSandbox.adminCheck({ status: 'pending', paymentStatus: 'pending', paymentMethod: 'online', razorpayPaymentId: '' }), false);
    assert.strictEqual(feSandbox.adminCheck({ status: 'processing', paymentStatus: 'paid', isInternalTest: true }), false);
    assert.strictEqual(feSandbox.adminCheck({ status: 'processing', paymentStatus: 'cod_pending', paymentMethod: 'cod' }), true);
    ok('Frontend eligibility functions in merch/app.js and merch/admin/admin.js match backend rules identically');

    console.log(`\nALL ${passed} ASSERTIONS PASSED SUCCESSFULLY.`);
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
