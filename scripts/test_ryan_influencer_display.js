'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');
const jwt = require('jsonwebtoken');

let passed = 0;
function ok(message) {
  passed += 1;
  console.log(`  ✓ ${message}`);
}

function readJwtSecret() {
  let jwtSecret = process.env.JWT_SECRET || 'dev_super_secret_change_me';
  const envPath = path.join(__dirname, '../booking/.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*JWT_SECRET\s*=\s*(.+)\s*$/);
      if (m) jwtSecret = m[1].replace(/^['"]|['"]$/g, '').trim();
    }
  }
  return jwtSecret;
}

function httpGet(port, reqPath, token = '') {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try {
            data = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, text, data });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function extractFunctionSource(src, fnName) {
  const sig = `\n  function ${fnName}(`;
  const idx = src.indexOf(sig);
  assert(idx >= 0, `Could not find function ${fnName}( in merch/admin/admin.js`);
  const endMarker = '\n  }';
  const endIdx = src.indexOf(endMarker, idx);
  assert(endIdx >= 0, `Could not find closing brace for ${fnName}`);
  return src.slice(idx + 3, endIdx + endMarker.length);
}

async function run() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'h2-ryan-display-'));
  const dataDir = path.join(tempRoot, 'data');
  const uploadsDir = path.join(tempRoot, 'uploads');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  const testPort = 3299;
  let serverProc = null;
  let serverLogs = '';

  try {
    let listeningPort = testPort;
    serverProc = spawn('node', ['booking/server.js'], {
      cwd: path.resolve(__dirname, '..'),
      env: {
        ...process.env,
        PORT: String(testPort),
        DATA_DIR: dataDir,
        UPLOADS_DIR: uploadsDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    serverProc.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      serverLogs += text;
      const m = text.match(/Server listening on http:\/\/[^:]+:(\d+)/);
      if (m) listeningPort = Number(m[1]);
    });
    serverProc.stderr.on('data', (chunk) => {
      serverLogs += chunk.toString('utf8');
    });

    let booted = false;
    for (let i = 0; i < 80; i += 1) {
      try {
        const res = await httpGet(listeningPort, '/health');
        if (res.status === 200) {
          booted = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    assert(booted, `Server failed to boot. Logs:\n${serverLogs}`);
    ok(`Booted booking/server.js cleanly on port ${listeningPort}`);

    const dbPath = path.join(dataDir, 'booking.db');
    const db = new Database(dbPath);
    const adminRow = db.prepare("SELECT id, email, role FROM users WHERE LOWER(role) = 'admin' LIMIT 1").get();
    assert(adminRow, 'Seeded admin user exists');

    // Simulate production-like state where generic RYANH2 fields only store Mist values (e.g. ₹1,000 commission, Mist applies_to)
    // while Ryan partner calculation & commissions still rely on Ryan pricing rules.
    db.prepare(`
      UPDATE coupons
      SET discount_type = 'percentage',
          discount_value = 5,
          commission_type = 'flat',
          commission_per_order_paise = 100000,
          applies_to = 'category:sprays'
      WHERE UPPER(code) = 'RYANH2'
    `).run();

    // Add a generic non-Ryan partner & coupon to ensure non-Ryan display remains untouched
    const genericInfId = Number(
      db.prepare(`
        INSERT INTO merch_influencers (name, handle, email, phone, commission_rate, commission_per_order_paise, active, created_at)
        VALUES ('Olivia Partner', 'olivia_h2', 'olivia@example.org', '9800000001', 0, 0, 1, datetime('now'))
      `).run().lastInsertRowid
    );
    db.prepare(`
      INSERT INTO coupons (code, description, portal, discount_type, discount_value, commission_type, commission_per_order_paise, applies_to, is_active, active, coupon_type, influencer_id, created_at)
      VALUES ('OLIVIA10', 'Standard influencer coupon', 'merch', 'percentage', 10, 'flat', 50000, 'merch', 1, 1, 'influencer', ?, datetime('now'))
    `).run(genericInfId);

    // Add a scoped multi-rule influencer coupon
    const scopedInfId = Number(
      db.prepare(`
        INSERT INTO merch_influencers (name, handle, email, phone, commission_rate, commission_per_order_paise, active, created_at)
        VALUES ('Scoped Creator', 'scoped_h2', 'scoped@example.org', '9800000002', 0, 0, 1, datetime('now'))
      `).run().lastInsertRowid
    );
    const scopeRulesJson = JSON.stringify([
      { scope: 'category:bottles', discountType: 'percentage', discountValue: 8, commissionType: 'flat', commissionValue: 1800 },
      { scope: 'category:sprays', discountType: 'percentage', discountValue: 5, commissionType: 'flat', commissionValue: 800 },
    ]);
    db.prepare(`
      INSERT INTO coupons (code, description, portal, discount_type, discount_value, commission_type, commission_per_order_paise, scope_rules_json, applies_to, is_active, active, coupon_type, influencer_id, created_at)
      VALUES ('SCOPEDH2', 'Scoped rules', 'merch', 'percentage', 5, 'flat', 80000, ?, 'merch', 1, 1, 'influencer', ?, datetime('now'))
    `).run(scopeRulesJson, scopedInfId);

    db.close();

    const adminToken = jwt.sign(
      { sub: adminRow.id, id: adminRow.id, email: adminRow.email, role: 'admin' },
      readJwtSecret(),
      { expiresIn: '10m' }
    );

    const [infRes, couponsRes] = await Promise.all([
      httpGet(listeningPort, '/api/merch/admin/influencers', adminToken),
      httpGet(listeningPort, '/api/admin/coupons?portal=merch', adminToken),
    ]);
    assert.strictEqual(infRes.status, 200);
    assert.strictEqual(couponsRes.status, 200);

    const influencers = infRes.data.influencers || [];
    const listedCoupons = couponsRes.data.coupons || [];
    const ryanInf = influencers.find((inf) => /ryan/i.test(inf.name || ''));
    const oliviaInf = influencers.find((inf) => /olivia/i.test(inf.name || ''));
    const scopedInf = influencers.find((inf) => /scoped/i.test(inf.name || ''));

    assert(ryanInf, 'Ryan Fernando returned by /api/merch/admin/influencers');
    assert.strictEqual(ryanInf.isRyanPartner, true);
    assert(Array.isArray(ryanInf.pricingRules) && ryanInf.pricingRules.length === 3, 'Ryan influencer includes 3 pricingRules');
    const ryanCoupon = (ryanInf.couponDetails || []).find((c) => c.code === 'RYANH2');
    assert(ryanCoupon && Array.isArray(ryanCoupon.pricingRules) && ryanCoupon.pricingRules.length === 3, 'RYANH2 couponDetail includes Bottle, Mist, Bundle pricingRules');
    const bottleRule = ryanCoupon.pricingRules.find((r) => r.key === 'bottle');
    const mistRule = ryanCoupon.pricingRules.find((r) => r.key === 'mist');
    const bundleRule = ryanCoupon.pricingRules.find((r) => r.key === 'bundle');
    assert.strictEqual(bottleRule.discountValue, 5);
    assert.strictEqual(bottleRule.commissionPerOrderPaise, 230000);
    assert.strictEqual(mistRule.discountValue, 5);
    assert.strictEqual(mistRule.commissionPerOrderPaise, 100000);
    assert.strictEqual(bundleRule.discountValue, 15);
    assert.strictEqual(bundleRule.commissionPerOrderPaise, 330000);
    ok('API /api/merch/admin/influencers includes Ryan Bottle (5% / ₹2,300), Mist (5% / ₹1,000), and Bundle (15% / ₹3,300) rules');

    // Frontend admin.js VM verification
    const adminSrc = fs.readFileSync(path.join(__dirname, '../merch/admin/admin.js'), 'utf8');
    const fnNames = [
      'escapeHtml',
      'dateLabel',
      'getInfluencerCouponRecords',
      'isRyanDisplayPartner',
      'formatDisplayScopeLabel',
      'getCouponPricingRules',
      'getShortPricingRuleName',
      'formatRuleDiscountText',
      'formatRuleCommissionText',
      'couponDiscountLabel',
      'couponCommissionLabel',
      'formatCouponAppliesToLabel',
      'renderPricingBreakdownRows',
      'renderAssignedCouponDetails',
    ];
    const fnCode = fnNames.map((name) => extractFunctionSource(adminSrc, name)).join('\n\n');
    const sandbox = {
      Array,
      Map,
      Set,
      Number,
      String,
      Boolean,
      Math,
      JSON,
      document: {
        createElement() {
          let val = '';
          return {
            set textContent(v) {
              val = String(v ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
            },
            get innerHTML() {
              return val;
            },
          };
        },
      },
      state: {
        coupons: listedCoupons,
        categories: [
          { slug: 'bottles', name: 'Hydrogen Water Bottles' },
          { slug: 'sprays', name: 'Hydrogen Mists / Sprays' },
        ],
        products: [],
      },
    };
    vm.runInNewContext(fnCode, sandbox);

    const ryanHtml = sandbox.renderAssignedCouponDetails(ryanInf);
    assert(ryanHtml.includes('RYANH2'), 'Profile displays RYANH2 coupon code');
    assert(ryanHtml.includes('Bottle (H2 Water Bottle)'), 'Profile displays Bottle product tier');
    assert(ryanHtml.includes('Mist (H2 Hydrogen Mist Spray)'), 'Profile displays Mist product tier');
    assert(ryanHtml.includes('Bottle + Mist Bundle'), 'Profile displays Bottle + Mist Bundle tier');
    assert(ryanHtml.includes('5% off'), 'Profile displays 5% discount for Bottle and Mist');
    assert(ryanHtml.includes('15% off'), 'Profile displays 15% discount for Bundle');
    assert(ryanHtml.includes('₹2,300'), 'Profile displays ₹2,300 Bottle commission');
    assert(ryanHtml.includes('₹1,000'), 'Profile displays ₹1,000 Mist commission');
    assert(ryanHtml.includes('₹3,300'), 'Profile displays ₹3,300 Bundle commission');

    const ryanDiscountSummary = sandbox.couponDiscountLabel(ryanCoupon, ryanInf);
    assert(ryanDiscountSummary.includes('Bottle 5% off') && ryanDiscountSummary.includes('Mist 5% off') && ryanDiscountSummary.includes('Bundle 15% off'));
    const ryanCommissionSummary = sandbox.couponCommissionLabel(ryanCoupon, ryanInf);
    assert(ryanCommissionSummary.includes('Bottle ₹2,300') && ryanCommissionSummary.includes('Mist ₹1,000') && ryanCommissionSummary.includes('Bundle ₹3,300'));
    ok('Frontend renders Bottle, Mist, and Bundle discounts and commissions together on Ryan Profile even with Mist-only generic coupon DB columns');

    // Non-Ryan coupon remains strictly standard single-rule display
    const oliviaHtml = sandbox.renderAssignedCouponDetails(oliviaInf);
    assert(oliviaHtml.includes('OLIVIA10') && oliviaHtml.includes('10% off') && oliviaHtml.includes('₹500'));
    assert(!oliviaHtml.includes('Bottle (H2 Water Bottle)'), 'Non-Ryan coupon does not show Ryan tiers');
    ok('Standard non-Ryan influencer coupon renders unchanged (10% off / ₹500)');

    // Scoped custom coupon renders its own scopeRules
    const scopedHtml = sandbox.renderAssignedCouponDetails(scopedInf);
    assert(scopedHtml.includes('SCOPEDH2') && scopedHtml.includes('8% off') && scopedHtml.includes('₹1,800') && scopedHtml.includes('₹800'));
    ok('Scoped coupon displays per-scope discount & commission rules accurately');

    console.log(`\nALL ${passed} RYAN INFLUENCER DISPLAY ASSERTIONS PASSED SUCCESSFULLY.`);
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
    }
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  }
}

run().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
