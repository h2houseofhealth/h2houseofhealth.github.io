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

function httpRequest(port, reqPath, { method = 'GET', token = '', body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : JSON.stringify(body);
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload != null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null;
        try { data = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, text, data });
      });
    });
    req.on('error', reject);
    if (payload != null) req.write(payload);
    req.end();
  });
}

async function run() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'h2-combo-ryan-'));
  const dataDir = path.join(tempRoot, 'data');
  const uploadsDir = path.join(tempRoot, 'uploads');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  const testPort = 3296;
  let serverProc = null;
  let serverLogs = '';

  try {
    let listeningPort = testPort;
    serverProc = spawn('node', ['booking/server.js'], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, PORT: String(testPort), DATA_DIR: dataDir, UPLOADS_DIR: uploadsDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    serverProc.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      serverLogs += text;
      const m = text.match(/Server listening on http:\/\/[^:]+:(\d+)/);
      if (m) listeningPort = Number(m[1]);
    });
    serverProc.stderr.on('data', (chunk) => { serverLogs += chunk.toString('utf8'); });

    let booted = false;
    for (let i = 0; i < 80; i += 1) {
      try {
        const res = await httpRequest(listeningPort, '/health');
        if (res.status === 200) { booted = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    assert(booted, `Server failed to boot. Logs:\n${serverLogs}`);
    ok(`Booted booking/server.js cleanly on port ${listeningPort}`);

    const db = new Database(path.join(dataDir, 'booking.db'), { readonly: true });
    const adminRow = db.prepare("SELECT id, email, role FROM users WHERE LOWER(role) = 'admin' LIMIT 1").get();
    db.close();
    assert(adminRow, 'Seeded admin user exists');

    const adminToken = jwt.sign(
      { sub: adminRow.id, id: adminRow.id, email: adminRow.email, role: 'admin' },
      readJwtSecret(),
      { expiresIn: '10m' }
    );

    // 1. Inspect catalog and create/update H2 Bottle & Mist Combo to ₹32,990 via Admin API
    const initialCatalogRes = await httpRequest(listeningPort, '/api/merch/products');
    assert.strictEqual(initialCatalogRes.status, 200);
    const mistProduct = initialCatalogRes.data.find((p) => !p.isCombo && /mist|spray/i.test(p.name));
    const bottleProduct = initialCatalogRes.data.find((p) => !p.isCombo && /bottle/i.test(p.name));
    assert(bottleProduct && mistProduct, 'Standalone Bottle and Mist exist in catalog');

    let seededCombo = initialCatalogRes.data.find((p) => Boolean(p.isCombo));
    if (!seededCombo) {
      const createComboRes = await httpRequest(listeningPort, '/api/merch/admin/combos', {
        method: 'POST',
        token: adminToken,
        body: {
          name: 'H2 Bottle & Mist Combo',
          price: 24990,
          status: 'published',
          componentVariantIds: [bottleProduct.variants[0].id, mistProduct.variants[0].id],
        },
      });
      assert.strictEqual(createComboRes.status, 201);
      seededCombo = createComboRes.data;
    }
    assert(seededCombo, 'Combo exists in catalog');
    assert.strictEqual(Number(seededCombo.price), 2499000, 'Initial combo is ₹24,990 (2499000 paise)');

    // Update combo price to ₹32,990 (backend expects rupees and stores paise = 3299000)
    const patchRes = await httpRequest(listeningPort, `/api/merch/admin/combos/${seededCombo.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { price: 32990 },
    });
    assert.strictEqual(patchRes.status, 200);
    assert.strictEqual(Number(patchRes.data.price), 3299000, 'Backend stores ₹32,990 as 3299000 paise');
    ok('PATCH /api/merch/admin/combos/:id stores ₹32,990 cleanly as 3299000 paise');

    // 2. Verify GET /api/merch/admin/combos/:id + merch/admin/admin.js edit-combo paise->rupee conversion
    const freshComboRes = await httpRequest(listeningPort, `/api/merch/admin/combos/${seededCombo.id}`, { token: adminToken });
    assert.strictEqual(freshComboRes.status, 200);
    const adminSrc = fs.readFileSync(path.join(__dirname, '../merch/admin/admin.js'), 'utf8');
    const editComboMatch = adminSrc.match(/case 'edit-combo': \{[\s\S]*?return;\s*\}/);
    assert(editComboMatch, 'Could not locate edit-combo handler in merch/admin/admin.js');

    let capturedModalEntity = null;
    const editComboFn = new Function(
      'product', 'target', 'id', 'apiRequest', 'renderComboFormModal', 'console',
      `return (async () => { switch ('edit-combo') { ${editComboMatch[0]} } })();`
    );
    await editComboFn(
      { id: seededCombo.variants[0].id, productId: seededCombo.id, price: 32990 },
      { dataset: {} },
      seededCombo.id,
      async () => freshComboRes.data,
      (_components, entity) => { capturedModalEntity = entity; },
      console
    );

    assert(capturedModalEntity, 'renderComboFormModal called with normalized comboRecord');
    assert.strictEqual(Number(capturedModalEntity.price), 32990, 'Edit Combo modal receives ₹32,990 in rupees (not 3299000 paise)');
    assert.strictEqual(Number(capturedModalEntity.basePrice), 32990);
    assert.strictEqual(Number(capturedModalEntity.variants[0].price), 32990);

    // Re-save using the modal pre-filled value (32990) -> must stay 3299000 paise, never 329900000
    const secondPatchRes = await httpRequest(listeningPort, `/api/merch/admin/combos/${seededCombo.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { price: Number(capturedModalEntity.price) },
    });
    assert.strictEqual(secondPatchRes.status, 200);
    assert.strictEqual(Number(secondPatchRes.data.price), 3299000, 'Repeated edit-combo save keeps 3299000 paise without 100x multiplication');
    ok('Admin edit-combo converts paise -> rupees cleanly (32990) and prevents repeated 100x price inflation');

    // 3. Also create another newer combo containing 'mist' in its name so combos precede bottle & mist in /api/merch/products
    const extraComboRes = await httpRequest(listeningPort, '/api/merch/admin/combos', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Combo Bottle + Mist Extra',
        price: 35500,
        status: 'published',
        componentVariantIds: [bottleProduct.variants[0].id, mistProduct.variants[0].id],
      },
    });
    assert.strictEqual(extraComboRes.status, 201);

    const catalogRes = await httpRequest(listeningPort, '/api/merch/products');
    assert.strictEqual(catalogRes.status, 200);
    const catalog = catalogRes.data;
    // Confirm combo sits ahead of standalone Bottle/Mist in API array (the exact trigger condition)
    assert(Boolean(catalog[0].isCombo), 'Combo appears at top of /api/merch/products (newest first)');

    // 4. Verify ryan/main.js syncPricesFromServer() and buildMerchCheckoutItems() ignore combos!
    const ryanSrc = fs.readFileSync(path.join(__dirname, '../ryan/main.js'), 'utf8');
    new vm.Script(ryanSrc);

    const priceLabels = {
      bottle: { textContent: '₹22,990' },
      mist: { textContent: '₹11,990' },
    };
    const addBtns = {
      bottleAddToCartBtn: { dataset: {} },
      mistAddToCartBtn: { dataset: {} },
    };
    const ryanSandbox = {
      Math,
      Number,
      String,
      Boolean,
      Array,
      Map,
      Object,
      console,
      fetch: async () => ({ ok: true, json: async () => catalog }),
      document: {
        querySelector(sel) {
          if (sel === '[data-product="bottle"] .product-price') return priceLabels.bottle;
          if (sel === '[data-product="mist"] .product-price') return priceLabels.mist;
          return null;
        },
        getElementById(id) {
          return addBtns[id] || null;
        },
      },
      H2_CATALOGUE: [
        { id: 'bottle', productId: 'bottle', price: 1 },
        { id: 'mist', productId: 'mist', price: 1 },
      ],
      BEST_OFFERS_ITEMS: [
        { id: 'bottle-silver-offer', productId: 'bottle', price: 1 },
        { id: 'mist-white-offer', productId: 'mist', price: 1 },
      ],
      FEATURE_DATA: { bottle: { price: '' }, mist: { price: '' } },
      BUNDLE_OFFER: { originalPrice: 0, price: 0, savingsAmount: 0 },
      RYAN_BUNDLE_DISCOUNT_RATE: 0.15,
      roundRs: (n) => Math.round(Number(n) || 0),
      getRyanPairPrice() { return ryanSandbox.H2_CATALOGUE[0].price + ryanSandbox.H2_CATALOGUE[1].price; },
      currentCart: [],
      isPreMadeBundle: (item) => item.id === 'bundle-bottle-mist',
      isStandaloneBottle: (item) => item.productId === 'bottle',
      isStandaloneMist: (item) => item.productId === 'mist',
      saveCart: () => {},
    };

    const fnStart = ryanSrc.indexOf('function findStandaloneRyanCatalogProduct(');
    const fnEnd = ryanSrc.indexOf('\ndocument.addEventListener(\'DOMContentLoaded\'', fnStart);
    assert(fnStart >= 0 && fnEnd > fnStart, 'Found findStandaloneRyanCatalogProduct + syncPricesFromServer in ryan/main.js');
    const buildStart = ryanSrc.indexOf('async function buildMerchCheckoutItems(');
    const buildEnd = ryanSrc.indexOf('\n/**\n * Launch Razorpay Standard Checkout', buildStart);
    assert(buildStart >= 0 && buildEnd > buildStart, 'Found buildMerchCheckoutItems in ryan/main.js');

    vm.runInNewContext(
      `${ryanSrc.slice(fnStart, fnEnd)}\n\n${ryanSrc.slice(buildStart, buildEnd)}`,
      ryanSandbox
    );

    await ryanSandbox.syncPricesFromServer();
    const expectedBottleRupees = Math.min(...bottleProduct.variants.map((v) => Number(v.price))) / 100;
    const expectedMistRupees = Math.min(...mistProduct.variants.map((v) => Number(v.price))) / 100;
    assert.strictEqual(ryanSandbox.H2_CATALOGUE[0].price, expectedBottleRupees, `Ryan bottle price stays ₹${expectedBottleRupees} (not combo ₹32,990 / ₹35,500)`);
    assert.strictEqual(ryanSandbox.H2_CATALOGUE[1].price, expectedMistRupees, `Ryan mist price stays ₹${expectedMistRupees} (not combo ₹32,990 / ₹35,500)`);
    assert.strictEqual(ryanSandbox.BEST_OFFERS_ITEMS[0].price, expectedBottleRupees);
    assert.strictEqual(ryanSandbox.BEST_OFFERS_ITEMS[1].price, expectedMistRupees);
    assert.strictEqual(ryanSandbox.BUNDLE_OFFER.originalPrice, expectedBottleRupees + expectedMistRupees);
    assert.strictEqual(ryanSandbox.BUNDLE_OFFER.price, Math.round((expectedBottleRupees + expectedMistRupees) * 0.85));

    const checkoutItems = await ryanSandbox.buildMerchCheckoutItems([
      { productId: 'bottle', variant: 'Silver', quantity: 1 },
      { productId: 'mist', variant: 'White', quantity: 1 },
    ]);
    assert.strictEqual(checkoutItems.length, 2);
    assert(bottleProduct.variants.some((v) => Number(v.id) === Number(checkoutItems[0].variantId)), 'Checkout resolves standalone bottle variant ID');
    assert(mistProduct.variants.some((v) => Number(v.id) === Number(checkoutItems[1].variantId)), 'Checkout resolves standalone mist variant ID');
    ok('Ryan landing page ignores combos and keeps standalone Bottle & Mist prices and checkout variant IDs isolated');

    console.log(`\nALL ${passed} COMBO PAISE & RYAN PRICE ISOLATION ASSERTIONS PASSED SUCCESSFULLY.`);
  } finally {
    if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
