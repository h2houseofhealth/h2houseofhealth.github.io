/**
 * House Merch API Routes
 * Mounts on the existing Express server for merchandise e-commerce.
 * Uses the same Razorpay keys, JWT, and SQLite DB as the booking portal.
 */
'use strict';

const crypto = require('crypto');
const nodemailer = require('nodemailer');
const express = require('express');
const FormData = require('form-data');
const ShiprocketService = require('./shiprocket');
const bcrypt = require('bcryptjs');
const { convertInrPaiseToCurrency, normalizeCurrency, refreshLiveFxRatesIfStale } = require('./currency');
const {
  H2_BRAND_INFO,
  getH2BrandAssets,
  renderBrandHtmlToPdfBuffer,
} = require('./utils/h2-brand-pdf');
const router = express.Router();

const FIXED_ADMIN_EMAIL = 'h2houseofhealth@gmail.com';
const ADMIN_DISCOUNT_GATE_PASSWORD = String(process.env.ADMIN_DISCOUNT_GATE_PASSWORD || '').trim();
const RYAN_BUNDLE_EXTRA_DISCOUNT_PAISE = 174800;
const RYAN_INDIVIDUAL_DISCOUNT_PCT = 5;
const RYAN_BOTTLE_DISCOUNT_PAISE = 114900;
const RYAN_MIST_DISCOUNT_PAISE = 59900;
const RYAN_BOTTLE_COMMISSION_PAISE = 230000;
const RYAN_MIST_COMMISSION_PAISE = 100000;

const MERCH_HYPE_LABELS = [
  'Most Selling Product',
  'Limited Stock — Hurry Up',
  'Customer Favorite',
  'Best Rated',
  'Trending Now',
  'Most Loved',
  'Popular Choice',
  'Custom Label',
];

let puppeteer;
try {
  puppeteer = require('puppeteer');
} catch {
  puppeteer = null;
}

module.exports = function mountMerchApi(app, { db, razorpay, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, JWT_SECRET, jwt, sendMerchEmail = null, couponHelpers = {}, merchImageUpload = null }) {
  const {
    normalizeCouponCode,
    getCouponByCode,
    validateCouponForUser,
    recordCouponRedemption,
  } = couponHelpers;
  const PRIVATE_TRACKING_PROOF_COOKIE = 'h2_private_coupon_proof';

  const shiprocket = new ShiprocketService();

  // ─── Merch Database Schema (run once) ───
  db.exec(`
    CREATE TABLE IF NOT EXISTS merch_influencers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      handle TEXT,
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

    CREATE TABLE IF NOT EXISTS merch_products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT,
      specifications_json TEXT,
      category TEXT NOT NULL,
      base_price INTEGER NOT NULL,
      image_url TEXT,
      images_json TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      gst_rate INTEGER NOT NULL DEFAULT 18,
      weight_grams INTEGER NOT NULL DEFAULT 0,
      combo_purchase INTEGER NOT NULL DEFAULT 0,
      is_combo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_store_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      settings_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_admin_security_questions (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      question TEXT NOT NULL DEFAULT 'First name of H2 House of Health..??',
      answer TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_inventory_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      variant_id INTEGER NOT NULL UNIQUE REFERENCES merch_variants(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES merch_products(id) ON DELETE CASCADE,
      last_alert_type TEXT NOT NULL,
      threshold INTEGER NOT NULL,
      stock_at_alert INTEGER NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_order_stock_shortages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES merch_orders(id) ON DELETE CASCADE,
      order_item_id INTEGER,
      variant_id INTEGER,
      sku TEXT,
      product_name TEXT,
      variant_label TEXT,
      ordered_quantity INTEGER NOT NULL DEFAULT 1,
      available_stock INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      review_status TEXT NOT NULL DEFAULT 'awaiting_review',
      revised_delivery_estimate TEXT,
      internal_delay_note TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      customer_communication_status TEXT NOT NULL DEFAULT 'pending',
      compensation_coupon_id INTEGER REFERENCES coupons(id),
      compensation_coupon_code TEXT,
      compensation_coupon_benefit TEXT,
      communication_authorized_by TEXT,
      resend_reason TEXT,
      is_resolved INTEGER NOT NULL DEFAULT 0,
      resolved_at TEXT,
      resolved_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_order_stock_shortage_active
      ON merch_order_stock_shortages(order_id, COALESCE(variant_id, order_item_id, 0)) WHERE is_resolved = 0;
  `);

  if (!hasColumn('merch_order_stock_shortages', 'review_status')) {
    db.exec("ALTER TABLE merch_order_stock_shortages ADD COLUMN review_status TEXT NOT NULL DEFAULT 'awaiting_review'");
  }
  if (!hasColumn('merch_order_stock_shortages', 'revised_delivery_estimate')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN revised_delivery_estimate TEXT');
  }
  if (!hasColumn('merch_order_stock_shortages', 'internal_delay_note')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN internal_delay_note TEXT');
  }
  if (!hasColumn('merch_order_stock_shortages', 'reviewed_by')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN reviewed_by TEXT');
  }
  if (!hasColumn('merch_order_stock_shortages', 'reviewed_at')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN reviewed_at TEXT');
  }
  if (!hasColumn('merch_order_stock_shortages', 'customer_communication_status')) {
    db.exec("ALTER TABLE merch_order_stock_shortages ADD COLUMN customer_communication_status TEXT NOT NULL DEFAULT 'pending'");
  }
  if (!hasColumn('merch_order_stock_shortages', 'customer_communicated_at')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN customer_communicated_at TEXT');
  }
  if (!hasColumn('merch_order_stock_shortages', 'customer_communication_sent_to')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN customer_communication_sent_to TEXT');
  }
  if (!hasColumn('merch_order_stock_shortages', 'customer_communication_error')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN customer_communication_error TEXT');
  }
  if (!hasColumn('merch_order_stock_shortages', 'customer_communication_attempts')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN customer_communication_attempts INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('merch_order_stock_shortages', 'compensation_coupon_id')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN compensation_coupon_id INTEGER REFERENCES coupons(id)');
  }
  if (!hasColumn('merch_order_stock_shortages', 'compensation_coupon_code')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN compensation_coupon_code TEXT');
  }
  if (!hasColumn('merch_order_stock_shortages', 'compensation_coupon_benefit')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN compensation_coupon_benefit TEXT');
  }
  if (!hasColumn('merch_order_stock_shortages', 'communication_authorized_by')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN communication_authorized_by TEXT');
  }
  if (!hasColumn('merch_order_stock_shortages', 'resend_reason')) {
    db.exec('ALTER TABLE merch_order_stock_shortages ADD COLUMN resend_reason TEXT');
  }

  // Product specifications are optional so existing databases continue to work.
  if (!hasColumn('merch_products', 'specifications_json')) {
    db.exec('ALTER TABLE merch_products ADD COLUMN specifications_json TEXT');
  }
  if (!hasColumn('merch_products', 'images_json')) {
    db.exec('ALTER TABLE merch_products ADD COLUMN images_json TEXT');
  }
  if (!hasColumn('merch_products', 'combo_purchase')) {
    db.exec('ALTER TABLE merch_products ADD COLUMN combo_purchase INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('merch_products', 'is_combo')) {
    db.exec('ALTER TABLE merch_products ADD COLUMN is_combo INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('merch_products', 'deleted_at')) {
    db.exec('ALTER TABLE merch_products ADD COLUMN deleted_at TEXT');
  }
  if (!hasColumn('merch_products', 'deleted_by')) {
    db.exec('ALTER TABLE merch_products ADD COLUMN deleted_by TEXT');
  }
  if (!hasColumn('merch_products', 'deletion_reason')) {
    db.exec('ALTER TABLE merch_products ADD COLUMN deletion_reason TEXT');
  }
  if (!hasColumn('merch_products', 'deleted_previous_is_active')) {
    db.exec('ALTER TABLE merch_products ADD COLUMN deleted_previous_is_active INTEGER NOT NULL DEFAULT 1');
  }
  if (!hasColumn('merch_products', 'length_cm')) {
    db.exec('ALTER TABLE merch_products ADD COLUMN length_cm REAL');
  }
  if (!hasColumn('merch_products', 'breadth_cm')) {
    db.exec('ALTER TABLE merch_products ADD COLUMN breadth_cm REAL');
  }
  if (!hasColumn('merch_products', 'height_cm')) {
    db.exec('ALTER TABLE merch_products ADD COLUMN height_cm REAL');
  }

  // Backfill package dimensions for default catalog items
  try {
    db.prepare("UPDATE merch_products SET length_cm = 24, breadth_cm = 7, height_cm = 7 WHERE (length_cm IS NULL OR length_cm = 0) AND (lower(slug) LIKE '%bottle%' OR lower(name) LIKE '%bottle%')").run();
    db.prepare("UPDATE merch_products SET length_cm = 10.3, breadth_cm = 4, height_cm = 4 WHERE (length_cm IS NULL OR length_cm = 0) AND (lower(slug) LIKE '%mist%' OR lower(slug) LIKE '%spray%' OR lower(name) LIKE '%spray%')").run();
    db.prepare("UPDATE merch_products SET length_cm = 30, breadth_cm = 25, height_cm = 5 WHERE (length_cm IS NULL OR length_cm = 0) AND (lower(slug) LIKE '%hoodie%' OR lower(name) LIKE '%hoodie%')").run();
  } catch (err) {
    console.warn('[Merch DB] Dimension backfill note:', err.message);
  }

  // combo_purchase was the old flag-only implementation. Real combo cards
  // are represented by is_combo products and their component rows below.
  db.prepare('UPDATE merch_products SET combo_purchase = 0 WHERE is_combo = 0').run();

  // Backfill the supplied specification sheets for products created by older releases.
  const specificationBackfill = [
    ['bottle', { 'Product Name': 'Hydrogen-Rich Water Bottle', Capacity: '460ml', 'Electrolytic Material': 'Platinum-Titanium', 'Membrane Electrode': 'PEM + SPE', 'Main Material': 'Glass', 'Shell Material': 'Stainless Steel', 'Battery Type': '700mAh Lithium Polymer', 'Working Time': '5 minutes per cycle (3,000+ ppb)', Size: 'Ø7cm × 24cm', 'Colours Available': 'Blue / Black / Silver / Gold' }],
    ['mist', { 'Product Name': 'Hydrogen Mist Sprayer', 'Atomisation Amount': '0.8–1.2 ml/min', 'Hydrogen Concentration': '1000 ppb', 'Water Tank Capacity': '13ml', 'Main Material': 'PC (Polycarbonate)', 'Negative Potential': '< −300mV', 'Battery Capacity': '500mAh', 'Power Supply': 'DC 5V / Micro USB' }],
    ['hoodie', { 'Product type': 'Premium pullover hoodie', Fabric: '450 GSM organic cotton blend', Fit: 'Structured relaxed fit', Care: 'Machine wash cold; air dry' }],
  ];
  for (const [match, specifications] of specificationBackfill) {
    db.prepare(`UPDATE merch_products SET specifications_json = ? WHERE specifications_json IS NULL AND (lower(slug) LIKE ? OR lower(name) LIKE ?)`)
      .run(JSON.stringify(specifications), `%${match}%`, `%${match}%`);
  }

  // Restore product photography for records created by the earlier service-image fallback.
  db.prepare("UPDATE merch_products SET image_url = ? WHERE image_url = '/booking/assets/service-hydrogen-session.jpg'")
    .run('/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg');
  db.prepare("UPDATE merch_products SET image_url = ? WHERE image_url = '/booking/assets/service-iv-shots.jpg'")
    .run('/cdn/shop/files/WhatsApp_Image_2026-02-06_at_16.09.33874b.jpg?v=1770378138');

  // Replace the generic placeholder used by older catalog rows with the
  // product photography stored in the CDN files directory.
  db.prepare("UPDATE merch_products SET image_url = ? WHERE lower(category) = 'hoodies' AND (image_url IS NULL OR image_url LIKE '%merch%signup%image%')")
    .run('/cdn/shop/files/hero/h2-hoodie-transparent-source.png');
  db.prepare("UPDATE merch_products SET image_url = ? WHERE lower(category) = 'bottles' AND (image_url IS NULL OR image_url LIKE '%merch%signup%image%' OR image_url LIKE '%WhatsApp_Image%')")
    .run('/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg');
  db.prepare("UPDATE merch_products SET image_url = ? WHERE lower(category) = 'sprays' AND (image_url IS NULL OR image_url LIKE '%merch%signup%image%')")
    .run('/cdn/shop/files/hero/h2-mist-transparent-source.png');

  // Use the existing transparent product artwork for the legacy catalog images.
  // These updates are conditional so later Admin image changes remain intact.
  db.prepare("UPDATE merch_products SET image_url = ? WHERE lower(category) = 'hoodies' AND image_url LIKE '/cdn/shop/files/WhatsAppImage2026-02-06at16.09.32_12254.jpg%'")
    .run('/cdn/shop/files/hero/h2-hoodie-transparent-source.png');
  db.prepare("UPDATE merch_products SET image_url = ? WHERE lower(category) = 'sprays' AND image_url LIKE '/cdn/shop/files/WhatsApp_Image_2026-02-06_at_16.09.33874b.jpg%'")
    .run('/cdn/shop/files/hero/h2-mist-transparent-source.png');

  db.exec(`
    CREATE TABLE IF NOT EXISTS merch_variants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES merch_products(id),
      sku TEXT NOT NULL UNIQUE,
      size TEXT,
      color TEXT,
      price INTEGER NOT NULL,
      stock INTEGER NOT NULL DEFAULT 0,
      image_url TEXT,
      images_json TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_offers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      short_description TEXT NOT NULL DEFAULT '',
      full_description TEXT NOT NULL DEFAULT '',
      terms TEXT NOT NULL DEFAULT '',
      product_id INTEGER REFERENCES merch_products(id) ON DELETE SET NULL,
      variant_id INTEGER REFERENCES merch_variants(id) ON DELETE SET NULL,
      discount_type TEXT NOT NULL DEFAULT 'percentage',
      discount_value REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  if (!hasColumn('merch_variants', 'image_url')) {
    db.exec('ALTER TABLE merch_variants ADD COLUMN image_url TEXT');
  }
  if (!hasColumn('merch_variants', 'images_json')) {
    db.exec('ALTER TABLE merch_variants ADD COLUMN images_json TEXT');
  }
  if (!hasColumn('merch_variants', 'deleted_at')) {
    db.exec('ALTER TABLE merch_variants ADD COLUMN deleted_at TEXT');
  }
  if (!hasColumn('merch_variants', 'deleted_by')) {
    db.exec('ALTER TABLE merch_variants ADD COLUMN deleted_by TEXT');
  }
  if (!hasColumn('merch_variants', 'deletion_reason')) {
    db.exec('ALTER TABLE merch_variants ADD COLUMN deletion_reason TEXT');
  }
  if (!hasColumn('merch_variants', 'deleted_previous_is_active')) {
    db.exec('ALTER TABLE merch_variants ADD COLUMN deleted_previous_is_active INTEGER NOT NULL DEFAULT 1');
  }
  db.prepare("UPDATE merch_variants SET image_url = ? WHERE sku = 'HM-SPR-013-WHT' AND (image_url IS NULL OR image_url LIKE '/cdn/shop/files/WhatsApp_Image_2026-02-06_at_16.09.33874b.jpg%')")
    .run('/cdn/shop/files/hero/h2-mist-transparent-source.png');
  db.prepare("UPDATE merch_variants SET image_url = ? WHERE (sku = 'HM-BTL-460-SLV' OR (color = 'Silver' AND sku LIKE 'HM-BTL-%')) AND (image_url IS NULL OR image_url LIKE '%WhatsApp_Image%')")
    .run('/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg');

  // Consolidate the legacy two-product hoodie catalog into one product while
  // preserving every variant ID and any offer/order references. Order item
  // snapshots are intentionally left untouched for historical accuracy.
  const hoodieMergeKey = 'hoodie-single-product-v1';
  db.exec(`
    CREATE TABLE IF NOT EXISTS merch_catalog_migrations (
      migration_key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  if (!db.prepare('SELECT migration_key FROM merch_catalog_migrations WHERE migration_key = ?').get(hoodieMergeKey)) {
    const mergeHoodies = db.transaction(() => {
      const rows = db.prepare(`
        SELECT id, slug, is_active AS isActive, deleted_at AS deletedAt
        FROM merch_products
        WHERE slug IN ('zenith-hoodie-black', 'zenith-hoodie-sand')
        ORDER BY CASE slug WHEN 'zenith-hoodie-black' THEN 0 ELSE 1 END, id ASC
      `).all();
      const canonical = rows.find((row) => !row.deletedAt) || rows[0];
      if (canonical) {
        const duplicateIds = rows.filter((row) => Number(row.id) !== Number(canonical.id)).map((row) => Number(row.id));
        db.prepare(`
          UPDATE merch_products
          SET name = 'Hoodie', slug = 'hoodie',
              description = 'Premium pullover hoodie with Sand and Black colour variants.',
              is_active = 1, deleted_at = NULL, deleted_by = NULL,
              deletion_reason = NULL, updated_at = datetime('now')
          WHERE id = ?
        `).run(Number(canonical.id));
        for (const duplicateId of duplicateIds) {
          db.prepare('UPDATE merch_variants SET product_id = ? WHERE product_id = ?').run(Number(canonical.id), duplicateId);
          db.prepare('UPDATE merch_offers SET product_id = ? WHERE product_id = ?').run(Number(canonical.id), duplicateId);
          db.prepare(`
            UPDATE merch_products
            SET name = 'Hoodie (legacy record)', is_active = 0,
                deleted_at = COALESCE(deleted_at, datetime('now')),
                deletion_reason = 'Merged into the canonical Hoodie product',
                updated_at = datetime('now')
            WHERE id = ?
          `).run(duplicateId);
        }
      }
      db.prepare('INSERT INTO merch_catalog_migrations (migration_key) VALUES (?)').run(hoodieMergeKey);
    });
    mergeHoodies();
  }

  // Seed the default H2 Bottle & Mist combo if no combo currently exists.
  const defaultComboSeedKey = 'seed-default-bottle-mist-combo-v2';
  if (!db.prepare('SELECT migration_key FROM merch_catalog_migrations WHERE migration_key = ?').get(defaultComboSeedKey)) {
    try {
      const existingCombo = db.prepare('SELECT id FROM merch_products WHERE is_combo = 1 AND deleted_at IS NULL LIMIT 1').get();
      if (!existingCombo) {
        const bottleProduct = db.prepare("SELECT id, name FROM merch_products WHERE (lower(slug) = 'h2-water-bottle' OR lower(category) = 'bottles') AND deleted_at IS NULL LIMIT 1").get();
        const mistProduct = db.prepare("SELECT id, name FROM merch_products WHERE (lower(slug) = 'h2-mist-spray' OR lower(category) = 'sprays') AND deleted_at IS NULL LIMIT 1").get();
        if (bottleProduct && mistProduct) {
          const bottleVariant = db.prepare('SELECT id, sku FROM merch_variants WHERE product_id = ? AND is_active = 1 AND deleted_at IS NULL ORDER BY stock DESC, id ASC LIMIT 1').get(bottleProduct.id);
          const mistVariant = db.prepare('SELECT id, sku FROM merch_variants WHERE product_id = ? AND is_active = 1 AND deleted_at IS NULL ORDER BY stock DESC, id ASC LIMIT 1').get(mistProduct.id);
          if (bottleVariant && mistVariant) {
            const comboName = 'H2 Bottle & Mist Combo';
            const comboSlug = 'h2-bottle-mist-combo';
            const comboDesc = 'Exclusive H2 wellness combo featuring the H2 Molecular Hydrogen Water Bottle and H2 Hydrogen Mist Spray.';
            const comboPricePaise = 3299000;
            const comboImage = '/cdn/shop/files/hero/h2-bottle-mist-combo-transparent.png';
            const comboStock = 20;
            const comboSku = 'COMBO-BTL-MST-460';

            db.transaction(() => {
              const productResult = db.prepare(`
                INSERT INTO merch_products (name, slug, description, specifications_json, category, base_price, image_url, images_json, is_active, gst_rate, weight_grams, combo_purchase, is_combo)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 18, 500, 0, 1)
              `).run(
                comboName,
                comboSlug,
                comboDesc,
                JSON.stringify({ 'Combo items': `${bottleProduct.name}, ${mistProduct.name}` }),
                'combos',
                comboPricePaise,
                comboImage,
                JSON.stringify([comboImage])
              );
              const comboProductId = Number(productResult.lastInsertRowid);
              db.prepare(`
                INSERT INTO merch_variants (product_id, sku, size, color, price, stock, is_active, image_url, images_json)
                VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
              `).run(
                comboProductId,
                comboSku,
                'Combo Set',
                'Default',
                comboPricePaise,
                comboStock,
                comboImage,
                JSON.stringify([comboImage])
              );
              const insertItem = db.prepare('INSERT INTO merch_combo_items (combo_product_id, component_product_id, component_variant_id, quantity) VALUES (?, ?, ?, 1)');
              insertItem.run(comboProductId, bottleProduct.id, bottleVariant.id);
              insertItem.run(comboProductId, mistProduct.id, mistVariant.id);
            })();
          }
        }
      }
      db.prepare('INSERT OR IGNORE INTO merch_catalog_migrations (migration_key) VALUES (?)').run(defaultComboSeedKey);
    } catch (seedErr) {
      console.warn('[Merch Combo Seed] Notice:', seedErr.message);
    }
  }

  // Update existing default combo to bottle + mist with clean transparent composite artwork
  const updateBottleMistComboKey = 'update-combo-to-bottle-and-mist-v2';
  if (!db.prepare('SELECT migration_key FROM merch_catalog_migrations WHERE migration_key = ?').get(updateBottleMistComboKey)) {
    try {
      const bottleProduct = db.prepare("SELECT id, name FROM merch_products WHERE (lower(slug) = 'h2-water-bottle' OR lower(category) = 'bottles') AND deleted_at IS NULL LIMIT 1").get();
      const mistProduct = db.prepare("SELECT id, name FROM merch_products WHERE (lower(slug) = 'h2-mist-spray' OR lower(category) = 'sprays') AND deleted_at IS NULL LIMIT 1").get();
      const comboImage = '/cdn/shop/files/hero/h2-bottle-mist-combo-transparent.png';

      const existingCombos = db.prepare("SELECT id, name, slug FROM merch_products WHERE is_combo = 1 AND (slug = 'h2-bottle-merch-combo' OR slug = 'h2-bottle-mist-combo') AND deleted_at IS NULL").all();
      for (const combo of existingCombos) {
        db.transaction(() => {
          db.prepare(`
            UPDATE merch_products
            SET name = 'H2 Bottle & Mist Combo',
                description = 'Exclusive H2 wellness combo featuring the H2 Molecular Hydrogen Water Bottle and H2 Hydrogen Mist Spray.',
                image_url = ?,
                images_json = ?,
                updated_at = datetime('now')
            WHERE id = ?
          `).run(comboImage, JSON.stringify([comboImage]), combo.id);

          db.prepare(`
            UPDATE merch_variants
            SET sku = 'COMBO-BTL-MST-460',
                image_url = ?,
                images_json = ?
            WHERE product_id = ?
          `).run(comboImage, JSON.stringify([comboImage]), combo.id);

          if (bottleProduct && mistProduct) {
            const bottleVariant = db.prepare('SELECT id FROM merch_variants WHERE product_id = ? AND is_active = 1 AND deleted_at IS NULL ORDER BY stock DESC, id ASC LIMIT 1').get(bottleProduct.id);
            const mistVariant = db.prepare('SELECT id FROM merch_variants WHERE product_id = ? AND is_active = 1 AND deleted_at IS NULL ORDER BY stock DESC, id ASC LIMIT 1').get(mistProduct.id);
            if (bottleVariant && mistVariant) {
              db.prepare('DELETE FROM merch_combo_items WHERE combo_product_id = ?').run(combo.id);
              const insertItem = db.prepare('INSERT OR IGNORE INTO merch_combo_items (combo_product_id, component_product_id, component_variant_id, quantity) VALUES (?, ?, ?, 1)');
              insertItem.run(combo.id, bottleProduct.id, bottleVariant.id);
              insertItem.run(combo.id, mistProduct.id, mistVariant.id);
            }
          }
        })();
      }
      db.prepare('INSERT OR IGNORE INTO merch_catalog_migrations (migration_key) VALUES (?)').run(updateBottleMistComboKey);
    } catch (updateErr) {
      console.warn('[Merch Combo Update] Notice:', updateErr.message);
    }
  }

  // One-time fix for environments where update-combo-to-bottle-and-mist-v2 picked Black Bottle + Black Mist via ORDER BY stock DESC.
  // Never overwrites any other admin-configured combination, and never re-runs once recorded.
  const fixInitialComboSeedKey = 'fix-initial-combo-seed-silver-white-v1';
  if (!db.prepare('SELECT migration_key FROM merch_catalog_migrations WHERE migration_key = ?').get(fixInitialComboSeedKey)) {
    try {
      const bottleProduct = db.prepare("SELECT id FROM merch_products WHERE (lower(slug) = 'h2-water-bottle' OR lower(category) = 'bottles') AND deleted_at IS NULL LIMIT 1").get();
      const mistProduct = db.prepare("SELECT id FROM merch_products WHERE (lower(slug) = 'h2-mist-spray' OR lower(category) = 'sprays') AND deleted_at IS NULL LIMIT 1").get();
      if (bottleProduct && mistProduct) {
        const silverBottle = db.prepare("SELECT id FROM merch_variants WHERE product_id = ? AND is_active = 1 AND deleted_at IS NULL AND (LOWER(color) = 'silver' OR sku = 'HM-BTL-460-SLV') ORDER BY id ASC LIMIT 1").get(bottleProduct.id);
        const whiteMist = db.prepare("SELECT id FROM merch_variants WHERE product_id = ? AND is_active = 1 AND deleted_at IS NULL AND (LOWER(color) = 'white' OR sku = 'HM-SPR-013-WHT') ORDER BY id ASC LIMIT 1").get(mistProduct.id);
        if (silverBottle && whiteMist) {
          const existingCombos = db.prepare("SELECT id FROM merch_products WHERE is_combo = 1 AND (slug = 'h2-bottle-merch-combo' OR slug = 'h2-bottle-mist-combo') AND deleted_at IS NULL").all();
          for (const combo of existingCombos) {
            const currentItems = db.prepare(`
              SELECT ci.component_product_id, LOWER(COALESCE(v.color, '')) AS color, COALESCE(v.sku, '') AS sku
              FROM merch_combo_items ci
              JOIN merch_variants v ON v.id = ci.component_variant_id
              WHERE ci.combo_product_id = ?
            `).all(combo.id);
            const hasBuggyInitialSeed = currentItems.length === 2
              && (
                currentItems.some((c) => Number(c.component_product_id) === Number(bottleProduct.id) && (c.color === 'black' || c.sku === 'HM-BTL-460-BLK'))
                || currentItems.some((c) => Number(c.component_product_id) === Number(mistProduct.id) && (c.color === 'black' || c.sku === 'HM-SPR-013-BLK'))
              );
            if (hasBuggyInitialSeed) {
              db.transaction(() => {
                db.prepare('DELETE FROM merch_combo_items WHERE combo_product_id = ?').run(combo.id);
                const insertItem = db.prepare('INSERT OR IGNORE INTO merch_combo_items (combo_product_id, component_product_id, component_variant_id, quantity) VALUES (?, ?, ?, 1)');
                insertItem.run(combo.id, bottleProduct.id, silverBottle.id);
                insertItem.run(combo.id, mistProduct.id, whiteMist.id);
              })();
            }
          }
        }
      }
      db.prepare('INSERT OR IGNORE INTO merch_catalog_migrations (migration_key) VALUES (?)').run(fixInitialComboSeedKey);
    } catch (fixErr) {
      console.warn('[Merch Combo Seed Fix] Notice:', fixErr.message);
    }
  }

  // Ensure authoritative color variant images by SKU across all environments
  try {
    db.prepare("UPDATE merch_variants SET sku = 'COMBO-BTL-MST-460' WHERE sku = 'COMBO-BTL-HOD-460'").run();
    db.prepare("UPDATE merch_variants SET image_url = '/cdn/shop/files/products/bottle-gold.png' WHERE sku = 'HM-BTL-460-GLD' OR (color = 'Gold' AND sku LIKE 'HM-BTL-%')").run();
    db.prepare("UPDATE merch_variants SET image_url = '/cdn/shop/files/products/bottle-blue.png' WHERE sku = 'HM-BTL-460-BLU' OR (color = 'Blue' AND sku LIKE 'HM-BTL-%')").run();
    db.prepare("UPDATE merch_variants SET image_url = '/cdn/shop/files/products/bottle-black.png' WHERE sku = 'HM-BTL-460-BLK' OR (color = 'Black' AND sku LIKE 'HM-BTL-%')").run();
    db.prepare("UPDATE merch_variants SET image_url = '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg' WHERE sku = 'HM-BTL-460-SLV' OR (color = 'Silver' AND sku LIKE 'HM-BTL-%')").run();
    db.prepare("UPDATE merch_variants SET image_url = '/cdn/shop/files/products/mist-black.png' WHERE sku = 'HM-SPR-013-BLK' OR (color = 'Black' AND sku LIKE 'HM-SPR-%')").run();
    db.prepare("UPDATE merch_variants SET image_url = '/cdn/shop/files/hero/h2-mist-transparent-source.png' WHERE sku = 'HM-SPR-013-WHT' OR (color = 'White' AND sku LIKE 'HM-SPR-%')").run();
    db.prepare("UPDATE merch_variants SET image_url = '/cdn/shop/files/hero/h2-hoodie-transparent-source.png' WHERE sku LIKE 'HM-HOD-SND-%' OR color = 'Sand'").run();
    db.prepare("UPDATE merch_variants SET image_url = '/cdn/shop/files/hero/h2-bottle-mist-combo-transparent.png' WHERE sku = 'COMBO-BTL-MST-460'").run();
    db.prepare("UPDATE merch_products SET image_url = '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg' WHERE (slug = 'h2-water-bottle' OR lower(category) = 'bottles') AND (image_url IS NULL OR image_url LIKE '%WhatsApp_Image%')").run();
    db.prepare("UPDATE merch_products SET image_url = '/cdn/shop/files/hero/h2-bottle-mist-combo-transparent.png' WHERE is_combo = 1 AND (image_url IS NULL OR image_url LIKE '%WhatsApp_Image%' OR image_url LIKE '%h2-merch-hero%')").run();
  } catch (varImgErr) {
    console.warn('[Merch Variant Image Migration] Notice:', varImgErr.message);
  }

  // One-time migration to set the Bottle & Mist combo selling price to ₹32,990 (₹1,990 off ₹34,980).
  const updateComboPrice32990Key = 'update-combo-price-32990-v1';
  if (!db.prepare('SELECT migration_key FROM merch_catalog_migrations WHERE migration_key = ?').get(updateComboPrice32990Key)) {
    try {
      const existingCombos = db.prepare("SELECT id FROM merch_products WHERE is_combo = 1 AND (slug = 'h2-bottle-merch-combo' OR slug = 'h2-bottle-mist-combo') AND deleted_at IS NULL").all();
      for (const combo of existingCombos) {
        db.transaction(() => {
          db.prepare("UPDATE merch_products SET base_price = 3299000, updated_at = datetime('now') WHERE id = ?").run(combo.id);
          db.prepare('UPDATE merch_variants SET price = 3299000 WHERE product_id = ? AND deleted_at IS NULL').run(combo.id);
        })();
      }
      db.prepare('INSERT OR IGNORE INTO merch_catalog_migrations (migration_key) VALUES (?)').run(updateComboPrice32990Key);
    } catch (priceErr) {
      console.warn('[Merch Combo Price Migration] Notice:', priceErr.message);
    }
  }

  // Restore the bundled product records if they were removed by the previous
  // soft-delete implementation. Existing stock values are preserved.
  const bundledProductRestores = [
    {
      name: 'Hoodie',
      slug: 'hoodie',
      description: 'Premium pullover hoodie with Sand colour variant.',
      category: 'hoodies',
      basePrice: 349900,
      image: '/cdn/shop/files/hero/h2-hoodie-transparent-source.png',
      weight: 650,
      variants: [
        ['HM-HOD-SND-S', 'S', 'Sand', 349900, 0, '/cdn/shop/files/hero/h2-hoodie-transparent-source.png'],
        ['HM-HOD-SND-M', 'M', 'Sand', 349900, 0, '/cdn/shop/files/hero/h2-hoodie-transparent-source.png'],
        ['HM-HOD-SND-L', 'L', 'Sand', 349900, 0, '/cdn/shop/files/hero/h2-hoodie-transparent-source.png'],
        ['HM-HOD-SND-XL', 'XL', 'Sand', 349900, 0, '/cdn/shop/files/hero/h2-hoodie-transparent-source.png'],
        ['HM-HOD-SND-XXL', 'XXL', 'Sand', 349900, 0, '/cdn/shop/files/hero/h2-hoodie-transparent-source.png'],
      ],
    },
    {
      name: 'H2 Molecular Hydrogen Water Bottle',
      slug: 'h2-water-bottle',
      description: 'Portable PEM/SPE electrolysis bottle. Generates hydrogen-rich water in 5 minutes. BPA-free, USB-C rechargeable.',
      category: 'bottles',
      basePrice: 2299000,
      image: '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg',
      weight: 380,
      variants: [
        ['HM-BTL-460-SLV', '460ml', 'Silver', 2299000, 50, '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg', ['/cdn/shop/files/h2-bottle-product-features-front.png', '/cdn/shop/files/h2-bottle-product-features-frontwithbag.png', '/cdn/shop/files/h2-bottle-product-features-bottom.png', '/cdn/shop/files/h2-bottle-product-features-top.png']],
        ['HM-BTL-460-BLK', '460ml', 'Black', 2299000, 50, '/cdn/shop/files/products/bottle-black.png', ['/cdn/shop/files/products/bottle-black-interior.png', '/cdn/shop/files/products/bottle-black-portable.png', '/cdn/shop/files/products/bottle-black-cap.png']],
        ['HM-BTL-460-GLD', '460ml', 'Gold', 2299000, 50, '/cdn/shop/files/products/bottle-gold.png', ['/cdn/shop/files/products/bottle-gold-interior.png', '/cdn/shop/files/products/bottle-gold-portable.png', '/cdn/shop/files/products/bottle-gold-cap.png']],
        ['HM-BTL-460-BLU', '460ml', 'Blue', 2299000, 50, '/cdn/shop/files/products/bottle-blue.png', ['/cdn/shop/files/products/bottle-blue-interior.png', '/cdn/shop/files/products/bottle-blue-portable.png', '/cdn/shop/files/products/bottle-blue-cap.png']],
      ],
    },
    {
      name: 'H2 Hydrogen Mist Spray',
      slug: 'h2-mist-spray',
      description: 'Compact hydrogen mist spray for skin rejuvenation. Antioxidant-rich hydrogen water delivery.',
      category: 'sprays',
      basePrice: 1199000,
      image: '/cdn/shop/files/hero/h2-mist-transparent-source.png',
      weight: 150,
      variants: [
        ['HM-SPR-013-WHT', '13ml', 'White', 1199000, 50, '/cdn/shop/files/hero/h2-mist-transparent-source.png'],
        ['HM-SPR-013-BLK', '13ml', 'Black', 1199000, 50, '/cdn/shop/files/products/mist-black.png'],
      ],
    },
  ];
  const restoreProduct = db.transaction((product) => {
    let row = db.prepare('SELECT id, deleted_at AS deletedAt FROM merch_products WHERE slug = ?').get(product.slug);
    // A deleted bundled product is an intentional Trash record. Do not
    // recreate it under the same unique slug or silently restore it here.
    if (row?.deletedAt) return;
    if (!row) {
      const result = db.prepare(`
        INSERT INTO merch_products (name, slug, description, category, base_price, image_url, gst_rate, weight_grams, is_active)
        VALUES (?, ?, ?, ?, ?, ?, 18, ?, 1)
      `).run(product.name, product.slug, product.description, product.category, product.basePrice, product.image, product.weight);
      row = { id: Number(result.lastInsertRowid) };
    } else {
      db.prepare("UPDATE merch_products SET is_active = 1, description = ?, image_url = ?, updated_at = datetime('now') WHERE id = ? AND deleted_at IS NULL").run(product.description, product.image, row.id);
    }
    const insertVariant = db.prepare('INSERT OR IGNORE INTO merch_variants (product_id, sku, size, color, price, stock, image_url, images_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const activateVariant = db.prepare('UPDATE merch_variants SET is_active = 1, image_url = COALESCE(?, image_url) WHERE product_id = ? AND sku = ?');
    product.variants.forEach(([sku, size, color, price, stock, imageUrl, images]) => {
      insertVariant.run(row.id, sku, size, color, price, stock, imageUrl || null, JSON.stringify(images || []));
      activateVariant.run(imageUrl || null, row.id, sku);
    });
  });
  bundledProductRestores.forEach(restoreProduct);

  // Run the merge again after bundled restoration so fresh databases and
  // previously migrated databases converge to exactly one visible Hoodie.
  const canonicalHoodie = db.prepare("SELECT id FROM merch_products WHERE slug = 'hoodie' AND deleted_at IS NULL ORDER BY id ASC LIMIT 1").get();
  if (canonicalHoodie) {
    const legacyHoodies = db.prepare("SELECT id FROM merch_products WHERE slug IN ('zenith-hoodie-black', 'zenith-hoodie-sand') AND id <> ?").all(canonicalHoodie.id);
    for (const legacyHoodie of legacyHoodies) {
      db.prepare('UPDATE merch_variants SET product_id = ? WHERE product_id = ?').run(canonicalHoodie.id, legacyHoodie.id);
      db.prepare('UPDATE merch_offers SET product_id = ? WHERE product_id = ?').run(canonicalHoodie.id, legacyHoodie.id);
      db.prepare("UPDATE merch_products SET name = 'Hoodie (legacy record)', is_active = 0, deleted_at = COALESCE(deleted_at, datetime('now')), deletion_reason = 'Merged into the canonical Hoodie product', updated_at = datetime('now') WHERE id = ?").run(legacyHoodie.id);
    }
    db.prepare("UPDATE merch_variants SET stock = 0 WHERE product_id = ?").run(canonicalHoodie.id);
    // Deactivate and hide Black hoodie variants from active catalog while preserving order references
    db.prepare(`
      UPDATE merch_variants
      SET is_active = 0,
          deleted_at = COALESCE(deleted_at, datetime('now')),
          deletion_reason = 'Discontinued color variant'
      WHERE product_id = ? AND sku LIKE 'HM-HOD-BLK-%'
    `).run(canonicalHoodie.id);
    // Ensure all Sand hoodie variants have the correct Sand hoodie image
    db.prepare(`
      UPDATE merch_variants
      SET is_active = 1,
          deleted_at = NULL,
          deletion_reason = NULL,
          image_url = '/cdn/shop/files/hero/h2-hoodie-transparent-source.png'
      WHERE product_id = ? AND sku LIKE 'HM-HOD-SND-%'
    `).run(canonicalHoodie.id);
  }

  // Correct the existing bottle and mist catalog without deleting historical

  // Hoodie remains in the catalog for future collection inventory, but is
  // currently sold out. Keep its real variants and IDs; only stock is zeroed.
  const hoodieStockMigrationKey = 'hoodie-sold-out-v1';
  if (!db.prepare('SELECT migration_key FROM merch_catalog_migrations WHERE migration_key = ?').get(hoodieStockMigrationKey)) {
    db.prepare(`
      UPDATE merch_variants
      SET stock = 0
      WHERE product_id = (SELECT id FROM merch_products WHERE slug = 'hoodie' AND deleted_at IS NULL LIMIT 1)
    `).run();
    db.prepare('INSERT INTO merch_catalog_migrations (migration_key) VALUES (?)').run(hoodieStockMigrationKey);
  }

  // Correct the existing bottle and mist catalog without deleting historical
  // variants. Old size-labelled variants remain stored but inactive; the new
  // corrected variants intentionally start with zero stock.
  db.exec(`
    CREATE TABLE IF NOT EXISTS merch_catalog_migrations (
      migration_key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  const placeholderStockMigrationKey = 'hydrogen-variants-placeholder-stock-50-v1';
  const placeholderStockMigrationApplied = Boolean(
    db.prepare('SELECT migration_key FROM merch_catalog_migrations WHERE migration_key = ?')
      .get(placeholderStockMigrationKey)
  );

  const correctHydrogenCatalog = db.transaction(() => {
    const corrections = [
      {
        slug: 'h2-water-bottle',
        description: 'Portable PEM/SPE electrolysis bottle. Generates hydrogen-rich water in 5 minutes. BPA-free, USB-C rechargeable.',
        price: 2299000,
        oldSkus: ['HM-BTL-300-SLV', 'HM-BTL-500-SLV', 'HM-BTL-300-BLK', 'HM-BTL-500-BLK'],
        specifications: {
          'Product Name': 'Hydrogen-Rich Water Bottle',
          Capacity: '460ml',
          'Electrolytic Material': 'Platinum-Titanium',
          'Membrane Electrode': 'PEM + SPE',
          'Main Material': 'Glass',
          'Shell Material': 'Stainless Steel',
          'Battery Type': '700mAh Lithium Polymer',
          'Working Time': '5 minutes per cycle (3,000+ ppb)',
          Size: 'Ø7cm × 24cm',
          'Colours Available': 'Black / Silver / Gold / Blue',
        },
        variants: [
          ['HM-BTL-460-SLV', '460ml', 'Silver', '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg', ['/cdn/shop/files/h2-bottle-product-features-front.png', '/cdn/shop/files/h2-bottle-product-features-frontwithbag.png', '/cdn/shop/files/h2-bottle-product-features-bottom.png', '/cdn/shop/files/h2-bottle-product-features-top.png']],
          ['HM-BTL-460-BLK', '460ml', 'Black', '/cdn/shop/files/products/bottle-black.png', ['/cdn/shop/files/products/bottle-black-interior.png', '/cdn/shop/files/products/bottle-black-portable.png', '/cdn/shop/files/products/bottle-black-cap.png']],
          ['HM-BTL-460-GLD', '460ml', 'Gold', '/cdn/shop/files/products/bottle-gold.png', ['/cdn/shop/files/products/bottle-gold-interior.png', '/cdn/shop/files/products/bottle-gold-portable.png', '/cdn/shop/files/products/bottle-gold-cap.png']],
          ['HM-BTL-460-BLU', '460ml', 'Blue', '/cdn/shop/files/products/bottle-blue.png', ['/cdn/shop/files/products/bottle-blue-interior.png', '/cdn/shop/files/products/bottle-blue-portable.png', '/cdn/shop/files/products/bottle-blue-cap.png']],
        ],
      },
      {
        slug: 'h2-mist-spray',
        price: 1199000,
        oldSkus: ['HM-SPR-050-WHT', 'HM-SPR-100-WHT', 'HM-SPR-050-RSG', 'HM-SPR-100-RSG'],
        specifications: {
          'Product Name': 'Hydrogen Mist Sprayer',
          'Atomisation Amount': '0.8–1.2 ml/min',
          'Hydrogen Concentration': '1000 ppb',
          'Water Tank Capacity': '13ml',
          'Main Material': 'PC (Polycarbonate)',
          'Negative Potential': '< −300mV',
          'Battery Capacity': '500mAh',
          'Power Supply': 'DC 5V / Micro USB',
          Weight: '60g',
          Dimensions: '103mm × 40mm',
          Charging: 'Rechargeable via USB',
          'Colours Available': 'Black / White',
        },
        variants: [
          ['HM-SPR-013-WHT', '13ml', 'White', '/cdn/shop/files/hero/h2-mist-transparent-source.png'],
          ['HM-SPR-013-BLK', '13ml', 'Black', '/cdn/shop/files/products/mist-black.png'],
        ],
      },
    ];

    for (const correction of corrections) {
      const product = db.prepare('SELECT id FROM merch_products WHERE slug = ? AND deleted_at IS NULL').get(correction.slug);
      if (!product) continue;
      db.prepare('UPDATE merch_products SET description = COALESCE(?, description), base_price = ?, specifications_json = ?, updated_at = datetime(\'now\') WHERE id = ?')
        .run(correction.description || null, correction.price, JSON.stringify(correction.specifications), product.id);
      const oldPlaceholders = correction.oldSkus.map(() => '?').join(', ');
      db.prepare(`UPDATE merch_variants SET is_active = 0, deleted_at = COALESCE(deleted_at, datetime('now')), deletion_reason = 'Discontinued size variant' WHERE product_id = ? AND sku IN (${oldPlaceholders})`)
        .run(product.id, ...correction.oldSkus);
      const insert = db.prepare('INSERT OR IGNORE INTO merch_variants (product_id, sku, size, color, price, stock, image_url, images_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      const update = db.prepare(`
        UPDATE merch_variants
        SET size = ?, color = ?, price = ?, image_url = ?, images_json = ?, is_active = 1, deleted_at = NULL, deletion_reason = NULL
            ${placeholderStockMigrationApplied ? '' : ', stock = 50'}
        WHERE product_id = ? AND sku = ?
      `);
      for (const [sku, size, color, imageUrl, images] of correction.variants) {
        insert.run(product.id, sku, size, color, correction.price, 50, imageUrl, JSON.stringify(images || []));
        update.run(size, color, correction.price, imageUrl, JSON.stringify(images || []), product.id, sku);
      }
    }
    if (!placeholderStockMigrationApplied) {
      db.prepare('INSERT INTO merch_catalog_migrations (migration_key) VALUES (?)').run(placeholderStockMigrationKey);
    }
  });
  correctHydrogenCatalog();

  db.exec(`
    CREATE TABLE IF NOT EXISTS merch_combo_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      combo_product_id INTEGER NOT NULL REFERENCES merch_products(id) ON DELETE CASCADE,
      component_product_id INTEGER NOT NULL REFERENCES merch_products(id),
      component_variant_id INTEGER NOT NULL REFERENCES merch_variants(id),
      quantity INTEGER NOT NULL DEFAULT 1,
      UNIQUE(combo_product_id, component_variant_id)
    );

    CREATE TABLE IF NOT EXISTS merch_product_hypes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL UNIQUE REFERENCES merch_products(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      custom_label TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_orders (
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
      coupon_id INTEGER REFERENCES coupons(id),
      coupon_code TEXT,
      influencer_id INTEGER REFERENCES merch_influencers(id),
      commission_amount_paise INTEGER NOT NULL DEFAULT 0,
      commission_snapshot_at TEXT,
      total_amount INTEGER NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'online',
      payment_status TEXT NOT NULL DEFAULT 'pending',
      stock_deducted INTEGER NOT NULL DEFAULT 0,
      is_internal_test INTEGER NOT NULL DEFAULT 0,
      internal_test_reason TEXT,
      internal_test_marked_by TEXT,
      internal_test_marked_at TEXT,
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      shipping_address TEXT,
      billing_address TEXT,
      tracking_number TEXT,
      carrier_name TEXT,
      delivered_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS merch_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES merch_orders(id),
      variant_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      variant_label TEXT NOT NULL,
      sku TEXT NOT NULL,
      unit_price INTEGER NOT NULL,
      quantity INTEGER NOT NULL,
      line_total INTEGER NOT NULL
      ,commission_amount_paise INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS merch_whatsapp_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER REFERENCES merch_orders(id),
      order_number TEXT,
      message_type TEXT NOT NULL DEFAULT 'order_confirmation',
      recipient_phone TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      graph_message_id TEXT,
      template_name TEXT,
      error_message TEXT,
      response_json TEXT,
      delivered_at TEXT,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_influencer_commission_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      influencer_id INTEGER NOT NULL REFERENCES merch_influencers(id) ON DELETE CASCADE,
      amount_paise INTEGER NOT NULL,
      payment_method TEXT,
      reference_number TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      paid_at TEXT,
      note TEXT,
      invoice_number TEXT,
      influencer_email TEXT,
      admin_email TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_influencer_commission_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      influencer_id INTEGER NOT NULL REFERENCES merch_influencers(id) ON DELETE CASCADE,
      previous_amount_paise INTEGER NOT NULL,
      new_amount_paise INTEGER NOT NULL,
      reason TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_admin_order_deletions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_user_id INTEGER,
      admin_identity TEXT NOT NULL,
      deleted_order_ids_json TEXT NOT NULL,
      deleted_order_numbers_json TEXT NOT NULL,
      rejected_orders_json TEXT,
      deleted_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  if (!hasColumn('merch_orders', 'commission_amount_paise')) db.exec('ALTER TABLE merch_orders ADD COLUMN commission_amount_paise INTEGER NOT NULL DEFAULT 0');
  if (!hasColumn('merch_orders', 'commission_snapshot_at')) db.exec('ALTER TABLE merch_orders ADD COLUMN commission_snapshot_at TEXT');
  if (!hasColumn('merch_order_items', 'commission_amount_paise')) db.exec('ALTER TABLE merch_order_items ADD COLUMN commission_amount_paise INTEGER NOT NULL DEFAULT 0');
  db.exec("UPDATE merch_orders SET commission_amount_paise = COALESCE((SELECT commission_per_order_paise FROM merch_influencers WHERE merch_influencers.id = merch_orders.influencer_id), 0), commission_snapshot_at = datetime('now') WHERE commission_snapshot_at IS NULL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS merch_customer_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      mobile TEXT,
      avatar_url TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_customer_addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES merch_customer_profiles(id) ON DELETE CASCADE,
      label TEXT,
      address_type TEXT,
      recipient_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      alternate_phone TEXT,
      line1 TEXT NOT NULL,
      line2 TEXT,
      city TEXT,
      state TEXT,
      postal_code TEXT,
      country TEXT NOT NULL DEFAULT 'India',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_customer_cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES merch_customer_profiles(id) ON DELETE CASCADE,
      variant_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      is_bundle INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(customer_id, variant_id, is_bundle)
    );

    CREATE TABLE IF NOT EXISTS merch_customer_wishlist_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES merch_customer_profiles(id) ON DELETE CASCADE,
      product_id INTEGER,
      variant_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(customer_id, product_id, variant_id)
    );
  `);

  if (!hasColumn('merch_customer_addresses', 'address_type')) {
    db.exec('ALTER TABLE merch_customer_addresses ADD COLUMN address_type TEXT');
  }
  if (!hasColumn('merch_customer_addresses', 'alternate_phone')) {
    db.exec('ALTER TABLE merch_customer_addresses ADD COLUMN alternate_phone TEXT');
  }

  if (!hasColumn('merch_customer_cart_items', 'is_bundle')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS merch_customer_cart_items_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER NOT NULL REFERENCES merch_customer_profiles(id) ON DELETE CASCADE,
        variant_id INTEGER NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 1,
        is_bundle INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(customer_id, variant_id, is_bundle)
      );
      INSERT OR IGNORE INTO merch_customer_cart_items_new (id, customer_id, variant_id, quantity, is_bundle, created_at, updated_at)
        SELECT id, customer_id, variant_id, quantity, 0, created_at, updated_at FROM merch_customer_cart_items;
      DROP TABLE merch_customer_cart_items;
      ALTER TABLE merch_customer_cart_items_new RENAME TO merch_customer_cart_items;
    `);
  }

  if (!hasColumn('merch_orders', 'customer_user_id')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN customer_user_id INTEGER');
  }

  if (!hasColumn('merch_orders', 'customer_id')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN customer_id INTEGER');
  }

  if (!hasColumn('merch_orders', 'guest_name')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN guest_name TEXT');
  }

  if (!hasColumn('merch_orders', 'guest_email')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN guest_email TEXT');
  }

  if (!hasColumn('merch_orders', 'guest_phone')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN guest_phone TEXT');
  }

  if (!hasColumn('merch_orders', 'is_guest')) {
    db.exec("ALTER TABLE merch_orders ADD COLUMN is_guest INTEGER NOT NULL DEFAULT 0");
  }

  if (!hasColumn('merch_orders', 'coupon_id')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN coupon_id INTEGER REFERENCES coupons(id)');
  }

  if (!hasColumn('merch_orders', 'coupon_code')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN coupon_code TEXT');
  }

  if (!hasColumn('merch_orders', 'influencer_id')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN influencer_id INTEGER REFERENCES merch_influencers(id)');
  }

  if (!hasColumn('merch_orders', 'billing_address')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN billing_address TEXT');
  }
  if (!hasColumn('merch_orders', 'delivered_at')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN delivered_at TEXT');
  }
  if (!hasColumn('merch_orders', 'shiprocket_order_id')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN shiprocket_order_id TEXT');
  }
  if (!hasColumn('merch_orders', 'shiprocket_shipment_id')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN shiprocket_shipment_id TEXT');
  }
  if (!hasColumn('merch_orders', 'shiprocket_awb_code')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN shiprocket_awb_code TEXT');
  }
  if (!hasColumn('merch_orders', 'shiprocket_courier_name')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN shiprocket_courier_name TEXT');
  }
  if (!hasColumn('merch_orders', 'shiprocket_status')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN shiprocket_status TEXT');
  }
  if (!hasColumn('merch_orders', 'shiprocket_label_url')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN shiprocket_label_url TEXT');
  }
  if (!hasColumn('merch_orders', 'shiprocket_invoice_url')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN shiprocket_invoice_url TEXT');
  }
  if (!hasColumn('merch_orders', 'shiprocket_pickup_token')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN shiprocket_pickup_token TEXT');
  }
  if (!hasColumn('merch_orders', 'cancelled_by')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN cancelled_by TEXT');
  }
  if (!hasColumn('merch_orders', 'cancelled_at')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN cancelled_at TEXT');
  }
  if (!hasColumn('merch_orders', 'cancellation_reason')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN cancellation_reason TEXT');
  }
  if (!hasColumn('merch_orders', 'is_internal_test')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN is_internal_test INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('merch_orders', 'internal_test_reason')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN internal_test_reason TEXT');
  }
  if (!hasColumn('merch_orders', 'internal_test_marked_by')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN internal_test_marked_by TEXT');
  }
  if (!hasColumn('merch_orders', 'internal_test_marked_at')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN internal_test_marked_at TEXT');
  }
  if (!hasColumn('merch_orders', 'razorpay_mode')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN razorpay_mode TEXT');
  }
  if (!hasColumn('merch_orders', 'currency')) {
    db.exec("ALTER TABLE merch_orders ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR'");
  }
  if (!hasColumn('merch_orders', 'exchange_rate')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN exchange_rate REAL NOT NULL DEFAULT 1');
  }
  if (!hasColumn('merch_orders', 'original_inr_amount')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN original_inr_amount REAL');
  }
  if (!hasColumn('merch_orders', 'charged_amount')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN charged_amount REAL');
  }
  if (!hasColumn('merch_orders', 'stock_deducted')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN stock_deducted INTEGER NOT NULL DEFAULT 0');
    try {
      db.exec(`
        UPDATE merch_orders
        SET stock_deducted = 1
        WHERE (status IN ('processing', 'shipped', 'delivered') OR payment_status = 'paid' OR payment_method = 'cod')
          AND status NOT IN ('cancelled', 'pending')
      `);
    } catch (e) {
      console.warn('[Merch] stock_deducted backfill notice:', e?.message);
    }
  }

  // Backfill: Fix orders that were falsely marked payment_status = 'refunded' upon cancellation
  try {
    db.exec(`
      UPDATE merch_orders
      SET payment_status = CASE
        WHEN razorpay_payment_id IS NOT NULL AND razorpay_payment_id != '' THEN 'paid'
        ELSE 'cancelled'
      END
      WHERE status = 'cancelled' AND payment_status = 'refunded'
    `);
  } catch (e) {
    console.warn('[Merch] cancelled payment_status backfill notice:', e?.message);
  }

  if (!hasColumn('merch_influencers', 'avatar_url')) {
    db.exec('ALTER TABLE merch_influencers ADD COLUMN avatar_url TEXT');
  }
  if (!hasColumn('merch_influencers', 'bio')) {
    db.exec('ALTER TABLE merch_influencers ADD COLUMN bio TEXT');
  }
  if (!hasColumn('merch_influencers', 'social_links_json')) {
    db.exec('ALTER TABLE merch_influencers ADD COLUMN social_links_json TEXT');
  }
  if (!hasColumn('merch_influencers', 'preferred_payment_details')) {
    db.exec('ALTER TABLE merch_influencers ADD COLUMN preferred_payment_details TEXT');
  }
  if (!hasColumn('merch_influencers', 'paid_commission')) {
    db.exec('ALTER TABLE merch_influencers ADD COLUMN paid_commission INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('merch_influencers', 'commission_per_order_paise')) {
    db.exec('ALTER TABLE merch_influencers ADD COLUMN commission_per_order_paise INTEGER NOT NULL DEFAULT 0');
  }

  if (hasTable('coupons') && !hasColumn('coupons', 'influencer_id')) {
    db.exec('ALTER TABLE coupons ADD COLUMN influencer_id INTEGER REFERENCES merch_influencers(id)');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'commission_type')) {
    db.exec("ALTER TABLE coupons ADD COLUMN commission_type TEXT NOT NULL DEFAULT 'flat'");
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'commission_rate')) {
    db.exec('ALTER TABLE coupons ADD COLUMN commission_rate REAL NOT NULL DEFAULT 0');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'scope_rules_json')) {
    db.exec('ALTER TABLE coupons ADD COLUMN scope_rules_json TEXT');
  }
  if (hasTable('coupons') && !hasColumn('coupons', 'tracking_slug')) {
    db.exec('ALTER TABLE coupons ADD COLUMN tracking_slug TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_coupons_tracking_slug ON coupons(tracking_slug)');
  }
  if (!hasTable('merch_coupon_clicks')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS merch_coupon_clicks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        coupon_id INTEGER NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
        coupon_code TEXT NOT NULL,
        tracking_slug TEXT NOT NULL,
        ip_hash TEXT,
        user_agent TEXT,
        referer TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_merch_coupon_clicks_coupon_id ON merch_coupon_clicks(coupon_id);
      CREATE INDEX IF NOT EXISTS idx_merch_coupon_clicks_coupon_ip ON merch_coupon_clicks(coupon_id, ip_hash);
    `);
  }

  if (!hasTable('merch_influencer_commission_payments')) {
    db.exec(`
      CREATE TABLE merch_influencer_commission_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        influencer_id INTEGER NOT NULL REFERENCES merch_influencers(id) ON DELETE CASCADE,
        amount_paise INTEGER NOT NULL,
        payment_method TEXT,
        reference_number TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        paid_at TEXT,
        note TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  }
  if (!hasColumn('merch_influencer_commission_payments', 'note')) {
    db.exec('ALTER TABLE merch_influencer_commission_payments ADD COLUMN note TEXT');
  }
  if (!hasColumn('merch_influencer_commission_payments', 'invoice_number')) {
    db.exec('ALTER TABLE merch_influencer_commission_payments ADD COLUMN invoice_number TEXT');
  }
  if (!hasColumn('merch_influencer_commission_payments', 'influencer_email')) {
    db.exec('ALTER TABLE merch_influencer_commission_payments ADD COLUMN influencer_email TEXT');
  }
  if (!hasColumn('merch_influencer_commission_payments', 'admin_email')) {
    db.exec('ALTER TABLE merch_influencer_commission_payments ADD COLUMN admin_email TEXT');
  }
  if (!hasColumn('merch_influencer_commission_payments', 'created_by')) {
    db.exec('ALTER TABLE merch_influencer_commission_payments ADD COLUMN created_by TEXT');
  }
  if (!hasTable('merch_influencer_commission_adjustments')) {
    db.exec(`
      CREATE TABLE merch_influencer_commission_adjustments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        influencer_id INTEGER NOT NULL REFERENCES merch_influencers(id) ON DELETE CASCADE,
        previous_amount_paise INTEGER NOT NULL,
        new_amount_paise INTEGER NOT NULL,
        reason TEXT NOT NULL,
        changed_by TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_merch_orders_influencer_id
      ON merch_orders(influencer_id);

    CREATE INDEX IF NOT EXISTS idx_coupons_influencer_portal
      ON coupons(influencer_id, portal);

    CREATE INDEX IF NOT EXISTS idx_merch_influencers_email
      ON merch_influencers(email);

    CREATE INDEX IF NOT EXISTS idx_merch_influencer_commission_payments_influencer
      ON merch_influencer_commission_payments(influencer_id, datetime(COALESCE(paid_at, created_at)) DESC);

    CREATE TABLE IF NOT EXISTS merch_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      influencer_id INTEGER NOT NULL REFERENCES merch_influencers(id) ON DELETE CASCADE,
      coupon_id INTEGER NOT NULL REFERENCES coupons(id),
      coupon_code TEXT NOT NULL,
      target_product_id INTEGER NOT NULL DEFAULT 11,
      target_variant_id INTEGER NOT NULL DEFAULT 569,
      target_variant_ids TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS merch_campaign_clicks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES merch_campaigns(id) ON DELETE CASCADE,
      influencer_id INTEGER NOT NULL REFERENCES merch_influencers(id) ON DELETE CASCADE,
      ip_address TEXT,
      user_agent TEXT,
      referer TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_merch_campaigns_slug
      ON merch_campaigns(slug);

    CREATE INDEX IF NOT EXISTS idx_merch_campaigns_influencer
      ON merch_campaigns(influencer_id);

    CREATE INDEX IF NOT EXISTS idx_merch_campaign_clicks_campaign
      ON merch_campaign_clicks(campaign_id, datetime(created_at) DESC);
  `);

  if (!hasColumn('merch_campaigns', 'target_variant_ids')) {
    db.exec('ALTER TABLE merch_campaigns ADD COLUMN target_variant_ids TEXT');
  }

  if (!hasColumn('merch_orders', 'campaign_id')) {
    db.exec('ALTER TABLE merch_orders ADD COLUMN campaign_id INTEGER REFERENCES merch_campaigns(id)');
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_merch_orders_campaign_id
      ON merch_orders(campaign_id);
  `);

  try {
    const existingRyan = db.prepare(`
      SELECT id FROM merch_influencers
      WHERE LOWER(handle) = 'ryan_nutrition_coach'
         OR LOWER(email) = 'ryan@quahealth.com'
         OR LOWER(handle) = 'ryan_h2'
         OR LOWER(name) = 'ryan fernando'
         OR LOWER(name) = 'ryan'
      ORDER BY id ASC
      LIMIT 1
    `).get();
    let ryanId = existingRyan ? existingRyan.id : null;
    if (!ryanId) {
      const res = db.prepare(`
        INSERT INTO merch_influencers (name, handle, email, phone, commission_rate, active, created_at)
        VALUES ('Ryan Fernando', 'ryan_nutrition_coach', 'ryan@quahealth.com', '9900009080', 0, 1, datetime('now'))
      `).run();
      ryanId = res.lastInsertRowid;
    } else {
      db.prepare(`
        UPDATE merch_influencers
        SET name = 'Ryan Fernando',
            handle = 'ryan_nutrition_coach',
            email = 'ryan@quahealth.com',
            phone = '9900009080',
            commission_rate = 0,
            active = 1
        WHERE id = ?
      `).run(ryanId);
    }
    const ryanH2Coupon = db.prepare("SELECT id FROM coupons WHERE LOWER(code) = 'ryanh2' LIMIT 1").get();
    if (!ryanH2Coupon && ryanId) {
      db.prepare(`
        INSERT INTO coupons (code, description, portal, discount_type, discount_value, applies_to, is_active, active, coupon_type, influencer_id, created_at)
        VALUES ('RYANH2', 'Ryan influencer discount (₹1,149 off bottles, ₹599 off mists, ₹1,748 off bottle + mist bundles)', 'merch', 'flat', 1149, 'merch', 1, 1, 'public', ?, datetime('now'))
      `).run(ryanId);
    } else if (ryanH2Coupon && ryanId) {
      db.prepare("UPDATE coupons SET influencer_id = ?, is_active = 1, active = 1, applies_to = 'merch' WHERE id = ?").run(ryanId, ryanH2Coupon.id);
    }
    // Clean up duplicate Ryan coupons if any exist
    try {
      db.prepare("DELETE FROM coupons WHERE UPPER(code) IN ('RYAN', 'RYAN100')").run();
      if (ryanId) {
        db.prepare("UPDATE coupons SET influencer_id = NULL WHERE influencer_id = ? AND UPPER(code) != 'RYANH2'").run(ryanId);
      }
    } catch (_) {}
    // Clean up duplicate Ryan influencer rows if any exist
    try {
      if (ryanId) {
        db.prepare("DELETE FROM merch_influencers WHERE (LOWER(handle) = 'ryan_h2' OR LOWER(email) = 'ryan@h2houseofhealth.com') AND id != ?").run(ryanId);
      }
    } catch (_) {}
    // Ryan pricing covers bottles and mists, so coupon must not be limited to category:bottles
    db.prepare("UPDATE coupons SET applies_to = 'merch' WHERE UPPER(code) = 'RYANH2' AND applies_to = 'category:bottles'").run();
    // Ensure RyanH2 campaign persists all 4 bottle variant IDs [569, 570, 571, 572]
    try {
      const ryanH2Campaign = db.prepare("SELECT id, target_variant_ids FROM merch_campaigns WHERE LOWER(slug) = 'ryanh2'").get();
      if (ryanH2Campaign && !ryanH2Campaign.target_variant_ids) {
        db.prepare("UPDATE merch_campaigns SET target_variant_ids = ? WHERE id = ?").run(
          JSON.stringify([569, 570, 571, 572]),
          ryanH2Campaign.id
        );
      }
    } catch (_) {}
  } catch (seedErr) {
    console.warn('[Seed Ryan Influencer Error]:', seedErr?.message || seedErr);
  }

  // Ensure every non-private Merch coupon (including influencer coupons) has a shareable tracking_slug
  try {
    const campaignRows = db.prepare('SELECT coupon_id, slug FROM merch_campaigns WHERE is_active = 1 AND coupon_id IS NOT NULL ORDER BY id DESC').all();
    const campaignSlugByCouponId = new Map();
    campaignRows.forEach((cr) => {
      if (!campaignSlugByCouponId.has(Number(cr.coupon_id)) && cr.slug) {
        campaignSlugByCouponId.set(Number(cr.coupon_id), String(cr.slug).trim());
      }
    });
    const missingSlugRows = db.prepare(`
      SELECT id, code
      FROM coupons
      WHERE portal = 'merch'
        AND COALESCE(coupon_type, 'public') <> 'private'
        AND (tracking_slug IS NULL OR TRIM(tracking_slug) = '')
    `).all();
    for (const row of missingSlugRows) {
      const campSlug = campaignSlugByCouponId.get(Number(row.id));
      let nextSlug = campSlug || '';
      if (!nextSlug) {
        const base = String(row.code || 'coupon').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'coupon';
        let candidate = base;
        let counter = 1;
        while (true) {
          const usedInCoupons = db.prepare('SELECT id FROM coupons WHERE LOWER(tracking_slug) = LOWER(?) AND id != ? LIMIT 1').get(candidate, Number(row.id));
          const usedInCampaigns = db.prepare('SELECT id FROM merch_campaigns WHERE LOWER(slug) = LOWER(?) AND COALESCE(coupon_id, 0) != ? LIMIT 1').get(candidate, Number(row.id));
          if (!usedInCoupons && !usedInCampaigns) {
            nextSlug = candidate;
            break;
          }
          counter += 1;
          candidate = `${base}-${counter}`;
        }
      }
      if (nextSlug) {
        db.prepare('UPDATE coupons SET tracking_slug = ? WHERE id = ?').run(nextSlug, Number(row.id));
      }
    }
  } catch (backfillErr) {
    console.warn('[Merch Tracking Slug Backfill Error]:', backfillErr?.message || backfillErr);
  }

  function hasTable(tableName) {
    return Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1").get(tableName)
    );
  }

  function hasColumn(tableName, columnName) {
    if (!hasTable(tableName)) return false;
    return db.prepare(`PRAGMA table_info(${tableName})`).all().some((row) => row.name === columnName);
  }

  function getMerchHypeRows({ includeInactive = false } = {}) {
    return db.prepare(`
      SELECT h.id,
             h.product_id AS productId,
             h.label,
             h.custom_label AS customLabel,
             h.created_at AS createdAt,
             h.updated_at AS updatedAt,
             p.name AS productName,
             p.slug AS productSlug,
             p.is_active AS productActive
      FROM merch_product_hypes h
      JOIN merch_products p ON p.id = h.product_id
      ${includeInactive ? '' : 'WHERE p.is_active = 1 AND p.deleted_at IS NULL'}
      ORDER BY h.id ASC
    `).all().map((row) => ({ ...row, effectiveLabel: getMerchHypeLabel(row) }));
  }

  function getMerchHypeLabel(row) {
    return String(row?.label || '').trim() === 'Custom Label'
      ? String(row?.customLabel || '').trim()
      : String(row?.label || '').trim();
  }

  function formatMerchPrice(paise) {
    return '₹' + Number(paise || 0).toLocaleString('en-IN');
  }

  const MERCH_TIME_ZONE = 'Asia/Kolkata';

  function getMerchDateKey(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const normalized = raw.replace(' ', 'T');
    const parsed = new Date(/(?:Z|[+\-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}Z`);
    if (Number.isNaN(parsed.getTime())) return '';
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: MERCH_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(parsed).reduce((result, part) => {
      if (part.type !== 'literal') result[part.type] = part.value;
      return result;
    }, {});
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function formatMerchEmailCurrency(paise) {
    return `&#8377;${(Number(paise || 0) / 100).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function formatMerchEmailDateTime(value) {
    const parsed = new Date(String(value || '').replace(' ', 'T'));
    if (Number.isNaN(parsed.getTime())) return '';
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(parsed);
  }

  function addMerchEmailDays(value, days) {
    const parsed = new Date(String(value || '').replace(' ', 'T'));
    const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    date.setDate(date.getDate() + Number(days || 0));
    return date;
  }

  function formatMerchEmailDate(value) {
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(value);
  }

  function getMerchEmailOrigin(req) {
    const explicit = String(process.env.PUBLIC_APP_URL || process.env.FRONTEND_ORIGIN || process.env.API_BASE_URL || '').trim();
    if (explicit) return explicit.replace(/\/+$/, '');
    const protocol = String(req?.protocol || 'https').trim();
    const host = String(req?.get?.('host') || '').trim();
    return host ? `${protocol}://${host}` : 'https://h2houseofhealth.com';
  }

  function getMerchEmailAssetUrl(req, pathValue) {
    const value = String(pathValue || '').trim();
    if (/^https:\/\//i.test(value)) return value;
    if (/^http:\/\//i.test(value) && !/\/\/(?:localhost|127\.0\.0\.1|\[::1\])/i.test(value)) {
      return value.replace(/^http:/i, 'https:');
    }
    if (/^http:\/\//i.test(value)) {
      try {
        const parsed = new URL(value);
        return `https://h2houseofhealth.com${parsed.pathname}${parsed.search}`;
      } catch {
        return 'https://h2houseofhealth.com/';
      }
    }
    const normalizedPath = value.startsWith('/') ? value : `/${value}`;
    const origin = getMerchEmailOrigin(req);
    const assetOrigin = /^https:\/\//i.test(origin) && !/\/\/(?:localhost|127\.0\.0\.1|\[::1\])/i.test(origin)
      ? origin
      : 'https://h2houseofhealth.com';
    return `${assetOrigin}${normalizedPath}`;
  }

  const LOW_STOCK_THRESHOLD = 15;

  function getMerchStoreSettings() {
    try {
      const row = db.prepare('SELECT settings_json AS settingsJson FROM merch_store_settings WHERE id = 1').get();
      if (!row?.settingsJson) return {};
      const parsed = JSON.parse(row.settingsJson);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function getVariantLowStockThreshold(variant, product = null) {
    const settings = getMerchStoreSettings();
    if (variant && settings.variantThresholds && settings.variantThresholds[variant.id] != null) {
      const vt = Number(settings.variantThresholds[variant.id]);
      if (Number.isFinite(vt) && vt >= 0) return vt;
    }
    if (product && settings.productThresholds && settings.productThresholds[product.id] != null) {
      const pt = Number(settings.productThresholds[product.id]);
      if (Number.isFinite(pt) && pt >= 0) return pt;
    }
    if (settings.lowStockThreshold != null) {
      const st = Number(settings.lowStockThreshold);
      if (Number.isFinite(st) && st >= 0) return st;
    }
    return LOW_STOCK_THRESHOLD;
  }

  function syncInventoryAlerts() {
    const products = loadMerchProductCatalog({ includeInactive: false });

    for (const product of products) {
      for (const variant of (product.variants || [])) {
        if (variant.isDeleted || Number(variant.isActive ?? variant.is_active ?? 1) === 0) continue;
        const threshold = getVariantLowStockThreshold(variant, product);
        const stock = Number(variant.stock || 0);

        const existingAlert = db.prepare(`
          SELECT * FROM merch_inventory_alerts WHERE variant_id = ?
        `).get(variant.id);

        if (stock > threshold) {
          // Stock recovered above threshold -> Re-arm alert
          if (existingAlert && existingAlert.is_active === 1) {
            db.prepare(`
              UPDATE merch_inventory_alerts
              SET is_active = 0, updated_at = datetime('now')
              WHERE variant_id = ?
            `).run(variant.id);
          }
        } else if (stock <= 0) {
          // Sold out
          if (!existingAlert) {
            db.prepare(`
              INSERT INTO merch_inventory_alerts (variant_id, product_id, last_alert_type, threshold, stock_at_alert, is_active, created_at, updated_at)
              VALUES (?, ?, 'sold_out', ?, 0, 1, datetime('now'), datetime('now'))
            `).run(variant.id, product.id, threshold);
          } else if (existingAlert.is_active === 0 || existingAlert.last_alert_type !== 'sold_out') {
            db.prepare(`
              UPDATE merch_inventory_alerts
              SET last_alert_type = 'sold_out', threshold = ?, stock_at_alert = 0, is_active = 1, updated_at = datetime('now')
              WHERE variant_id = ?
            `).run(threshold, variant.id);
          }
        } else {
          // Low stock (0 < stock <= threshold)
          if (!existingAlert) {
            db.prepare(`
              INSERT INTO merch_inventory_alerts (variant_id, product_id, last_alert_type, threshold, stock_at_alert, is_active, created_at, updated_at)
              VALUES (?, ?, 'low_stock', ?, ?, 1, datetime('now'), datetime('now'))
            `).run(variant.id, product.id, threshold, stock);
          } else if (existingAlert.is_active === 0 || existingAlert.last_alert_type !== 'low_stock') {
            db.prepare(`
              UPDATE merch_inventory_alerts
              SET last_alert_type = 'low_stock', threshold = ?, stock_at_alert = ?, is_active = 1, updated_at = datetime('now')
              WHERE variant_id = ?
            `).run(threshold, stock, variant.id);
          }
        }
      }
    }

    return db.prepare(`
      SELECT a.*, v.sku, v.color, v.size, v.stock AS current_stock, p.name AS product_name
      FROM merch_inventory_alerts a
      JOIN merch_variants v ON v.id = a.variant_id
      JOIN merch_products p ON p.id = a.product_id
      WHERE a.is_active = 1 AND v.deleted_at IS NULL AND p.deleted_at IS NULL
      ORDER BY a.stock_at_alert ASC, datetime(a.updated_at) DESC
    `).all();
  }

  function getActiveMerchOrderStockShortages() {
    return db.prepare(`
      SELECT
        s.id AS shortage_id,
        s.order_id,
        s.order_item_id,
        s.variant_id,
        s.ordered_quantity,
        s.available_stock,
        s.reason,
        s.review_status,
        s.revised_delivery_estimate,
        s.internal_delay_note,
        s.reviewed_by,
        s.reviewed_at,
        s.customer_communication_status,
        s.customer_communicated_at,
        s.customer_communication_sent_to,
        s.customer_communication_error,
        s.customer_communication_attempts,
        s.compensation_coupon_id,
        s.compensation_coupon_code,
        s.compensation_coupon_benefit,
        s.communication_authorized_by,
        s.resend_reason,
        s.created_at AS shortage_created_at,
        o.order_number,
        o.customer_name,
        o.customer_email,
        o.guest_email,
        o.customer_phone,
        o.payment_status,
        o.status AS order_status,
        o.tracking_number,
        o.shiprocket_awb_code,
        o.delivered_at,
        o.created_at AS order_created_at,
        COALESCE(s.sku, v.sku, '') AS sku,
        COALESCE(v.color, '') AS color,
        COALESCE(v.size, '') AS size,
        COALESCE(s.variant_label, '') AS shortage_variant_label,
        COALESCE(v.stock, s.available_stock, 0) AS current_variant_stock,
        COALESCE(s.product_name, p.name, 'Product') AS product_name
      FROM merch_order_stock_shortages s
      JOIN merch_orders o ON o.id = s.order_id
      LEFT JOIN merch_variants v ON v.id = s.variant_id
      LEFT JOIN merch_products p ON p.id = v.product_id
      WHERE s.is_resolved = 0
        AND o.payment_status = 'paid'
        AND o.status NOT IN ('shipped', 'delivered', 'cancelled', 'returned')
      ORDER BY datetime(s.created_at) DESC, s.id DESC
    `).all().map((s) => ({
      ...s,
      variant_label: s.shortage_variant_label || [s.color, s.size].filter(Boolean).join(' · ') || 'Default',
    }));
  }

  function normalizeInfluencerPayload(body = {}) {
    const commissionPerOrderPaise = Number(body.commissionPerOrderPaise ?? body.commission_per_order_paise ?? 0);
    const paidCommission = Number(body.paidCommission ?? body.paid_commission ?? 0);
    const rawSocialLinks = Array.isArray(body.socialLinks)
      ? body.socialLinks
      : Array.isArray(body.social_links)
        ? body.social_links
        : String(body.socialLinks || body.social_links || '')
            .split(/[\n,]/)
            .map((item) => String(item || '').trim())
            .filter(Boolean);
    return {
      name: String(body.name || '').trim(),
      handle: String(body.handle || '').trim(),
      email: String(body.email || '').trim().toLowerCase(),
      phone: String(body.phone || '').trim(),
      notes: String(body.notes || '').trim(),
      avatarUrl: String(body.avatarUrl || body.avatar_url || '').trim(),
      bio: String(body.bio || '').trim(),
      socialLinks: Array.from(new Set(rawSocialLinks.map((item) => String(item || '').trim()).filter(Boolean))),
      preferredPaymentDetails: String(body.preferredPaymentDetails || body.preferred_payment_details || '').trim(),
      commissionPerOrderPaise: Number.isFinite(commissionPerOrderPaise) ? Math.max(0, Math.round(commissionPerOrderPaise)) : 0,
      paidCommission: Number.isFinite(paidCommission) ? Math.max(0, Math.round(paidCommission)) : 0,
      active: body.active === false || Number(body.active) === 0 ? 0 : 1,
    };
  }

  function normalizeInfluencerEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function isPlaceholderEmail(email) {
    if (!email || typeof email !== 'string') return false;
    const normalized = email.trim().toLowerCase();
    return (
      normalized.endsWith('@h2houseofhealth.local') ||
      (normalized.endsWith('@h2health.local') && normalized.startsWith('customer-')) ||
      /^customer-\d+@/i.test(normalized) ||
      /^guest-\d+@/i.test(normalized)
    );
  }

  function hasRealEmail(email) {
    return Boolean(email && !isPlaceholderEmail(email));
  }

  function isValidMerchEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim()) && !isPlaceholderEmail(email);
  }

  function isValidMerchName(value) {
    const trimmed = String(value || '').trim();
    if (!trimmed) return false;
    return /^[A-Za-z]+(?:\s+[A-Za-z]+)*$/.test(trimmed);
  }

  function isValidMerchAddress(value) {
    const trimmed = String(value || '').trim();
    if (!trimmed || trimmed.length < 3) return false;
    if (!/[A-Za-z0-9]/.test(trimmed)) return false;
    return /^[A-Za-z0-9\s,.\-#/()':;&+]+$/.test(trimmed);
  }

  function isValidMerchCityOrState(value) {
    const trimmed = String(value || '').trim();
    if (!trimmed || trimmed.length < 2) return false;
    if (!/[A-Za-z]/.test(trimmed)) return false;
    if (/[0-9]/.test(trimmed)) return false;
    return /^[A-Za-z\s.'-]+$/.test(trimmed);
  }

  function isValidMerchPostalCode(value, country = 'India') {
    const trimmed = String(value || '').trim();
    if (!trimmed) return false;
    const norm = String(country || '').trim().toLowerCase();
    if (norm === 'united states' || norm === 'us' || norm === 'usa') {
      return /^\d{5}(?:-\d{4})?$/.test(trimmed);
    }
    if (norm === 'united kingdom' || norm === 'uk' || norm === 'great britain' || norm === 'england') {
      return /^[A-Z]{1,2}[0-9][A-Z0-9]? ?[0-9][A-Z]{2}$/i.test(trimmed);
    }
    if (norm === 'canada' || norm === 'ca') {
      return /^[A-Za-z]\d[A-Za-z] ?\d[A-Za-z]\d$/.test(trimmed);
    }
    if (norm === 'india' || norm === 'in') {
      return /^\d{6}$/.test(trimmed);
    }
    return /^[A-Za-z0-9\s-]{3,10}$/.test(trimmed);
  }

  function isValidMerchPhone(phone, country = '') {
    if (!phone || typeof phone !== 'string') return false;
    const trimmed = phone.trim();
    if (!trimmed) return false;
    if (/[^\d\s+\-]/.test(trimmed)) return false;

    if (trimmed.startsWith('+')) {
      const digits = trimmed.slice(1).replace(/[\s\-]/g, '');
      if (trimmed.startsWith('+91')) {
        return /^\d{10}$/.test(digits.slice(2));
      }
      if (trimmed.startsWith('+1')) {
        return /^\d{10}$/.test(digits.slice(1));
      }
      if (trimmed.startsWith('+44')) {
        const local = digits.slice(2).replace(/^0/, '');
        return /^\d{9,10}$/.test(local);
      }
      return digits.length >= 7 && digits.length <= 15;
    }

    const digits = trimmed.replace(/[\s\-]/g, '');
    const normCountry = String(country || '').trim().toLowerCase();

    if (normCountry === 'united states' || normCountry === 'us' || (digits.length === 11 && digits.startsWith('1'))) {
      const local = digits.length === 11 ? digits.slice(1) : digits;
      return /^\d{10}$/.test(local);
    }
    if (normCountry === 'united kingdom' || normCountry === 'uk' || ((digits.length === 12 || digits.length === 13) && digits.startsWith('44'))) {
      let local = digits.startsWith('44') ? digits.slice(2) : digits;
      if (local.startsWith('0')) local = local.slice(1);
      return /^\d{9,10}$/.test(local);
    }
    if (normCountry === 'india' || normCountry === 'in' || !normCountry) {
      if (digits.length === 12 && digits.startsWith('91')) {
        return /^\d{10}$/.test(digits.slice(2));
      }
      return /^\d{10}$/.test(digits);
    }

    return digits.length >= 7 && digits.length <= 15;
  }

  function getMobileVariants(mobile) {
    const raw = String(mobile || '').trim();
    if (!raw) return [];
    const digits = raw.replace(/\D/g, '');
    const withoutPlus = raw.replace(/^\+/, '').replace(/[\s\-()]/g, '');
    let local = digits;
    if (digits.length === 12 && digits.startsWith('91')) {
      local = digits.slice(2);
    } else if (digits.length === 11 && digits.startsWith('1')) {
      local = digits.slice(1);
    } else if ((digits.length === 12 || digits.length === 13) && digits.startsWith('44')) {
      local = digits.slice(2);
      if (local.startsWith('0')) local = local.slice(1);
    } else if (digits.length === 11 && digits.startsWith('0')) {
      local = digits.slice(1);
    }

    const variants = new Set();
    variants.add(raw);
    variants.add(withoutPlus);
    variants.add(digits);
    variants.add(local);
    if (local.length === 10) {
      variants.add(`+91${local}`);
      variants.add(`91${local}`);
      variants.add(`0${local}`);
    }
    return Array.from(variants).filter(Boolean);
  }

  function normalizeWhatsAppMobile(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/[^\d\s+\-]/.test(raw)) return '';

    if (raw.startsWith('+')) {
      const digits = raw.slice(1).replace(/[\s\-]/g, '');
      if (digits.length >= 7 && digits.length <= 15) {
        if (digits.startsWith('440')) {
          return `+44${digits.slice(3)}`;
        }
        return `+${digits}`;
      }
      return '';
    }

    const digits = raw.replace(/[\s\-]/g, '');
    if (digits.length === 12 && digits.startsWith('91')) {
      return `+${digits}`;
    }
    if (digits.length === 11 && digits.startsWith('1')) {
      return `+${digits}`;
    }
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith('44')) {
      let local = digits.slice(2);
      if (local.startsWith('0')) local = local.slice(1);
      return `+44${local}`;
    }
    if (/^\d{10}$/.test(digits)) {
      return `+91${digits}`;
    }
    if (digits.length >= 7 && digits.length <= 15) {
      return `+${digits}`;
    }
    return '';
  }

  function findUserByMobile(mobile, excludeUserId = null) {
    const variants = getMobileVariants(mobile);
    if (!variants.length) return null;
    const placeholders = variants.map(() => '?').join(', ');
    let sql = `SELECT * FROM users WHERE (mobile IN (${placeholders}) OR (length(replace(replace(replace(replace(mobile, ' ', ''), '-', ''), '+', ''), '(', '')) >= 10 AND substr(replace(replace(replace(replace(mobile, ' ', ''), '-', ''), '+', ''), '(', ''), -10) = ?))`;
    const params = [...variants];
    const digits = String(mobile || '').replace(/\D/g, '');
    const last10 = digits.slice(-10);
    params.push(last10.length === 10 ? last10 : digits);

    if (excludeUserId) {
      sql += ' AND id != ?';
      params.push(Number(excludeUserId));
    }
    sql += ' ORDER BY CASE WHEN email IS NOT NULL AND email != \'\' AND email NOT LIKE \'%@h2houseofhealth.local\' AND email NOT LIKE \'%@h2health.local\' THEN 0 ELSE 1 END, id ASC LIMIT 1';
    return db.prepare(sql).get(...params);
  }

  function getMerchReportTransporter() {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT || 587);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (!host || !user || !pass) {
      return null;
    }

    return nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });
  }

  function escapeCsvValue(value) {
    const text = String(value ?? '');
    if (/[",\n]/.test(text)) {
      return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMerchReportMonth(monthKey) {
    const parsed = new Date(`${String(monthKey || '').slice(0, 7)}-01T00:00:00`);
    if (Number.isNaN(parsed.getTime())) {
      return String(monthKey || '');
    }
    return new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' }).format(parsed);
  }

  function formatMerchCurrency(paise) {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(paise || 0) / 100);
  }

  function getInfluencerById(influencerId) {
    const id = Number(influencerId);
    if (!Number.isInteger(id) || id <= 0) return null;
    return db.prepare(`
      SELECT id, name, handle, email, phone, notes, avatar_url AS avatarUrl, bio,
             social_links_json AS socialLinksJson, preferred_payment_details AS preferredPaymentDetails,
             commission_rate AS commissionRate, commission_per_order_paise AS commissionPerOrderPaise, paid_commission AS paidCommission, active,
             created_at AS createdAt, updated_at AS updatedAt
      FROM merch_influencers
      WHERE id = ?
    `).get(id);
  }

  function getInfluencerByEmail(email) {
    const normalizedEmail = normalizeInfluencerEmail(email);
    if (!normalizedEmail) return null;
    return db.prepare(`
      SELECT id, name, handle, email, phone, notes, avatar_url AS avatarUrl, bio,
             social_links_json AS socialLinksJson, preferred_payment_details AS preferredPaymentDetails,
             commission_rate AS commissionRate, commission_per_order_paise AS commissionPerOrderPaise, paid_commission AS paidCommission, active,
             created_at AS createdAt, updated_at AS updatedAt
      FROM merch_influencers
      WHERE LOWER(TRIM(email)) = ?
      LIMIT 1
    `).get(normalizedEmail);
  }

  function getMerchCouponByCode(code) {
    const normalizedCode = normalizeMerchCouponCode(code);
    if (!normalizedCode) return null;
    return db.prepare(`
      SELECT c.id, c.code, c.description, c.discount_type AS discountType, c.discount_value AS discountValue,
             c.commission_type AS commissionType, c.commission_rate AS commissionRate,
             c.commission_per_order_paise AS commissionPerOrderPaise,
             c.applies_to AS appliesTo, c.active, c.is_active AS isActive, c.portal,
             c.influencer_id AS influencerId, i.name AS influencerName, i.handle AS influencerHandle,
             i.email AS influencerEmail, i.commission_rate AS influencerCommissionRate
      FROM coupons c
      LEFT JOIN merch_influencers i ON i.id = c.influencer_id
      WHERE c.code = ? AND c.portal = 'merch'
      LIMIT 1
    `).get(normalizedCode);
  }

  function getCurrentRazorpayMode() {
    const keyId = String(RAZORPAY_KEY_ID || '').trim().toLowerCase();
    if (keyId.startsWith('rzp_test_')) return 'test';
    if (keyId.startsWith('rzp_live_')) return 'live';
    return String(process.env.RAZORPAY_MODE || '').trim().toLowerCase() === 'test' ? 'test' : 'live';
  }

  function buildReportableInfluencerOrderSql(alias = 'mo') {
    const p = alias ? `${alias}.` : '';
    return `(
      COALESCE(${p}is_internal_test, 0) = 0
      AND LOWER(COALESCE(${p}razorpay_mode, '')) != 'test'
      AND LOWER(COALESCE(${p}status, 'pending')) NOT IN ('cancelled', 'refunded', 'failed')
      AND LOWER(COALESCE(${p}payment_status, 'pending')) IN ('paid', 'cod_pending')
      AND NOT (
        LOWER(COALESCE(${p}payment_method, 'online')) = 'online'
        AND LOWER(COALESCE(${p}payment_status, 'pending')) = 'pending'
        AND (${p}razorpay_payment_id IS NULL OR TRIM(${p}razorpay_payment_id) = '')
      )
      AND LOWER(COALESCE(${p}razorpay_order_id, '')) NOT LIKE 'order\\_test\\_%' ESCAPE '\\'
      AND LOWER(COALESCE(${p}razorpay_payment_id, '')) NOT LIKE 'pay\\_test\\_%' ESCAPE '\\'
    )`;
  }

  function isRyanIdentity({ name = '', handle = '', email = '', code = '' } = {}) {
    const normHandle = String(handle || '').trim().toLowerCase();
    const normEmail = String(email || '').trim().toLowerCase();
    const normName = String(name || '').trim().toLowerCase();
    const normCode = String(code || '').trim().toUpperCase();
    return (
      normHandle === 'ryan_nutrition_coach' ||
      normHandle === 'ryan_h2' ||
      normEmail === 'ryan@quahealth.com' ||
      normName === 'ryan fernando' ||
      normName === 'ryan' ||
      normCode.startsWith('RYAN')
    );
  }

  function formatDisplayScopeRuleLabel(scope) {
    const raw = String(scope || '').trim().toLowerCase();
    if (!raw) return 'All Merch';
    if (raw === 'category:bottles' || raw === 'bottles' || raw === 'bottle') return 'Bottle (H2 Water Bottle)';
    if (raw === 'category:sprays' || raw === 'sprays' || raw === 'mist' || raw === 'spray') return 'Mist (H2 Hydrogen Mist Spray)';
    if (raw.startsWith('bundle:')) {
      const parts = raw.slice(7).split('+').map((part) => formatDisplayScopeRuleLabel(part.trim()));
      return parts.length === 2 ? `${parts[0].split(' ')[0]} + ${parts[1].split(' ')[0]} Bundle` : 'Bundle';
    }
    if (raw.startsWith('category:')) return raw.slice(9).trim();
    return String(scope || '').trim();
  }

  function getRyanCouponDisplayRules() {
    return [
      {
        key: 'bottle',
        label: 'Bottle (H2 Water Bottle)',
        discountType: 'flat',
        discountValue: RYAN_BOTTLE_DISCOUNT_PAISE,
        commissionType: 'flat',
        commissionRate: 0,
        commissionPerOrderPaise: RYAN_BOTTLE_COMMISSION_PAISE,
      },
      {
        key: 'mist',
        label: 'Mist (H2 Hydrogen Mist Spray)',
        discountType: 'flat',
        discountValue: RYAN_MIST_DISCOUNT_PAISE,
        commissionType: 'flat',
        commissionRate: 0,
        commissionPerOrderPaise: RYAN_MIST_COMMISSION_PAISE,
      },
      {
        key: 'bundle',
        label: 'Bottle + Mist Bundle',
        discountType: 'flat',
        discountValue: RYAN_BUNDLE_EXTRA_DISCOUNT_PAISE,
        commissionType: 'flat',
        commissionRate: 0,
        commissionPerOrderPaise: RYAN_BOTTLE_COMMISSION_PAISE + RYAN_MIST_COMMISSION_PAISE,
      },
    ];
  }

  function buildCouponDisplayPricingRules(coupon, influencerRow = null) {
    const scopeRules = parseCouponScopeRules(coupon?.scopeRules ?? coupon?.scopeRulesJson ?? coupon?.scope_rules_json);
    if (Array.isArray(scopeRules) && scopeRules.length > 0) {
      return scopeRules.map((rule) => {
        const commTypeRaw = String(rule?.commissionType || 'flat').trim().toLowerCase();
        const isPercentComm = commTypeRaw.includes('percent') || commTypeRaw === '%';
        const commRate = Number(rule?.commissionRate || 0);
        const commPaise = Number(
          rule?.commissionPerOrderPaise ??
            (!isPercentComm ? Math.round(Number(rule?.commissionValue || 0) * 100) : 0)
        );
        return {
          key: String(rule?.scope || '').trim().toLowerCase() || 'custom',
          label: formatDisplayScopeRuleLabel(rule?.scope),
          discountType: String(rule?.discountType || 'flat').trim().toLowerCase(),
          discountValue: Number(rule?.discountValue || 0),
          commissionType: isPercentComm ? 'percentage' : 'flat',
          commissionRate: commRate,
          commissionPerOrderPaise: Math.max(0, Math.round(commPaise || 0)),
        };
      });
    }
    const isRyan = isRyanIdentity({
      name: influencerRow?.name,
      handle: influencerRow?.handle,
      email: influencerRow?.email,
      code: coupon?.code,
    });
    return isRyan ? getRyanCouponDisplayRules() : [];
  }

  function getInfluencerCouponRows(influencerIds = []) {
    const ids = Array.from(new Set(
      influencerIds.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0)
    ));
    if (!ids.length) return [];
    const reportableSql = buildReportableInfluencerOrderSql('mo');
    return db.prepare(`
      SELECT c.id, c.code, c.description, c.discount_type AS discountType, c.discount_value AS discountValue,
             c.commission_type AS commissionType, c.commission_rate AS commissionRate,
             c.commission_per_order_paise AS commissionPerOrderPaise,
             c.scope_rules_json AS scopeRulesJson,
             c.max_redemptions AS maxRedemptions, c.valid_till AS validTill, c.expires_at AS expiresAt,
             c.applies_to AS appliesTo,
             c.active, c.is_active AS isActive, c.influencer_id AS influencerId,
             COUNT(mo.id) AS usageCount,
             COALESCE(SUM(mo.total_amount), 0) AS revenue
      FROM coupons c
      LEFT JOIN merch_orders mo
        ON (mo.coupon_id = c.id OR LOWER(TRIM(COALESCE(mo.coupon_code, ''))) = LOWER(TRIM(c.code)))
       AND mo.influencer_id = c.influencer_id
       AND ${reportableSql}
      WHERE c.portal = 'merch'
        AND c.influencer_id IN (${ids.map(() => '?').join(', ')})
      GROUP BY c.id
      ORDER BY c.code ASC
    `).all(...ids);
  }

  function getInfluencerStatsRows(influencerIds = [], { startDate = '', endDate = '' } = {}) {
    const ids = Array.from(new Set(
      influencerIds.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0)
    ));
    if (!ids.length) return [];
    const reportableSql = buildReportableInfluencerOrderSql('');
    const periodClauses = [];
    const periodParams = [];
    const periodStart = String(startDate || '').trim();
    const periodEnd = String(endDate || '').trim();
    if (periodStart) {
      periodClauses.push('substr(created_at, 1, 10) >= ?');
      periodParams.push(periodStart);
    }
    if (periodEnd) {
      periodClauses.push('substr(created_at, 1, 10) <= ?');
      periodParams.push(periodEnd);
    }
    const periodSqlSuffix = periodClauses.length ? ` AND ${periodClauses.join(' AND ')}` : '';
    return db.prepare(`
      SELECT influencer_id AS influencerId,
             COUNT(*) AS totalOrders,
             COALESCE(SUM(CASE WHEN LOWER(COALESCE(payment_status, '')) = 'paid' THEN 1 ELSE 0 END), 0) AS paidOrders,
             COALESCE(SUM(CASE WHEN LOWER(COALESCE(payment_status, '')) = 'cod_pending' THEN 1 ELSE 0 END), 0) AS codPendingOrders,
             COALESCE(SUM(total_amount), 0) AS revenue,
             COALESCE(SUM(commission_amount_paise), 0) AS totalCommissionEarned,
             COALESCE(SUM(CASE WHEN coupon_id IS NOT NULL OR TRIM(COALESCE(coupon_code, '')) != '' THEN 1 ELSE 0 END), 0) AS couponUsage
      FROM merch_orders
      WHERE influencer_id IN (${ids.map(() => '?').join(', ')})
        AND ${reportableSql}${periodSqlSuffix}
      GROUP BY influencer_id
    `).all(...ids, ...periodParams);
  }

  function parseInfluencerSocialLinks(rawValue) {
    if (!rawValue) return [];
    if (Array.isArray(rawValue)) {
      return Array.from(new Set(rawValue.map((item) => String(item || '').trim()).filter(Boolean)));
    }
    const text = String(rawValue || '').trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((item) => String(item || '').trim()).filter(Boolean)));
      }
    } catch {
      // Fall back to line-based parsing.
    }
    return Array.from(
      new Set(
        text
          .split(/[\n,]/)
          .map((item) => String(item || '').trim())
          .filter(Boolean)
      )
    );
  }

  function serializeInfluencer(row, coupons = [], stats = {}, payments = []) {
    const commissionPerOrderPaise = Math.max(0, Math.round(Number(row.commissionPerOrderPaise ?? row.commission_per_order_paise ?? 0)));
    const revenue = Number(stats.revenue || 0);
    const paymentTotal = payments
      .filter((payment) => ['paid', 'processed', 'completed', 'settled'].includes(String(payment.status || '').toLowerCase()))
      .reduce((sum, payment) => sum + Number(payment.amountPaise || 0), 0);
    const paidCommissionRecorded = Number(row.paidCommission ?? row.paid_commission);
    return {
      id: Number(row.id),
      name: String(row.name || ''),
      handle: String(row.handle || ''),
      email: String(row.email || ''),
      phone: String(row.phone || ''),
      notes: String(row.notes || ''),
      avatarUrl: String(row.avatarUrl || row.avatar_url || ''),
      bio: String(row.bio || ''),
      socialLinks: parseInfluencerSocialLinks(row.socialLinksJson || row.social_links_json),
      preferredPaymentDetails: String(row.preferredPaymentDetails || row.preferred_payment_details || ''),
      commissionRate: commissionPerOrderPaise / 100,
      commissionPerOrderPaise,
      paidCommission: Number.isFinite(paidCommissionRecorded)
        ? Math.max(0, Math.max(Math.round(paidCommissionRecorded), paymentTotal))
        : paymentTotal,
      active: Number(row.active ?? 1) === 1,
      isRyanPartner: isRyanIdentity(row),
      pricingRules: isRyanIdentity(row) ? getRyanCouponDisplayRules() : [],
      coupons: coupons.map((coupon) => String(coupon.code || '')).filter(Boolean),
      couponDetails: coupons.map((coupon) => {
        const scopeRules = parseCouponScopeRules(coupon.scopeRulesJson);
        return {
          id: Number(coupon.id),
          code: String(coupon.code || ''),
          description: String(coupon.description || ''),
          discountType: String(coupon.discountType || ''),
          discountValue: Number(coupon.discountValue || 0),
          commissionType: String(coupon.commissionType || 'flat'),
          commissionRate: Number(coupon.commissionRate || 0),
          commissionPerOrderPaise: Math.max(0, Math.round(Number(coupon.commissionPerOrderPaise || 0))),
          maxRedemptions: coupon.maxRedemptions == null ? null : Number(coupon.maxRedemptions),
          validTill: coupon.validTill || null,
          expiresAt: coupon.expiresAt || null,
          scopeRulesJson: coupon.scopeRulesJson || null,
          scopeRules,
          pricingRules: buildCouponDisplayPricingRules(coupon, row),
          appliesTo: String(coupon.appliesTo || 'merch'),
          active: Number(coupon.isActive ?? coupon.active ?? 0) === 1,
          usageCount: Number(coupon.usageCount || 0),
          revenue: Number(coupon.revenue || 0),
        };
      }),
      totalOrders: Number(stats.totalOrders || 0),
      confirmedPaidOrders: Number(stats.paidOrders ?? stats.totalOrders ?? 0),
      codPendingOrders: Number(stats.codPendingOrders || 0),
      revenue,
      couponUsage: Number(stats.couponUsage || 0),
      activeCampaigns: coupons.filter((coupon) => Number(coupon.isActive ?? coupon.active ?? 0) === 1).length,
      commission: Math.max(0, Math.round(Number(stats.totalCommissionEarned || 0))),
      payments: payments.map((p) => ({ ...p })),
      createdAt: row.createdAt || row.created_at || null,
      updatedAt: row.updatedAt || row.updated_at || null,
    };
  }

  function normalizeCommissionPaymentPayload(body = {}) {
    const amountPaise = Number(body.amountPaise ?? body.amount_paise ?? body.amount ?? 0);
    const rawStatus = String(body.status || 'paid').trim().toLowerCase();
    return {
      amountPaise: Number.isFinite(amountPaise) ? Math.max(0, Math.round(amountPaise)) : 0,
      paymentMethod: String(body.paymentMethod || body.payment_method || '').trim(),
      referenceNumber: String(body.referenceNumber || body.reference_number || '').trim(),
      status: ['pending', 'paid', 'processed', 'completed', 'settled', 'cancelled'].includes(rawStatus) ? rawStatus : 'paid',
      paidAt: String(body.paidAt || body.paid_at || '').trim(),
      note: String(body.note || '').trim(),
    };
  }

  function verifyAdminAuthorization(req, password) {
    const inputPass = String(password || '').trim();
    if (!inputPass) return false;
    if (ADMIN_DISCOUNT_GATE_PASSWORD && inputPass === ADMIN_DISCOUNT_GATE_PASSWORD) return true;

    const adminUserId = Number(req?.user?.sub);
    if (Number.isInteger(adminUserId) && adminUserId > 0) {
      try {
        const userRow = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(adminUserId);
        if (userRow?.password_hash && bcrypt.compareSync(inputPass, userRow.password_hash)) {
          return true;
        }
      } catch (err) {
        console.warn('[Merch] Admin authorization password check error:', err?.message || err);
      }
    }

    const adminEmail = String(req?.user?.email || '').trim().toLowerCase();
    if (adminEmail) {
      try {
        const userRow = db.prepare('SELECT password_hash FROM users WHERE lower(email) = ?').get(adminEmail);
        if (userRow?.password_hash && bcrypt.compareSync(inputPass, userRow.password_hash)) {
          return true;
        }
      } catch (err) {
        console.warn('[Merch] Admin authorization email password check error:', err?.message || err);
      }
    }

    return false;
  }

  function buildInfluencerCommissionInvoiceHtml({
    payment,
    influencer,
    coupons = [],
    commissionEarnedPaise = 0,
    commissionPaidPaise = 0,
    cumulativePaidPaise = 0,
    balanceRemainingPaise = 0,
    formattedDate = '',
    req = null,
  }) {
    const couponList = coupons.map((c) => c.code || c).filter(Boolean).join(', ') || 'None';
    const invoiceNum = payment.invoice_number || payment.invoiceNumber || 'H2-INV-COM';
    const refNum = payment.reference_number || payment.referenceNumber || 'N/A';
    const method = payment.payment_method || payment.paymentMethod || 'Direct Transfer';
    const status = (payment.status || 'PAID').toUpperCase();
    const logoUrl = 'https://h2houseofhealth.com/cdn/shop/files/H2_Logo9664.png?v=1767874858&width=240';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Commission Invoice ${escapeHtml(invoiceNum)} - H2 House of Health</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400..800;1,9..40,400..800&display=swap" rel="stylesheet">
  <style>
    body {
      font-family: 'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      background-color: #f8f3ee;
      color: #14233b;
      margin: 0;
      padding: 24px 12px;
      -webkit-font-smoothing: antialiased;
    }
    .invoice-card {
      max-width: 680px;
      margin: 0 auto;
      background: #ffffff;
      border-radius: 16px;
      box-shadow: 0 10px 30px rgba(174, 84, 49, 0.08);
      border: 1px solid #e7cabb;
      overflow: hidden;
    }
    .header {
      background: #fffaf7;
      border-bottom: 1px solid #e7cabb;
      padding: 28px 36px 24px;
      position: relative;
    }
    .header::before {
      content: '';
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 4px;
      background: linear-gradient(90deg, #b63b20, #c8652d, #ad3c22);
    }
    .header-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      margin-bottom: 20px;
    }
    .logo-img {
      height: 46px;
      width: auto;
      display: block;
    }
    .badge-paid {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      background: #ad3c22;
      color: #ffffff;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.08em;
      padding: 6px 14px;
      border-radius: 9999px;
      text-transform: uppercase;
      box-shadow: 0 2px 8px rgba(173, 60, 34, 0.25);
    }
    .header-title-block {
      margin-top: 4px;
    }
    .brand-eyebrow {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.12em;
      color: #ad3c22;
      text-transform: uppercase;
      margin: 0 0 6px;
    }
    .brand-title {
      font-family: Georgia, 'Times New Roman', serif;
      font-size: 26px;
      line-height: 32px;
      font-weight: 700;
      color: #14233b;
      margin: 0;
    }
    .brand-sub {
      font-size: 13px;
      color: #657384;
      margin: 4px 0 0;
    }
    .meta-banner {
      background: #b63b20;
      color: #ffffff;
      border-radius: 8px;
      padding: 16px 20px;
      margin-top: 20px;
      box-shadow: 0 6px 16px rgba(182, 59, 32, 0.12);
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
      gap: 14px;
    }
    .meta-item-label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.07em;
      color: rgba(255, 255, 255, 0.8);
      margin-bottom: 4px;
      font-weight: 600;
    }
    .meta-item-val {
      font-size: 14px;
      font-weight: 700;
      color: #ffffff;
      word-break: break-word;
    }
    .body {
      padding: 30px 36px;
      background: #ffffff;
    }
    .parties-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 18px;
      margin-bottom: 26px;
    }
    @media (max-width: 580px) {
      .parties-grid { grid-template-columns: 1fr; }
      .header { padding: 22px 20px; text-align: center; }
      .header-top { flex-direction: column; align-items: center; text-align: center; gap: 14px; }
      .logo-img { margin: 0 auto; }
      .header-title-block { text-align: center; }
      .body { padding: 22px 20px; }
      .footer { padding: 22px 18px 20px !important; text-align: center !important; }
      .meta-banner { grid-template-columns: 1fr 1fr; text-align: center; }
    }
    .party-box {
      background: #fffaf7;
      border: 1px solid #e7cabb;
      border-radius: 10px;
      padding: 18px 20px;
    }
    .party-title {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #ad3c22;
      margin: 0 0 8px;
    }
    .party-name {
      font-size: 17px;
      font-weight: 700;
      color: #14233b;
      margin: 0 0 6px;
    }
    .party-info {
      font-size: 13px;
      color: #52606f;
      margin: 4px 0;
      line-height: 1.48;
      word-break: break-word;
    }
    .party-info strong {
      color: #14233b;
    }
    .coupon-badge {
      display: inline-block;
      background: rgba(174, 84, 49, 0.12);
      color: #ad3c22;
      padding: 2px 7px;
      border-radius: 4px;
      font-weight: 700;
      font-size: 12px;
    }
    .table-wrap {
      margin-bottom: 26px;
      border: 1px solid #e7cabb;
      border-radius: 10px;
      overflow: hidden;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      text-align: left;
    }
    th {
      background: #b63b20;
      color: #ffffff;
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      padding: 13px 18px;
      border: 0;
    }
    td {
      padding: 14px 18px;
      font-size: 14px;
      border-top: 1px solid #f0ded4;
      color: #14233b;
    }
    .amt {
      text-align: right;
      font-weight: 600;
      color: #14233b;
    }
    .total-highlight {
      background: #f5e8e1;
      font-weight: 700;
    }
    .total-highlight td {
      color: #ad3c22;
      font-size: 16px;
      font-weight: 800;
      border-top: 2px solid #e7cabb;
      border-bottom: 2px solid #e7cabb;
    }
    .notes-box {
      background: #fffaf7;
      border: 1px solid #e7cabb;
      border-left: 4px solid #ad3c22;
      padding: 14px 18px;
      border-radius: 0 8px 8px 0;
      margin-bottom: 26px;
    }
    .notes-title {
      font-size: 12px;
      font-weight: 700;
      color: #ad3c22;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin: 0 0 4px;
    }
    .notes-text {
      font-size: 13px;
      color: #52606f;
      margin: 0;
      line-height: 1.5;
    }
    .footer {
      background: #f4eee9;
      border-top: 1px solid #ead8cd;
      padding: 24px 36px 20px;
      text-align: center;
      color: #52606f;
      font-size: 12px;
      line-height: 1.6;
    }
    .footer strong {
      color: #14233b;
    }
    .invoice-company-footer {
      display: flex;
      justify-content: space-between;
      text-align: left;
      gap: 20px;
      margin-bottom: 16px;
      font-size: 13px;
      line-height: 1.6;
      color: #14233b;
      border-bottom: 1px solid #d2a08d;
      padding-bottom: 16px;
    }
    .invoice-company-footer a {
      color: #ad3c22;
      text-decoration: none;
      font-weight: 600;
    }
    @media (max-width: 580px) {
      .invoice-company-footer { flex-direction: column; text-align: center !important; gap: 10px; }
      .invoice-company-footer div { text-align: center !important; }
    }
    @media print {
      body { background: #ffffff !important; padding: 0 !important; }
      .invoice-card { box-shadow: none !important; border: 1px solid #e7cabb !important; max-width: 100% !important; border-radius: 0 !important; }
    }
  </style>
</head>
<body>
  <div class="invoice-card">
    <div class="header">
      <div class="header-top">
        <div>
          <img class="logo-img" src="${escapeHtml(logoUrl)}" alt="H2 House of Health">
        </div>
        <div>
          <span class="badge-paid">&#10003; ${escapeHtml(status)}</span>
        </div>
      </div>
      <div class="header-title-block">
        <p class="brand-eyebrow">OFFICIAL COMMISSION PAYMENT RECEIPT</p>
        <h1 class="brand-title">Commission Payment Receipt &amp; Invoice</h1>
        <p class="brand-sub">Official Commission Settlement Record &bull; H2 House of Health</p>
      </div>
      <div class="meta-banner">
        <div>
          <div class="meta-item-label">Invoice Number</div>
          <div class="meta-item-val">${escapeHtml(invoiceNum)}</div>
        </div>
        <div>
          <div class="meta-item-label">Payment Date</div>
          <div class="meta-item-val">${escapeHtml(formattedDate)}</div>
        </div>
        <div>
          <div class="meta-item-label">Payment Method</div>
          <div class="meta-item-val">${escapeHtml(method)}</div>
        </div>
        <div>
          <div class="meta-item-label">Reference / UTR ID</div>
          <div class="meta-item-val">${escapeHtml(refNum)}</div>
        </div>
      </div>
    </div>

    <div class="body">
      <div class="parties-grid">
        <div class="party-box">
          <p class="party-title">Paid To (Influencer)</p>
          <p class="party-name">${escapeHtml(influencer.name || 'Influencer Partner')}</p>
          <p class="party-info"><strong>Email:</strong> ${escapeHtml(payment.influencer_email || payment.influencerEmail || influencer.email || 'N/A')}</p>
          ${influencer.handle ? `<p class="party-info"><strong>Handle:</strong> ${escapeHtml(influencer.handle)}</p>` : ''}
          ${influencer.phone ? `<p class="party-info"><strong>Phone:</strong> ${escapeHtml(influencer.phone)}</p>` : ''}
          <p class="party-info"><strong>Coupon / Code:</strong> <span class="coupon-badge">${escapeHtml(couponList)}</span></p>
        </div>

        <div class="party-box">
          <p class="party-title">Issued By (Payer)</p>
          <p class="party-name">H2 House of Health</p>
          <p class="party-info">📍 47A, Journalist Colony, Road No:70, Jubilee Hills, Hyderabad - 500033</p>
          <p class="party-info"><strong>Admin Recipient:</strong> h2houseofhealth@gmail.com</p>
          <p class="party-info"><strong>Email:</strong> hello@h2houseofhealth.com</p>
          <p class="party-info"><strong>Phone:</strong> 91000 56979, 91000 86979</p>
          <p class="party-info"><strong>Website:</strong> www.h2houseofhealth.com</p>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Description</th>
              <th style="text-align:right;">Amount (INR)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <strong style="color:#14233b;">Commission Paid (This Receipt)</strong><br>
                <small style="color:#657384;">Method: ${escapeHtml(method)} &bull; Ref: ${escapeHtml(refNum)}</small>
              </td>
              <td class="amt" style="font-size:15px;color:#ad3c22;font-weight:700;">${formatMerchCurrency(commissionPaidPaise)}</td>
            </tr>
            <tr>
              <td>Total Commission Earned (Gross Referral Attribution)</td>
              <td class="amt">${formatMerchCurrency(commissionEarnedPaise)}</td>
            </tr>
            <tr>
              <td>Cumulative Total Paid to Date</td>
              <td class="amt">${formatMerchCurrency(cumulativePaidPaise)}</td>
            </tr>
            <tr class="total-highlight">
              <td><strong>Current Payment Settled</strong></td>
              <td class="amt"><strong>${formatMerchCurrency(commissionPaidPaise)}</strong></td>
            </tr>
            <tr>
              <td>Remaining Balance Due</td>
              <td class="amt" style="color:${balanceRemainingPaise > 0 ? '#ad3c22' : '#059669'};">${formatMerchCurrency(balanceRemainingPaise)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      ${payment.note ? `
        <div class="notes-box">
          <div class="notes-title">Payment Notes / Remarks</div>
          <div class="notes-text">${escapeHtml(payment.note)}</div>
        </div>
      ` : ''}
    </div>

    <div class="footer">
      <div class="invoice-company-footer">
        <div>
          📞 91000 56979, 91000 86979<br>
          ✉️ <a href="mailto:hello@h2houseofhealth.com">hello@h2houseofhealth.com</a>
        </div>
        <div style="text-align:right;">
          📍 47A, Journalist Colony, Road No:70,<br>
          Jubilee Hills, Hyderabad - 500033<br>
          🌐 <a href="https://www.h2houseofhealth.com">www.h2houseofhealth.com</a>
        </div>
      </div>
      <p style="margin:0 0 6px;color:#ad3c22;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">PREVENTIVE TODAY, HEALTHIER TOMORROW.</p>
      <p style="margin:0;color:#657384;font-size:11px;">This is an officially recorded commission payment receipt. Commission paid records are permanently locked and logged for accounting integrity.</p>
    </div>
  </div>
</body>
</html>`;
  }

  function buildInfluencerCommissionInvoiceText({
    payment,
    influencer,
    coupons = [],
    commissionEarnedPaise = 0,
    commissionPaidPaise = 0,
    cumulativePaidPaise = 0,
    balanceRemainingPaise = 0,
    formattedDate = '',
  }) {
    const couponList = coupons.map((c) => c.code || c).filter(Boolean).join(', ') || 'None';
    const invoiceNum = payment.invoice_number || payment.invoiceNumber || 'H2-INV-COM';
    const refNum = payment.reference_number || payment.referenceNumber || 'N/A';
    const method = payment.payment_method || payment.paymentMethod || 'Direct Transfer';
    const status = (payment.status || 'PAID').toUpperCase();

    return [
      '============================================================',
      'H2 HOUSE OF HEALTH - COMMISSION PAYMENT INVOICE & RECEIPT',
      '============================================================',
      '',
      `Invoice Number: ${invoiceNum}`,
      `Payment Date: ${formattedDate}`,
      `Payment Status: ${status}`,
      `Payment Method: ${method}`,
      `Reference / UTR ID: ${refNum}`,
      '',
      'INFLUENCER DETAILS:',
      `Name: ${influencer.name || 'Influencer Partner'}`,
      `Email: ${payment.influencer_email || payment.influencerEmail || influencer.email || 'N/A'}`,
      `Social Handle: ${influencer.handle || 'N/A'}`,
      `Coupon / Code: ${couponList}`,
      '',
      'COMMISSION BREAKDOWN:',
      `Current Commission Paid: ${formatMerchCurrency(commissionPaidPaise)}`,
      `Total Commission Earned: ${formatMerchCurrency(commissionEarnedPaise)}`,
      `Cumulative Commission Paid: ${formatMerchCurrency(cumulativePaidPaise)}`,
      `Remaining Balance Due: ${formatMerchCurrency(balanceRemainingPaise)}`,
      '',
      payment.note ? `Payment Notes: ${payment.note}\n` : '',
      'COMPANY DETAILS (FROM INVOICE):',
      'H2 House of Health',
      '📞 Phone: 91000 56979, 91000 86979',
      '✉️ Email: hello@h2houseofhealth.com',
      '📍 Address: 47A, Journalist Colony, Road No:70, Jubilee Hills, Hyderabad - 500033',
      '🌐 Website: www.h2houseofhealth.com',
      'Admin Recipient: h2houseofhealth@gmail.com',
      '',
      'Thank you for partnering with H2 House of Health.',
      '============================================================',
    ].filter(Boolean).join('\n');
  }

  // ─── Image-Type Email for Commission Payments (Like Order Placed Email) ───
  function buildInfluencerCommissionEmailHtml({
    payment,
    influencer,
    coupons = [],
    commissionEarnedPaise = 0,
    commissionPaidPaise = 0,
    cumulativePaidPaise = 0,
    balanceRemainingPaise = 0,
    formattedDate = '',
    recipientRole = 'influencer', // 'influencer' | 'admin'
    req = null,
  }) {
    const couponList = coupons.map((c) => c.code || c).filter(Boolean).join(', ') || 'None';
    const invoiceNum = payment.invoice_number || payment.invoiceNumber || 'H2-INV-COM';
    const refNum = payment.reference_number || payment.referenceNumber || 'N/A';
    const method = payment.payment_method || payment.paymentMethod || 'Direct Transfer';
    const status = (payment.status || 'PAID').toUpperCase();
    const influencerEmail = payment.influencer_email || payment.influencerEmail || influencer.email || 'N/A';
    const influencerName = influencer.name || 'Influencer Partner';
    const amountInr = (commissionPaidPaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const origin = getMerchEmailOrigin(req);
    const logoUrl = getMerchEmailAssetUrl(req, '/cdn/shop/files/H2_Logo9664.png?v=1767874858&width=240');
    const homeUrl = `${origin}/`;

    const heroTitle = recipientRole === 'admin'
      ? 'Commission Payout Recorded'
      : 'Commission Payment Received';

    const heroSubtitle = recipientRole === 'admin'
      ? `Commission amount paid to influencer: <strong style="color:#ad3c22;">${escapeHtml(influencerName)}</strong>`
      : `Commission amount sent to influencer: <strong style="color:#ad3c22;">${escapeHtml(influencerName)}</strong>`;

    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(heroTitle)} - H2 House of Health</title>
    <style>
      body, table, td, p, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
      table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
      img { -ms-interpolation-mode: bicubic; }
      @media only screen and (max-width: 620px) {
        .email-shell { width: 100% !important; max-width: 600px !important; }
        .mobile-pad { padding-left: 20px !important; padding-right: 20px !important; }
        .mobile-top-pad { padding-top: 22px !important; }
        .mobile-stack { display: block !important; width: 100% !important; }
        .mobile-center { text-align: center !important; }
        .mobile-left { text-align: left !important; }
        .mobile-logo { width: 142px !important; max-width: 142px !important; margin: 0 auto !important; }
        .hero-title { font-size: 30px !important; line-height: 38px !important; }
        .hero-subtitle { font-size: 19px !important; line-height: 26px !important; }
        .stat-cell { display: block !important; width: 100% !important; padding: 18px 12px !important; border-right: 0 !important; border-bottom: 1px solid rgba(255,255,255,0.45) !important; }
        .stat-cell-last { border-bottom: 0 !important; }
        .footer-logo-cell { border-right: 0 !important; border-bottom: 1px solid #d6a28c !important; padding: 0 0 18px !important; }
        .footer-copy-cell { padding: 18px 0 0 !important; }
        .footer-contact-right { text-align: left !important; padding-top: 8px !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background:#f6f1ec;color:#14233b;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#f6f1ec;">
      <tr>
        <td align="center" style="padding:20px 10px;">
          <table role="presentation" class="email-shell" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;border-collapse:collapse;background:#fffaf7;border-radius:12px;overflow:hidden;box-shadow:0 6px 24px rgba(0,0,0,0.06);border:1px solid #ebdcd3;">
            
            <!-- Top Logo & Help Header -->
            <tr>
              <td class="mobile-pad mobile-top-pad" style="padding:32px 32px 18px;background:#fffaf7;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                  <tr>
                    <td class="mobile-stack mobile-center" valign="middle" style="width:50%;">
                      <a href="${escapeHtml(homeUrl)}" style="text-decoration:none;">
                        <img class="mobile-logo" src="${escapeHtml(logoUrl)}" width="154" alt="H2 House of Health" style="display:block;border:0;width:154px;max-width:154px;height:auto;">
                      </a>
                    </td>
                    <td class="mobile-stack mobile-center" valign="middle" align="right" style="width:50%;font-size:13px;line-height:20px;color:#14233b;">
                      <p style="margin:0;font-size:14px;font-weight:600;color:#14233b;">Need Assistance?</p>
                      <a href="mailto:hello@h2houseofhealth.com" style="color:#ad3c22;text-decoration:none;font-size:13px;line-height:18px;">hello@h2houseofhealth.com</a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Hero Title Block -->
            <tr>
              <td class="mobile-pad" style="padding:16px 32px 28px;background:#fffaf7;text-align:center;">
                <h1 class="hero-title" style="margin:0;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:36px;line-height:44px;font-weight:700;">${escapeHtml(heroTitle)}</h1>
                <p class="hero-subtitle" style="margin:8px 0 0;color:#14233b;font-family:Georgia,'Times New Roman',serif;font-size:21px;line-height:28px;">${heroSubtitle}</p>
                <div style="width:54px;height:3px;background:#b63b20;margin:16px auto 0;border-radius:2px;"></div>
              </td>
            </tr>

            <!-- Stat Banner -->
            <tr>
              <td class="mobile-pad" style="padding:0 28px 28px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;background:#b63b20;border-radius:8px;box-shadow:0 8px 18px rgba(88,36,19,0.12);">
                  <tr>
                    <td class="stat-cell" align="center" style="width:33.33%;padding:22px 10px;border-right:1px solid rgba(255,255,255,0.48);color:#ffffff;">
                      <div style="font-size:26px;line-height:26px;color:#ffffff;">&#8377;</div>
                      <p style="margin:10px 0 4px;font-size:14px;line-height:18px;font-weight:500;color:#ffffff;">Amount Paid</p>
                      <p style="margin:0;font-size:20px;line-height:26px;font-weight:700;color:#ffffff;">₹${amountInr}</p>
                    </td>
                    <td class="stat-cell" align="center" style="width:33.33%;padding:22px 10px;border-right:1px solid rgba(255,255,255,0.48);color:#ffffff;">
                      <div style="font-size:26px;line-height:26px;color:#ffffff;">&#128197;</div>
                      <p style="margin:10px 0 4px;font-size:14px;line-height:18px;font-weight:500;color:#ffffff;">Payment Date</p>
                      <p style="margin:0;font-size:14px;line-height:20px;font-weight:600;color:#ffffff;">${escapeHtml(formattedDate)}</p>
                    </td>
                    <td class="stat-cell stat-cell-last" align="center" style="width:33.33%;padding:22px 10px;color:#ffffff;">
                      <div style="font-size:26px;line-height:26px;color:#ffffff;">&#10003;</div>
                      <p style="margin:10px 0 4px;font-size:14px;line-height:18px;font-weight:500;color:#ffffff;">Status</p>
                      <p style="margin:0;font-size:15px;line-height:20px;font-weight:700;color:#ffffff;text-transform:uppercase;">${escapeHtml(status)}</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Payout & Ledger Details -->
            <tr>
              <td class="mobile-pad" style="padding:0 30px 24px;">
                <h2 style="margin:0 0 14px;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:30px;font-weight:700;">Commission Payout Details</h2>
                
                <!-- Party & Meta Info Box -->
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;border:1px solid #e7cabb;border-radius:8px;background:#ffffff;margin-bottom:18px;">
                  <tr>
                    <td style="padding:16px 20px;">
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;line-height:22px;">
                        <tr>
                          <td style="padding:5px 0;color:#64748b;width:38%;">Influencer Name:</td>
                          <td style="padding:5px 0;color:#0f172a;font-weight:700;">${escapeHtml(influencerName)}</td>
                        </tr>
                        <tr>
                          <td style="padding:5px 0;color:#64748b;">Influencer Email:</td>
                          <td style="padding:5px 0;color:#0f172a;">${escapeHtml(influencerEmail)}</td>
                        </tr>
                        ${influencer.handle ? `
                        <tr>
                          <td style="padding:5px 0;color:#64748b;">Social Handle:</td>
                          <td style="padding:5px 0;color:#0f172a;">${escapeHtml(influencer.handle)}</td>
                        </tr>
                        ` : ''}
                        <tr>
                          <td style="padding:5px 0;color:#64748b;">Associated Coupon(s):</td>
                          <td style="padding:5px 0;color:#0f172a;font-weight:600;">${escapeHtml(couponList)}</td>
                        </tr>
                        <tr>
                          <td style="padding:5px 0;color:#64748b;">Payment Method:</td>
                          <td style="padding:5px 0;color:#0f172a;">${escapeHtml(method)}</td>
                        </tr>
                        <tr>
                          <td style="padding:5px 0;color:#64748b;">Reference / UTR ID:</td>
                          <td style="padding:5px 0;color:#0f172a;font-weight:600;">${escapeHtml(refNum)}</td>
                        </tr>
                        <tr>
                          <td style="padding:5px 0;color:#64748b;">Invoice Number:</td>
                          <td style="padding:5px 0;color:#0f172a;font-weight:600;">${escapeHtml(invoiceNum)}</td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>

                <!-- Financial Ledger Box -->
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;border:1px solid #e7cabb;border-radius:8px;background:#ffffff;table-layout:fixed;">
                  <tr>
                    <td style="padding:12px 20px;color:#14233b;font-size:14px;line-height:20px;border-bottom:1px solid #f0ded4;">Total Commission Earned (Gross Attribution)</td>
                    <td align="right" style="padding:12px 20px;color:#14233b;font-size:14px;line-height:20px;font-weight:600;white-space:nowrap;border-bottom:1px solid #f0ded4;">${formatMerchCurrency(commissionEarnedPaise)}</td>
                  </tr>
                  <tr>
                    <td style="padding:12px 20px;color:#14233b;font-size:14px;line-height:20px;border-bottom:1px solid #f0ded4;">Cumulative Commission Paid to Date</td>
                    <td align="right" style="padding:12px 20px;color:#14233b;font-size:14px;line-height:20px;font-weight:600;white-space:nowrap;border-bottom:1px solid #f0ded4;">${formatMerchCurrency(cumulativePaidPaise)}</td>
                  </tr>
                  <tr style="background:#f5e8e1;">
                    <td style="padding:16px 20px;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:17px;line-height:22px;font-weight:700;">Current Commission Settled</td>
                    <td align="right" style="padding:16px 20px;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:22px;line-height:26px;font-weight:700;white-space:nowrap;">${formatMerchCurrency(commissionPaidPaise)}</td>
                  </tr>
                  <tr>
                    <td style="padding:12px 20px;color:#14233b;font-size:14px;line-height:20px;border-top:1px solid #f0ded4;">Remaining Balance Due</td>
                    <td align="right" style="padding:12px 20px;font-size:14px;line-height:20px;font-weight:700;white-space:nowrap;border-top:1px solid #f0ded4;color:${balanceRemainingPaise > 0 ? '#b45309' : '#059669'};">${formatMerchCurrency(balanceRemainingPaise)}</td>
                  </tr>
                </table>

                ${payment.note ? `
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;background:#fffaf7;border:1px solid #e7cabb;border-left:4px solid #ad3c22;border-radius:0 8px 8px 0;margin-top:16px;">
                    <tr>
                      <td style="padding:12px 18px;">
                        <p style="margin:0 0 4px;font-size:12px;font-weight:700;color:#ad3c22;text-transform:uppercase;">Payment Notes / Remarks</p>
                        <p style="margin:0;font-size:13px;color:#52606f;line-height:1.5;">${escapeHtml(payment.note)}</p>
                      </td>
                    </tr>
                  </table>
                ` : ''}
              </td>
            </tr>

            <!-- Action Buttons Row -->
            <tr>
              <td class="mobile-pad" style="padding:0 30px 30px;">
                <a class="mobile-button" href="${escapeHtml(homeUrl)}" style="display:block;text-align:center;padding:16px 18px;border-radius:6px;background:#b63b20;color:#ffffff;text-decoration:none;font-family:Georgia,'Times New Roman',serif;font-size:20px;line-height:26px;font-weight:700;">Visit H2 House of Health&nbsp;&nbsp;&#8594;</a>
              </td>
            </tr>

            <!-- Footer: Matches Bottom of Invoice -->
            <tr>
              <td class="mobile-pad" align="center" style="padding:28px 24px 26px;background:#f4eee9;border-top:1px solid #ead8cd;text-align:center;">
                <!-- Centered Logo -->
                <div align="center" style="text-align:center;margin:0 auto 14px;">
                  <a href="${escapeHtml(homeUrl)}" style="display:inline-block;text-decoration:none;margin:0 auto;text-align:center;">
                    <img src="${escapeHtml(logoUrl)}" width="140" alt="H2 House of Health" style="display:block;border:0;width:140px;max-width:140px;height:auto;margin:0 auto;text-align:center;">
                  </a>
                </div>

                <!-- Brand Slogan -->
                <p style="margin:0 0 12px;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:22px;font-weight:700;letter-spacing:1px;text-transform:uppercase;text-align:center;">PREVENTIVE TODAY, HEALTHIER TOMORROW.</p>

                <!-- Social Links -->
                <div align="center" style="text-align:center;margin:0 auto 16px;">
                  <a href="https://www.instagram.com/h2houseofhealth" style="display:inline-block;width:28px;height:28px;margin:0 10px;color:#ad3c22;text-decoration:none;font-weight:700;font-size:22px;line-height:28px;text-align:center;" title="Instagram">&#9678;</a>
                  <a href="${escapeHtml(homeUrl)}" style="display:inline-block;width:28px;height:28px;margin:0 10px;color:#ad3c22;text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-weight:700;font-size:22px;line-height:28px;text-align:center;" title="Facebook">f</a>
                  <a href="${escapeHtml(homeUrl)}" style="display:inline-block;width:32px;height:28px;margin:0 10px;color:#ad3c22;text-decoration:none;font-weight:700;font-size:22px;line-height:28px;text-align:center;" title="YouTube">&#9658;</a>
                </div>

                <!-- Divider -->
                <div style="border-top:1px solid #d2a08d;margin:16px auto;width:100%;max-width:520px;"></div>

                <!-- Company Details: Fully Centered -->
                <div align="center" style="text-align:center;color:#14233b;font-size:13px;line-height:1.7;margin:0 auto;max-width:520px;">
                  <p style="margin:0 0 6px;text-align:center;">📞 <strong>91000 56979, 91000 86979</strong> &nbsp;&bull;&nbsp; ✉️ <a href="mailto:hello@h2houseofhealth.com" style="color:#14233b;text-decoration:none;font-weight:600;">hello@h2houseofhealth.com</a></p>
                  <p style="margin:0 0 6px;text-align:center;">📍 47A, Journalist Colony, Road No:70, Jubilee Hills, Hyderabad - 500033</p>
                  <p style="margin:0 0 10px;text-align:center;">🌐 <a href="https://www.h2houseofhealth.com" style="color:#ad3c22;text-decoration:none;font-weight:700;">www.h2houseofhealth.com</a></p>
                  <p style="margin:12px 0 0;color:#788696;font-size:11px;line-height:1.5;text-align:center;">Official Influencer Commission Settlement Receipt &bull; H2 House of Health</p>
                </div>
              </td>
            </tr>

          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
  }

  function buildInfluencerCommissionEmailText({
    payment,
    influencer,
    coupons = [],
    commissionEarnedPaise = 0,
    commissionPaidPaise = 0,
    cumulativePaidPaise = 0,
    balanceRemainingPaise = 0,
    formattedDate = '',
    recipientRole = 'influencer',
  }) {
    const couponList = coupons.map((c) => c.code || c).filter(Boolean).join(', ') || 'None';
    const invoiceNum = payment.invoice_number || payment.invoiceNumber || 'H2-INV-COM';
    const refNum = payment.reference_number || payment.referenceNumber || 'N/A';
    const method = payment.payment_method || payment.paymentMethod || 'Direct Transfer';
    const status = (payment.status || 'PAID').toUpperCase();
    const influencerName = influencer.name || 'Influencer Partner';
    const amountInr = (commissionPaidPaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const header = recipientRole === 'admin'
      ? `Commission amount paid to influencer: ${influencerName}`
      : `Commission amount sent to influencer: ${influencerName}`;

    return [
      '============================================================',
      'H2 HOUSE OF HEALTH - COMMISSION PAYMENT NOTIFICATION',
      '============================================================',
      '',
      header,
      `Amount Paid: ₹${amountInr}`,
      `Payment Date: ${formattedDate}`,
      `Payment Status: ${status}`,
      `Invoice Number: ${invoiceNum}`,
      `Payment Method: ${method}`,
      `Reference / UTR ID: ${refNum}`,
      '',
      'INFLUENCER DETAILS:',
      `Influencer Name: ${influencerName}`,
      `Email: ${payment.influencer_email || payment.influencerEmail || influencer.email || 'N/A'}`,
      `Coupon Code(s): ${couponList}`,
      '',
      'FINANCIAL BREAKDOWN:',
      `Total Commission Earned: ${formatMerchCurrency(commissionEarnedPaise)}`,
      `Cumulative Commission Paid: ${formatMerchCurrency(cumulativePaidPaise)}`,
      `Current Commission Paid: ${formatMerchCurrency(commissionPaidPaise)}`,
      `Remaining Balance Due: ${formatMerchCurrency(balanceRemainingPaise)}`,
      '',
      payment.note ? `Payment Notes: ${payment.note}\n` : '',
      'COMPANY DETAILS (FROM INVOICE):',
      'H2 House of Health',
      '📞 Phone: 91000 56979, 91000 86979',
      '✉️ Email: hello@h2houseofhealth.com',
      '📍 Address: 47A, Journalist Colony, Road No:70, Jubilee Hills, Hyderabad - 500033',
      '🌐 Website: www.h2houseofhealth.com',
      'Admin Recipient: h2houseofhealth@gmail.com',
      '',
      'Thank you for partnering with H2 House of Health.',
      '============================================================',
    ].filter(Boolean).join('\n');
  }

  // ─── Dispatch Commission Payment Emails to Influencer & Admin ───
  async function sendInfluencerCommissionNotificationEmails({
    payment,
    influencer,
    coupons = [],
    commissionEarnedPaise = 0,
    commissionPaidPaise = 0,
    cumulativePaidPaise = 0,
    balanceRemainingPaise = 0,
    formattedDate = '',
    req = null,
  }) {
    const influencerEmail = String(payment.influencerEmail || payment.influencer_email || influencer.email || '').trim().toLowerCase();
    const adminEmail = FIXED_ADMIN_EMAIL;
    const invoiceNumber = payment.invoiceNumber || payment.invoice_number || 'H2-INV-COM';
    const amountInr = (commissionPaidPaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const influencerName = influencer.name || 'Influencer Partner';

    const influencerHtml = buildInfluencerCommissionEmailHtml({
      payment,
      influencer,
      coupons,
      commissionEarnedPaise,
      commissionPaidPaise,
      cumulativePaidPaise,
      balanceRemainingPaise,
      formattedDate,
      recipientRole: 'influencer',
      req,
    });

    const influencerText = buildInfluencerCommissionEmailText({
      payment,
      influencer,
      coupons,
      commissionEarnedPaise,
      commissionPaidPaise,
      cumulativePaidPaise,
      balanceRemainingPaise,
      formattedDate,
      recipientRole: 'influencer',
    });

    const adminHtml = buildInfluencerCommissionEmailHtml({
      payment,
      influencer,
      coupons,
      commissionEarnedPaise,
      commissionPaidPaise,
      cumulativePaidPaise,
      balanceRemainingPaise,
      formattedDate,
      recipientRole: 'admin',
      req,
    });

    const adminText = buildInfluencerCommissionEmailText({
      payment,
      influencer,
      coupons,
      commissionEarnedPaise,
      commissionPaidPaise,
      cumulativePaidPaise,
      balanceRemainingPaise,
      formattedDate,
      recipientRole: 'admin',
    });

    const results = {
      influencer: { to: influencerEmail, status: 'pending' },
      admin: { to: adminEmail, status: 'pending' },
    };

    // 1. Send to Influencer
    try {
      if (typeof sendMerchEmail === 'function' && influencerEmail) {
        await sendMerchEmail({
          to: influencerEmail,
          subject: `Commission amount sent to influencer: ${influencerName} - ₹${amountInr} (${invoiceNumber}) | H2 House of Health`,
          text: influencerText,
          html: influencerHtml,
        });
        results.influencer.status = 'sent';
      } else {
        results.influencer.status = 'skipped_no_mailer';
      }
    } catch (err) {
      console.error('[Merch] Failed to email commission payout to influencer:', err.message);
      results.influencer.status = 'failed';
      results.influencer.error = err.message;
    }

    // 2. Send to Admin (Fixed copy: h2houseofhealth@gmail.com)
    try {
      if (typeof sendMerchEmail === 'function' && adminEmail) {
        await sendMerchEmail({
          to: adminEmail,
          subject: `Commission amount paid to influencer: ${influencerName} - ₹${amountInr} (${invoiceNumber}) | H2 House of Health`,
          text: adminText,
          html: adminHtml,
        });
        results.admin.status = 'sent';
      } else {
        results.admin.status = 'skipped_no_mailer';
      }
    } catch (err) {
      console.error('[Merch] Failed to email commission payout copy to admin:', err.message);
      results.admin.status = 'failed';
      results.admin.error = err.message;
    }

    return results;
  }

  function loadMerchInfluencers() {
    const rows = db.prepare(`
      SELECT id, name, handle, email, phone, notes, avatar_url AS avatarUrl, bio,
             social_links_json AS socialLinksJson, preferred_payment_details AS preferredPaymentDetails,
             commission_rate AS commissionRate, commission_per_order_paise AS commissionPerOrderPaise, paid_commission AS paidCommission, active, created_at AS createdAt, updated_at AS updatedAt
      FROM merch_influencers
      ORDER BY active DESC, datetime(created_at) DESC, id DESC
    `).all();
    const ids = rows.map((row) => Number(row.id));
    const couponRows = getInfluencerCouponRows(ids);
    const statRows = getInfluencerStatsRows(ids);
    const paymentRows = ids.length
      ? db.prepare(`
          SELECT id, influencer_id AS influencerId, amount_paise AS amountPaise, payment_method AS paymentMethod,
                 reference_number AS referenceNumber, status, paid_at AS paidAt, note, invoice_number AS invoiceNumber,
                 influencer_email AS influencerEmail, admin_email AS adminEmail, created_by AS createdBy,
                 created_at AS createdAt, updated_at AS updatedAt
          FROM merch_influencer_commission_payments
          WHERE influencer_id IN (${ids.map(() => '?').join(', ')})
          ORDER BY datetime(COALESCE(paid_at, created_at)) DESC, id DESC
        `).all(...ids)
      : [];
    const couponsByInfluencer = new Map();
    const statsByInfluencer = new Map();
    const paymentsByInfluencer = new Map();

    for (const coupon of couponRows) {
      const influencerId = Number(coupon.influencerId);
      if (!couponsByInfluencer.has(influencerId)) couponsByInfluencer.set(influencerId, []);
      couponsByInfluencer.get(influencerId).push(coupon);
    }
    for (const stats of statRows) {
      statsByInfluencer.set(Number(stats.influencerId), stats);
    }
    for (const payment of paymentRows) {
      const influencerId = Number(payment.influencerId);
      if (!paymentsByInfluencer.has(influencerId)) paymentsByInfluencer.set(influencerId, []);
      paymentsByInfluencer.get(influencerId).push(payment);
    }

    return rows.map((row) => serializeInfluencer(
      row,
      couponsByInfluencer.get(Number(row.id)) || [],
      statsByInfluencer.get(Number(row.id)) || {},
      paymentsByInfluencer.get(Number(row.id)) || []
    ));
  }

  function getInfluencerCommissionPayments(influencerId) {
    const id = Number(influencerId);
    if (!Number.isInteger(id) || id <= 0) return [];
    return db.prepare(`
      SELECT id, influencer_id AS influencerId, amount_paise AS amountPaise, payment_method AS paymentMethod,
             reference_number AS referenceNumber, status, paid_at AS paidAt, note, invoice_number AS invoiceNumber,
             influencer_email AS influencerEmail, admin_email AS adminEmail, created_by AS createdBy,
             created_at AS createdAt, updated_at AS updatedAt
      FROM merch_influencer_commission_payments
      WHERE influencer_id = ?
      ORDER BY datetime(COALESCE(paid_at, created_at)) DESC, id DESC
    `).all(id);
  }

  function maskCustomerName(name = '', isGuest = false) {
    const value = String(name || '').trim();
    if (!value) return isGuest ? 'Guest customer' : 'Customer';
    const parts = value.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0];
    return `${parts[0]} ${parts[parts.length - 1][0]?.toUpperCase() || ''}.`;
  }

  function buildInfluencerNotifications({ coupons = [], orders = [], payments = [] } = {}) {
    const notifications = [];
    const now = Date.now();
    const expiryWindowMs = 14 * 24 * 60 * 60 * 1000;

    for (const order of orders.slice(0, 6)) {
      notifications.push({
        id: `sale-${order.id}`,
        type: 'sale',
        title: 'New sale made',
        message: `${order.orderNumber} used ${order.couponUsed || 'an assigned coupon'}.`,
        time: order.orderDate || null,
      });
    }

    for (const coupon of coupons) {
      const expiry = String(coupon.expiresAt || coupon.validTill || '').trim();
      if (!expiry) continue;
      const expiryTime = new Date(expiry.replace(' ', 'T')).getTime();
      if (!Number.isFinite(expiryTime)) continue;
      const remainingMs = expiryTime - now;
      if (remainingMs > 0 && remainingMs <= expiryWindowMs) {
        notifications.push({
          id: `expiry-${coupon.id}`,
          type: 'warning',
          title: 'Coupon nearing expiry',
          message: `${coupon.code} expires on ${expiry}.`,
          time: expiry,
        });
      }
      if (Number(coupon.usageCount || 0) === 0) {
        notifications.push({
          id: `assigned-${coupon.id}`,
          type: 'info',
          title: 'New coupon assigned',
          message: `${coupon.code} is ready to share.`,
          time: coupon.createdAt || null,
        });
      }
    }

    for (const payment of payments.slice(0, 4)) {
      const paidLike = ['paid', 'processed', 'completed', 'settled'].includes(String(payment.status || '').toLowerCase());
      notifications.push({
        id: `payment-${payment.id}`,
        type: paidLike ? 'success' : 'info',
        title: paidLike ? 'Commission payment processed' : 'Commission credited',
        message: `${formatMerchPrice(payment.amountPaise || 0)}${payment.referenceNumber ? ` • Ref ${payment.referenceNumber}` : ''}`,
        time: payment.paidAt || payment.createdAt || null,
      });
    }

    return notifications
      .sort((left, right) => String(right.time || '').localeCompare(String(left.time || '')))
      .slice(0, 10);
  }

  function formatMerchCategoryLabel(rawCategory) {
    const cleaned = String(rawCategory || '').trim();
    if (!cleaned) return '';
    return cleaned
      .replace(/[-_]+/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' ');
  }

  function allocateProportionalPaise(totalPaise, weights = []) {
    const safeTotal = Math.max(0, Math.round(Number(totalPaise || 0)));
    const safeWeights = (Array.isArray(weights) ? weights : []).map((w) => Math.max(0, Number(w || 0)));
    const weightSum = safeWeights.reduce((acc, w) => acc + w, 0);
    if (!safeTotal || !safeWeights.length || weightSum <= 0) {
      return safeWeights.map(() => 0);
    }
    const rawShares = safeWeights.map((w, index) => {
      const exact = (safeTotal * w) / weightSum;
      const floored = Math.floor(exact);
      return { index, floored, remainder: exact - floored };
    });
    const allocated = rawShares.map((s) => s.floored);
    let remaining = safeTotal - allocated.reduce((acc, v) => acc + v, 0);
    const byRemainder = rawShares
      .slice()
      .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
    for (let i = 0; i < byRemainder.length && remaining > 0; i += 1) {
      allocated[byRemainder[i].index] += 1;
      remaining -= 1;
    }
    return allocated;
  }

  function resolveInfluencerOrderItemMetadata(item, variantBySkuMap = new Map()) {
    const snapshotSku = String(item.snapshotSku || '').trim();
    const snapshotProdName = String(item.snapshotProductName || '').trim();
    const snapshotVariant = String(item.snapshotVariantLabel || '').trim();

    const rawVarId = Number(item.resolvedVariantId || 0);
    const rawVarSku = String(item.variantSku || '').trim();
    const rawProdId = Number(item.resolvedProductId || 0);
    const rawProdName = String(item.resolvedProductName || '').trim();

    const idMatchesSnapshotSku = !snapshotSku || !rawVarSku || rawVarSku.toUpperCase() === snapshotSku.toUpperCase();
    // Allow valid variant_id lookup when product names change, while still blocking cross-SKU mismatches.
    const useIdLookup = Number.isInteger(rawVarId) && rawVarId > 0 && idMatchesSnapshotSku;

    const skuLookup = (!useIdLookup && snapshotSku)
      ? (variantBySkuMap.get(snapshotSku.toUpperCase()) || null)
      : null;

    const effectiveVariantId = useIdLookup ? rawVarId : (skuLookup ? Number(skuLookup.variantId) : null);
    const effectiveProductId = useIdLookup
      ? (Number.isInteger(rawProdId) && rawProdId > 0 ? rawProdId : null)
      : (skuLookup ? Number(skuLookup.productId) : null);
    const resolvedProdName = useIdLookup
      ? rawProdName
      : (skuLookup ? String(skuLookup.productName || '').trim() : '');
    const resolvedProdCategory = useIdLookup
      ? item.resolvedProductCategory
      : (skuLookup ? skuLookup.productCategory : '');
    const color = useIdLookup
      ? String(item.variantColor || '').trim()
      : (skuLookup ? String(skuLookup.color || '').trim() : '');
    const size = useIdLookup
      ? String(item.variantSize || '').trim()
      : (skuLookup ? String(skuLookup.size || '').trim() : '');
    const isCombo = useIdLookup
      ? Number(item.isCombo || 0) === 1
      : (skuLookup ? Number(skuLookup.isCombo || 0) === 1 : false);
    const variantSku = useIdLookup
      ? String(rawVarSku || snapshotSku).trim()
      : String((skuLookup && skuLookup.sku) || snapshotSku).trim();

    const hasVariantRecord = Number.isInteger(effectiveVariantId) && effectiveVariantId > 0;
    const hasProductRecord = Number.isInteger(effectiveProductId) && effectiveProductId > 0;
    const mappingFlags = [];

    if (!hasProductRecord) mappingFlags.push('Missing product record');
    if (!hasVariantRecord) mappingFlags.push('Missing variant record');

    const productName = resolvedProdName || snapshotProdName || 'Unknown Product (Unavailable)';
    if (!resolvedProdName && !snapshotProdName) {
      mappingFlags.push('Missing product name');
    }

    const formattedCategory = hasProductRecord ? formatMerchCategoryLabel(resolvedProdCategory) : '';
    const category = formattedCategory || 'Unavailable (missing mapping)';
    if (!formattedCategory) {
      mappingFlags.push('Missing category mapping');
    }

    let variant = '';
    if (hasVariantRecord) {
      const parts = [color, size].filter(Boolean);
      variant = parts.length ? parts.join(' / ') : (snapshotVariant || (isCombo ? 'Standard Combo' : (variantSku || 'Unavailable (missing variant)')));
    } else if (snapshotVariant) {
      variant = `${snapshotVariant} (Unmapped)`;
    } else {
      variant = 'Unavailable (missing mapping)';
    }

    const quantity = Math.max(0, Math.round(Number(item.quantity || 0)));
    const unitPrice = Math.max(0, Math.round(Number(item.unitPrice || 0)));
    const computedLine = unitPrice * quantity;
    const lineTotal = Math.max(0, Math.round(Number(item.lineTotal ?? computedLine)));

    return {
      id: Number(item.id || 0),
      orderId: Number(item.orderId || 0),
      productId: hasProductRecord ? effectiveProductId : null,
      variantId: hasVariantRecord ? effectiveVariantId : null,
      productName,
      category,
      variant,
      sku: variantSku,
      quantity,
      unitPrice,
      lineTotal,
      rawItemCommissionPaise: Math.max(0, Math.round(Number(item.commissionAmountPaise || 0))),
      hasMissingMapping: mappingFlags.length > 0,
      mappingFlags: [...new Set(mappingFlags)],
    };
  }

  function buildInfluencerDashboard(influencer, { page = 1, pageSize = 8, search = '', status = '', startDate = '', endDate = '', includeAllOrders = false } = {}) {
    if (!influencer || !Number(influencer.id)) return null;
    const influencerId = Number(influencer.id);
    const commissionPerOrderPaise = Math.max(0, Math.round(Number(influencer.commissionPerOrderPaise || influencer.commission_per_order_paise || 0)));
    const periodStart = String(startDate || '').trim();
    const periodEnd = String(endDate || '').trim();

    const reportableSql = buildReportableInfluencerOrderSql('mo');
    const periodClauses = [];
    const periodParams = [];
    if (periodStart) {
      periodClauses.push("substr(mo.created_at, 1, 10) >= ?");
      periodParams.push(periodStart);
    }
    if (periodEnd) {
      periodClauses.push("substr(mo.created_at, 1, 10) <= ?");
      periodParams.push(periodEnd);
    }
    const periodSqlSuffix = periodClauses.length ? ` AND ${periodClauses.join(' AND ')}` : '';

    const coupons = db.prepare(`
      SELECT c.id, c.code, c.description, c.discount_type AS discountType, c.discount_value AS discountValue,
             c.commission_type AS commissionType, c.commission_rate AS commissionRate,
             c.commission_per_order_paise AS commissionPerOrderPaise,
             c.applies_to AS appliesTo, c.max_redemptions AS maxRedemptions, c.per_user_limit AS perUserLimit,
             c.expires_at AS expiresAt, c.active, c.coupon_type AS couponType,
             c.is_active AS isActive, c.valid_from AS validFrom, c.valid_till AS validTill,
             c.created_at AS createdAt
      FROM coupons c
      WHERE c.portal = 'merch' AND c.influencer_id = ?
      ORDER BY c.active DESC, datetime(c.created_at) DESC, c.id DESC
    `).all(influencerId).map((coupon) => {
      const usageStats = db.prepare(`
        SELECT COUNT(*) AS total,
               COALESCE(SUM(mo.total_amount), 0) AS revenue,
               COALESCE(SUM(mo.commission_amount_paise), 0) AS commissionEarned,
               COUNT(*) AS orders
        FROM merch_orders mo
        WHERE mo.influencer_id = ?
          AND (mo.coupon_id = ? OR LOWER(TRIM(mo.coupon_code)) = LOWER(TRIM(?)))
          AND ${reportableSql}${periodSqlSuffix}
      `).get(influencerId, Number(coupon.id), String(coupon.code || ''), ...periodParams);
      const maxRedemptions = Number(coupon.maxRedemptions || 0);
      const usageCount = Number(usageStats.total || 0);
      return {
        id: Number(coupon.id),
        code: String(coupon.code || ''),
        description: String(coupon.description || ''),
        discountType: String(coupon.discountType || ''),
        discountValue: Number(coupon.discountValue || 0),
        couponType: String(coupon.couponType || 'public'),
        commissionType: String(coupon.commissionType || 'flat'),
        commissionRate: Number(coupon.commissionRate || 0),
        commissionPerOrderPaise: Number(coupon.commissionPerOrderPaise || 0),
        appliesTo: String(coupon.appliesTo || 'all'),
        maxRedemptions: Number.isFinite(maxRedemptions) && maxRedemptions > 0 ? maxRedemptions : null,
        perUserLimit: Number(coupon.perUserLimit || 1),
        expiresAt: coupon.expiresAt || coupon.validTill || null,
        active: Number(coupon.active ?? coupon.isActive ?? 0) === 1,
        usageCount,
        remainingUsage: Number.isFinite(maxRedemptions) && maxRedemptions > 0 ? Math.max(0, maxRedemptions - usageCount) : null,
        revenueGenerated: Number(usageStats.revenue || 0),
        commissionEarned: Number(usageStats.commissionEarned || 0),
        ordersGenerated: Number(usageStats.orders || 0),
        createdAt: coupon.createdAt || null,
      };
    });

    const rawOrderRows = db.prepare(`
      SELECT mo.id, mo.order_number AS orderNumber, mo.customer_name AS customerName, mo.customer_email AS customerEmail,
             mo.guest_name AS guestName, mo.guest_email AS guestEmail,
             mo.is_guest AS isGuest, mo.status, mo.payment_status AS paymentStatus,
             mo.payment_method AS paymentMethod, mo.razorpay_order_id AS razorpayOrderId,
             mo.razorpay_payment_id AS paymentReference,
             mo.is_internal_test AS isInternalTest, mo.internal_test_reason AS internalTestReason,
             mo.subtotal, mo.gst_amount AS gstAmount, mo.shipping_charge AS shippingCharge,
             mo.total_amount AS totalAmount, mo.discount_amount AS discountAmount, mo.commission_amount_paise AS commissionAmountPaise,
             mo.coupon_id AS couponId, mo.coupon_code AS couponCode, mo.created_at AS createdAt
      FROM merch_orders mo
      WHERE mo.influencer_id = ?
      ORDER BY datetime(mo.created_at) DESC, mo.id DESC
    `).all(influencerId);
    // Filter strictly to eligible confirmed orders BEFORE building any KPIs, charts, product metrics, or sales history.
    const allTimeEligibleOrders = rawOrderRows.filter((order) => isReportableInfluencerOrder(order));
    const hasDateFilter = Boolean(periodStart || periodEnd);
    const eligibleOrderRows = allTimeEligibleOrders.filter((order) => {
      const orderDay = String(order.createdAt || '').slice(0, 10);
      if (periodStart && orderDay && orderDay < periodStart) return false;
      if (periodEnd && orderDay && orderDay > periodEnd) return false;
      return true;
    });
    const orderIds = eligibleOrderRows.map((order) => Number(order.id));
    const itemRows = orderIds.length
      ? db.prepare(`
          SELECT moi.id,
                 moi.order_id AS orderId,
                 moi.variant_id AS variantId,
                 moi.product_name AS snapshotProductName,
                 moi.variant_label AS snapshotVariantLabel,
                 moi.sku AS snapshotSku,
                 moi.unit_price AS unitPrice,
                 moi.quantity AS quantity,
                 moi.line_total AS lineTotal,
                 moi.commission_amount_paise AS commissionAmountPaise,
                 mv.id AS resolvedVariantId,
                 mv.product_id AS resolvedVariantProductId,
                 mv.size AS variantSize,
                 mv.color AS variantColor,
                 mv.sku AS variantSku,
                 mp.id AS resolvedProductId,
                 mp.name AS resolvedProductName,
                 mp.slug AS resolvedProductSlug,
                 mp.category AS resolvedProductCategory,
                 mp.is_combo AS isCombo
          FROM merch_order_items moi
          LEFT JOIN merch_variants mv ON mv.id = moi.variant_id
          LEFT JOIN merch_products mp ON mp.id = mv.product_id
          WHERE moi.order_id IN (${orderIds.map(() => '?').join(', ')})
          ORDER BY moi.order_id ASC, moi.id ASC
        `).all(...orderIds)
      : [];
    const variantBySkuMap = new Map();
    if (itemRows.length) {
      const catalogSkus = db.prepare(`
        SELECT mv.id AS variantId, mv.product_id AS productId, mv.sku, mv.size, mv.color,
               mp.name AS productName, mp.category AS productCategory, mp.is_combo AS isCombo
        FROM merch_variants mv
        JOIN merch_products mp ON mp.id = mv.product_id
        ORDER BY mv.is_active DESC, mv.id ASC
      `).all();
      for (const row of catalogSkus) {
        const skuKey = String(row.sku || '').trim().toUpperCase();
        if (skuKey && !variantBySkuMap.has(skuKey)) {
          variantBySkuMap.set(skuKey, row);
        }
      }
    }
    const itemsByOrderId = new Map();
    for (const rawItem of itemRows) {
      const resolved = resolveInfluencerOrderItemMetadata(rawItem, variantBySkuMap);
      const id = Number(resolved.orderId);
      if (!itemsByOrderId.has(id)) itemsByOrderId.set(id, []);
      itemsByOrderId.get(id).push(resolved);
    }

    const monthlyMap = new Map();
    const topProductMap = new Map();
    const productBreakdownMap = new Map();
    const customerEmailCounts = new Map();

    let unitemizedOrderCount = 0;
    let itemizedOrderCount = 0;
    let totalUnitsSold = 0;
    let productGrossSubtotal = 0;
    let allocatedDiscountsTotal = 0;
    let productNetSalesTotal = 0;
    let unallocatedDiscountsTotal = 0;
    let unitemizedOrderSalesTotal = 0;
    let itemSubtotalAdjustmentTotal = 0;
    let shippingTotal = 0;
    let gstIncludedTotal = 0;
    let eligibleOrderSubtotalSum = 0;
    let eligibleOrderDiscountSum = 0;
    let missingMappingItemCount = 0;

    const allOrders = eligibleOrderRows.map((order) => {
      const rawItems = itemsByOrderId.get(Number(order.id)) || [];
      const orderStatus = String(order.status || 'pending').toLowerCase();
      const paymentStatus = String(order.paymentStatus || 'pending').toLowerCase();
      const paymentMethod = String(order.paymentMethod || 'online').toLowerCase();
      const isCodPending = paymentStatus === 'cod_pending';
      const paymentLabel = isCodPending ? 'COD Pending (Awaiting Collection)' : 'Paid';
      const commissionEarned = Math.max(0, Number(order.commissionAmountPaise || 0));
      const orderSubtotal = Math.max(0, Math.round(Number(order.subtotal || 0)));
      const orderDiscount = Math.max(0, Math.round(Number(order.discountAmount || 0)));
      const orderShipping = Math.max(0, Math.round(Number(order.shippingCharge || 0)));
      const orderGstIncluded = Math.max(0, Math.round(Number(order.gstAmount || 0)));
      const orderAmount = Math.max(0, Math.round(Number(order.totalAmount || 0)));

      eligibleOrderSubtotalSum += orderSubtotal;
      eligibleOrderDiscountSum += orderDiscount;
      shippingTotal += orderShipping;
      gstIncludedTotal += orderGstIncluded;

      const itemsLineSum = rawItems.reduce((sum, item) => sum + Number(item.lineTotal || 0), 0);
      const canAllocateDiscount = rawItems.length > 0 && itemsLineSum > 0 && orderDiscount <= itemsLineSum;
      const discountShares = canAllocateDiscount
        ? allocateProportionalPaise(orderDiscount, rawItems.map((item) => item.lineTotal))
        : rawItems.map(() => null);

      const rawItemCommSum = rawItems.reduce((sum, item) => sum + Number(item.rawItemCommissionPaise || 0), 0);
      const fallbackItemCommShares = (rawItems.length > 0 && commissionEarned > 0 && rawItemCommSum === 0)
        ? allocateProportionalPaise(commissionEarned, rawItems.map((item) => Math.max(1, Number(item.lineTotal || 0))))
        : null;

      if (rawItems.length > 0) {
        itemizedOrderCount += 1;
        if (!canAllocateDiscount && orderDiscount > 0) {
          unallocatedDiscountsTotal += orderDiscount;
        }
        if (orderSubtotal !== itemsLineSum) {
          itemSubtotalAdjustmentTotal += (orderSubtotal - itemsLineSum);
        }
        // Handle any discrepancy between (subtotal + shipping - discount) and recorded total_amount (e.g. rounding floor)
        const expectedOrderTotal = orderSubtotal + orderShipping - orderDiscount;
        if (orderAmount !== expectedOrderTotal) {
          itemSubtotalAdjustmentTotal += (orderAmount - expectedOrderTotal);
        }
      } else {
        unitemizedOrderCount += 1;
        unitemizedOrderSalesTotal += Math.max(0, orderAmount - orderShipping);
        missingMappingItemCount += 1;
      }

      const items = rawItems.map((item, idx) => {
        const allocatedDiscount = discountShares[idx];
        const netSales = allocatedDiscount !== null
          ? Math.max(0, Number(item.lineTotal || 0) - allocatedDiscount)
          : Number(item.lineTotal || 0);
        const itemCommission = fallbackItemCommShares
          ? fallbackItemCommShares[idx]
          : Number(item.rawItemCommissionPaise || 0);

        totalUnitsSold += item.quantity;
        productGrossSubtotal += item.lineTotal;
        if (allocatedDiscount !== null) allocatedDiscountsTotal += allocatedDiscount;
        productNetSalesTotal += netSales;
        if (item.hasMissingMapping) missingMappingItemCount += 1;

        const breakdownKey = `${item.productId || `unmapped:${item.productName.toLowerCase()}`}::${item.variantId || `unmapped:${item.variant.toLowerCase()}`}::${item.hasMissingMapping ? '1' : '0'}`;
        const existingBreakdown = productBreakdownMap.get(breakdownKey) || {
          productId: item.productId,
          variantId: item.variantId,
          productName: item.productName,
          category: item.category,
          variant: item.variant,
          sku: item.sku,
          unitsSold: 0,
          orderIds: new Set(),
          grossSales: 0,
          allocatedDiscount: 0,
          netSales: 0,
          hasMissingMapping: item.hasMissingMapping,
          mappingFlags: [...item.mappingFlags],
        };
        existingBreakdown.unitsSold += item.quantity;
        existingBreakdown.orderIds.add(Number(order.id));
        existingBreakdown.grossSales += item.lineTotal;
        existingBreakdown.allocatedDiscount += allocatedDiscount !== null ? allocatedDiscount : 0;
        existingBreakdown.netSales += netSales;
        if (item.hasMissingMapping) {
          existingBreakdown.hasMissingMapping = true;
          existingBreakdown.mappingFlags = [...new Set([...existingBreakdown.mappingFlags, ...item.mappingFlags])];
        }
        productBreakdownMap.set(breakdownKey, existingBreakdown);

        const topKey = String(item.productName || 'Merch Product');
        const topStats = topProductMap.get(topKey) || { name: topKey, quantity: 0, revenue: 0 };
        topStats.quantity += Number(item.quantity || 0);
        topStats.revenue += Number(item.lineTotal || 0);
        topProductMap.set(topKey, topStats);

        return {
          ...item,
          allocatedDiscount,
          netSales,
          commissionEarned: itemCommission,
        };
      });

      const productSummary = items.length
        ? items.map((item) => `${item.productName}${item.variant && item.variant !== 'Standard' ? ` (${item.variant})` : ''} x${item.quantity}`).join(', ')
        : 'Unavailable (no order items recorded)';

      const orderDate = order.createdAt || null;
      const monthKey = String(orderDate || '').slice(0, 7);
      if (monthKey) {
        const entry = monthlyMap.get(monthKey) || { sales: 0, commission: 0, orders: 0 };
        entry.sales += orderAmount;
        entry.commission += commissionEarned;
        entry.orders += 1;
        monthlyMap.set(monthKey, entry);
      }
      const normalizedEmail = normalizeMerchCustomerEmail(order.customerEmail);
      if (normalizedEmail) {
        customerEmailCounts.set(normalizedEmail, (customerEmailCounts.get(normalizedEmail) || 0) + 1);
      }

      return {
        id: Number(order.id),
        orderNumber: String(order.orderNumber || ''),
        orderDate,
        productSummary,
        customerName: maskCustomerName(order.customerName, Boolean(Number(order.isGuest || 0))),
        couponUsed: String(order.couponCode || ''),
        orderSubtotal,
        orderDiscount,
        orderShipping,
        orderGstIncluded,
        orderAmount,
        commissionEarned,
        orderStatus,
        paymentStatus,
        paymentMethod,
        paymentReference: String(order.paymentReference || ''),
        isCodPending,
        paymentLabel,
        hasMissingItems: items.length === 0,
        hasMissingMapping: items.length === 0 || items.some((i) => i.hasMissingMapping),
        items,
      };
    });

    const productBreakdown = [...productBreakdownMap.values()]
      .map((entry) => ({
        productId: entry.productId,
        variantId: entry.variantId,
        productName: entry.productName,
        category: entry.category,
        variant: entry.variant,
        sku: entry.sku,
        unitsSold: entry.unitsSold,
        orderCount: entry.orderIds.size,
        grossSales: entry.grossSales,
        allocatedDiscount: entry.allocatedDiscount,
        netSales: entry.netSales,
        hasMissingMapping: entry.hasMissingMapping,
        mappingFlags: entry.mappingFlags,
      }))
      .sort((a, b) => b.netSales - a.netSales || b.unitsSold - a.unitsSold || a.productName.localeCompare(b.productName) || a.variant.localeCompare(b.variant));

    const searchTerm = String(search || '').trim().toLowerCase();
    const statusTerm = String(status || '').trim().toLowerCase();
    const filteredOrders = allOrders.filter((order) => {
      if (statusTerm && statusTerm !== 'all' && String(order.orderStatus || '').toLowerCase() !== statusTerm && String(order.paymentStatus || '').toLowerCase() !== statusTerm) {
        return false;
      }
      if (!searchTerm) return true;
      return [order.orderNumber, order.productSummary, order.customerName, order.couponUsed, order.orderStatus, order.paymentStatus, order.paymentLabel]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(searchTerm));
    });

    const pageNumber = Math.max(1, Number(page || 1));
    const pageLimit = includeAllOrders ? Math.max(1, filteredOrders.length || 1) : Math.max(1, Math.min(20, Number(pageSize || 8)));
    const pageCount = Math.max(1, Math.ceil(filteredOrders.length / pageLimit));
    const currentPage = Math.min(pageNumber, pageCount);
    const offset = (currentPage - 1) * pageLimit;
    const pagedOrders = includeAllOrders ? filteredOrders : filteredOrders.slice(offset, offset + pageLimit);

    const attributedItemRows = [];
    for (const order of (includeAllOrders ? filteredOrders : pagedOrders)) {
      if (order.items.length) {
        order.items.forEach((item, idx) => {
          attributedItemRows.push({
            orderId: order.id,
            orderNumber: order.orderNumber,
            orderDate: order.orderDate,
            customerName: order.customerName,
            couponUsed: order.couponUsed,
            productName: item.productName,
            category: item.category,
            variant: item.variant,
            sku: item.sku,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            lineTotal: item.lineTotal,
            allocatedDiscount: item.allocatedDiscount,
            itemNetSales: item.netSales,
            orderSubtotal: order.orderSubtotal,
            orderDiscount: order.orderDiscount,
            orderShipping: order.orderShipping,
            orderAmount: order.orderAmount,
            paymentStatus: order.paymentStatus,
            paymentLabel: order.paymentLabel,
            orderStatus: order.orderStatus,
            isCodPending: order.isCodPending,
            commissionEarned: order.commissionEarned,
            itemCommissionEarned: item.commissionEarned,
            isPrimaryOrderRow: idx === 0,
            itemIndex: idx + 1,
            orderItemCount: order.items.length,
            hasMissingMapping: item.hasMissingMapping,
            mappingFlags: item.mappingFlags,
          });
        });
      } else {
        attributedItemRows.push({
          orderId: order.id,
          orderNumber: order.orderNumber,
          orderDate: order.orderDate,
          customerName: order.customerName,
          couponUsed: order.couponUsed,
          productName: 'Unavailable (no order items recorded)',
          category: 'Unavailable',
          variant: 'Unavailable',
          sku: '',
          quantity: 0,
          unitPrice: 0,
          lineTotal: 0,
          allocatedDiscount: null,
          itemNetSales: 0,
          orderSubtotal: order.orderSubtotal,
          orderDiscount: order.orderDiscount,
          orderShipping: order.orderShipping,
          orderAmount: order.orderAmount,
          paymentStatus: order.paymentStatus,
          paymentLabel: order.paymentLabel,
          orderStatus: order.orderStatus,
          isCodPending: order.isCodPending,
          commissionEarned: order.commissionEarned,
          itemCommissionEarned: order.commissionEarned,
          isPrimaryOrderRow: true,
          itemIndex: 1,
          orderItemCount: 1,
          hasMissingMapping: true,
          mappingFlags: ['No order items recorded'],
        });
      }
    }

    const confirmedOrders = allOrders;
    const paidOnlyOrders = confirmedOrders.filter((order) => String(order.paymentStatus || '').toLowerCase() === 'paid');
    const codPendingOrders = confirmedOrders.filter((order) => String(order.paymentStatus || '').toLowerCase() === 'cod_pending');
    const salesGenerated = confirmedOrders.reduce((sum, order) => sum + Number(order.orderAmount || 0), 0);
    const paidSalesGenerated = paidOnlyOrders.reduce((sum, order) => sum + Number(order.orderAmount || 0), 0);
    const codPendingSalesValue = codPendingOrders.reduce((sum, order) => sum + Number(order.orderAmount || 0), 0);
    const totalOrdersReferred = confirmedOrders.length;
    const commissionEarned = confirmedOrders.reduce((sum, order) => sum + Math.max(0, Number(order.commissionEarned || 0)), 0);
    const lifetimeCommissionEarned = allTimeEligibleOrders.reduce((sum, order) => sum + Math.max(0, Number(order.commissionAmountPaise || 0)), 0);
    const allCommissionPayments = getInfluencerCommissionPayments(influencerId);
    const isSettledCommissionPayment = (payment) => ['paid', 'processed', 'completed', 'settled'].includes(String(payment?.status || '').toLowerCase());
    const lifetimeCommissionPaidFromPayments = allCommissionPayments
      .filter(isSettledCommissionPayment)
      .reduce((sum, payment) => sum + Number(payment.amountPaise || 0), 0);
    const commissionPaidRecorded = Math.max(0, Math.round(Number(influencer.paidCommission ?? influencer.paid_commission ?? 0)));
    const lifetimeCommissionPaid = Math.max(lifetimeCommissionPaidFromPayments, commissionPaidRecorded);
    // Preserve accurate lifetime outstanding commission balance rather than subtracting period payouts from period earnings.
    const commissionPending = Math.max(0, lifetimeCommissionEarned - lifetimeCommissionPaid);
    const commissionPayments = allCommissionPayments.filter((payment) => {
      if (!hasDateFilter) return true;
      const paymentDay = String(payment.paidAt || payment.createdAt || '').slice(0, 10);
      if (!paymentDay) return false;
      if (periodStart && paymentDay < periodStart) return false;
      if (periodEnd && paymentDay > periodEnd) return false;
      return true;
    });
    const periodCommissionPaidFromPayments = commissionPayments
      .filter(isSettledCommissionPayment)
      .reduce((sum, payment) => sum + Number(payment.amountPaise || 0), 0);
    const commissionPaid = hasDateFilter ? periodCommissionPaidFromPayments : lifetimeCommissionPaid;
    const activeCoupons = coupons.filter((coupon) => Number(coupon.active) === 1).length;
    const couponUsage = confirmedOrders.filter((order) => Boolean(order.couponUsed)).length;
    const conversionRate = totalOrdersReferred ? Math.round((confirmedOrders.length / totalOrdersReferred) * 1000) / 10 : 0;
    const averageOrderValue = totalOrdersReferred ? Math.round(salesGenerated / totalOrdersReferred) : 0;
    const repeatCustomerCount = [...customerEmailCounts.values()].filter((count) => count > 1).length;
    const repeatCustomerPercentage = totalOrdersReferred ? Math.round((repeatCustomerCount / totalOrdersReferred) * 1000) / 10 : 0;

    const reconciledNetTotal =
      productNetSalesTotal -
      unallocatedDiscountsTotal +
      unitemizedOrderSalesTotal +
      itemSubtotalAdjustmentTotal +
      shippingTotal;

    const reconciliation = {
      eligibleOrderCount: totalOrdersReferred,
      itemizedOrderCount,
      unitemizedOrderCount,
      totalUnitsSold,
      productGrossSubtotal,
      allocatedDiscountsTotal,
      productNetSalesTotal,
      unallocatedDiscountsTotal,
      unitemizedOrderSalesTotal,
      itemSubtotalAdjustmentTotal,
      shippingTotal,
      gstIncludedTotal,
      eligibleOrderSubtotalSum,
      eligibleOrderDiscountSum,
      eligibleOrderSalesGenerated: salesGenerated,
      reconciledNetTotal,
      reconcilesToOrderSales: reconciledNetTotal === salesGenerated,
      missingMappingItemCount,
      discountAllocationMethod: 'Proportional to item gross line total using largest-remainder paise rounding when order items exist and order discount does not exceed item subtotal.',
    };

    const monthlyTrend = [...monthlyMap.entries()]
      .sort(([left], [right]) => String(left).localeCompare(String(right)))
      .map(([month, values]) => ({
        month,
        label: new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' }).format(new Date(`${month}-01T00:00:00`)),
        sales: Number(values.sales || 0),
        commission: Number(values.commission || 0),
        orders: Number(values.orders || 0),
      }))
      .slice(-12);

    const topProducts = [...topProductMap.values()]
      .sort((left, right) => right.revenue - left.revenue || right.quantity - left.quantity)
      .slice(0, 5);

    const bestCoupon = coupons.slice().sort((left, right) => right.revenueGenerated - left.revenueGenerated || right.usageCount - left.usageCount)[0] || null;
    const highestSalesMonth = monthlyTrend.slice().sort((left, right) => right.sales - left.sales)[0] || null;
    const lastPayment = allCommissionPayments.find(isSettledCommissionPayment) || null;
    const upcomingPaymentDate = commissionPending > 0 && (lastPayment?.paidAt || lastPayment?.createdAt)
      ? new Date(String(lastPayment.paidAt || lastPayment.createdAt).replace(' ', 'T'))
      : null;
    if (upcomingPaymentDate && !Number.isNaN(upcomingPaymentDate.getTime())) {
      upcomingPaymentDate.setDate(upcomingPaymentDate.getDate() + 14);
    }

    const notifications = buildInfluencerNotifications({
      coupons,
      orders: allOrders,
      payments: allCommissionPayments,
    });

    return {
      influencer: serializeInfluencer(influencer, coupons, {
        totalOrders: totalOrdersReferred,
        paidOrders: paidOnlyOrders.length,
        codPendingOrders: codPendingOrders.length,
        revenue: salesGenerated,
        totalCommissionEarned: commissionEarned,
        couponUsage,
      }, allCommissionPayments),
      summary: {
        totalSalesGenerated: salesGenerated,
        paidSalesGenerated,
        codPendingSalesValue,
        totalOrdersReferred,
        confirmedPaidOrders: paidOnlyOrders.length,
        codPendingOrders: codPendingOrders.length,
        totalCommissionEarned: commissionEarned,
        periodCommissionEarned: commissionEarned,
        commissionPending,
        commissionPaid,
        periodCommissionPaid: commissionPaid,
        lifetimeCommissionEarned,
        lifetimeCommissionPaid,
        lifetimeCommissionPending: commissionPending,
        hasDateFilter,
        activeCoupons,
        couponUsage,
        conversionRate,
        averageOrderValue,
      },
      productBreakdown,
      reconciliation,
      attributedItemRows,
      analytics: {
        monthlyTrend,
        topProducts,
        productBreakdown,
        bestCoupon: bestCoupon ? {
          code: bestCoupon.code,
          revenueGenerated: bestCoupon.revenueGenerated,
          usageCount: bestCoupon.usageCount,
        } : null,
        highestSalesMonth: highestSalesMonth ? {
          month: highestSalesMonth.month,
          label: highestSalesMonth.label,
          sales: highestSalesMonth.sales,
        } : null,
        repeatCustomerPercentage,
      },
      campaigns: db.prepare(`
        SELECT c.id, c.slug, c.name, c.coupon_code AS couponCode, c.target_product_id AS targetProductId,
               c.target_variant_id AS targetVariantId, c.target_variant_ids AS targetVariantIds, c.is_active AS isActive, c.created_at AS createdAt,
               (SELECT COUNT(*) FROM merch_campaign_clicks WHERE campaign_id = c.id) AS clicksCount,
               (SELECT COUNT(*) FROM merch_orders mo WHERE mo.campaign_id = c.id AND ${reportableSql}${periodSqlSuffix}) AS ordersCount,
               (SELECT COALESCE(SUM(mo.total_amount), 0) FROM merch_orders mo WHERE mo.campaign_id = c.id AND ${reportableSql}${periodSqlSuffix}) AS revenuePaise
        FROM merch_campaigns c
        WHERE c.influencer_id = ? AND c.is_active = 1
        ORDER BY c.created_at DESC
      `).all(influencerId, ...periodParams, ...periodParams),
      couponPerformance: coupons,
      salesHistory: {
        page: currentPage,
        pageSize: pageLimit,
        total: filteredOrders.length,
        pageCount,
        items: pagedOrders,
      },
      commission: {
        totalEarned: commissionEarned,
        periodEarned: commissionEarned,
        totalPaid: commissionPaid,
        periodPaid: commissionPaid,
        pending: commissionPending,
        lifetimeEarned: lifetimeCommissionEarned,
        lifetimePaid: lifetimeCommissionPaid,
        lifetimePending: commissionPending,
        hasDateFilter,
        lastPaymentDate: lastPayment?.paidAt || lastPayment?.createdAt || null,
        upcomingPayment: upcomingPaymentDate && !Number.isNaN(upcomingPaymentDate.getTime())
          ? upcomingPaymentDate.toISOString()
          : null,
      },
      commissionHistory: commissionPayments.map((payment) => ({
        id: Number(payment.id),
        paymentDate: payment.paidAt || payment.createdAt || null,
        amount: Number(payment.amountPaise || 0),
        paymentMethod: String(payment.paymentMethod || 'manual'),
        referenceNumber: String(payment.referenceNumber || ''),
        status: String(payment.status || 'pending'),
        note: String(payment.note || ''),
      })),
      performance: {
        bestCoupon: bestCoupon ? {
          code: bestCoupon.code,
          revenueGenerated: bestCoupon.revenueGenerated,
          usageCount: bestCoupon.usageCount,
        } : null,
        highestSalesMonth: highestSalesMonth ? {
          month: highestSalesMonth.month,
          label: highestSalesMonth.label,
          sales: highestSalesMonth.sales,
        } : null,
        topSellingProducts: topProducts,
        productBreakdown,
        averageOrderValue,
        repeatCustomerPercentage,
        conversionRate,
      },
      notifications,
    };
  }

  function buildInfluencerAdminReport(influencerId, options = {}) {
    const influencer = getInfluencerById(influencerId);
    if (!influencer) return null;
    const dashboard = buildInfluencerDashboard(influencer, {
      page: 1,
      pageSize: 1000,
      includeAllOrders: true,
      search: options.search || '',
      status: options.status || '',
      startDate: options.startDate || '',
      endDate: options.endDate || '',
    });
    if (!dashboard) return null;

    return {
      ...dashboard,
      generatedAt: new Date().toISOString(),
      periodLabel: [options.startDate, options.endDate].filter(Boolean).join(' to ') || 'all available dates',
    };
  }

  function formatInfluencerReportDateTime(value) {
    if (!value) return '-';
    const raw = String(value).trim();
    const parsed = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T') + (raw.length === 19 ? 'Z' : ''));
    if (Number.isNaN(parsed.getTime())) return raw;
    return new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    }).format(parsed);
  }

  function formatInfluencerReportDate(value) {
    if (!value) return '-';
    const raw = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
      const parsed = new Date(`${raw.slice(0, 10)}T00:00:00Z`);
      if (!Number.isNaN(parsed.getTime())) {
        return new Intl.DateTimeFormat('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(parsed);
      }
    }
    return raw;
  }

  function formatInfluencerCommissionRateDisplay(influencer, couponRows = []) {
    const ratePct = Number(influencer?.commissionRate || 0);
    const flatPerOrder = Number(influencer?.commissionPerOrderPaise || 0);
    if (flatPerOrder > 0 && ratePct <= 0) {
      return `${formatMerchCurrency(flatPerOrder)} / order`;
    }
    if (ratePct > 0) {
      return `${ratePct}%`;
    }
    const couponNotes = (Array.isArray(couponRows) ? couponRows : [])
      .filter((c) => c && c.code)
      .map((c) => {
        if (String(c.commissionType || '').toLowerCase() === 'percentage' && Number(c.commissionRate || 0) > 0) {
          return `${c.code}: ${Number(c.commissionRate)}%`;
        }
        if (Number(c.commissionPerOrderPaise || 0) > 0) {
          return `${c.code}: ${formatMerchCurrency(c.commissionPerOrderPaise)}`;
        }
        return `${c.code}: Category/Product rule`;
      });
    return couponNotes.length ? couponNotes.join(' · ') : 'Coupon / Product Rule';
  }

  function buildInfluencerAdminReportHtml(report, { forPdf = false } = {}) {
    const influencer = report?.influencer || {};
    const summary = report?.summary || {};
    const commission = report?.commission || {};
    const couponRows = Array.isArray(report?.couponPerformance) ? report.couponPerformance : [];
    const orderRows = Array.isArray(report?.salesHistory?.items) ? report.salesHistory.items : [];
    const productBreakdown = Array.isArray(report?.productBreakdown) ? report.productBreakdown : [];
    const itemRows = Array.isArray(report?.attributedItemRows) ? report.attributedItemRows : [];
    const reconciliation = report?.reconciliation || {};
    const commissionRows = Array.isArray(report?.commissionHistory) ? report.commissionHistory : [];
    const generatedAt = report?.generatedAt || new Date().toISOString();
    const periodLabel = report?.periodLabel || 'all available dates';
    const { logoDataUri, pageBgDataUri } = getH2BrandAssets();

    const isDateFiltered = Boolean(summary.hasDateFilter ?? commission.hasDateFilter ?? (periodLabel && periodLabel !== 'all available dates'));
    const totalOrders = Number(summary.totalOrdersReferred ?? influencer.totalOrders ?? 0);
    const paidOrdersCount = Number(summary.confirmedPaidOrders ?? Math.max(0, totalOrders - Number(summary.codPendingOrders || 0)));
    const codOrdersCount = Number(summary.codPendingOrders || 0);
    const ordersBreakdownNote = codOrdersCount > 0 ? `${paidOrdersCount} Paid, ${codOrdersCount} COD Pending` : `${paidOrdersCount} Paid · 0 COD Pending`;
    const totalSales = Number(summary.totalSalesGenerated ?? influencer.revenue ?? 0);
    const totalCommission = Number(summary.periodCommissionEarned ?? summary.totalCommissionEarned ?? commission.periodEarned ?? commission.totalEarned ?? influencer.commission ?? 0);
    const totalPaid = Number(summary.periodCommissionPaid ?? summary.commissionPaid ?? commission.periodPaid ?? commission.totalPaid ?? influencer.paidCommission ?? 0);
    const lifetimeEarned = Number(summary.lifetimeCommissionEarned ?? commission.lifetimeEarned ?? totalCommission);
    const lifetimePaid = Number(summary.lifetimeCommissionPaid ?? commission.lifetimePaid ?? totalPaid);
    const totalPending = Number(summary.lifetimeCommissionPending ?? summary.commissionPending ?? commission.pending ?? Math.max(0, lifetimeEarned - lifetimePaid));
    const conversionRate = summary.conversionRate ?? 0;
    const avgOrderValue = Number(summary.averageOrderValue || 0);
    const commissionRateDisplay = formatInfluencerCommissionRateDisplay(influencer, couponRows);
    const accountStatus = Number(influencer.active ?? 1) === 1 ? 'Active' : 'Inactive';
    const lifetimeBalanceNote = `Lifetime earned ${formatMerchCurrency(lifetimeEarned)} − Lifetime paid ${formatMerchCurrency(lifetimePaid)}`;

    const summaryCards = [
      ['Total Referred Orders', `${totalOrders}`, ordersBreakdownNote],
      ['Confirmed Paid Orders', `${paidOrdersCount}`, formatMerchCurrency(summary.paidSalesGenerated ?? 0)],
      ['COD Pending Orders', `${codOrdersCount}`, formatMerchCurrency(summary.codPendingSalesValue ?? 0)],
      ['Total Sales Generated', formatMerchCurrency(totalSales), 'Eligible order total (GST incl.)'],
      [isDateFiltered ? 'Commission Earned (Selected Period)' : 'Total Commission Earned', formatMerchCurrency(totalCommission), isDateFiltered ? `Lifetime earned: ${formatMerchCurrency(lifetimeEarned)}` : 'From eligible orders'],
      [isDateFiltered ? 'Commission Paid (In Period)' : 'Commission Paid', formatMerchCurrency(totalPaid), isDateFiltered ? `Lifetime paid: ${formatMerchCurrency(lifetimePaid)}` : 'Processed payouts'],
      ['Commission Pending (Awaiting Payout)', formatMerchCurrency(totalPending), isDateFiltered ? `Lifetime balance (${lifetimeBalanceNote})` : 'Lifetime payable balance (Earned − Paid)'],
      ['Conversion Rate', `${conversionRate}%`, `${summary.couponUsage ?? 0} coupon redemptions`],
      ['Average Order Value', formatMerchCurrency(avgOrderValue), 'Across eligible orders'],
    ];

    const productTotalUnits = productBreakdown.reduce((s, r) => s + Number(r.unitsSold || 0), 0);
    const productTotalGross = productBreakdown.reduce((s, r) => s + Number(r.grossSales || 0), 0);
    const productTotalDiscount = productBreakdown.reduce((s, r) => s + Number(r.allocatedDiscount || 0), 0);
    const productTotalNet = productBreakdown.reduce((s, r) => s + Number(r.netSales || 0), 0);

    const historyTotalQty = itemRows.reduce((s, r) => s + Number(r.quantity || 0), 0);
    const historyTotalLine = itemRows.reduce((s, r) => s + Number(r.lineTotal || 0), 0);
    const historyTotalOrderAmt = itemRows.filter((r) => r.isPrimaryOrderRow).reduce((s, r) => s + Number(r.orderAmount || 0), 0);
    const historyTotalCommission = itemRows.filter((r) => r.isPrimaryOrderRow).reduce((s, r) => s + Number(r.commissionEarned || 0), 0);

    const renderFulfillmentStatus = (statusVal) => {
      const s = String(statusVal || 'pending').trim().toLowerCase();
      return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Pending';
    };

    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(`${String(influencer.name || 'Influencer')} - Influencer Performance Report | H2 House of Health`)}</title>
    <style>
      :root {
        --h2-terracotta: ${H2_BRAND_INFO.primaryColor};
        --h2-terracotta-dark: ${H2_BRAND_INFO.primaryDark};
        --h2-border: rgba(174, 84, 49, 0.35);
        --h2-border-soft: rgba(174, 84, 49, 0.16);
        --h2-tint: ${H2_BRAND_INFO.tintBg};
        --ink: #111827;
        --muted: #4b5563;
      }
      * { box-sizing: border-box; }
      html, body { margin: 0; padding: 0; }
      body {
        font-family: system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif;
        color: var(--ink);
        background: ${forPdf ? '#ffffff' : '#f3f3f7'};
        font-size: ${forPdf ? '11px' : '12.5px'};
        line-height: 1.42;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .report-sheet {
        position: relative;
        width: ${forPdf ? '100%' : 'min(210mm, calc(100% - 24px))'};
        margin: ${forPdf ? '0' : '18px auto'};
        background: #ffffff;
        padding: ${forPdf ? '0' : '22mm 16mm 18mm'};
        box-shadow: ${forPdf ? 'none' : '0 10px 32px rgba(0,0,0,.10)'};
        overflow: ${forPdf ? 'visible' : 'hidden'};
      }
      ${!forPdf ? `
      .report-sheet::before {
        content: "";
        position: absolute;
        inset: 0 0 auto 0;
        height: 46mm;
        background: url('${pageBgDataUri}') no-repeat top center;
        background-size: 100% auto;
        pointer-events: none;
        z-index: 0;
      }
      .report-sheet > * { position: relative; z-index: 1; }
      ` : `
      .pdf-letterhead-bg {
        position: relative;
        padding-top: 2mm;
      }
      .pdf-letterhead-bg::before {
        content: "";
        position: absolute;
        inset: -8mm -8mm auto -8mm;
        height: 42mm;
        background: url('${pageBgDataUri}') no-repeat top left;
        background-size: 100% auto;
        opacity: 0.92;
        pointer-events: none;
        z-index: 0;
      }
      .pdf-letterhead-bg > * { position: relative; z-index: 1; }
      `}
      .letterhead {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 16px;
        padding-bottom: 10px;
        border-bottom: 2px solid var(--h2-terracotta);
        margin-bottom: 12px;
      }
      .letterhead-company {
        font-size: 14px;
        font-weight: 700;
        color: #111;
      }
      .letterhead-gst {
        font-size: 11px;
        color: var(--muted);
        margin-top: 2px;
      }
      .letterhead-logo {
        height: ${forPdf ? '44px' : '50px'};
        width: auto;
        max-width: 170px;
        object-fit: contain;
        display: block;
      }
      .doc-banner {
        display: flex;
        justify-content: space-between;
        align-items: flex-end;
        flex-wrap: wrap;
        gap: 10px;
        margin-bottom: 12px;
      }
      .doc-title {
        margin: 0;
        font-size: ${forPdf ? '17px' : '20px'};
        font-weight: 800;
        letter-spacing: 0.04em;
        color: var(--h2-terracotta);
        text-transform: uppercase;
      }
      .doc-subtitle {
        font-size: 11px;
        color: var(--muted);
        margin-top: 2px;
      }
      .doc-meta-pill {
        border: 1px solid var(--h2-border);
        background: var(--h2-tint);
        padding: 6px 10px;
        font-size: 10.5px;
        text-align: right;
      }
      .section {
        margin-top: 13px;
        margin-bottom: 12px;
      }
      .section-heading {
        background: var(--h2-terracotta);
        color: #fff;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        padding: 6px 10px;
        margin: 0 0 8px 0;
        break-after: avoid;
        page-break-after: avoid;
      }
      .overview-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
        border: 1px solid var(--h2-border);
        background: #fff;
        padding: 9px 11px;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .overview-item span {
        display: block;
        font-size: 9.5px;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: var(--muted);
      }
      .overview-item strong {
        display: block;
        font-size: 11.5px;
        color: var(--ink);
        margin-top: 2px;
        overflow-wrap: anywhere;
      }
      .kpi-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .kpi-card {
        border: 1px solid var(--h2-border);
        background: #fff;
        padding: 8px 10px;
        break-inside: avoid;
      }
      .kpi-card__label {
        display: block;
        font-size: 9.5px;
        text-transform: uppercase;
        letter-spacing: 0.03em;
        color: var(--muted);
      }
      .kpi-card__value {
        display: block;
        font-size: 14px;
        font-weight: 800;
        color: var(--ink);
        margin-top: 2px;
      }
      .kpi-card__note {
        display: block;
        font-size: 9.5px;
        color: var(--muted);
        margin-top: 2px;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        margin: 0;
        table-layout: fixed;
      }
      thead {
        display: table-header-group;
      }
      tr {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      th, td {
        border: 1px solid var(--h2-border);
        padding: ${forPdf ? '5px 6px' : '7px 8px'};
        text-align: left;
        vertical-align: top;
        font-size: ${forPdf ? '9.5px' : '11.5px'};
        overflow-wrap: break-word;
        word-break: normal;
      }
      th {
        background: var(--h2-tint);
        color: var(--h2-terracotta-dark);
        font-weight: 700;
        text-transform: uppercase;
        font-size: ${forPdf ? '8.2px' : '10px'};
        letter-spacing: 0.02em;
        white-space: normal;
      }
      td.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
      th.num { text-align: right; white-space: normal; }
      .history-table th, .history-table td {
        padding: ${forPdf ? '4px 3.5px' : '6px 6px'};
        font-size: ${forPdf ? '8px' : '11px'};
      }
      .history-table th {
        font-size: ${forPdf ? '7.2px' : '9.5px'};
        letter-spacing: 0.01em;
      }
      .history-table td.num {
        font-size: ${forPdf ? '7.8px' : '11px'};
      }
      .total-row td {
        background: var(--h2-tint);
        font-weight: 700;
        border-top: 1.5px solid var(--h2-terracotta);
      }
      .cont-row td {
        background: #fcfaf8;
      }
      .muted-sub {
        color: var(--muted);
        font-size: 9.5px;
        display: block;
        margin-top: 1px;
      }
      .flag-badge {
        display: inline-block;
        margin-top: 2px;
        padding: 1px 5px;
        font-size: 8.5px;
        font-weight: 700;
        color: #9a3412;
        background: #ffedd5;
        border: 1px solid #fdba74;
        border-radius: 3px;
      }
      .reconciliation-box {
        margin-top: 7px;
        border: 1px solid var(--h2-border);
        background: var(--h2-tint);
        padding: 7px 10px;
        font-size: ${forPdf ? '9.5px' : '11px'};
        line-height: 1.45;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .empty-state {
        border: 1px solid var(--h2-border);
        background: #fff;
        padding: 10px 12px;
        color: var(--muted);
        font-size: 11px;
      }
      .commission-summary-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 8px;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .note-strip {
        margin-top: 6px;
        font-size: 9.8px;
        color: var(--muted);
      }
      .invoice-company-footer {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 20px;
        margin-top: 18px;
        padding-top: 10px;
        border-top: 1.5px solid var(--h2-border);
        font-size: 10.5px;
        line-height: 1.5;
        color: #111;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .invoice-company-footer div:last-child { text-align: right; }
      .page-break-detailed {
        ${forPdf ? 'break-before: page; page-break-before: always;' : 'margin-top: 16px;'}
      }
      .continuation-bar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding-bottom: 6px;
        margin-bottom: 10px;
        border-bottom: 1.5px solid var(--h2-terracotta);
        font-size: 10px;
        color: var(--muted);
      }
      @media screen and (max-width: 720px) {
        .report-sheet { width: 100%; margin: 0; padding: 132px 14px 20px; box-shadow: none; }
        .overview-grid, .kpi-grid, .commission-summary-grid, .invoice-company-footer { grid-template-columns: 1fr; }
        .invoice-company-footer div:last-child { text-align: left; }
        table { display: block; overflow-x: auto; table-layout: auto; }
      }
    </style>
  </head>
  <body>
    <div class="report-sheet">
      <div class="${forPdf ? 'pdf-letterhead-bg' : ''}">
        <header class="letterhead">
          <div>
            <div class="letterhead-company">${escapeHtml(H2_BRAND_INFO.companyName)}</div>
            <div class="letterhead-gst">GSTIN: ${escapeHtml(H2_BRAND_INFO.gstin)} &middot; ${escapeHtml(H2_BRAND_INFO.brandName)}</div>
          </div>
          <div>
            <img class="letterhead-logo" src="${logoDataUri}" alt="${escapeHtml(H2_BRAND_INFO.brandName)}" />
          </div>
        </header>

        <div class="doc-banner">
          <div>
            <h1 class="doc-title">Influencer Performance Report</h1>
            <div class="doc-subtitle">${escapeHtml(influencer.name || 'Influencer')}${influencer.handle ? ` (${escapeHtml(influencer.handle)})` : ''} &middot; Period: ${escapeHtml(periodLabel)}</div>
          </div>
          <div class="doc-meta-pill">
            <strong>Generated:</strong> ${escapeHtml(formatInfluencerReportDateTime(generatedAt))} IST<br />
            <strong>Currency:</strong> INR (&#8377;)
          </div>
        </div>

        <section class="section">
          <h2 class="section-heading">Section A: Influencer Overview</h2>
          <div class="overview-grid">
            <div class="overview-item"><span>Influencer Name</span><strong>${escapeHtml(influencer.name || 'Unnamed influencer')}</strong></div>
            <div class="overview-item"><span>Social Media Handle</span><strong>${escapeHtml(influencer.handle || 'Not provided')}</strong></div>
            <div class="overview-item"><span>Account Status</span><strong>${escapeHtml(accountStatus)}</strong></div>
            <div class="overview-item"><span>Email</span><strong>${escapeHtml(influencer.email || 'Not provided')}</strong></div>
            <div class="overview-item"><span>Phone Number</span><strong>${escapeHtml(influencer.phone || 'Not provided')}</strong></div>
            <div class="overview-item"><span>Reporting Period &amp; Generated</span><strong>${escapeHtml(periodLabel)} &middot; ${escapeHtml(formatInfluencerReportDateTime(generatedAt))}</strong></div>
          </div>
        </section>

        <section class="section">
          <h2 class="section-heading">Section B: Performance Summary</h2>
          <div class="kpi-grid">
            ${summaryCards.map(([label, value, note]) => `
              <div class="kpi-card">
                <span class="kpi-card__label">${escapeHtml(label)}</span>
                <strong class="kpi-card__value">${escapeHtml(String(value))}</strong>
                <span class="kpi-card__note">${escapeHtml(String(note))}</span>
              </div>
            `).join('')}
          </div>
        </section>

        <section class="section">
          <h2 class="section-heading">Section C: Product Performance Breakdown</h2>
          ${productBreakdown.length ? `
            <table>
              <thead>
                <tr>
                  <th style="width:26%;">Product Name</th>
                  <th style="width:11%;">Category</th>
                  <th style="width:15%;">Variant</th>
                  <th class="num" style="width:8%;">Units Sold</th>
                  <th class="num" style="width:13%;">Item Subtotal</th>
                  <th class="num" style="width:12%;">Discount</th>
                  <th class="num" style="width:15%;">Sales Generated</th>
                </tr>
              </thead>
              <tbody>
                ${productBreakdown.map((row) => `
                  <tr>
                    <td>
                      <strong>${escapeHtml(row.productName || 'Unknown Product')}</strong>
                      ${row.sku ? `<span class="muted-sub">SKU: ${escapeHtml(row.sku)}</span>` : ''}
                      ${row.hasMissingMapping ? `<span class="flag-badge">${escapeHtml((row.mappingFlags || ['Missing mapping']).join(', '))}</span>` : ''}
                    </td>
                    <td>${escapeHtml(row.category || 'Unavailable')}</td>
                    <td>${escapeHtml(row.variant || 'Unavailable')}</td>
                    <td class="num">${escapeHtml(String(row.unitsSold || 0))}</td>
                    <td class="num">${escapeHtml(formatMerchCurrency(row.grossSales || 0))}</td>
                    <td class="num">${Number(row.allocatedDiscount || 0) > 0 ? `- ${escapeHtml(formatMerchCurrency(row.allocatedDiscount))}` : escapeHtml(formatMerchCurrency(0))}</td>
                    <td class="num"><strong>${escapeHtml(formatMerchCurrency(row.netSales || 0))}</strong></td>
                  </tr>
                `).join('')}
                <tr class="total-row">
                  <td colspan="3">Product Breakdown Totals (${productBreakdown.length} variant line${productBreakdown.length === 1 ? '' : 's'})</td>
                  <td class="num">${escapeHtml(String(productTotalUnits))}</td>
                  <td class="num">${escapeHtml(formatMerchCurrency(productTotalGross))}</td>
                  <td class="num">${productTotalDiscount > 0 ? `- ${escapeHtml(formatMerchCurrency(productTotalDiscount))}` : escapeHtml(formatMerchCurrency(0))}</td>
                  <td class="num">${escapeHtml(formatMerchCurrency(productTotalNet))}</td>
                </tr>
              </tbody>
            </table>
            <div class="reconciliation-box">
              <strong>Order Reconciliation:</strong>
              Item Subtotals (${escapeHtml(formatMerchCurrency(reconciliation.productGrossSubtotal ?? productTotalGross))})
              &minus; Allocated Discounts (${escapeHtml(formatMerchCurrency(reconciliation.allocatedDiscountsTotal ?? productTotalDiscount))})
              = Net Product Sales (${escapeHtml(formatMerchCurrency(reconciliation.productNetSalesTotal ?? productTotalNet))})
              ${Number(reconciliation.shippingTotal || 0) > 0 ? ` + Shipping (${escapeHtml(formatMerchCurrency(reconciliation.shippingTotal))})` : ''}
              ${Number(reconciliation.unitemizedOrderSalesTotal || 0) > 0 ? ` + Unitemized Orders (${escapeHtml(formatMerchCurrency(reconciliation.unitemizedOrderSalesTotal))})` : ''}
              ${Number(reconciliation.unallocatedDiscountsTotal || 0) > 0 ? ` &minus; Unallocated Discounts (${escapeHtml(formatMerchCurrency(reconciliation.unallocatedDiscountsTotal))})` : ''}
              &rArr; <strong>Total Eligible Order Sales Generated: ${escapeHtml(formatMerchCurrency(totalSales))}</strong>
              <span class="muted-sub">Prices are GST-inclusive (Included GST across eligible orders: ${escapeHtml(formatMerchCurrency(reconciliation.gstIncludedTotal || 0))}). Product discounts allocated proportionally by item gross line total.</span>
            </div>
          ` : '<div class="empty-state">No eligible product purchases recorded in this reporting period.</div>'}
        </section>
      </div>

      <div class="page-break-detailed">
        ${forPdf ? `
          <div class="continuation-bar">
            <span><strong>${escapeHtml(H2_BRAND_INFO.brandName)}</strong> &middot; Influencer Performance Report</span>
            <span>${escapeHtml(influencer.name || 'Influencer')} &middot; ${escapeHtml(periodLabel)}</span>
          </div>
        ` : ''}

        <section class="section">
          <h2 class="section-heading">Section D: Attributed Sales History</h2>
          ${itemRows.length ? `
            <table class="history-table">
              <thead>
                <tr>
                  <th style="width:9%;">Order #</th>
                  <th style="width:6%;">Date</th>
                  <th style="width:7.5%;">Customer</th>
                  <th style="width:12.5%;">Product Name</th>
                  <th style="width:7.5%;">Category</th>
                  <th style="width:7.5%;">Variant</th>
                  <th class="num" style="width:3.5%;">Qty</th>
                  <th class="num" style="width:8%;">Unit Price</th>
                  <th class="num" style="width:8%;">Line Total</th>
                  <th class="num" style="width:8%;">Order Total</th>
                  <th style="width:8%;">Payment</th>
                  <th style="width:7.5%;">Status</th>
                  <th class="num" style="width:7%;">Comm.</th>
                </tr>
              </thead>
              <tbody>
                ${itemRows.map((row) => `
                  <tr class="${row.isPrimaryOrderRow ? '' : 'cont-row'}">
                    <td>
                      <strong>${escapeHtml(row.orderNumber || '')}</strong>
                      ${row.orderItemCount > 1 ? `<span class="muted-sub">Item ${row.itemIndex}/${row.orderItemCount}</span>` : ''}
                      ${row.couponUsed && row.isPrimaryOrderRow ? `<span class="muted-sub">Coupon: ${escapeHtml(row.couponUsed)}</span>` : ''}
                    </td>
                    <td>${escapeHtml(formatInfluencerReportDate(row.orderDate))}</td>
                    <td>${row.isPrimaryOrderRow ? escapeHtml(row.customerName || '-') : '<span class="muted-sub">Same order</span>'}</td>
                    <td>
                      ${escapeHtml(row.productName || '-')}
                      ${row.hasMissingMapping ? `<span class="flag-badge">${escapeHtml((row.mappingFlags || ['Missing mapping']).join(', '))}</span>` : ''}
                    </td>
                    <td>${escapeHtml(row.category || '-')}</td>
                    <td>${escapeHtml(row.variant || '-')}</td>
                    <td class="num">${escapeHtml(String(row.quantity || 0))}</td>
                    <td class="num">${escapeHtml(formatMerchCurrency(row.unitPrice || 0))}</td>
                    <td class="num">${escapeHtml(formatMerchCurrency(row.lineTotal || 0))}</td>
                    <td class="num">${row.isPrimaryOrderRow ? `<strong>${escapeHtml(formatMerchCurrency(row.orderAmount || 0))}</strong>` : '<span class="muted-sub">&mdash;</span>'}</td>
                    <td>${row.isPrimaryOrderRow ? escapeHtml(row.paymentLabel || (row.isCodPending ? 'COD Pending (Awaiting Collection)' : 'Paid')) : '<span class="muted-sub">&mdash;</span>'}</td>
                    <td>${row.isPrimaryOrderRow ? escapeHtml(renderFulfillmentStatus(row.orderStatus)) : '<span class="muted-sub">&mdash;</span>'}</td>
                    <td class="num">${row.isPrimaryOrderRow ? escapeHtml(formatMerchCurrency(row.commissionEarned || 0)) : '<span class="muted-sub">&mdash;</span>'}</td>
                  </tr>
                `).join('')}
                <tr class="total-row">
                  <td colspan="6">Attributed Orders Totals (${orderRows.length} eligible order${orderRows.length === 1 ? '' : 's'})</td>
                  <td class="num">${escapeHtml(String(historyTotalQty))}</td>
                  <td class="num">&mdash;</td>
                  <td class="num">${escapeHtml(formatMerchCurrency(historyTotalLine))}</td>
                  <td class="num">${escapeHtml(formatMerchCurrency(historyTotalOrderAmt))}</td>
                  <td colspan="2"></td>
                  <td class="num">${escapeHtml(formatMerchCurrency(historyTotalCommission))}</td>
                </tr>
              </tbody>
            </table>
            <div class="note-strip">For multi-product orders, Order Total and Commission Earned are shown once on the primary item row to prevent double-counting.</div>
          ` : '<div class="empty-state">No eligible attributed orders recorded for this reporting period.</div>'}
        </section>

        <section class="section">
          <h2 class="section-heading">Section E: Coupon Performance</h2>
          ${couponRows.length ? `
            <table>
              <thead>
                <tr>
                  <th style="width:22%;">Coupon Code</th>
                  <th style="width:24%;">Coupon Type</th>
                  <th class="num" style="width:14%;">Usage Count</th>
                  <th class="num" style="width:20%;">Sales Generated Through Coupon</th>
                  <th class="num" style="width:20%;">Commission Generated</th>
                </tr>
              </thead>
              <tbody>
                ${couponRows.map((coupon) => {
                  const dtype = String(coupon.discountType || 'flat').toLowerCase();
                  const discountNote = dtype === 'percentage' || dtype === 'percent'
                    ? `${Number(coupon.discountValue || 0)}% off`
                    : `${formatMerchCurrency(Math.round(Number(coupon.discountValue || 0) * 100))} off`;
                  return `
                    <tr>
                      <td><strong>${escapeHtml(coupon.code || '')}</strong><span class="muted-sub">${coupon.active ? 'Active' : 'Inactive'}</span></td>
                      <td>${escapeHtml(String(coupon.couponType || 'public').toUpperCase())} &middot; ${escapeHtml(discountNote)}</td>
                      <td class="num">${escapeHtml(String(coupon.usageCount || 0))}</td>
                      <td class="num">${escapeHtml(formatMerchCurrency(coupon.revenueGenerated || 0))}</td>
                      <td class="num">${escapeHtml(formatMerchCurrency(coupon.commissionEarned || 0))}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
            <div class="note-strip">Note: Coupon usage tracks only eligible orders where a coupon code was explicitly applied; link-attributed orders without coupon redemption remain separate.</div>
          ` : '<div class="empty-state">No coupon codes assigned or redeemed for this influencer.</div>'}
        </section>

        <section class="section">
          <h2 class="section-heading">Section F: Commission Summary</h2>
          <div class="commission-summary-grid">
            <div class="kpi-card">
              <span class="kpi-card__label">Commission Rate / Structure</span>
              <strong class="kpi-card__value" style="font-size:12px;">${escapeHtml(commissionRateDisplay)}</strong>
            </div>
            <div class="kpi-card">
              <span class="kpi-card__label">${escapeHtml(isDateFiltered ? 'Commission Earned (Selected Period)' : 'Total Commission Earned')}</span>
              <strong class="kpi-card__value">${escapeHtml(formatMerchCurrency(totalCommission))}</strong>
              <span class="kpi-card__note">${escapeHtml(isDateFiltered ? `Lifetime earned: ${formatMerchCurrency(lifetimeEarned)}` : ordersBreakdownNote)}</span>
            </div>
            <div class="kpi-card">
              <span class="kpi-card__label">${escapeHtml(isDateFiltered ? 'Commission Paid (In Period)' : 'Commission Paid')}</span>
              <strong class="kpi-card__value">${escapeHtml(formatMerchCurrency(totalPaid))}</strong>
              <span class="kpi-card__note">${escapeHtml(isDateFiltered ? `Lifetime paid: ${formatMerchCurrency(lifetimePaid)}` : 'Already settled payouts')}</span>
            </div>
            <div class="kpi-card">
              <span class="kpi-card__label">Outstanding Commission Balance (Lifetime)</span>
              <strong class="kpi-card__value">${escapeHtml(formatMerchCurrency(totalPending))}</strong>
              <span class="kpi-card__note">${escapeHtml(lifetimeBalanceNote)}</span>
            </div>
          </div>
          ${isDateFiltered ? `<div class="note-strip">Note: Period earnings (${formatMerchCurrency(totalCommission)}) and period payouts (${formatMerchCurrency(totalPaid)}) reflect ${escapeHtml(periodLabel)}. Outstanding balance (${formatMerchCurrency(totalPending)}) reflects total lifetime commission earned (${formatMerchCurrency(lifetimeEarned)}) minus lifetime payouts (${formatMerchCurrency(lifetimePaid)}).</div>` : ''}
        </section>

        <section class="section">
          <h2 class="section-heading">Section G: Commission Payment History${isDateFiltered ? ' (Selected Period)' : ''}</h2>
          ${commissionRows.length ? `
            <table>
              <thead>
                <tr>
                  <th style="width:16%;">Payment Date</th>
                  <th class="num" style="width:18%;">Amount Paid</th>
                  <th style="width:24%;">Payment Reference</th>
                  <th style="width:18%;">Payment Method</th>
                  <th style="width:12%;">Payment Status</th>
                  <th style="width:12%;">Note</th>
                </tr>
              </thead>
              <tbody>
                ${commissionRows.map((row) => `
                  <tr>
                    <td>${escapeHtml(formatInfluencerReportDate(row.paymentDate))}</td>
                    <td class="num"><strong>${escapeHtml(formatMerchCurrency(row.amount || 0))}</strong></td>
                    <td>${escapeHtml(row.referenceNumber || '-')}</td>
                    <td>${escapeHtml(row.paymentMethod || '-')}</td>
                    <td>${escapeHtml(row.status || '-')}</td>
                    <td>${escapeHtml(row.note || '-')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : `<div class="empty-state">${isDateFiltered ? `No commission payments recorded during ${escapeHtml(periodLabel)}.` : 'No commission payments have been recorded yet.'}</div>`}
        </section>

        <footer class="invoice-company-footer">
          <div>
            <strong>${escapeHtml(H2_BRAND_INFO.companyName)}</strong><br />
            P: ${escapeHtml(H2_BRAND_INFO.phones)}<br />
            E: ${escapeHtml(H2_BRAND_INFO.email)}
          </div>
          <div>
            A: ${escapeHtml(H2_BRAND_INFO.addressLine1)}<br />
            ${escapeHtml(H2_BRAND_INFO.addressLine2)}<br />
            W: ${escapeHtml(H2_BRAND_INFO.website)}
          </div>
        </footer>
      </div>
    </div>
  </body>
</html>`;
  }

  async function buildInfluencerReportPdfBuffer(report) {
    const html = buildInfluencerAdminReportHtml(report, { forPdf: true });
    const infName = String(report?.influencer?.name || 'Influencer').trim();
    return renderBrandHtmlToPdfBuffer(html, {
      footerLeftText: `${H2_BRAND_INFO.companyName} · Influencer Report (${infName}) · ${H2_BRAND_INFO.website}`,
    });
  }

  function buildInfluencerReportCsv(report) {
    const influencer = report?.influencer || {};
    const summary = report?.summary || {};
    const commission = report?.commission || {};
    const couponRows = Array.isArray(report?.couponPerformance) ? report.couponPerformance : [];
    const orderRows = Array.isArray(report?.salesHistory?.items) ? report.salesHistory.items : [];
    const productBreakdown = Array.isArray(report?.productBreakdown) ? report.productBreakdown : [];
    const itemRows = Array.isArray(report?.attributedItemRows) ? report.attributedItemRows : [];
    const reconciliation = report?.reconciliation || {};
    const commissionRows = Array.isArray(report?.commissionHistory) ? report.commissionHistory : [];
    const periodLabel = report?.periodLabel || 'all available dates';
    const isDateFiltered = Boolean(summary.hasDateFilter ?? commission.hasDateFilter ?? (periodLabel && periodLabel !== 'all available dates'));
    const totalCommission = Number(summary.periodCommissionEarned ?? summary.totalCommissionEarned ?? commission.periodEarned ?? commission.totalEarned ?? influencer.commission ?? 0);
    const totalPaid = Number(summary.periodCommissionPaid ?? summary.commissionPaid ?? commission.periodPaid ?? commission.totalPaid ?? influencer.paidCommission ?? 0);
    const lifetimeEarned = Number(summary.lifetimeCommissionEarned ?? commission.lifetimeEarned ?? totalCommission);
    const lifetimePaid = Number(summary.lifetimeCommissionPaid ?? commission.lifetimePaid ?? totalPaid);
    const totalPending = Number(summary.lifetimeCommissionPending ?? summary.commissionPending ?? commission.pending ?? Math.max(0, lifetimeEarned - lifetimePaid));
    const commissionRateDisplay = formatInfluencerCommissionRateDisplay(influencer, couponRows);

    const productTotalUnits = productBreakdown.reduce((s, r) => s + Number(r.unitsSold || 0), 0);
    const productTotalGross = productBreakdown.reduce((s, r) => s + Number(r.grossSales || 0), 0);
    const productTotalDiscount = productBreakdown.reduce((s, r) => s + Number(r.allocatedDiscount || 0), 0);
    const productTotalNet = productBreakdown.reduce((s, r) => s + Number(r.netSales || 0), 0);

    const historyTotalQty = itemRows.reduce((s, r) => s + Number(r.quantity || 0), 0);
    const historyTotalLine = itemRows.reduce((s, r) => s + Number(r.lineTotal || 0), 0);
    const historyTotalOrderAmt = itemRows.filter((r) => r.isPrimaryOrderRow).reduce((s, r) => s + Number(r.orderAmount || 0), 0);
    const historyTotalCommission = itemRows.filter((r) => r.isPrimaryOrderRow).reduce((s, r) => s + Number(r.commissionEarned || 0), 0);

    const lines = [
      ['H2 HOUSE OF HEALTH - INFLUENCER PERFORMANCE REPORT'],
      [],
      ['SECTION A: INFLUENCER OVERVIEW'],
      ['Field', 'Value'],
      ['Influencer Name', influencer.name || ''],
      ['Social Media Handle', influencer.handle || ''],
      ['Email', influencer.email || ''],
      ['Phone Number', influencer.phone || ''],
      ['Account Status', Number(influencer.active ?? 1) === 1 ? 'Active' : 'Inactive'],
      ['Reporting Period', periodLabel],
      ['Report Generated Date', report?.generatedAt || new Date().toISOString()],
      [],
      ['SECTION B: PERFORMANCE SUMMARY'],
      ['Metric', 'Value'],
      ['Total Orders Referred', summary.totalOrdersReferred ?? influencer.totalOrders ?? 0],
      ['Confirmed Paid Orders', summary.confirmedPaidOrders ?? Math.max(0, Number(summary.totalOrdersReferred ?? influencer.totalOrders ?? 0) - Number(summary.codPendingOrders || 0))],
      ['COD Pending Orders (Awaiting Collection)', summary.codPendingOrders ?? 0],
      ['Total Sales Generated', formatMerchCurrency(summary.totalSalesGenerated ?? influencer.revenue ?? 0)],
      [isDateFiltered ? 'Commission Earned (Selected Period)' : 'Total Commission Earned', formatMerchCurrency(totalCommission)],
      [isDateFiltered ? 'Commission Paid (In Period)' : 'Commission Paid', formatMerchCurrency(totalPaid)],
      ...(isDateFiltered ? [
        ['Lifetime Commission Earned', formatMerchCurrency(lifetimeEarned)],
        ['Lifetime Commission Paid', formatMerchCurrency(lifetimePaid)],
      ] : []),
      ['Outstanding Commission Balance (Lifetime)', formatMerchCurrency(totalPending)],
      ['Conversion Rate (%)', `${summary.conversionRate ?? '0'}%`],
      ['Average Order Value', formatMerchCurrency(summary.averageOrderValue ?? 0)],
      [],
      ['SECTION C: PRODUCT PERFORMANCE BREAKDOWN'],
      ['Product Name', 'Category', 'Variant', 'SKU', 'Units Sold', 'Item Subtotal (INR)', 'Allocated Discount (INR)', 'Sales Generated (INR)', 'Mapping Status'],
      ...(productBreakdown.length ? [
        ...productBreakdown.map((p) => [
          p.productName || '',
          p.category || 'Unavailable',
          p.variant || 'Unavailable',
          p.sku || '',
          p.unitsSold || 0,
          formatMerchCurrency(p.grossSales || 0),
          formatMerchCurrency(p.allocatedDiscount || 0),
          formatMerchCurrency(p.netSales || 0),
          p.hasMissingMapping ? (p.mappingFlags || ['Missing mapping']).join('; ') : 'Verified',
        ]),
        [
          'TOTAL',
          '',
          '',
          '',
          productTotalUnits,
          formatMerchCurrency(productTotalGross),
          formatMerchCurrency(productTotalDiscount),
          formatMerchCurrency(productTotalNet),
          `Eligible Order Sales Generated: ${formatMerchCurrency(summary.totalSalesGenerated ?? 0)}`,
        ],
        ...(Number(reconciliation.shippingTotal || 0) > 0 ? [['Shipping Charges Total', '', '', '', '', '', '', formatMerchCurrency(reconciliation.shippingTotal), '']] : []),
        ...(Number(reconciliation.unitemizedOrderSalesTotal || 0) > 0 ? [['Unitemized Order Sales Total', '', '', '', '', '', '', formatMerchCurrency(reconciliation.unitemizedOrderSalesTotal), 'Orders with no merch_order_items rows']] : []),
      ] : [['No product purchases in this period', '', '', '', 0, formatMerchCurrency(0), formatMerchCurrency(0), formatMerchCurrency(0), '']]),
      [],
      ['SECTION D: ATTRIBUTED SALES HISTORY'],
      ['Order Number', 'Order Date', 'Customer Name', 'Coupon Used', 'Item #', 'Product Name', 'Category', 'Variant', 'Quantity', 'Unit Price', 'Line Total', 'Order Total', 'Payment Status', 'Fulfillment Status', 'Commission Earned', 'Mapping Flag'],
      ...(itemRows.length ? [
        ...itemRows.map((row) => [
          row.orderNumber || row.orderId || '',
          String(row.orderDate || '').slice(0, 10),
          row.customerName || 'Customer',
          row.couponUsed || '',
          `${row.itemIndex || 1} of ${row.orderItemCount || 1}`,
          row.productName || '',
          row.category || '',
          row.variant || '',
          row.quantity || 0,
          formatMerchCurrency(row.unitPrice || 0),
          formatMerchCurrency(row.lineTotal || 0),
          row.isPrimaryOrderRow ? formatMerchCurrency(row.orderAmount || 0) : '',
          row.isPrimaryOrderRow ? (row.paymentLabel || (row.isCodPending ? 'COD Pending (Awaiting Collection)' : (row.paymentStatus || ''))) : '',
          row.isPrimaryOrderRow ? (row.orderStatus || '') : '',
          row.isPrimaryOrderRow ? formatMerchCurrency(row.commissionEarned || 0) : '',
          row.hasMissingMapping ? (row.mappingFlags || ['Missing mapping']).join('; ') : '',
        ]),
        [
          `TOTAL (${orderRows.length} orders)`,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          historyTotalQty,
          '',
          formatMerchCurrency(historyTotalLine),
          formatMerchCurrency(historyTotalOrderAmt),
          '',
          '',
          formatMerchCurrency(historyTotalCommission),
          '',
        ],
      ] : [['No order history in this period', '', '', '', '', '', '', '', 0, '', '', '', '', '', '', '']]),
      [],
      ['SECTION E: COUPON PERFORMANCE'],
      ['Coupon Code', 'Coupon Type', 'Coupon Usage Count', 'Sales Generated Through Coupon', 'Commission Generated Through Coupon', 'Access Scope'],
      ...(couponRows.length ? couponRows.map((c) => [
        c.code || '',
        c.discountType || 'flat',
        c.usageCount || 0,
        formatMerchCurrency(c.revenueGenerated || 0),
        formatMerchCurrency(c.commissionEarned || c.commission || 0),
        c.couponType || 'public',
      ]) : [['No coupon activity', '', 0, formatMerchCurrency(0), formatMerchCurrency(0), '']]),
      [],
      ['SECTION F: COMMISSION SUMMARY'],
      ['Metric', 'Value'],
      ['Commission Rate / Structure', commissionRateDisplay],
      [isDateFiltered ? 'Commission Earned (Selected Period)' : 'Total Commission Earned', formatMerchCurrency(totalCommission)],
      [isDateFiltered ? 'Commission Paid (In Period)' : 'Commission Paid', formatMerchCurrency(totalPaid)],
      ...(isDateFiltered ? [
        ['Lifetime Commission Earned', formatMerchCurrency(lifetimeEarned)],
        ['Lifetime Commission Paid', formatMerchCurrency(lifetimePaid)],
      ] : []),
      ['Outstanding Commission Balance (Lifetime)', formatMerchCurrency(totalPending)],
      [],
      [isDateFiltered ? 'SECTION G: COMMISSION PAYMENT HISTORY (SELECTED PERIOD)' : 'SECTION G: COMMISSION PAYMENT HISTORY'],
      ['Payment Date', 'Amount Paid', 'Payment Reference', 'Payment Method', 'Payment Status', 'Note'],
      ...(commissionRows.length ? commissionRows.map((p) => [
        String(p.paymentDate || '').slice(0, 10),
        formatMerchCurrency(p.amount || 0),
        p.referenceNumber || '',
        p.paymentMethod || '',
        p.status || '',
        p.note || '',
      ]) : [[isDateFiltered ? `No commission payments recorded during ${periodLabel}.` : 'No commission payments have been recorded yet.', '', '', '', '', '']]),
    ];

    return `\uFEFF${lines.map((row) => row.map(escapeCsvValue).join(',')).join('\n')}`;
  }

  function getMerchProductVariants(productIds = [], { includeInactive = false, includeDeleted = false } = {}) {
    const ids = Array.isArray(productIds)
      ? productIds.map((value) => Number(value)).filter((value) => Number.isInteger(value))
      : [];
    const clauses = [];
    const params = [];

    if (ids.length) {
      clauses.push(`product_id IN (${ids.map(() => '?').join(', ')})`);
      params.push(...ids);
    }
    if (!includeInactive) clauses.push('is_active = 1');
    if (!includeDeleted) clauses.push('deleted_at IS NULL');

    let sql = `
      SELECT id, product_id AS productId, sku, size, color, price, stock, image_url AS imageUrl, images_json AS imagesJson, is_active AS isActive, created_at AS createdAt,
             deleted_at AS deletedAt, deleted_by AS deletedBy, deletion_reason AS deletionReason,
             deleted_previous_is_active AS deletedPreviousIsActive
      FROM merch_variants
    `;
    if (clauses.length) sql += ` WHERE ${clauses.join(' AND ')}`;
    sql += " ORDER BY product_id ASC, CASE (SELECT slug FROM merch_products WHERE id = product_id) WHEN 'hoodie' THEN CASE color WHEN 'Sand' THEN 0 WHEN 'Black' THEN 1 ELSE 2 END WHEN 'h2-water-bottle' THEN CASE color WHEN 'Silver' THEN 0 WHEN 'Gold' THEN 1 WHEN 'Black' THEN 2 WHEN 'Blue' THEN 3 ELSE 4 END WHEN 'h2-mist-spray' THEN CASE color WHEN 'White' THEN 0 WHEN 'Black' THEN 1 ELSE 2 END ELSE 5 END, id ASC";

    return db.prepare(sql).all(...params);
  }

  function getMerchProductSalesMap({ startDate = null, endDate = null } = {}) {
    const clauses = ["o.payment_status = 'paid'"];
    const params = [];

    if (startDate) {
      clauses.push("date(o.created_at) >= date(?)");
      params.push(startDate);
    }
    if (endDate) {
      clauses.push("date(o.created_at) <= date(?)");
      params.push(endDate);
    }

    const salesRows = db.prepare(`
      SELECT v.product_id AS productId,
             COALESCE(SUM(oi.quantity), 0) AS sales,
             COALESCE(COUNT(DISTINCT oi.order_id), 0) AS orderCount,
             COALESCE(SUM(oi.line_total), 0) AS revenue
      FROM merch_order_items oi
      JOIN merch_orders o ON o.id = oi.order_id
      JOIN merch_variants v ON v.id = oi.variant_id
      WHERE ${clauses.join(' AND ')}
      GROUP BY v.product_id
    `).all(...params);

    return new Map(
      salesRows.map((row) => [
        Number(row.productId),
        {
          sales: Number(row.sales || 0),
          orderCount: Number(row.orderCount || 0),
          revenue: Number(row.revenue || 0),
        },
      ])
    );
  }

  function parseMerchSpecifications(value) {
    if (!value) return {};
    if (typeof value === 'object' && !Array.isArray(value)) return value;
    try {
      const parsed = JSON.parse(String(value));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function parseMerchImages(value) {
    if (Array.isArray(value)) return value.map(normalizeMerchImageInput).filter(Boolean);
    if (!value) return [];
    try {
      const parsed = JSON.parse(String(value));
      return Array.isArray(parsed) ? parsed.map(normalizeMerchImageInput).filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  function getMerchProductImage(product = {}) {
    const category = String(product.category || '').toLowerCase();
    const name = String(product.name || '').toLowerCase();
    const color = String(product.color || '').toLowerCase();
    const sku = String(product.sku || '').toUpperCase();

    // Check color / SKU variant rules FIRST so a variant cannot be assigned the generic parent product image!
    if (sku.endsWith('-GLD') || color === 'gold') return '/cdn/shop/files/products/bottle-gold.png';
    if (sku.endsWith('-BLU') || color === 'blue') return '/cdn/shop/files/products/bottle-blue.png';
    if (sku.endsWith('-BLK') || color === 'black') {
      if (sku.includes('SPR') || category === 'sprays' || name.includes('mist')) return '/cdn/shop/files/products/mist-black.png';
      return '/cdn/shop/files/products/bottle-black.png';
    }
    if (sku.endsWith('-SLV') || color === 'silver') return '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg';
    if (sku.endsWith('-WHT') || color === 'white') return '/cdn/shop/files/hero/h2-mist-transparent-source.png';
    if (sku.startsWith('HM-HOD-') || color === 'sand') return '/cdn/shop/files/hero/h2-hoodie-transparent-source.png';
    if (sku.startsWith('COMBO-') || category === 'combos' || name.includes('combo')) return '/cdn/shop/files/hero/h2-bottle-mist-combo-transparent.png';

    const storedImages = parseMerchImages(product.images || product.images_json);
    const stored = String(storedImages[0] || product.imageUrl || product.image_url || '').trim();
    if (stored && !/\/booking\/|\/merch\/assets\/images\/merch%20signup%20image/i.test(stored) && !stored.includes('WhatsApp_Image_2026-02-06_at_16.09.32_27f7d.jpg')) {
      return stored;
    }

    if (category === 'bottles' || name.includes('bottle') || sku.includes('BTL')) return '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg';
    if (category === 'sprays' || name.includes('mist') || name.includes('spray') || sku.includes('SPR')) return '/cdn/shop/files/hero/h2-mist-transparent-source.png';
    if (category === 'hoodies' || name.includes('hoodie') || sku.includes('HOD')) return '/cdn/shop/files/hero/h2-hoodie-transparent-source.png';
    if (category === 'combos' || name.includes('combo')) return '/cdn/shop/files/hero/h2-bottle-mist-combo-transparent.png';
    return stored || '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg';
  }

  function getVariantActiveOffer(variantId, productId) {
    try {
      return db.prepare(`
        SELECT id, name, short_description AS shortDescription, full_description AS fullDescription,
               terms, discount_type AS discountType, discount_value AS discountValue
        FROM merch_offers
        WHERE is_active = 1
          AND (variant_id = ? OR (variant_id IS NULL AND product_id = ?))
        ORDER BY (variant_id IS NOT NULL) DESC, id DESC
        LIMIT 1
      `).get(Number(variantId || 0), Number(productId || 0));
    } catch {
      return null;
    }
  }

  function computeMerchFulfillmentAllocations() {
    const variantRows = db.prepare('SELECT id, product_id, sku, stock FROM merch_variants WHERE deleted_at IS NULL').all();
    const variantStockMap = new Map();
    for (const v of variantRows) {
      variantStockMap.set(Number(v.id), Number(v.stock || 0));
    }

    // Active unfulfilled orders in FIFO order (created_at ASC, id ASC)
    const activeOrders = db.prepare(`
      SELECT o.*, 
        (SELECT COUNT(*) FROM merch_order_stock_shortages s WHERE s.order_id = o.id AND s.is_resolved = 0) AS active_shortage_count
      FROM merch_orders o
      WHERE o.status NOT IN ('cancelled', 'refunded', 'returned', 'delivered', 'shipped')
      ORDER BY datetime(o.created_at) ASC, o.id ASC
    `).all();

    const availablePool = new Map(variantStockMap);
    const orderAllocations = new Map();
    const variantBlockedOrdersCount = new Map();
    const variantUnallocatedDemand = new Map();

    for (const order of activeOrders) {
      const orderId = Number(order.id);
      const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(orderId);
      const isPendingOnline = String(order.payment_method).toLowerCase() === 'online' &&
        String(order.payment_status).toLowerCase() === 'pending' &&
        String(order.status).toLowerCase() === 'pending';
      const hasActiveShortage = Number(order.active_shortage_count || 0) > 0 || String(order.status).toLowerCase() === 'stock_shortage';
      const isStockDeducted = Number(order.stock_deducted || 0) === 1;

      let allItemsAllocated = true;
      let hasPartialAllocation = false;
      let hasDeficit = false;
      let needsReview = false;

      const itemAllocations = [];

      for (const item of items) {
        const vid = Number(item.variant_id);
        const qty = Math.max(1, Math.floor(Number(item.quantity || 0)));

        if (!vid) {
          needsReview = true;
          itemAllocations.push({
            orderItemId: item.id,
            variantId: vid,
            orderedQuantity: qty,
            allocatedQuantity: 0,
            deficitQuantity: qty,
            availableStock: 0,
            isAllocated: false,
            needsReview: true,
          });
          continue;
        }

        const currentPhysical = variantStockMap.get(vid) ?? 0;

        if (isPendingOnline) {
          itemAllocations.push({
            orderItemId: item.id,
            variantId: vid,
            orderedQuantity: qty,
            allocatedQuantity: 0,
            deficitQuantity: 0,
            availableStock: currentPhysical,
            isAllocated: false,
            status: 'pending_payment',
          });
          continue;
        }

        if (isStockDeducted && !hasActiveShortage) {
          // Stock was already decremented upon checkout/verification.
          // Do not subtract from availablePool again.
          itemAllocations.push({
            orderItemId: item.id,
            variantId: vid,
            orderedQuantity: qty,
            allocatedQuantity: qty,
            deficitQuantity: 0,
            availableStock: currentPhysical,
            isAllocated: true,
            stockDeducted: true,
          });
        } else if (hasActiveShortage && isStockDeducted) {
          // Stock was deducted previously, but an active shortage record exists
          const shortageRow = db.prepare(`
            SELECT * FROM merch_order_stock_shortages
            WHERE order_id = ? AND (variant_id = ? OR order_item_id = ?) AND is_resolved = 0
            LIMIT 1
          `).get(orderId, vid, Number(item.id));

          if (shortageRow) {
            hasDeficit = true;
            allItemsAllocated = false;
            variantBlockedOrdersCount.set(vid, (variantBlockedOrdersCount.get(vid) || 0) + 1);
            variantUnallocatedDemand.set(vid, (variantUnallocatedDemand.get(vid) || 0) + qty);

            itemAllocations.push({
              orderItemId: item.id,
              variantId: vid,
              orderedQuantity: qty,
              allocatedQuantity: 0,
              deficitQuantity: qty,
              availableStock: currentPhysical,
              isAllocated: false,
              stockDeducted: true,
              shortageReason: shortageRow.reason,
              reviewStatus: shortageRow.review_status,
            });
          } else {
            itemAllocations.push({
              orderItemId: item.id,
              variantId: vid,
              orderedQuantity: qty,
              allocatedQuantity: qty,
              deficitQuantity: 0,
              availableStock: currentPhysical,
              isAllocated: true,
              stockDeducted: true,
            });
          }
        } else {
          // isStockDeducted === 0: Paid/confirmed order waiting for stock!
          // Allocates from availablePool in FIFO order
          const pool = availablePool.get(vid) ?? 0;
          if (pool >= qty) {
            availablePool.set(vid, pool - qty);
            itemAllocations.push({
              orderItemId: item.id,
              variantId: vid,
              orderedQuantity: qty,
              allocatedQuantity: qty,
              deficitQuantity: 0,
              availableStock: currentPhysical,
              isAllocated: true,
              stockDeducted: false,
            });
          } else if (pool > 0) {
            availablePool.set(vid, 0);
            const deficit = qty - pool;
            hasPartialAllocation = true;
            hasDeficit = true;
            allItemsAllocated = false;
            variantBlockedOrdersCount.set(vid, (variantBlockedOrdersCount.get(vid) || 0) + 1);
            variantUnallocatedDemand.set(vid, (variantUnallocatedDemand.get(vid) || 0) + deficit);
            itemAllocations.push({
              orderItemId: item.id,
              variantId: vid,
              orderedQuantity: qty,
              allocatedQuantity: pool,
              deficitQuantity: deficit,
              availableStock: currentPhysical,
              isAllocated: false,
              stockDeducted: false,
            });
          } else {
            hasDeficit = true;
            allItemsAllocated = false;
            variantBlockedOrdersCount.set(vid, (variantBlockedOrdersCount.get(vid) || 0) + 1);
            variantUnallocatedDemand.set(vid, (variantUnallocatedDemand.get(vid) || 0) + qty);
            itemAllocations.push({
              orderItemId: item.id,
              variantId: vid,
              orderedQuantity: qty,
              allocatedQuantity: 0,
              deficitQuantity: qty,
              availableStock: currentPhysical,
              isAllocated: false,
              stockDeducted: false,
            });
          }
        }
      }

      let fulfillmentStatus = 'ready_to_fulfill';
      if (isPendingOnline) {
        fulfillmentStatus = 'pending_payment';
      } else if (needsReview) {
        fulfillmentStatus = 'needs_review';
      } else if (allItemsAllocated) {
        fulfillmentStatus = 'ready_to_fulfill';
      } else if (hasPartialAllocation || (hasDeficit && itemAllocations.some((i) => i.allocatedQuantity > 0))) {
        fulfillmentStatus = 'partially_available';
      } else if (hasActiveShortage || hasDeficit) {
        fulfillmentStatus = 'stock_shortage';
      }

      orderAllocations.set(orderId, {
        orderId,
        fulfillmentStatus,
        isBlocked: ['stock_shortage', 'partially_available', 'needs_review'].includes(fulfillmentStatus),
        items: itemAllocations,
      });
    }

    return {
      orderAllocations,
      variantBlockedOrdersCount,
      variantUnallocatedDemand,
    };
  }

  function buildMerchProductRecord(product, variants = [], sales = null, { includeInactive = false, blockedMap = null, unallocatedMap = null } = {}) {
    const activeVariants = variants.filter((variant) => Number(variant.isActive ?? 1) === 1);
    const catalogVariants = includeInactive ? variants : activeVariants;
    const normalizedVariants = catalogVariants;
    const priceValues = activeVariants.length
      ? normalizedVariants.map((variant) => Number(variant.price || 0)).filter((value) => Number.isFinite(value))
      : [Number(product.base_price || 0)];
    const minPrice = priceValues.length ? Math.min(...priceValues) : Number(product.base_price || 0);
    const maxPrice = priceValues.length ? Math.max(...priceValues) : Number(product.base_price || 0);
    const primaryVariant = activeVariants[0] || normalizedVariants[0] || null;
    const comboItems = Number(product.is_combo || 0) === 1
      ? db.prepare(`
          SELECT ci.component_variant_id AS variantId, ci.quantity,
                 cp.id AS productId, cp.name AS productName, cp.slug AS productSlug,
                 cp.description AS productDescription, cp.category AS productCategory,
                 COALESCE(cv.image_url, cp.image_url) AS rawImageUrl,
                 cv.sku, cv.size, cv.color, cv.price, cv.stock, cv.is_active AS isActive
          FROM merch_combo_items ci
          JOIN merch_products cp ON cp.id = ci.component_product_id
          JOIN merch_variants cv ON cv.id = ci.component_variant_id
          WHERE ci.combo_product_id = ?
          ORDER BY ci.id ASC
        `).all(Number(product.id)).map((item) => ({
          ...item,
          imageUrl: getMerchProductImage({
            imageUrl: item.rawImageUrl,
            sku: item.sku,
            color: item.color,
            category: item.productCategory,
            name: item.productName,
          })
        }))
      : [];
    const isCombo = Number(product.is_combo || 0) === 1;
    const customComboImage = isCombo && product.image_url && !String(product.image_url).startsWith('/booking/')
      ? [String(product.image_url)]
      : [];
    const productImages = isCombo
      ? [...new Set([...customComboImage, ...comboItems.map((item) => item.imageUrl)].filter(Boolean).map(String))]
      : (parseMerchImages(product.images_json).length ? parseMerchImages(product.images_json) : (product.image_url ? [getMerchProductImage(product)] : []));
    // A combo has its own inventory. Its component rows are only used to
    // describe what is included and must never determine or mutate stock.
    const stock = normalizedVariants.reduce((sum, variant) => sum + Number(variant.stock || 0), 0);
    const salesCount = Number(sales?.sales || 0);
    const orderCount = Number(sales?.orderCount || 0);

    return {
      id: Number(product.id),
      name: String(product.name || ''),
      slug: String(product.slug || ''),
      description: String(product.slug || '').toLowerCase() === 'h2-water-bottle'
        ? 'Portable PEM/SPE electrolysis bottle. Generates hydrogen-rich water in 5 minutes. BPA-free, USB-C rechargeable.'
        : String(product.description || ''),
      specifications: parseMerchSpecifications(product.specifications_json),
      category: String(product.category || ''),
      basePrice: minPrice,
      price: minPrice,
      priceLabel: minPrice === maxPrice ? formatMerchPrice(minPrice) : `${formatMerchPrice(minPrice)} - ${formatMerchPrice(maxPrice)}`,
      imageUrl: String(productImages[0] || getMerchProductImage(product) || ''),
      image: String(productImages[0] || getMerchProductImage(product) || ''),
      images: productImages,
      variants: normalizedVariants.map((variant) => {
        const offer = getVariantActiveOffer(variant.id, product.id);
        let offerDetails = null;
        if (offer) {
          const origPaise = Number(variant.price || 0);
          const isPct = String(offer.discountType || '').toLowerCase() === 'percentage';
          const discPaise = isPct
            ? Math.round(origPaise * Number(offer.discountValue || 0) / 100)
            : Math.round(Number(offer.discountValue || 0));
          const offPricePaise = Math.max(0, origPaise - discPaise);
          offerDetails = {
            id: offer.id,
            name: offer.name,
            discountType: offer.discountType,
            discountValue: Number(offer.discountValue || 0),
            discountLabel: isPct ? `${offer.discountValue}% OFF` : `₹${Math.round(discPaise / 100)} OFF`,
            originalPrice: origPaise,
            offerPrice: offPricePaise,
            savings: origPaise - offPricePaise,
          };
        }
        const vId = Number(variant.id);
        const vBlocked = Number(blockedMap?.get(vId) || 0);
        const vUnalloc = Number(unallocatedMap?.get(vId) || 0);
        const vPhys = Number(variant.stock || 0);
        const vNet = Math.max(0, vPhys - vUnalloc);
        const resolvedVariantImage = getMerchProductImage({
          ...variant,
          category: product.category,
          name: product.name,
        });
        const variantGallery = parseMerchImages(variant.imagesJson);
        return {
          id: vId,
          productId: Number(variant.productId),
          sku: String(variant.sku || ''),
          size: variant.size || null,
          color: variant.color || null,
          price: Number(variant.price || 0),
          stock: vPhys,
          physicalStock: vPhys,
          netAvailableStock: vNet,
          blockedOrdersCount: vBlocked,
          unallocatedDemand: vUnalloc,
          image: resolvedVariantImage,
          imageUrl: resolvedVariantImage,
          images: variantGallery.length ? variantGallery : [resolvedVariantImage],
          isActive: Number(variant.isActive ?? 1),
          createdAt: variant.createdAt || null,
          deletedAt: variant.deletedAt || null,
          deletedBy: variant.deletedBy || null,
          deletionReason: variant.deletionReason || null,
          offer: offerDetails,
        };
      }),
      variantCount: activeVariants.length,
      primarySku: String(primaryVariant?.sku || ''),
      sku: String(primaryVariant?.sku || ''),
      stock,
      physicalStock: stock,
      blockedOrdersCount: normalizedVariants.reduce((sum, v) => sum + Number(blockedMap?.get(Number(v.id)) || 0), 0),
      unallocatedDemand: normalizedVariants.reduce((sum, v) => sum + Number(unallocatedMap?.get(Number(v.id)) || 0), 0),
      netAvailableStock: Math.max(0, stock - normalizedVariants.reduce((sum, v) => sum + Number(unallocatedMap?.get(Number(v.id)) || 0), 0)),
      // `is_active` is intentionally checked with nullish semantics here:
      // zero means archived and must not be replaced by the fallback value.
      status: Number(product.is_active ?? 1) === 1 ? 'published' : 'archived',
      archived: Number(product.is_active ?? 1) !== 1,
      featured: false,
      comboPurchase: Number(product.combo_purchase || 0) === 1,
      isCombo: Number(product.is_combo || 0) === 1,
      comboItems: comboItems.map((item) => ({
        variantId: Number(item.variantId),
        productId: Number(item.productId),
        productName: String(item.productName || ''),
        productSlug: String(item.productSlug || ''),
        productCategory: String(item.productCategory || ''),
        productDescription: String(item.productSlug || '').toLowerCase() === 'h2-water-bottle'
          ? 'Portable PEM/SPE electrolysis bottle. Generates hydrogen-rich water in 5 minutes. BPA-free, USB-C rechargeable.'
          : String(item.productDescription || ''),
        imageUrl: String(item.imageUrl || ''),
        sku: String(item.sku || ''),
        size: item.size || null,
        color: item.color || null,
        quantity: Number(item.quantity || 1),
        stock: Number(item.stock || 0),
      })),
      sales: salesCount,
      orderCount,
      gstRate: Number(product.gst_rate || 18),
      weightGrams: Number(product.weight_grams || 0),
      createdAt: product.created_at || null,
      updatedAt: product.updated_at || null,
      deletedAt: product.deleted_at || null,
      deletedBy: product.deleted_by || null,
      deletionReason: product.deletion_reason || null,
      isDeleted: Boolean(product.deleted_at),
      lowStockThreshold: LOW_STOCK_THRESHOLD,
      offerEligible: ['hoodie', 'h2-water-bottle', 'h2-mist-spray'].includes(String(product.slug || '').toLowerCase()),
    };
  }

  function loadMerchProductCatalog({ includeInactive = false, includeDeleted = false } = {}) {
    const productRows = db.prepare(`
      SELECT id, name, slug, description, specifications_json, category, base_price, image_url, images_json, is_active, gst_rate, weight_grams, combo_purchase, is_combo, created_at, updated_at, deleted_at, deleted_by, deletion_reason, deleted_previous_is_active
      FROM merch_products
      WHERE ${includeDeleted ? '1 = 1' : 'deleted_at IS NULL'}
        ${includeInactive ? '' : 'AND is_active = 1'}
      ORDER BY datetime(created_at) DESC, id DESC
    `).all();
    const productIds = productRows.map((product) => Number(product.id));
    const variantRows = getMerchProductVariants(productIds, { includeInactive, includeDeleted });
    const salesMap = getMerchProductSalesMap();
    const variantsByProductId = new Map();

    for (const variant of variantRows) {
      const productId = Number(variant.productId);
      if (!variantsByProductId.has(productId)) {
        variantsByProductId.set(productId, []);
      }
      variantsByProductId.get(productId).push(variant);
    }

    const { variantBlockedOrdersCount, variantUnallocatedDemand } = computeMerchFulfillmentAllocations();

    const catalog = productRows.map((product) => buildMerchProductRecord(
      product,
      variantsByProductId.get(Number(product.id)) || [],
      salesMap.get(Number(product.id)) || null,
      { includeInactive, blockedMap: variantBlockedOrdersCount, unallocatedMap: variantUnallocatedDemand }
    ));

    const activeCatalog = catalog.filter((product) => {
      if (includeInactive) return true;
      if (product.isDeleted || product.deletedAt) return false;
      if (Number(product.archived)) return false;
      if (product.isCombo) {
        return Array.isArray(product.comboItems) && product.comboItems.length > 0;
      }
      return Array.isArray(product.variants) && product.variants.some((v) => !v.deletedAt && Number(v.isActive ?? 1) === 1);
    });

    const featuredIds = new Set(
      [...activeCatalog]
        .sort((left, right) => right.sales - left.sales || right.orderCount - left.orderCount || String(right.createdAt || '').localeCompare(String(left.createdAt || '')))
        .slice(0, 3)
        .filter((product) => product.sales > 0)
        .map((product) => Number(product.id))
    );

    return activeCatalog.map((product) => ({
      ...product,
      featured: featuredIds.has(Number(product.id)),
    }));
  }

  function buildMerchOrderTimeline(order) {
    const createdAt = order.createdAt || null;
    const updatedAt = order.updatedAt || order.createdAt || null;
    const entries = [
      {
        label: 'Placed',
        note: `Order ${order.orderNumber} saved in the merch order table`,
        time: createdAt,
      },
    ];

    if (String(order.paymentStatus || '').toLowerCase() === 'paid') {
      entries.push({
        label: 'Payment Captured',
        note: 'Payment status is recorded as paid',
        time: updatedAt,
      });
    }

    if (['processing', 'shipped', 'delivered', 'returned'].includes(String(order.status || '').toLowerCase())) {
      entries.push({
        label: 'Fulfillment Updated',
        note: `Current order status is ${String(order.status || 'pending')}`,
        time: updatedAt,
      });
    }

    if (order.trackingNumber || order.carrierName) {
      entries.push({
        label: 'Tracking Assigned',
        note: `${order.carrierName || 'Carrier'} ${order.trackingNumber ? `- ${order.trackingNumber}` : ''}`.trim(),
        time: updatedAt,
      });
    }

    if (String(order.status || '').toLowerCase() === 'cancelled') {
      const who = order.cancelledBy === 'customer'
        ? 'Customer'
        : (order.cancelledBy === 'admin' ? 'Merchant / Admin' : 'Customer or Merchant');
      entries.push({
        label: 'Order Cancelled',
        note: `Cancelled by ${who}`,
        time: order.cancelledAt || updatedAt,
      });
    }

    return entries;
  }

  function buildMerchOrderRecord(order, items = [], allocationInfo = undefined) {
    const shippingAddress = parseMerchShippingAddress(order.shippingAddress || order.shipping_address);
    const billingAddress = parseMerchShippingAddress(order.billingAddress || order.billing_address) || shippingAddress;
    const realCustomerEmail = hasRealEmail(order.customerEmail || order.customer_email) ? String(order.customerEmail || order.customer_email) : '';
    const realGuestEmail = hasRealEmail(order.guestEmail || order.guest_email) ? String(order.guestEmail || order.guest_email) : '';
    const isCancelled = String(order.status || '').toLowerCase() === 'cancelled';
    const isReturned = String(order.status || '').toLowerCase() === 'returned';
    const isFulfilled = ['shipped', 'delivered'].includes(String(order.status || '').toLowerCase());
    const cancelledBy = order.cancelled_by || order.cancelledBy || (isCancelled ? 'admin' : null);
    const cancelledAt = order.cancelled_at || order.cancelledAt || (isCancelled ? order.updatedAt || order.updated_at || null : null);

    const alloc = allocationInfo !== undefined ? allocationInfo : (computeMerchFulfillmentAllocations().orderAllocations.get(Number(order.id)) || null);

    let defaultStatus = 'ready_to_fulfill';
    if (isCancelled) defaultStatus = 'cancelled';
    else if (isReturned) defaultStatus = 'returned';
    else if (isFulfilled) defaultStatus = 'fulfilled';
    else if (String(order.status || '').toLowerCase() === 'stock_shortage') defaultStatus = 'stock_shortage';
    else if (String(order.status || '').toLowerCase() === 'pending') defaultStatus = 'pending_payment';

    const baseFulfillmentStatus = isCancelled ? 'cancelled' : (isReturned ? 'returned' : (isFulfilled ? 'fulfilled' : (alloc?.fulfillmentStatus || defaultStatus)));
    const isFulfillmentBlocked = Boolean(alloc?.isBlocked || baseFulfillmentStatus === 'stock_shortage' || baseFulfillmentStatus === 'partially_available' || baseFulfillmentStatus === 'needs_review');

    const activeShortagesList = db.prepare(`
      SELECT s.*,
             COALESCE(s.sku, v.sku, '') AS item_sku,
             COALESCE(v.stock, s.available_stock, 0) AS current_variant_stock,
             COALESCE(s.product_name, p.name, 'Product') AS item_product_name,
             COALESCE(s.variant_label, '') AS shortage_variant_label,
             COALESCE(v.color, '') AS v_color,
             COALESCE(v.size, '') AS v_size
      FROM merch_order_stock_shortages s
      LEFT JOIN merch_variants v ON v.id = s.variant_id
      LEFT JOIN merch_products p ON p.id = v.product_id
      WHERE s.order_id = ? AND s.is_resolved = 0
    `).all(Number(order.id));

    const stockShortageCommunicationStatus = (() => {
      if (!activeShortagesList.length) return null;
      if (activeShortagesList.every((s) => s.customer_communication_status === 'sent')) return 'sent';
      if (activeShortagesList.some((s) => s.customer_communication_status === 'sending')) return 'sending';
      if (activeShortagesList.some((s) => s.customer_communication_status === 'failed')) return 'failed';
      return 'pending';
    })();

    const stockShortageReviewStatus = (() => {
      if (!activeShortagesList.length) return null;
      if (activeShortagesList.some((s) => s.review_status === 'awaiting_review')) return 'awaiting_review';
      if (activeShortagesList.every((s) => s.review_status === 'ready_for_communication')) return 'ready_for_communication';
      return 'reviewed';
    })();

    const isCustomerNotified = stockShortageCommunicationStatus === 'sent';
    const isShortageStatus = ['stock_shortage', 'partially_available', 'awaiting_restock'].includes(baseFulfillmentStatus)
      || String(order.status || '').toLowerCase() === 'stock_shortage'
      || activeShortagesList.length > 0;
    const hasUnresolvedShortageDeficit = Boolean(
      !isCancelled && !isReturned && !isFulfilled && baseFulfillmentStatus !== 'pending_payment' &&
      isShortageStatus && (alloc?.isBlocked !== false || activeShortagesList.length > 0)
    );
    const requiresStockShortageAction = Boolean(hasUnresolvedShortageDeficit && !isCustomerNotified);
    const isAwaitingRestock = Boolean(hasUnresolvedShortageDeficit && isCustomerNotified);
    const fulfillmentStatus = isAwaitingRestock ? 'awaiting_restock' : baseFulfillmentStatus;

    return {
      id: Number(order.id),
      orderNumber: String(order.orderNumber || order.order_number || ''),
      customerName: String(order.customerName || order.customer_name || ''),
      customerEmail: realCustomerEmail || null,
      customerPhone: String(order.customerPhone || order.customer_phone || ''),
      guestName: String(order.guestName || order.guest_name || ''),
      guestEmail: realGuestEmail || null,
      guestPhone: String(order.guestPhone || order.guest_phone || ''),
      isGuest: Number(order.isGuest || order.is_guest || 0) === 1,
      email: realCustomerEmail || null,
      hasRealEmail: Boolean(realCustomerEmail),
      displayEmail: realCustomerEmail || 'Email not provided',
      phone: String(order.customerPhone || order.customer_phone || ''),
      status: String(order.status || 'pending'),
      cancelledBy,
      cancelledAt,
      subtotal: Number(order.subtotal || 0),
      gstAmount: Number(order.gstAmount || order.gst_amount || 0),
      shippingCharge: Number(order.shippingCharge || order.shipping_charge || 0),
      discountAmount: Number(order.discountAmount || order.discount_amount || 0),
      commissionAmountPaise: Number(order.commissionAmountPaise || order.commission_amount_paise || 0),
      couponId: order.couponId || order.coupon_id || null,
      couponCode: String(order.couponCode || order.coupon_code || ''),
      influencerId: order.influencerId || order.influencer_id || null,
      influencerName: String(order.influencerName || order.influencer_name || ''),
      influencerHandle: String(order.influencerHandle || order.influencer_handle || ''),
      influencerCoupon: order.influencerName || order.influencer_name
        ? `${String(order.influencerName || order.influencer_name)}${order.couponCode || order.coupon_code ? ` (${String(order.couponCode || order.coupon_code)})` : ''}`
        : '',
      totalAmount: Number(order.totalAmount || order.total_amount || 0),
      paymentMethod: String(order.paymentMethod || order.payment_method || 'online'),
      paymentStatus: String(order.paymentStatus || order.payment_status || 'pending'),
      stockDeducted: Number(order.stockDeducted ?? order.stock_deducted ?? 0) === 1,
      isInternalTest: Number(order.isInternalTest ?? order.is_internal_test ?? 0) === 1,
      internalTestReason: order.internalTestReason || order.internal_test_reason || null,
      internalTestMarkedBy: order.internalTestMarkedBy || order.internal_test_marked_by || null,
      internalTestMarkedAt: order.internalTestMarkedAt || order.internal_test_marked_at || null,
      fulfillmentStatus,
      isFulfillmentBlocked,
      hasStockShortage: Boolean(
        hasUnresolvedShortageDeficit ||
        String(order.status || '').toLowerCase() === 'stock_shortage' ||
        fulfillmentStatus === 'stock_shortage' ||
        fulfillmentStatus === 'awaiting_restock' ||
        activeShortagesList.length > 0
      ),
      hasUnresolvedStockDeficit: hasUnresolvedShortageDeficit,
      requiresStockShortageAction,
      isAwaitingRestock,
      isCustomerNotified,
      razorpayOrderId: String(order.razorpayOrderId || order.razorpay_order_id || ''),
      razorpayPaymentId: String(order.razorpayPaymentId || order.razorpay_payment_id || ''),
      razorpayMode: order.razorpayMode || order.razorpay_mode || null,
      shippingAddress: shippingAddress ? formatMerchAddressLine(shippingAddress) : String(order.shippingAddress || order.shipping_address || ''),
      billingAddress: billingAddress ? formatMerchAddressLine(billingAddress) : String(order.billingAddress || order.billing_address || order.shippingAddress || order.shipping_address || ''),
      trackingNumber: String(order.trackingNumber || order.tracking_number || order.shiprocketAwbCode || order.shiprocket_awb_code || ''),
      carrier: String(order.carrierName || order.carrier_name || order.shiprocketCourierName || order.shiprocket_courier_name || ''),
      shiprocketOrderId: String(order.shiprocketOrderId || order.shiprocket_order_id || ''),
      shiprocketShipmentId: String(order.shiprocketShipmentId || order.shiprocket_shipment_id || ''),
      shiprocketAwbCode: String(order.shiprocketAwbCode || order.shiprocket_awb_code || ''),
      shiprocketCourierName: String(order.shiprocketCourierName || order.shiprocket_courier_name || ''),
      shiprocketStatus: String(order.shiprocketStatus || order.shiprocket_status || ''),
      shiprocketLabelUrl: String(order.shiprocketLabelUrl || order.shiprocket_label_url || ''),
      shiprocketInvoiceUrl: String(order.shiprocketInvoiceUrl || order.shiprocket_invoice_url || ''),
      shiprocketPickupToken: String(order.shiprocketPickupToken || order.shiprocket_pickup_token || ''),
      createdAt: order.createdAt || order.created_at || null,
      updatedAt: order.updatedAt || order.updated_at || null,
      deliveredAt: order.deliveredAt || order.delivered_at || (String(order.status || '').toLowerCase() === 'delivered' ? order.updatedAt || order.updated_at || null : null),
      stockShortages: activeShortagesList.map((s) => ({
        id: s.id,
        orderItemId: s.order_item_id,
        variantId: s.variant_id,
        orderedQuantity: s.ordered_quantity,
        availableStock: s.available_stock,
        currentStock: s.current_variant_stock,
        sku: s.item_sku,
        productName: s.item_product_name,
        variantLabel: s.shortage_variant_label || [s.v_color, s.v_size].filter(Boolean).join(' · ') || 'Default',
        reason: s.reason,
        reviewStatus: s.review_status || 'awaiting_review',
        revisedDeliveryEstimate: s.revised_delivery_estimate || null,
        internalDelayNote: s.internal_delay_note || null,
        reviewedBy: s.reviewed_by || null,
        reviewedAt: s.reviewed_at || null,
        customerCommunicationStatus: s.customer_communication_status || 'pending',
        customerCommunicatedAt: s.customer_communicated_at || null,
        customerCommunicationSentTo: s.customer_communication_sent_to || null,
        customerCommunicationError: s.customer_communication_error || null,
        customerCommunicationAttempts: Number(s.customer_communication_attempts || 0),
        compensationCouponId: s.compensation_coupon_id || null,
        compensationCouponCode: s.compensation_coupon_code || null,
        compensationCouponBenefit: s.compensation_coupon_benefit || null,
        communicationAuthorizedBy: s.communication_authorized_by || null,
        resendReason: s.resend_reason || null,
        createdAt: s.created_at,
      })),
      stockShortageReviewStatus,
      stockShortageCommunicationStatus,
      items: items.map((item) => {
        const itemShortage = db.prepare(`
          SELECT reason, review_status FROM merch_order_stock_shortages
          WHERE order_id = ? AND (variant_id = ? OR order_item_id = ? OR (sku IS NOT NULL AND sku = ?)) AND is_resolved = 0 LIMIT 1
        `).get(Number(order.id), Number(item.variant_id || item.variantId || 0), Number(item.id || 0), String(item.sku || ''));

        const allocItem = alloc?.items?.find((ai) => Number(ai.orderItemId) === Number(item.id) || Number(ai.variantId) === Number(item.variant_id || item.variantId));
        const itemQty = Number(item.quantity || item.qty || 0);
        const itemAllocQty = allocItem != null ? allocItem.allocatedQuantity : (isCancelled ? 0 : itemQty);
        const itemDeficit = allocItem != null ? allocItem.deficitQuantity : (itemShortage ? itemQty : 0);
        const isItemAlloc = allocItem != null ? allocItem.isAllocated : (!itemShortage && !isCancelled);

        return {
          id: Number(item.id),
          name: String(item.productName || item.product_name || item.name || ''),
          productName: String(item.productName || item.product_name || item.name || ''),
          qty: itemQty,
          quantity: itemQty,
          price: Number(item.unitPrice || item.unit_price || item.price || 0),
          variantLabel: String(item.variantLabel || item.variant_label || ''),
          variantId: Number(item.variant_id || item.variantId || 0),
          sku: String(item.sku || ''),
          imageUrl: item.imageUrl || item.image_url || '',
          lineTotal: Number(item.lineTotal || item.line_total || 0),
          hasShortage: Boolean(itemShortage || itemDeficit > 0),
          shortageReason: itemShortage ? itemShortage.reason : (itemDeficit > 0 ? 'Insufficient physical stock' : null),
          reviewStatus: itemShortage?.review_status || null,
          allocatedQuantity: itemAllocQty,
          deficitQuantity: itemDeficit,
          availableStock: allocItem?.availableStock ?? 0,
          isAllocated: isItemAlloc,
          stockDeducted: Number(order.stockDeducted ?? order.stock_deducted ?? 0) === 1,
        };
      }),
      timeline: buildMerchOrderTimeline({
        orderNumber: order.orderNumber || order.order_number,
        status: order.status,
        paymentStatus: order.paymentStatus || order.payment_status,
        trackingNumber: order.trackingNumber || order.tracking_number,
        carrierName: order.carrierName || order.carrier_name,
        createdAt: order.createdAt || order.created_at,
        updatedAt: order.updatedAt || order.updated_at,
        cancelledBy,
        cancelledAt,
      }),
    };
  }

  function isTestMerchOrder(order) {
    if (!order) return false;
    if (Number(order.isInternalTest ?? order.is_internal_test ?? 0) === 1 || order.isInternalTest === true) return true;
    const razorpayMode = String(order.razorpayMode || order.razorpay_mode || '').trim().toLowerCase();
    if (razorpayMode === 'test') return true;
    const razorpayOrderId = String(order.razorpayOrderId || order.razorpay_order_id || '').trim().toLowerCase();
    const razorpayPaymentId = String(order.razorpayPaymentId || order.razorpay_payment_id || order.paymentReference || '').trim().toLowerCase();
    if (razorpayOrderId.startsWith('order_test_') || razorpayPaymentId.startsWith('pay_test_')) return true;
    return false;
  }

  function isAbandonedMerchCheckout(order) {
    if (!order) return false;
    const paymentMethod = String(order.paymentMethod || order.payment_method || 'online').trim().toLowerCase();
    const paymentStatus = String(order.paymentStatus || order.payment_status || 'pending').trim().toLowerCase();
    const paymentId = String(order.razorpayPaymentId || order.razorpay_payment_id || order.paymentReference || '').trim();
    return paymentMethod === 'online' && paymentStatus === 'pending' && !paymentId;
  }

  function isReportableInfluencerOrder(order) {
    if (!order) return false;
    if (isTestMerchOrder(order)) return false;
    if (isAbandonedMerchCheckout(order)) return false;
    const orderStatus = String(order.status || order.orderStatus || 'pending').trim().toLowerCase();
    if (['cancelled', 'refunded', 'failed'].includes(orderStatus)) return false;
    const paymentStatus = String(order.paymentStatus || order.payment_status || 'pending').trim().toLowerCase();
    return paymentStatus === 'paid' || paymentStatus === 'cod_pending';
  }

  function isTestMerchCustomer(customer) {
    if (!customer) return false;
    const name = String(customer.name || customer.fullName || '').trim().toLowerCase();
    return name === 'portal admin';
  }

  function isVisibleMerchOrder(order, { includeTests = false, includeUnpaid = false } = {}) {
    if (!order) return false;
    if (!includeTests && isTestMerchOrder(order)) return false;

    const paymentStatus = String(order?.paymentStatus || order?.payment_status || '').trim().toLowerCase();
    const isPaid = ['paid', 'cod_pending', 'refunded'].includes(paymentStatus);

    if (!includeUnpaid && !isPaid) return false;
    return true;
  }

  function loadMerchOrders({
    status = null,
    startDate = null,
    endDate = null,
    customerUserId = null,
    customerId = null,
    includeUnconfirmed = false,
    includeTests = false,
  } = {}) {
    const clauses = [];
    const params = [];

    if (status && status !== 'all') {
      clauses.push('mo.status = ?');
      params.push(status);
    }
    if (startDate) {
      clauses.push("date(mo.created_at) >= date(?)");
      params.push(startDate);
    }
    if (endDate) {
      clauses.push("date(mo.created_at) <= date(?)");
      params.push(endDate);
    }
    const hasUserFilter = Number.isInteger(Number(customerUserId)) && Number(customerUserId) > 0;
    const hasCustomerFilter = Number.isInteger(Number(customerId)) && Number(customerId) > 0;
    if (hasUserFilter && hasCustomerFilter) {
      clauses.push('(mo.customer_user_id = ? OR mo.customer_id = ?)');
      params.push(Number(customerUserId), Number(customerId));
    } else if (hasUserFilter) {
      clauses.push('mo.customer_user_id = ?');
      params.push(Number(customerUserId));
    } else if (hasCustomerFilter) {
      clauses.push('mo.customer_id = ?');
      params.push(Number(customerId));
    }

    let sql = `
      SELECT mo.id, mo.order_number AS orderNumber, mo.customer_name AS customerName, mo.customer_email AS customerEmail,
             mo.customer_phone AS customerPhone, mo.guest_name AS guestName, mo.guest_email AS guestEmail,
             mo.guest_phone AS guestPhone, mo.is_guest AS isGuest, mo.status, mo.subtotal, mo.gst_amount AS gstAmount,
             mo.shipping_charge AS shippingCharge, mo.discount_amount AS discountAmount, mo.commission_amount_paise AS commissionAmountPaise, mo.coupon_id AS couponId,
             mo.coupon_code AS couponCode, mo.influencer_id AS influencerId, mi.name AS influencerName,
             mi.handle AS influencerHandle, mo.total_amount AS totalAmount, mo.payment_method AS paymentMethod,
             mo.payment_status AS paymentStatus, mo.stock_deducted AS stockDeducted,
             mo.is_internal_test AS isInternalTest, mo.internal_test_reason AS internalTestReason,
             mo.internal_test_marked_by AS internalTestMarkedBy, mo.internal_test_marked_at AS internalTestMarkedAt,
             mo.razorpay_order_id AS razorpayOrderId, mo.razorpay_mode AS razorpayMode,
             mo.razorpay_payment_id AS razorpayPaymentId, mo.shipping_address AS shippingAddress,
             mo.billing_address AS billingAddress,
             mo.tracking_number AS trackingNumber, mo.carrier_name AS carrierName,
             mo.shiprocket_order_id AS shiprocketOrderId, mo.shiprocket_shipment_id AS shiprocketShipmentId,
             mo.shiprocket_awb_code AS shiprocketAwbCode, mo.shiprocket_courier_name AS shiprocketCourierName,
             mo.shiprocket_status AS shiprocketStatus, mo.shiprocket_label_url AS shiprocketLabelUrl,
             mo.shiprocket_invoice_url AS shiprocketInvoiceUrl, mo.shiprocket_pickup_token AS shiprocketPickupToken,
             mo.created_at AS createdAt, mo.updated_at AS updatedAt, mo.delivered_at AS deliveredAt,
             mo.customer_user_id AS customerUserId, mo.customer_id AS customerId
      FROM merch_orders mo
      LEFT JOIN merch_influencers mi ON mi.id = mo.influencer_id
    `;
    if (clauses.length) sql += ` WHERE ${clauses.join(' AND ')}`;
    sql += ' ORDER BY datetime(mo.created_at) DESC, mo.id DESC';

    const orders = db.prepare(sql).all(...params);
    if (!orders.length) return [];

    const visibleOrders = orders.filter((order) =>
      isVisibleMerchOrder(order, { includeTests, includeUnpaid: includeUnconfirmed })
    );
    if (!visibleOrders.length) return [];

    const orderIds = visibleOrders.map((order) => Number(order.id));
    const itemRows = db.prepare(`
      SELECT id, order_id AS orderId, variant_id AS variantId, product_name AS productName,
             variant_label AS variantLabel, sku, unit_price AS unitPrice, quantity, line_total AS lineTotal
      FROM merch_order_items
      WHERE order_id IN (${orderIds.map(() => '?').join(', ')})
      ORDER BY order_id ASC, id ASC
    `).all(...orderIds);

    const itemsByOrderId = new Map();
    for (const item of itemRows) {
      const orderId = Number(item.orderId);
      if (!itemsByOrderId.has(orderId)) {
        itemsByOrderId.set(orderId, []);
      }
      itemsByOrderId.get(orderId).push(item);
    }

    const allocations = computeMerchFulfillmentAllocations();
    return visibleOrders.map((order) => {
      const orderAlloc = allocations.orderAllocations.get(Number(order.id)) || null;
      return buildMerchOrderRecord(order, itemsByOrderId.get(Number(order.id)) || [], orderAlloc);
    });
  }

  function buildMerchReports({ startDate = null, endDate = null } = {}) {
    const allOrders = loadMerchOrders({ startDate, endDate });
    // Reports and live notifications track confirmed, non-test orders
    const notificationOrders = loadMerchOrders({ startDate, endDate, includeUnconfirmed: false });
    const products = loadMerchProductCatalog({ includeInactive: true });
    const profiles = db
      .prepare(
        `SELECT id, user_id AS userId, full_name AS fullName, email, mobile AS phone,
               avatar_url AS avatarUrl, created_at AS createdAt, updated_at AS updatedAt
         FROM merch_customer_profiles`
      )
      .all();
    const influencers = loadMerchInfluencers();
    const influencerById = new Map(influencers.map((influencer) => [Number(influencer.id), influencer]));
    const coupons = db
      .prepare(
        `SELECT c.id, c.code, c.coupon_type AS couponType, c.active, c.influencer_id AS influencerId,
                c.expires_at AS expiresAt, c.valid_till AS validTill,
                c.created_at AS createdAt,
                COUNT(cr.id) AS totalRedemptions
         FROM coupons c
         LEFT JOIN coupon_redemptions cr ON cr.coupon_id = c.id
         WHERE c.portal = 'merch'
         GROUP BY c.id`
      )
      .all();

    const paidOrders = allOrders.filter((order) => !['cancelled', 'refunded', 'failed'].includes(String(order.status || '').toLowerCase()) && String(order.paymentStatus || '').toLowerCase() === 'paid');
    const revenue = paidOrders.reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);
    const refunds = allOrders.filter((order) => String(order.paymentStatus || '').toLowerCase() === 'refunded').reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);
    const discounts = allOrders.reduce((sum, order) => sum + Number(order.discountAmount || 0), 0);
    const gst = allOrders.reduce((sum, order) => sum + Number(order.gstAmount || 0), 0);
    const shipping = allOrders.reduce((sum, order) => sum + Number(order.shippingCharge || 0), 0);
    const uniqueCustomers = new Set(allOrders.map((order) => normalizeMerchCustomerEmail(order.customerEmail)).filter(Boolean));
    const repeatCustomers = new Set();
    const ordersByEmail = new Map();

    for (const order of allOrders) {
      const key = normalizeMerchCustomerEmail(order.customerEmail);
      if (!key) continue;
      ordersByEmail.set(key, (ordersByEmail.get(key) || 0) + 1);
    }
    for (const [email, count] of ordersByEmail.entries()) {
      if (count > 1) repeatCustomers.add(email);
    }

    const statusCounts = {
      pending: 0,
      processing: 0,
      shipped: 0,
      delivered: 0,
      cancelled: 0,
      returned: 0,
    };
    for (const order of allOrders) {
      const status = String(order.status || 'pending').toLowerCase();
      if (statusCounts[status] != null) {
        statusCounts[status] += 1;
      }
    }

    const revenueByDate = new Map();
    const monthlyInfluencerMap = new Map();
    for (const order of paidOrders) {
      const dateKey = getMerchDateKey(order.createdAt);
      if (!dateKey) continue;
      revenueByDate.set(dateKey, (revenueByDate.get(dateKey) || 0) + Number(order.totalAmount || 0));
    }
    for (const order of allOrders) {
      if (!isReportableInfluencerOrder(order)) continue;
      const influencerId = Number(order.influencerId || 0);
      const monthKey = getMerchDateKey(order.createdAt).slice(0, 7);
      if (!influencerId || !monthKey) continue;

      const influencer = influencerById.get(influencerId) || null;
      const entryKey = `${monthKey}:${influencerId}`;
      const existing = monthlyInfluencerMap.get(entryKey) || {
        month: monthKey,
        influencerId,
        name: String(order.influencerName || influencer?.name || 'Unknown Influencer'),
        handle: String(influencer?.handle || ''),
        orders: 0,
        paidOrders: 0,
        codPendingOrders: 0,
        revenue: 0,
        commission: 0,
        couponUsage: 0,
      };

      const orderPaymentStatus = String(order.paymentStatus || '').toLowerCase();
      const orderRevenue = Number(order.totalAmount || 0);
      existing.orders += 1;
      if (orderPaymentStatus === 'paid') existing.paidOrders += 1;
      if (orderPaymentStatus === 'cod_pending') existing.codPendingOrders += 1;
      existing.revenue += orderRevenue;
      existing.commission += Math.max(0, Number(order.commissionAmountPaise || 0));
      if (String(order.couponCode || '').trim()) {
        existing.couponUsage += 1;
      }
      monthlyInfluencerMap.set(entryKey, existing);
    }

    const monthlyRevenueMap = new Map();
    for (const order of paidOrders) {
      const monthKey = getMerchDateKey(order.createdAt).slice(0, 7);
      if (!monthKey) continue;
      const entry = monthlyRevenueMap.get(monthKey) || { month: monthKey, revenue: 0, orders: 0 };
      entry.revenue += Number(order.totalAmount || 0);
      entry.orders += 1;
      monthlyRevenueMap.set(monthKey, entry);
    }

    const recentPayments = allOrders
      .filter((order) => !isTestMerchOrder(order) && ['paid', 'cod_pending', 'refunded'].includes(String(order.paymentStatus || '').toLowerCase()))
      .slice(0, 5)
      .map((order) => ({
        id: Number(order.id),
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        amount: Number(order.totalAmount || 0),
        paymentMethod: String(order.paymentMethod || 'online'),
        paymentStatus: String(order.paymentStatus || 'pending'),
        createdAt: order.createdAt || null,
        status: String(order.status || 'pending'),
      }));

    const recentCouponUsage = allOrders
      .filter((order) => String(order.couponCode || '').trim())
      .slice(0, 5)
      .map((order) => ({
        id: Number(order.id),
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        couponCode: String(order.couponCode || ''),
        influencerName: String(order.influencerName || ''),
        amount: Number(order.totalAmount || 0),
        createdAt: order.createdAt || null,
      }));

    const recentCustomers = profiles
      .filter((profile) => !isTestMerchCustomer(profile))
      .map((profile) => {
        const profileEmail = normalizeMerchCustomerEmail(profile.email);
        const profileId = Number(profile.id || 0);
        const userId = Number(profile.userId || 0);
        const matchingOrders = allOrders.filter((order) => {
          if (profileId && Number(order.customerId || 0) === profileId) return true;
          if (userId && Number(order.customerUserId || 0) === userId) return true;
          if (profileEmail && normalizeMerchCustomerEmail(order.customerEmail) === profileEmail) return true;
          return false;
        });
        const lastOrder = matchingOrders[0] || null;
        return {
          id: profileId,
          name: String(profile.fullName || profile.email || 'Customer'),
          email: String(profile.email || ''),
          phone: String(profile.phone || ''),
          avatarUrl: String(profile.avatarUrl || ''),
          merchandiseOrders: matchingOrders.length,
          registrationDate: profile.createdAt || lastOrder?.createdAt || null,
          lastOrder: lastOrder
            ? {
                orderNumber: lastOrder.orderNumber,
                createdAt: lastOrder.createdAt || null,
                status: lastOrder.status || 'pending',
              }
            : null,
        };
      })
      .filter((customer) => customer.merchandiseOrders > 0)
      .sort((left, right) => String(right.registrationDate || right.lastOrder?.createdAt || '').localeCompare(String(left.registrationDate || left.lastOrder?.createdAt || '')))
      .slice(0, 5);

    const parseMerchTimestampMs = (value) => {
      if (value == null || value === '') return NaN;
      if (value instanceof Date) return value.getTime();
      if (typeof value === 'number' && Number.isFinite(value)) {
        return Math.abs(value) < 1e12 ? value * 1000 : value;
      }
      const raw = String(value).trim();
      if (!raw) return NaN;
      if (/^\d+(?:\.\d+)?$/.test(raw)) {
        const num = Number(raw);
        if (!Number.isFinite(num)) return NaN;
        return Math.abs(num) < 1e12 ? num * 1000 : num;
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        return new Date(`${raw}T12:00:00+05:30`).getTime();
      }
      const normalized = raw.replace(' ', 'T');
      return new Date(/(?:Z|[+\-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}Z`).getTime();
    };
    const toCanonicalMerchIso = (value) => {
      const ms = parseMerchTimestampMs(value);
      return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
    };

    const notifications = [];
    const pushNotification = ({ id, type, title, message, time, read = false, ...extra }) => {
      const canonicalTime = toCanonicalMerchIso(time);
      if (!canonicalTime) return;
      notifications.push({ id: String(id), type, title, message, time: canonicalTime, read, ...extra });
    };

    const activeInventoryAlerts = syncInventoryAlerts();
    for (const alert of activeInventoryAlerts) {
      const isZero = alert.last_alert_type === 'sold_out' || Number(alert.current_stock || 0) <= 0;
      const variantLabel = [alert.color, alert.size].filter(Boolean).join(' · ');
      pushNotification({
        id: `stock-variant-${alert.variant_id}`,
        type: isZero ? 'Sold Out' : 'Low Stock',
        title: isZero ? 'SOLD OUT' : 'Low Stock',
        message: isZero
          ? `${alert.product_name} (${variantLabel || 'Default'}, SKU: ${alert.sku}) is sold out.`
          : `${alert.product_name} (${variantLabel || 'Default'}, SKU: ${alert.sku}) has only ${Number(alert.current_stock || 0)} units remaining.`,
        time: alert.updated_at || alert.created_at || null,
        productId: alert.product_id,
        variantId: alert.variant_id,
        productName: alert.product_name,
        variantLabel: variantLabel,
        sku: alert.sku,
        stock: Number(alert.current_stock || 0),
        threshold: Number(alert.threshold || 0),
      });
    }

    const activeShortages = getActiveMerchOrderStockShortages();
    for (const shortage of activeShortages) {
      const variantLabel = shortage.shortage_variant_label || [shortage.color, shortage.size].filter(Boolean).join(' · ') || 'Default';
      const missingQuantity = Math.max(0, Number(shortage.ordered_quantity || 1) - Number(shortage.available_stock || 0));
      pushNotification({
        id: `stock-shortage-order-${shortage.order_id}-${shortage.variant_id}`,
        type: 'Stock Shortage',
        title: 'STOCK SHORTAGE',
        message: `Order ${shortage.order_number} for ${shortage.customer_name || 'Customer'} is blocked: ${shortage.product_name} (${variantLabel}, SKU: ${shortage.sku}) unavailable (ordered: ${shortage.ordered_quantity}, available: ${shortage.available_stock}, deficit: ${missingQuantity}). Reason: ${shortage.reason}`,
        time: shortage.shortage_created_at,
        orderId: shortage.order_id,
        orderNumber: shortage.order_number,
        customerName: shortage.customer_name,
        sku: shortage.sku,
        reason: shortage.reason,
        productName: shortage.product_name,
        variantLabel,
        orderedQuantity: Number(shortage.ordered_quantity || 1),
        availableStock: Number(shortage.available_stock || 0),
        missingQuantity,
        deficitQuantity: missingQuantity,
      });
    }

    for (const order of notificationOrders.slice(0, 10)) {
      pushNotification({
        id: `order-${order.id}`,
        type: 'New Order',
        title: 'New Order',
        message: `${order.orderNumber} placed by ${order.customerName || 'a customer'}.`,
        time: order.createdAt,
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        amount: order.totalAmount,
      });
      if (order.influencerName || order.couponCode) {
        pushNotification({
          id: `referral-${order.id}`,
          type: 'Influencer Referral',
          title: 'Influencer Referral',
          message: `${order.orderNumber} used ${order.couponCode || 'an assigned influencer coupon'}.`,
          time: order.createdAt,
          read: true,
          orderId: order.id,
          orderNumber: order.orderNumber,
        });
      }
      const paymentStatus = String(order.paymentStatus || '').toLowerCase();
      if (['failed', 'failure'].includes(paymentStatus)) {
        pushNotification({
          id: `payment-failed-${order.id}`,
          type: 'Payment Failed',
          title: 'Payment Failed',
          message: `${order.orderNumber} payment failed.`,
          time: order.createdAt,
          orderId: order.id,
          orderNumber: order.orderNumber,
          customerName: order.customerName,
          amount: order.totalAmount,
          paymentStatus: order.paymentStatus || 'failed',
        });
      } else if (['paid', 'cod_pending'].includes(paymentStatus)) {
        pushNotification({
          id: `payment-${order.id}`,
          type: 'Payment Received',
          title: 'Payment Received',
          message: `Payment received for ${order.orderNumber}.`,
          time: order.createdAt,
          read: true,
          orderId: order.id,
          orderNumber: order.orderNumber,
          customerName: order.customerName,
          amount: order.totalAmount,
          paymentStatus: order.paymentStatus || 'paid',
        });
      }
      const orderStatus = String(order.status || '').toLowerCase();
      if (['cancelled', 'returned'].includes(orderStatus)) {
        pushNotification({
          id: `order-status-${order.id}`,
          type: 'Order Cancelled',
          title: orderStatus === 'returned' ? 'Order Returned' : 'Order Cancelled',
          message: `${order.orderNumber} was ${orderStatus}.`,
          time: order.updatedAt || order.createdAt,
          read: true,
          orderId: order.id,
          orderNumber: order.orderNumber,
        });
      }
    }

    for (const customer of recentCustomers) {
      pushNotification({
        id: `customer-${customer.id}`,
        type: 'New Customer',
        title: 'New Customer',
        message: `${customer.name} created a new merch account.`,
        time: customer.registrationDate,
        read: true,
        customerId: customer.id,
        customerName: customer.name,
      });
    }

    const now = Date.now();
    for (const coupon of coupons) {
      const expiry = String(coupon.expiresAt || coupon.validTill || '').trim();
      const expiryTime = expiry ? new Date(expiry.replace(' ', 'T')).getTime() : NaN;
      if (Number.isFinite(expiryTime) && expiryTime > now && expiryTime - now <= 14 * 24 * 60 * 60 * 1000) {
        pushNotification({
          id: `coupon-${coupon.id}`,
          type: 'Coupon Expiring',
          title: 'Coupon Expiring',
          message: `${coupon.code} expires on ${expiry}.`,
          time: coupon.updatedAt || coupon.createdAt || expiry,
          read: true,
        });
      }
    }

    notifications.sort((left, right) => {
      const rightMs = parseMerchTimestampMs(right.time);
      const leftMs = parseMerchTimestampMs(left.time);
      const rightValid = Number.isFinite(rightMs);
      const leftValid = Number.isFinite(leftMs);
      if (rightValid && leftValid && rightMs !== leftMs) {
        return rightMs - leftMs;
      }
      if (rightValid !== leftValid) {
        return rightValid ? 1 : -1;
      }
      return Number(right.orderId || 0) - Number(left.orderId || 0);
    });

    const orderItemStats = new Map();
    for (const order of allOrders) {
      for (const item of order.items || []) {
        const product = products.find((entry) => entry.primarySku === item.sku || entry.variants.some((variant) => variant.sku === item.sku)) || null;
        const productId = Number(product?.id || 0);
        if (!productId) continue;
        const existing = orderItemStats.get(productId) || { quantity: 0, revenue: 0, orders: new Set() };
        existing.quantity += Number(item.qty || 0);
        existing.revenue += Number(item.lineTotal || 0);
        existing.orders.add(order.id);
        orderItemStats.set(productId, existing);
      }
    }

    const topProducts = [...products]
      .map((product) => {
        const stats = orderItemStats.get(Number(product.id)) || { quantity: 0, revenue: 0, orders: new Set() };
        return {
          id: product.id,
          name: product.name,
          category: product.category,
          priceLabel: product.priceLabel,
          stock: product.stock,
          quantity: stats.quantity,
          revenue: stats.revenue,
          orders: stats.orders.size,
          sales: product.sales,
        };
      })
      .sort((left, right) => right.revenue - left.revenue || right.quantity - left.quantity || right.sales - left.sales)
      .slice(0, 5);

    const categoryStats = new Map();
    for (const product of products) {
      const stats = orderItemStats.get(Number(product.id)) || { quantity: 0, revenue: 0, orders: new Set() };
      const key = String(product.category || 'Uncategorized');
      const existing = categoryStats.get(key) || { name: key, quantity: 0, revenue: 0, orders: 0, products: 0 };
      existing.quantity += stats.quantity;
      existing.revenue += stats.revenue;
      existing.orders += stats.orders.size;
      existing.products += 1;
      categoryStats.set(key, existing);
    }

    const dailyRevenue = [...revenueByDate.entries()]
      .sort(([left], [right]) => String(left).localeCompare(String(right)))
      .map(([date, value]) => ({
        label: date,
        value,
        display: formatMerchPrice(value),
      }));

    const monthlyRevenueSeries = [...monthlyRevenueMap.values()]
      .sort((left, right) => String(left.month).localeCompare(String(right.month)))
      .map((row) => ({
        month: row.month,
        monthLabel: formatMerchReportMonth(row.month),
        revenue: row.revenue,
        orders: row.orders,
        display: formatMerchPrice(row.revenue),
      }));

    const periodStart = String(startDate || '').trim();
    const periodEnd = String(endDate || '').trim();
    const hasInfluencerDateFilter = Boolean(periodStart || periodEnd);
    const periodStatsByInfluencer = hasInfluencerDateFilter
      ? new Map(
          getInfluencerStatsRows(
            influencers.map((influencer) => influencer.id),
            { startDate: periodStart, endDate: periodEnd }
          ).map((row) => [Number(row.influencerId), row])
        )
      : null;

    return {
      dateRange: {
        startDate,
        endDate,
      },
      summary: {
        orderCount: allOrders.length,
        paidOrders: paidOrders.length,
        revenue,
        refunds,
        discounts,
        gst,
        shipping,
        netRevenue: Math.max(0, revenue - refunds - discounts),
        averageOrderValue: paidOrders.length ? Math.round(revenue / paidOrders.length) : 0,
        customerCount: uniqueCustomers.size,
        repeatCustomerCount: repeatCustomers.size,
        productCount: products.length,
        lowStockCount: products.filter((product) => !product.archived && Number(product.stock || 0) <= LOW_STOCK_THRESHOLD).length,
        activeCouponCount: coupons.filter((coupon) => Number(coupon.active ?? 0) === 1).length,
      },
      lowStockProducts: products
        .filter((product) => !product.archived && Number(product.stock || 0) <= LOW_STOCK_THRESHOLD)
        .map((product) => ({
          id: product.id,
          name: product.name,
          category: product.category,
          sku: product.primarySku || product.sku || '',
          stock: Number(product.stock || 0),
          threshold: LOW_STOCK_THRESHOLD,
          priceLabel: product.priceLabel,
        }))
        .sort((left, right) => left.stock - right.stock || String(left.name).localeCompare(String(right.name))),
      statusBreakdown: statusCounts,
      revenueSeries: dailyRevenue,
      monthlyRevenueSeries,
      topProducts,
      productSales: [...orderItemStats.entries()]
        .map(([productId, stats]) => {
          const product = products.find((item) => Number(item.id) === Number(productId));
          return {
            id: productId,
            name: product?.name || `Product ${productId}`,
            category: product?.category || 'Uncategorized',
            quantity: stats.quantity,
            revenue: stats.revenue,
            orders: stats.orders.size,
          };
        })
        .sort((left, right) => right.revenue - left.revenue || right.quantity - left.quantity),
      topCategories: [...categoryStats.values()]
        .sort((left, right) => right.revenue - left.revenue || right.quantity - left.quantity)
        .slice(0, 5),
      monthlyInfluencerReports: [...monthlyInfluencerMap.values()]
        .sort((left, right) => String(right.month).localeCompare(String(left.month)) || right.revenue - left.revenue || right.orders - left.orders)
        .map((row) => ({
          month: row.month,
          monthLabel: formatMerchReportMonth(row.month),
          influencerId: row.influencerId,
          name: row.name,
          handle: row.handle,
          orders: row.orders,
          paidOrders: row.paidOrders || 0,
          codPendingOrders: row.codPendingOrders || 0,
          revenue: row.revenue,
          commission: row.commission,
          couponUsage: row.couponUsage,
        })),
      influencerReports: influencers
        .map((influencer) => {
          const periodStats = hasInfluencerDateFilter
            ? (periodStatsByInfluencer.get(Number(influencer.id)) || {})
            : null;
          const ordersCount = hasInfluencerDateFilter ? Number(periodStats.totalOrders || 0) : Number(influencer.totalOrders || 0);
          const paidOrdersCount = hasInfluencerDateFilter
            ? Number(periodStats.paidOrders || 0)
            : Number(influencer.confirmedPaidOrders ?? influencer.totalOrders ?? 0);
          const codPendingOrdersCount = hasInfluencerDateFilter
            ? Number(periodStats.codPendingOrders || 0)
            : Number(influencer.codPendingOrders || 0);
          const revenueTotal = hasInfluencerDateFilter ? Number(periodStats.revenue || 0) : Number(influencer.revenue || 0);
          const couponUsageCount = hasInfluencerDateFilter ? Number(periodStats.couponUsage || 0) : Number(influencer.couponUsage || 0);
          const periodCommission = hasInfluencerDateFilter
            ? Math.max(0, Math.round(Number(periodStats.totalCommissionEarned || 0)))
            : Number(influencer.commission || 0);
          const lifetimeCommission = Number(influencer.commission || 0);
          const lifetimePaid = Number(influencer.paidCommission || 0);
          const lifetimePending = Math.max(0, lifetimeCommission - lifetimePaid);
          const periodPaid = hasInfluencerDateFilter
            ? (Array.isArray(influencer.payments) ? influencer.payments : [])
                .filter((payment) => ['paid', 'processed', 'completed', 'settled'].includes(String(payment.status || '').toLowerCase()))
                .filter((payment) => {
                  const paymentDay = String(payment.paidAt || payment.createdAt || '').slice(0, 10);
                  if (!paymentDay) return false;
                  if (periodStart && paymentDay < periodStart) return false;
                  if (periodEnd && paymentDay > periodEnd) return false;
                  return true;
                })
                .reduce((sum, payment) => sum + Number(payment.amountPaise || 0), 0)
            : lifetimePaid;

          return {
            id: influencer.id,
            name: influencer.name,
            handle: influencer.handle,
            coupons: influencer.coupons,
            orders: ordersCount,
            paidOrders: paidOrdersCount,
            codPendingOrders: codPendingOrdersCount,
            revenue: revenueTotal,
            couponUsage: couponUsageCount,
            commissionRate: influencer.commissionRate,
            commission: periodCommission,
            periodCommission,
            paidCommission: periodPaid,
            periodPaidCommission: periodPaid,
            pendingCommission: lifetimePending,
            lifetimeCommission,
            lifetimePaidCommission: lifetimePaid,
            lifetimePendingCommission: lifetimePending,
            hasDateFilter: hasInfluencerDateFilter,
            email: influencer.email || '',
            phone: influencer.phone || '',
            active: influencer.active,
          };
        })
        .sort((left, right) => right.revenue - left.revenue || right.orders - left.orders),
      recentPayments,
      recentCouponUsage,
      recentCustomers,
      recentOrders: allOrders.slice(0, 5),
      notifications: notifications.slice(0, 25),
    };
  }

  function getBookingUserById(userId) {
    const numericUserId = Number(userId);
    if (!Number.isInteger(numericUserId)) return null;
    return db
      .prepare(
        `SELECT id, name, email, mobile, avatar_url AS avatarUrl
         FROM users
         WHERE id = ?`
      )
      .get(numericUserId);
  }

  function getMerchAuthToken(req) {
    const authorizationHeader = String(req.headers.authorization || '').trim();
    const bearerToken = authorizationHeader.toLowerCase().startsWith('bearer ')
      ? authorizationHeader.slice(7).trim()
      : '';
    return String(req.cookies?.booking_portal_token || bearerToken || '').trim();
  }

  function getMerchAuthUser(req) {
    const token = getMerchAuthToken(req);
    if (!token) return null;

    try {
      const payload = jwt.verify(token, JWT_SECRET);
      const user = getBookingUserById(Number(payload.sub));
      if (!user) return null;
      return {
        id: Number(user.id),
        name: String(user.name || ''),
        email: String(user.email || ''),
        mobile: String(user.mobile || ''),
        avatarUrl: String(user.avatarUrl || ''),
      };
    } catch {
      return null;
    }
  }

  function getMerchCustomerProfileByUserId(userId) {
    const numericUserId = Number(userId);
    if (!Number.isInteger(numericUserId)) return null;
    return db
      .prepare(
        `SELECT id, user_id AS userId, full_name AS fullName, email, mobile, avatar_url AS avatarUrl,
                created_at AS createdAt, updated_at AS updatedAt
         FROM merch_customer_profiles
         WHERE user_id = ?`
      )
      .get(numericUserId);
  }

  function ensureMerchCustomerProfileForUser(user) {
    const bookingUser = user?.id ? getBookingUserById(user.id) : null;
    if (!bookingUser) return null;

    const normalizedUserId = Number(bookingUser.id);
    const nextName = String(bookingUser.name || user?.name || '').trim();
    const nextEmail = String(bookingUser.email || user?.email || '').trim().toLowerCase();
    const nextMobile = String(bookingUser.mobile || user?.mobile || '').trim();
    const nextAvatarUrl = String(bookingUser.avatarUrl || user?.avatarUrl || '').trim();

    const existing = getMerchCustomerProfileByUserId(normalizedUserId);
    if (existing) {
      const updates = [];
      const params = [];
      if (nextName && nextName !== existing.fullName) {
        updates.push('full_name = ?');
        params.push(nextName);
      }
      if (nextEmail && nextEmail !== existing.email) {
        updates.push('email = ?');
        params.push(nextEmail);
      }
      if (nextMobile && nextMobile !== String(existing.mobile || '')) {
        updates.push('mobile = ?');
        params.push(nextMobile);
      }
      if (nextAvatarUrl !== String(existing.avatarUrl || '')) {
        updates.push('avatar_url = ?');
        params.push(nextAvatarUrl || null);
      }
      if (updates.length) {
        updates.push("updated_at = datetime('now')");
        db.prepare(`UPDATE merch_customer_profiles SET ${updates.join(', ')} WHERE user_id = ?`).run(...params, normalizedUserId);
      }
      return getMerchCustomerProfileByUserId(normalizedUserId);
    }

    const result = db
      .prepare(
        `INSERT INTO merch_customer_profiles (user_id, full_name, email, mobile, avatar_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
      )
      .run(
        normalizedUserId,
        nextName || 'House of Health Customer',
        nextEmail || `customer-${normalizedUserId}@h2houseofhealth.local`,
        nextMobile || null,
        nextAvatarUrl || null
      );

    return db
      .prepare(
        `SELECT id, user_id AS userId, full_name AS fullName, email, mobile, avatar_url AS avatarUrl,
                created_at AS createdAt, updated_at AS updatedAt
         FROM merch_customer_profiles
         WHERE id = ?`
      )
      .get(result.lastInsertRowid);
  }

  function parseMerchShippingAddress(rawValue) {
    if (!rawValue) return null;
    if (typeof rawValue === 'object') return rawValue;
    const text = String(rawValue || '').trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  function formatMerchAddressLine(address = {}) {
    const label = String(address.label || address.name || '').trim();
    const recipientName = String(address.recipientName || address.recipient_name || '').trim();
    const phone = String(address.phone || '').trim();
    const line1 = String(address.line1 || address.addressLine1 || '').trim();
    const line2 = String(address.line2 || address.addressLine2 || '').trim();
    const city = String(address.city || '').trim();
    const state = String(address.state || '').trim();
    const postalCode = String(address.postalCode || address.postal_code || '').trim();
    const country = String(address.country || '').trim();
    const fullAddress = String(address.full || address.address || address.value || '').trim();
    const locationParts = [line1, line2, city, state, postalCode, country].filter(Boolean);
    if (!locationParts.length && fullAddress) {
      locationParts.push(fullAddress);
    }
    const prefixParts = [label || recipientName, phone].filter(Boolean);
    return [prefixParts.join(' - '), locationParts.join(', ')].filter(Boolean).join(' - ').trim();
  }

  function getMerchCustomerActivityTimestamp(value) {
    const parsed = new Date(String(value || '').replace(' ', 'T'));
    return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
  }

  function normalizeMerchCustomerEmail(value) {
    return String(value || '').trim().toLowerCase();
  }

  function normalizeMerchCustomerPhone(value) {
    return String(value || '').trim().replace(/\D+/g, '');
  }

  function getMerchCustomerProfileByEmail(email) {
    const normalizedEmail = normalizeMerchCustomerEmail(email);
    if (!normalizedEmail) return null;
    return db
      .prepare(
        `SELECT id, user_id AS userId, full_name AS fullName, email, mobile, avatar_url AS avatarUrl,
                created_at AS createdAt, updated_at AS updatedAt
         FROM merch_customer_profiles
         WHERE LOWER(TRIM(email)) = ?
         LIMIT 1`
      )
      .get(normalizedEmail);
  }

  function normalizeMerchAddressType(rawType = '') {
    const val = String(rawType || '').trim().toLowerCase();
    if (!val) return '';
    if (val === 'home') return 'Home';
    if (val === 'work' || val === 'office' || val === 'work / office' || val === 'work/office') return 'Work / Office';
    if (val === 'other') return 'Other';
    return '';
  }

  function normalizeMerchAddressPayload(rawValue = {}, fallback = {}) {
    const parsed = parseMerchShippingAddress(rawValue) || {};
    const fullAddress = String(parsed.full || parsed.address || parsed.value || fallback.full || '').trim();
    const rawType = parsed.addressType || parsed.address_type || fallback.addressType || fallback.address_type || parsed.label || fallback.label || '';
    const addressType = normalizeMerchAddressType(rawType);
    const label = addressType || String(parsed.label || parsed.name || fallback.label || '').trim();
    return {
      label,
      addressType,
      recipientName: String(parsed.recipientName || parsed.recipient_name || fallback.recipientName || fallback.recipient_name || '').trim(),
      phone: String(parsed.phone || fallback.phone || '').trim(),
      alternatePhone: String(parsed.alternatePhone || parsed.alternate_phone || fallback.alternatePhone || fallback.alternate_phone || '').trim(),
      line1: String(parsed.line1 || parsed.addressLine1 || fallback.line1 || fullAddress || '').trim(),
      line2: String(parsed.line2 || parsed.addressLine2 || fallback.line2 || '').trim(),
      city: String(parsed.city || fallback.city || '').trim(),
      state: String(parsed.state || fallback.state || '').trim(),
      postalCode: String(parsed.postalCode || parsed.postal_code || fallback.postalCode || fallback.postal_code || '').trim(),
      country: String(parsed.country || fallback.country || 'India').trim() || 'India',
      full: fullAddress,
    };
  }

  function normalizeMerchAddressKey(address = {}) {
    const normalized = normalizeMerchAddressPayload(address);
    return [
      normalized.label,
      normalized.recipientName,
      normalized.phone,
      normalized.line1,
      normalized.line2,
      normalized.city,
      normalized.state,
      normalized.postalCode,
      normalized.country,
      normalized.full,
    ]
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean)
      .join('|');
  }

  function getMerchCustomerAddresses(customerId) {
    return db
      .prepare(
        `SELECT id, customer_id AS customerId, label, address_type AS addressType, recipient_name AS recipientName,
                phone, alternate_phone AS alternatePhone, line1, line2,
                city, state, postal_code AS postalCode, country, is_default AS isDefault,
                created_at AS createdAt, updated_at AS updatedAt
         FROM merch_customer_addresses
         WHERE customer_id = ?
         ORDER BY isDefault DESC, datetime(createdAt) DESC, id DESC`
      )
      .all(customerId);
  }

  function getMerchCustomerAddressKeySet(customerId) {
    const existingAddresses = getMerchCustomerAddresses(customerId);
    return new Set(existingAddresses.map((address) => normalizeMerchAddressKey(address)));
  }

  function saveMerchCustomerAddress(customerId, address, { isDefault = false, addressKeySet = null } = {}) {
    const normalized = normalizeMerchAddressPayload(address);
    if (!normalized.recipientName || !normalized.phone || !normalized.line1) {
      return false;
    }

    const key = normalizeMerchAddressKey(normalized);
    if (!key) return false;
    if (addressKeySet?.has(key)) return false;

    if (addressKeySet) {
      addressKeySet.add(key);
    }

    const existingCount = db
      .prepare('SELECT COUNT(*) AS count FROM merch_customer_addresses WHERE customer_id = ?')
      .get(customerId).count;
    const shouldSetDefault = Boolean(isDefault) || existingCount === 0;

    if (shouldSetDefault) {
      db.prepare('UPDATE merch_customer_addresses SET is_default = 0 WHERE customer_id = ?').run(customerId);
    }

    db
      .prepare(
        `INSERT INTO merch_customer_addresses
          (customer_id, label, address_type, recipient_name, phone, alternate_phone, line1, line2, city, state, postal_code, country, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
      )
      .run(
        customerId,
        normalized.label || null,
        normalized.addressType || null,
        normalized.recipientName,
        normalized.phone,
        normalized.alternatePhone || null,
        normalized.line1,
        normalized.line2 || null,
        normalized.city || null,
        normalized.state || null,
        normalized.postalCode || null,
        normalized.country,
        shouldSetDefault ? 1 : 0
      );

    return true;
  }

  function getMerchCustomerProfileByUserIdOrEmail(userId, email) {
    const byUser = getMerchCustomerProfileByUserId(userId);
    const byEmail = getMerchCustomerProfileByEmail(email);
    if (byUser && byEmail && Number(byUser.id) !== Number(byEmail.id)) {
      return { primary: byUser, duplicate: byEmail };
    }
    return { primary: byUser || byEmail || null, duplicate: null };
  }

  function mergeMerchCustomerProfiles(primaryProfileId, duplicateProfileId) {
    const primaryId = Number(primaryProfileId);
    const duplicateId = Number(duplicateProfileId);
    if (!Number.isInteger(primaryId) || !Number.isInteger(duplicateId) || primaryId <= 0 || duplicateId <= 0 || primaryId === duplicateId) {
      return false;
    }

    db.prepare('UPDATE merch_orders SET customer_id = ? WHERE customer_id = ?').run(primaryId, duplicateId);
    db.prepare('UPDATE merch_customer_addresses SET customer_id = ? WHERE customer_id = ?').run(primaryId, duplicateId);
    db.prepare('UPDATE merch_customer_cart_items SET customer_id = ? WHERE customer_id = ?').run(primaryId, duplicateId);
    db.prepare('UPDATE merch_customer_wishlist_items SET customer_id = ? WHERE customer_id = ?').run(primaryId, duplicateId);
    db.prepare('DELETE FROM merch_customer_profiles WHERE id = ?').run(duplicateId);
    return true;
  }

  function getMerchGuestOrdersByEmail(email) {
    const normalizedEmail = normalizeMerchCustomerEmail(email);
    if (!normalizedEmail) return [];

    return db.prepare(
      `SELECT id, order_number AS orderNumber, customer_name AS customerName, customer_email AS customerEmail,
              customer_phone AS customerPhone, guest_name AS guestName, guest_email AS guestEmail,
              guest_phone AS guestPhone, is_guest AS isGuest, shipping_address AS shippingAddress,
              billing_address AS billingAddress, created_at AS createdAt, updated_at AS updatedAt,
              customer_user_id AS customerUserId, customer_id AS customerId
       FROM merch_orders
       WHERE LOWER(TRIM(customer_email)) = ?
         AND (COALESCE(customer_user_id, 0) = 0 OR COALESCE(is_guest, 0) = 1)
       ORDER BY datetime(created_at) DESC, id DESC`
    ).all(normalizedEmail);
  }

  function syncMerchGuestOrdersForUser(user) {
    const bookingUser = user?.id ? getBookingUserById(user.id) : null;
    const normalizedUserId = Number(bookingUser?.id || user?.id || 0);
    const normalizedEmail = normalizeMerchCustomerEmail(bookingUser?.email || user?.email || '');
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0 || !normalizedEmail) {
      return null;
    }

    const guestOrders = getMerchGuestOrdersByEmail(normalizedEmail);
    const { primary, duplicate } = getMerchCustomerProfileByUserIdOrEmail(normalizedUserId, normalizedEmail);
    let profile = primary;

    const latestGuestOrder = guestOrders[0] || null;
    const baseName = String(bookingUser?.name || user?.name || '').trim();
    const latestName = String(latestGuestOrder?.guestName || latestGuestOrder?.customerName || '').trim();
    const latestPhone = String(latestGuestOrder?.guestPhone || latestGuestOrder?.customerPhone || '').trim();
    const latestAvatarUrl = String(bookingUser?.avatarUrl || user?.avatarUrl || '').trim();
    const latestEmail = normalizedEmail;

    const transaction = db.transaction(() => {
      if (duplicate && profile && Number(duplicate.id) !== Number(profile.id)) {
        mergeMerchCustomerProfiles(profile.id, duplicate.id);
        profile = getMerchCustomerProfileByUserId(normalizedUserId) || getMerchCustomerProfileByEmail(normalizedEmail) || profile;
      }

      if (!profile) {
        const seedName = baseName || latestName || 'House of Health Customer';
        const seedMobile = String(bookingUser?.mobile || user?.mobile || latestPhone || '').trim();
        const insertResult = db
          .prepare(
            `INSERT INTO merch_customer_profiles (user_id, full_name, email, mobile, avatar_url, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
          )
          .run(
            normalizedUserId,
            seedName,
            latestEmail,
            seedMobile || null,
            latestAvatarUrl || null
          );
        profile = db
          .prepare(
            `SELECT id, user_id AS userId, full_name AS fullName, email, mobile, avatar_url AS avatarUrl,
                    created_at AS createdAt, updated_at AS updatedAt
             FROM merch_customer_profiles
             WHERE id = ?`
          )
          .get(insertResult.lastInsertRowid);
      }

      const updates = [];
      const params = [];
      if (Number(profile.userId || 0) !== normalizedUserId) {
        updates.push('user_id = ?');
        params.push(normalizedUserId);
      }
      if (baseName && baseName !== String(profile.fullName || '').trim()) {
        updates.push('full_name = ?');
        params.push(baseName);
      } else if (!String(profile.fullName || '').trim() && latestName) {
        updates.push('full_name = ?');
        params.push(latestName);
      }
      if (latestEmail && latestEmail !== normalizeMerchCustomerEmail(profile.email)) {
        updates.push('email = ?');
        params.push(latestEmail);
      }
      const nextMobile = String(profile.mobile || '').trim() || String(bookingUser?.mobile || user?.mobile || latestPhone || '').trim();
      if (nextMobile && nextMobile !== String(profile.mobile || '').trim()) {
        updates.push('mobile = ?');
        params.push(nextMobile);
      }
      if (latestAvatarUrl && latestAvatarUrl !== String(profile.avatarUrl || '').trim()) {
        updates.push('avatar_url = ?');
        params.push(latestAvatarUrl);
      }
      if (updates.length) {
        updates.push("updated_at = datetime('now')");
        db.prepare(`UPDATE merch_customer_profiles SET ${updates.join(', ')} WHERE id = ?`).run(...params, Number(profile.id));
      }

      const profileId = Number(profile.id);
      const addressKeySet = getMerchCustomerAddressKeySet(profileId);
      let markedDefault = false;
      for (const order of guestOrders) {
        const shippingAddress = parseMerchShippingAddress(order.shippingAddress);
        const billingAddress = parseMerchShippingAddress(order.billingAddress);
        if (shippingAddress) {
          const saved = saveMerchCustomerAddress(profileId, shippingAddress, {
            isDefault: !markedDefault,
            addressKeySet,
          });
          if (saved && !markedDefault) {
            markedDefault = true;
          }
        }
        if (billingAddress) {
          saveMerchCustomerAddress(profileId, billingAddress, {
            isDefault: !markedDefault && !shippingAddress,
            addressKeySet,
          });
        }
      }

      if (guestOrders.length) {
        db.prepare(
          `UPDATE merch_orders
           SET customer_user_id = ?, customer_id = ?, is_guest = 0, updated_at = datetime('now')
           WHERE LOWER(TRIM(customer_email)) = ?
             AND (COALESCE(customer_user_id, 0) = 0 OR COALESCE(is_guest, 0) = 1)`
        ).run(normalizedUserId, profileId, normalizedEmail);
      }
    });

    transaction();
    return profile ? getMerchCustomerProfileByUserId(normalizedUserId) || getMerchCustomerProfileByEmail(normalizedEmail) || profile : null;
  }

  app.locals.merchGuestOrderSync = syncMerchGuestOrdersForUser;
  app.locals.merchCustomerProfileSync = ensureMerchCustomerProfileForUser;

  function addMerchCustomerAddress(customer, address, source = 'saved') {
    const text = formatMerchAddressLine(address);
    if (!text) return;

    if (!customer._addressKeys) customer._addressKeys = new Set();
    const key = text.toLowerCase();
    if (customer._addressKeys.has(key)) return;

    customer._addressKeys.add(key);
    customer.addresses.push({
      label: String(address.label || address.name || '').trim(),
      text,
      source,
      isDefault: Number(address.isDefault || address.is_default || 0) === 1,
    });
  }

  function createMerchCustomerRecord(seed = {}) {
    return {
      id: seed.id,
      profileId: seed.profileId || null,
      userId: seed.userId || null,
      name: String(seed.name || '').trim(),
      email: String(seed.email || '').trim().toLowerCase(),
      phone: String(seed.phone || '').trim(),
      avatarUrl: String(seed.avatarUrl || '').trim(),
      registrationDate: seed.registrationDate || null,
      merchandiseOrders: 0,
      lifetimeMerchSpend: 0,
      couponDiscountTotal: 0,
      couponRedemptions: [],
      lastOrder: null,
      lastOrderAt: 0,
      addresses: [],
      addressCount: 0,
    };
  }

  function finalizeMerchCustomerRecord(customer) {
    delete customer._addressKeys;
    customer.addressCount = Array.isArray(customer.addresses) ? customer.addresses.length : 0;
    customer.addressSummary = customer.addressCount
      ? customer.addresses.slice(0, 2).map((address) => address.text).join(' | ') + (customer.addressCount > 2 ? ` +${customer.addressCount - 2} more` : '')
      : 'No saved addresses';
    customer.lastOrderLabel = customer.lastOrder?.orderNumber
      ? `${customer.lastOrder.orderNumber}${customer.lastOrder.createdAt ? ` - ${customer.lastOrder.createdAt}` : ''}`
      : 'No orders yet';
    customer.registrationDate = customer.registrationDate || customer.lastOrder?.createdAt || null;
    customer.merchandiseOrders = Number(customer.merchandiseOrders || 0);
    customer.lifetimeMerchSpend = Number(customer.lifetimeMerchSpend || 0);
    customer.couponDiscountTotal = Number(customer.couponDiscountTotal || 0);
    customer.hasRealEmail = hasRealEmail(customer.email);
    customer.displayEmail = customer.hasRealEmail ? customer.email : 'Email not provided';
    if (!customer.hasRealEmail) {
      customer.rawEmail = customer.email;
      customer.email = null;
    }
    return customer;
  }

  function requireMerchAuth(req, res, next) {
    const user = getMerchAuthUser(req);
    if (!user) {
      return res.status(401).json({ message: 'unauthorized' });
    }

    req.user = user;
    return next();
  }

  // ─── Helper: Generate order number ───
  function generateOrderNumber() {
    const now = new Date();
    const date = now.toISOString().slice(0, 10).replace(/-/g, '');
    const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
    return `HM-${date}-${rand}`;
  }

  // ─── Auth middleware (optional - for admin) ───
  function getMerchOrderEmailData(orderId) {
    const id = Number(orderId);
    if (!Number.isInteger(id) || id <= 0) return null;
    const order = db.prepare(`
      SELECT id, order_number AS orderNumber, customer_name AS customerName, customer_email AS customerEmail,
             customer_phone AS customerPhone, guest_name AS guestName, guest_email AS guestEmail, guest_phone AS guestPhone,
             subtotal, gst_amount AS gstAmount, shipping_charge AS shippingCharge,
             discount_amount AS discountAmount, total_amount AS totalAmount, payment_method AS paymentMethod,
             payment_status AS paymentStatus, status, cancelled_by AS cancelledBy, cancelled_at AS cancelledAt,
             cancellation_reason AS cancellationReason, shipping_address AS shippingAddress, created_at AS createdAt
      FROM merch_orders
      WHERE id = ?
      LIMIT 1
    `).get(id);
    if (!order) return null;
    if (!order.customerEmail && order.guestEmail) {
      order.customerEmail = order.guestEmail;
    }
    if (!order.customerName && order.guestName) {
      order.customerName = order.guestName;
    }
    if (!order.customerPhone && order.guestPhone) {
      order.customerPhone = order.guestPhone;
    }
    const items = db.prepare(`
      SELECT oi.id, oi.product_name AS productName, oi.variant_label AS variantLabel, oi.sku,
             oi.unit_price AS unitPrice, oi.quantity, oi.line_total AS lineTotal,
             p.image_url AS imageUrl
      FROM merch_order_items oi
      LEFT JOIN merch_variants v ON v.id = oi.variant_id
      LEFT JOIN merch_products p ON p.id = v.product_id
      WHERE oi.order_id = ?
      ORDER BY oi.id ASC
    `).all(id);
    return { order, items };
  }

  function buildMerchEmailLinks(req, orderId) {
    const origin = getMerchEmailOrigin(req);
    return {
      home: `${origin}/`,
      shop: `${origin}/merch/wellness-products/`,
      track: `${origin}/merch/wellness-products/#track-order/${encodeURIComponent(String(orderId || ''))}`,
      logo: getMerchEmailAssetUrl(req, '/cdn/shop/files/H2_Logo9664.png?v=1767874858&width=240'),
      hero: getMerchEmailAssetUrl(req, '/booking/assets/invoice-page.png'),
      leaf: getMerchEmailAssetUrl(req, '/booking/assets/leaf.png'),
      placeholder: getMerchEmailAssetUrl(req, '/cdn/shop/files/H2_Logo9664.png?v=1767874858&width=400'),
      email: 'mailto:hello@h2houseofhealth.com',
      phone: 'tel:+919876543210',
      instagram: process.env.H2_INSTAGRAM_URL || origin,
      facebook: process.env.H2_FACEBOOK_URL || origin,
      youtube: process.env.H2_YOUTUBE_URL || origin,
    };
  }

  function formatMerchEmailPaymentStatus(status) {
    const norm = String(status || '').trim().toLowerCase();
    if (!norm || norm === 'paid') return 'successful';
    if (norm === 'cod_pending') return 'COD Pending';
    if (norm === 'refunded') return 'Refunded';
    if (norm === 'failed') return 'Failed';
    if (norm === 'pending') return 'Pending';
    return norm.replace(/_/g, ' ');
  }

  function buildMerchOrderConfirmationText({ order, items, expectedDelivery, links }) {
    return [
      `Hi ${order.customerName || 'there'},`,
      '',
      'Thank you. Your H2 House of Health merchandise order is confirmed.',
      '',
      `Order ID: ${order.orderNumber || `Order #${order.id}`}`,
      `Order Date: ${formatMerchEmailDateTime(order.createdAt) || order.createdAt || ''}`,
      `Payment Status: ${formatMerchEmailPaymentStatus(order.paymentStatus).toUpperCase()}`,
      `Payment Method: ${String(order.paymentMethod || 'online').toUpperCase()}`,
      `Customer Email: ${order.customerEmail || ''}`,
      '',
      'Order Summary:',
      ...items.map((item) => `- ${item.productName}${item.variantLabel ? ` (${item.variantLabel})` : ''} x ${item.quantity}: Rs. ${(Number(item.lineTotal || 0) / 100).toFixed(2)}`),
      '',
      `Subtotal: Rs. ${(Number(order.subtotal || 0) / 100).toFixed(2)}`,
      `Shipping: Rs. ${(Number(order.shippingCharge || 0) / 100).toFixed(2)}`,
      `GST (inclusive): Rs. ${(Number(order.gstAmount || 0) / 100).toFixed(2)}`,
      `Total Paid: Rs. ${(Number(order.totalAmount || 0) / 100).toFixed(2)}`,
      '',
      `Expected Delivery: ${expectedDelivery}`,
      `Track My Order: ${links.track}`,
      `Continue Shopping: ${links.shop}`,
      '',
      'Need help with your order? Contact hello@h2houseofhealth.com or +91 98765 43210.',
    ].join('\n');
  }

  function buildMerchOrderConfirmationHtml({ order, items, req }) {
    const links = buildMerchEmailLinks(req, order.id);
    const expectedStart = addMerchEmailDays(order.createdAt, 5);
    const expectedEnd = addMerchEmailDays(order.createdAt, 9);
    const expectedDelivery = `${formatMerchEmailDate(expectedStart)} - ${formatMerchEmailDate(expectedEnd)}`;
    const shippingAddress = formatMerchAddressLine(parseMerchShippingAddress(order.shippingAddress) || {}) || 'H2 House of Health, Hyderabad';
    const firstItem = items[0] || {};
    const productImage = getMerchEmailAssetUrl(req, firstItem.imageUrl || links.placeholder);
    const primaryItemName = firstItem.productName || 'H2 House Merch';
    const primaryVariant = firstItem.variantLabel || firstItem.sku || 'Standard';
    const totalQuantity = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0) || 1;
    const itemRows = items.map((item) => `
      <tr>
        <td class="item-name" style="padding:9px 22px;color:#14233b;font-size:14px;line-height:20px;word-break:break-word;">${escapeHtml(item.productName || 'H2 House Merch')}</td>
        <td class="item-qty" align="center" style="padding:9px 8px;color:#14233b;font-size:14px;line-height:20px;white-space:nowrap;">${escapeHtml(String(item.quantity || 1))}</td>
        <td class="item-price" align="right" style="padding:9px 22px;color:#14233b;font-size:14px;line-height:20px;white-space:nowrap;">${formatMerchEmailCurrency(item.lineTotal || 0)}</td>
      </tr>
    `).join('');
    const text = buildMerchOrderConfirmationText({ order, items, expectedDelivery, links });
    const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Your H2 order is confirmed</title>
    <style>
      body, table, td, p, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
      table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
      img { -ms-interpolation-mode: bicubic; }
      .product-name { overflow-wrap: break-word; word-break: break-word; }
      .price-table-value, .total-value, .product-price, .item-price, .item-qty { white-space: nowrap; }
      @media only screen and (max-width: 620px) {
        .email-shell { width: 100% !important; max-width: 600px !important; }
        .mobile-pad { padding-left: 20px !important; padding-right: 20px !important; }
        .mobile-top-pad { padding-top: 22px !important; }
        .mobile-stack { display: block !important; width: 100% !important; }
        .mobile-center { text-align: center !important; }
        .mobile-left { text-align: left !important; }
        .mobile-button { display: block !important; width: 100% !important; min-height: 44px !important; box-sizing: border-box !important; }
        .mobile-button-wrap { display: block !important; width: 100% !important; padding-left: 0 !important; padding-right: 0 !important; padding-bottom: 12px !important; }
        .mobile-logo { width: 142px !important; max-width: 142px !important; margin: 0 auto !important; }
        .mobile-help { padding-top: 16px !important; text-align: center !important; }
        .hero-pad { padding-top: 18px !important; padding-bottom: 24px !important; }
        .hero-copy { padding-left: 0 !important; }
        .hero-title { font-size: 42px !important; line-height: 48px !important; }
        .hero-subtitle { font-size: 24px !important; line-height: 30px !important; }
        .hero-image { width: 170px !important; margin: 18px auto 0 !important; }
        .stat-cell { display: block !important; width: 100% !important; padding: 20px 12px !important; border-right: 0 !important; border-bottom: 1px solid rgba(255,255,255,0.45) !important; }
        .stat-cell-last { border-bottom: 0 !important; }
        .product-image-cell { padding: 18px 0 8px !important; text-align: center !important; }
        .product-image { width: 100% !important; max-width: 224px !important; height: auto !important; margin: 0 auto !important; }
        .product-copy { padding: 10px 0 6px !important; }
        .product-price { padding: 6px 0 18px !important; text-align: right !important; }
        .product-name { font-size: 20px !important; line-height: 26px !important; }
        .price-table-label { font-size: 16px !important; line-height: 23px !important; }
        .price-table-value { font-size: 16px !important; line-height: 23px !important; }
        .total-label { font-size: 22px !important; line-height: 28px !important; }
        .total-value { font-size: 26px !important; line-height: 32px !important; }
        .delivery-icon { display: block !important; width: 100% !important; padding: 18px 0 4px !important; text-align: center !important; }
        .delivery-copy { display: block !important; width: 100% !important; padding: 8px 18px 18px !important; text-align: center !important; box-sizing: border-box !important; }
        .footer-logo-cell { border-right: 0 !important; border-bottom: 1px solid #d6a28c !important; padding: 0 0 18px !important; }
        .footer-copy-cell { padding: 18px 0 0 !important; }
        .footer-contact-cell { padding-top: 4px !important; }
        .footer-contact { display: block !important; width: 100% !important; padding: 4px 0 !important; }
        .footer-separator { display: none !important; }
      }
      @media only screen and (max-width: 390px) {
        .mobile-pad { padding-left: 16px !important; padding-right: 16px !important; }
        .hero-title { font-size: 38px !important; line-height: 44px !important; }
        .hero-subtitle { font-size: 22px !important; line-height: 28px !important; }
        .hero-image { width: 170px !important; }
        .mobile-button { font-size: 18px !important; line-height: 24px !important; padding-left: 12px !important; padding-right: 12px !important; }
        .total-value { font-size: 24px !important; line-height: 30px !important; }
      }
      @media only screen and (max-width: 360px) {
        .mobile-pad { padding-left: 14px !important; padding-right: 14px !important; }
        .hero-title { font-size: 34px !important; line-height: 40px !important; }
        .hero-subtitle { font-size: 20px !important; line-height: 26px !important; }
        .hero-image { width: 154px !important; }
        .stat-cell { padding: 18px 10px !important; }
        .product-image { max-width: 196px !important; }
        .price-table-label, .price-table-value { padding-left: 10px !important; padding-right: 10px !important; }
        .total-label { font-size: 20px !important; line-height: 26px !important; padding-left: 10px !important; padding-right: 8px !important; }
        .total-value { font-size: 22px !important; line-height: 28px !important; padding-left: 8px !important; padding-right: 10px !important; }
        .footer-copy-cell p { font-size: 13px !important; line-height: 20px !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background:#f6f1ec;color:#14233b;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#f6f1ec;">
      <tr>
        <td align="center" style="padding:0;">
          <table role="presentation" class="email-shell" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;border-collapse:collapse;background:#fffaf7;">
            <tr>
              <td class="mobile-pad mobile-top-pad" style="padding:38px 32px 18px;background:#fffaf7;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                  <tr>
                    <td class="mobile-stack mobile-center" valign="top" style="width:50%;">
                      <a href="${escapeHtml(links.home)}" style="text-decoration:none;">
                        <img class="mobile-logo" src="${escapeHtml(links.logo)}" width="154" alt="H2 House of Health logo" style="display:block;border:0;width:154px;max-width:154px;height:auto;">
                      </a>
                    </td>
                    <td class="mobile-stack mobile-center mobile-help" valign="top" align="right" style="width:50%;font-size:13px;line-height:20px;color:#14233b;">
                      <p style="margin:6px 0 5px;font-size:15px;line-height:20px;font-weight:500;color:#14233b;">Need help?</p>
                      <a href="${escapeHtml(links.email)}" style="color:#14233b;text-decoration:none;font-size:13px;line-height:18px;">hello@h2houseofhealth.com</a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td class="mobile-pad hero-pad" style="padding:26px 32px 34px;background:#fffaf7;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                  <tr>
                    <td class="mobile-stack mobile-center hero-copy" valign="middle" style="width:68%;text-align:center;padding-left:80px;">
                      <h1 class="hero-title" style="margin:0;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:50px;line-height:58px;font-weight:700;letter-spacing:0;">Thank You!</h1>
                      <h2 class="hero-subtitle" style="margin:2px 0 0;color:#14233b;font-family:Georgia,'Times New Roman',serif;font-size:27px;line-height:34px;font-weight:700;letter-spacing:0;">Your order is confirmed.</h2>
                    </td>
                    
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td class="mobile-pad" style="padding:0 24px 34px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;background:#b63b20;border-radius:8px;box-shadow:0 8px 18px rgba(88,36,19,0.12);">
                  <tr>
                    <td class="stat-cell" align="center" style="width:33.33%;padding:28px 14px;border-right:1px solid rgba(255,255,255,0.48);color:#ffffff;">
                      <div style="font-size:32px;line-height:32px;color:#ffffff;">&#9633;</div>
                      <p style="margin:18px 0 9px;font-size:18px;line-height:23px;font-weight:500;color:#ffffff;">Order ID</p>
                      <p style="margin:0;font-size:17px;line-height:24px;color:#ffffff;">${escapeHtml(order.orderNumber || `Order #${order.id}`)}</p>
                    </td>
                    <td class="stat-cell" align="center" style="width:33.33%;padding:28px 14px;border-right:1px solid rgba(255,255,255,0.48);color:#ffffff;">
                      <div style="font-size:32px;line-height:32px;color:#ffffff;">&#128197;</div>
                      <p style="margin:18px 0 9px;font-size:18px;line-height:23px;font-weight:500;color:#ffffff;">Order Date</p>
                      <p style="margin:0;font-size:17px;line-height:24px;color:#ffffff;">${escapeHtml(formatMerchEmailDateTime(order.createdAt) || order.createdAt || '')}</p>
                    </td>
                    <td class="stat-cell stat-cell-last" align="center" style="width:33.33%;padding:28px 14px;color:#ffffff;">
                      <div style="font-size:32px;line-height:32px;color:#ffffff;">&#10003;</div>
                      <p style="margin:18px 0 9px;font-size:18px;line-height:23px;font-weight:500;color:#ffffff;">Payment</p>
                      <p style="margin:0;font-size:17px;line-height:24px;color:#ffffff;">${escapeHtml(formatMerchEmailPaymentStatus(order.paymentStatus))}</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td class="mobile-pad" style="padding:0 30px 24px;">
                <h2 style="margin:0 0 14px;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:34px;font-weight:700;">Order Summary</h2>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-top:1px solid #dcae9b;">
                  <tr>
                    <td class="mobile-stack product-image-cell" valign="top" style="width:172px;padding:18px 26px 18px 0;">
                      <img class="product-image" src="${escapeHtml(productImage)}" width="150" alt="${escapeHtml(primaryItemName)} product image" style="display:block;border:0;width:150px;max-width:150px;height:auto;border-radius:8px;background:#f5eee8;">
                    </td>
                    <td class="mobile-stack product-copy mobile-left" valign="top" style="padding:28px 0 18px;">
                      <h3 class="product-name" style="margin:0 0 18px;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:22px;line-height:28px;font-weight:700;overflow-wrap:break-word;word-break:break-word;">${escapeHtml(primaryItemName)}</h3>
                      <p style="margin:0 0 12px;color:#14233b;font-size:18px;line-height:25px;">Variant: ${escapeHtml(primaryVariant)}</p>
                      <p style="margin:0 0 12px;color:#14233b;font-size:18px;line-height:25px;">Quantity: ${escapeHtml(String(totalQuantity))}</p>
                      <p style="margin:0;color:#52606f;font-size:14px;line-height:20px;">Payment Method: ${escapeHtml(String(order.paymentMethod || 'online').toUpperCase())}</p>
                    </td>
                    <td class="mobile-stack product-price" valign="bottom" align="right" style="width:132px;padding:18px 0 22px;font-family:Georgia,'Times New Roman',serif;color:#14233b;font-size:24px;line-height:30px;font-weight:700;white-space:nowrap;">${formatMerchEmailCurrency(firstItem.lineTotal || order.totalAmount || 0)}</td>
                  </tr>
                </table>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;border:1px solid #e7cabb;border-radius:8px;background:#fffaf7;table-layout:fixed;">
                  <colgroup>
                    <col width="60%">
                    <col width="10%">
                    <col width="30%">
                  </colgroup>
                  ${itemRows}
                  <tr><td colspan="3" style="padding:0 0 8px;border-top:1px solid #f0ded4;"></td></tr>
                  <tr>
                    <td class="price-table-label" colspan="2" style="padding:8px 22px;color:#14233b;font-size:17px;line-height:24px;">Subtotal</td>
                    <td class="price-table-value" align="right" style="padding:8px 22px;color:#14233b;font-size:17px;line-height:24px;white-space:nowrap;">${formatMerchEmailCurrency(order.subtotal || 0)}</td>
                  </tr>
                  <tr>
                    <td class="price-table-label" colspan="2" style="padding:8px 22px;color:#14233b;font-size:17px;line-height:24px;">Shipping</td>
                    <td class="price-table-value" align="right" style="padding:8px 22px;color:#14233b;font-size:17px;line-height:24px;white-space:nowrap;">${formatMerchEmailCurrency(order.shippingCharge || 0)}</td>
                  </tr>
                  <tr>
                    <td class="price-table-label" colspan="2" style="padding:8px 22px 16px;color:#14233b;font-size:17px;line-height:24px;">GST (Inclusive)</td>
                    <td class="price-table-value" align="right" style="padding:8px 22px 16px;color:#14233b;font-size:17px;line-height:24px;white-space:nowrap;">${formatMerchEmailCurrency(order.gstAmount || 0)}</td>
                  </tr>
                  <tr>
                    <td class="total-label" colspan="2" style="padding:16px 22px;background:#f5e8e1;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:30px;font-weight:700;border-radius:6px 0 0 6px;">Total Paid</td>
                    <td class="total-value" align="right" style="padding:16px 22px;background:#f5e8e1;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:27px;line-height:32px;font-weight:700;white-space:nowrap;border-radius:0 6px 6px 0;">${formatMerchEmailCurrency(order.totalAmount || 0)}</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td class="mobile-pad" style="padding:0 30px 18px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;border:1px solid #e7cabb;border-radius:8px;background:#fffaf7;">
                  <tr>
                    <td class="delivery-icon" width="122" align="center" style="padding:23px 14px;color:#ad3c22;font-size:42px;line-height:42px;">&#128666;</td>
                    <td class="delivery-copy" style="padding:22px 22px 22px 0;">
                      <p style="margin:0 0 7px;color:#14233b;font-family:Georgia,'Times New Roman',serif;font-size:19px;line-height:25px;">Expected Delivery</p>
                      <p style="margin:0 0 8px;color:#14233b;font-weight:700;font-size:20px;line-height:27px;">${escapeHtml(expectedDelivery)}</p>
                      ${order.trackingNumber ? `
                      <p style="margin:0 0 6px;color:#16a34a;font-weight:700;font-size:16px;line-height:22px;">Courier Tracking AWB: ${escapeHtml(order.trackingNumber)}${order.carrier ? ` (${escapeHtml(order.carrier)})` : ''}</p>
                      ` : `
                      <p style="margin:0;color:#14233b;font-size:16px;line-height:23px;">We'll notify you once your order is shipped.</p>
                      `}
                      <p style="margin:10px 0 0;color:#657384;font-size:13px;line-height:19px;">Ship to: ${escapeHtml(shippingAddress)}</p>
                      <p style="margin:4px 0 0;color:#657384;font-size:13px;line-height:19px;">Email: ${escapeHtml(order.customerEmail || '')}</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td class="mobile-pad" style="padding:0 30px 30px;">
                <a class="mobile-button" href="${escapeHtml(links.track)}" style="display:block;text-align:center;padding:17px 18px;border-radius:6px;background:#b63b20;color:#ffffff;text-decoration:none;font-family:Georgia,'Times New Roman',serif;font-size:22px;line-height:28px;font-weight:700;">Track My Order&nbsp;&nbsp;&#8594;</a>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-top:16px;">
                  <tr>
                    <td class="mobile-stack mobile-button-wrap" style="width:50%;padding-right:5px;">
                      <a class="mobile-button" href="${escapeHtml(links.home)}" style="display:block;text-align:center;padding:15px 12px;border:1px solid #b63b20;border-radius:6px;color:#ad3c22;text-decoration:none;font-family:Georgia,'Times New Roman',serif;font-size:19px;line-height:25px;font-weight:700;background:#fffaf7;">&#8962; &nbsp; Back to Home</a>
                    </td>
                    <td class="mobile-stack mobile-button-wrap" style="width:50%;padding-left:5px;">
                      <a class="mobile-button" href="${escapeHtml(links.shop)}" style="display:block;text-align:center;padding:15px 12px;border:1px solid #b63b20;border-radius:6px;color:#ad3c22;text-decoration:none;font-family:Georgia,'Times New Roman',serif;font-size:19px;line-height:25px;font-weight:700;background:#fffaf7;">&#128717; &nbsp; Continue Shopping</a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td class="mobile-pad" align="center" style="padding:28px 24px 26px;background:#f4eee9;border-top:1px solid #ead8cd;text-align:center;">
                <!-- Centered Logo -->
                <div align="center" style="text-align:center;margin:0 auto 14px;">
                  <a href="${escapeHtml(links.home)}" style="display:inline-block;text-decoration:none;margin:0 auto;text-align:center;">
                    <img src="${escapeHtml(links.logo)}" width="140" alt="H2 House of Health logo" style="display:block;border:0;width:140px;max-width:140px;height:auto;margin:0 auto;text-align:center;">
                  </a>
                </div>

                <!-- Brand Slogan -->
                <p style="margin:0 0 12px;color:#14233b;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:22px;font-weight:700;letter-spacing:1px;text-align:center;">PREVENTIVE TODAY, HEALTHIER TOMORROW.</p>

                <!-- Social Links -->
                <div align="center" style="text-align:center;margin:0 auto 16px;">
                  <a href="${escapeHtml(links.instagram)}" style="display:inline-block;width:28px;height:28px;margin:0 10px;color:#ad3c22;text-decoration:none;font-weight:700;font-size:22px;line-height:28px;text-align:center;" title="Instagram">&#9678;</a>
                  <a href="${escapeHtml(links.facebook)}" style="display:inline-block;width:28px;height:28px;margin:0 10px;color:#ad3c22;text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-weight:700;font-size:22px;line-height:28px;text-align:center;" title="Facebook">f</a>
                  <a href="${escapeHtml(links.youtube)}" style="display:inline-block;width:32px;height:28px;margin:0 10px;color:#ad3c22;text-decoration:none;font-weight:700;font-size:22px;line-height:28px;text-align:center;" title="YouTube">&#9658;</a>
                </div>

                <!-- Divider -->
                <div style="border-top:1px solid #d2a08d;margin:16px auto;width:100%;max-width:520px;"></div>

                <!-- Contact Info Centered -->
                <div align="center" style="text-align:center;color:#14233b;font-size:14px;line-height:1.7;margin:0 auto;max-width:520px;">
                  <p style="margin:0 0 6px;text-align:center;">
                    ✉️ <a href="${escapeHtml(links.email)}" style="color:#14233b;text-decoration:none;font-weight:600;">hello@h2houseofhealth.com</a>
                    &nbsp;&bull;&nbsp;
                    📞 <a href="${escapeHtml(links.phone)}" style="color:#14233b;text-decoration:none;font-weight:600;">+91 91000 56979</a>
                  </p>
                  <p style="margin:0;text-align:center;">📍 47A, Journalist Colony, Road No:70, Jubilee Hills, Hyderabad - 500033</p>
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
    return { html, text };
  }

  function buildMerchOrderCancellationText({ order, items, cancelledBy, reason, links }) {
    const isPaidOnline = ['paid', 'refunded'].includes(String(order.paymentStatus || '').toLowerCase()) && String(order.paymentMethod || '').toLowerCase() !== 'cod';
    const refundNote = isPaidOnline
      ? `A refund of ${formatMerchEmailCurrency(order.totalAmount || 0)} has been initiated to your original payment method and will be credited within 5-7 business days.`
      : (String(order.paymentMethod || '').toLowerCase() === 'cod' ? 'As this was a Cash on Delivery order, no payment was collected.' : 'No charges were incurred for this order.');

    return [
      `Hi ${order.customerName || 'there'},`,
      '',
      `Your H2 House of Health merchandise order ${order.orderNumber || `Order #${order.id}`} has been cancelled.`,
      '',
      refundNote,
      '',
      `Order ID: ${order.orderNumber || `Order #${order.id}`}`,
      `Order Date: ${formatMerchEmailDateTime(order.createdAt) || order.createdAt || ''}`,
      `Cancellation Date: ${formatMerchEmailDateTime(new Date())}`,
      `Cancelled By: ${cancelledBy === 'admin' ? 'Merchant / Store Admin' : 'Customer'}`,
      reason ? `Reason: ${reason}` : '',
      `Total Amount: ${formatMerchEmailCurrency(order.totalAmount || 0)}`,
      `Payment Status: ${formatMerchEmailPaymentStatus(order.paymentStatus).toUpperCase()}`,
      `Payment Method: ${String(order.paymentMethod || 'online').toUpperCase()}`,
      '',
      'Items in this order:',
      ...items.map((it) => `- ${it.productName || 'Product'}${it.variantLabel ? ` (${it.variantLabel})` : ''} x ${it.quantity || 1} - ${formatMerchEmailCurrency(it.lineTotal || 0)}`),
      '',
      'Need help with your order? Contact hello@h2houseofhealth.com or call +91 91000 56979.',
      `Shop online: ${links.shop}`,
      `Visit us: ${links.home}`,
    ].filter(Boolean).join('\n');
  }

  function buildMerchOrderCancellationHtml({ order, items, cancelledBy, reason, req }) {
    const links = buildMerchEmailLinks(req, order.id);
    const isPaidOnline = ['paid', 'refunded'].includes(String(order.paymentStatus || '').toLowerCase()) && String(order.paymentMethod || '').toLowerCase() !== 'cod';
    const refundNote = isPaidOnline
      ? `A refund of <strong>${formatMerchEmailCurrency(order.totalAmount || 0)}</strong> has been initiated to your original payment method. Please allow 5&ndash;7 business days for the credit to appear in your account statement.`
      : (String(order.paymentMethod || '').toLowerCase() === 'cod' ? 'As this was a Cash on Delivery order, no payment was collected.' : 'No charges were incurred for this cancelled order.');

    const itemRows = items.map((item) => `
      <tr>
        <td class="item-name" style="padding:9px 22px;color:#14233b;font-size:14px;line-height:20px;word-break:break-word;">
          ${escapeHtml(item.productName || 'H2 House Merch')}${item.variantLabel ? `<br><span style="font-size:12px;color:#657384;">${escapeHtml(item.variantLabel)}</span>` : ''}
        </td>
        <td class="item-qty" align="center" style="padding:9px 8px;color:#14233b;font-size:14px;line-height:20px;white-space:nowrap;">${escapeHtml(String(item.quantity || 1))}</td>
        <td class="item-price" align="right" style="padding:9px 22px;color:#14233b;font-size:14px;line-height:20px;white-space:nowrap;">${formatMerchEmailCurrency(item.lineTotal || 0)}</td>
      </tr>
    `).join('');

    const text = buildMerchOrderCancellationText({ order, items, cancelledBy, reason, links });

    const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Your H2 order has been cancelled</title>
    <style>
      body, table, td, p, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
      table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
      img { -ms-interpolation-mode: bicubic; }
      @media only screen and (max-width: 620px) {
        .email-shell { width: 100% !important; max-width: 600px !important; }
        .mobile-pad { padding-left: 20px !important; padding-right: 20px !important; }
        .mobile-top-pad { padding-top: 22px !important; }
        .mobile-stack { display: block !important; width: 100% !important; }
        .mobile-center { text-align: center !important; }
        .mobile-button { display: block !important; width: 100% !important; min-height: 44px !important; box-sizing: border-box !important; }
        .mobile-logo { width: 142px !important; max-width: 142px !important; margin: 0 auto !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background:#f6f1ec;color:#14233b;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#f6f1ec;">
      <tr>
        <td align="center" style="padding:0;">
          <table role="presentation" class="email-shell" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;border-collapse:collapse;background:#fffaf7;">
            <!-- Header -->
            <tr>
              <td class="mobile-pad mobile-top-pad" style="padding:32px 32px 18px;background:#fffaf7;text-align:center;">
                <a href="${escapeHtml(links.home)}" style="text-decoration:none;display:inline-block;">
                  <img class="mobile-logo" src="${escapeHtml(links.logo)}" width="154" alt="H2 House of Health logo" style="display:block;border:0;width:154px;max-width:154px;height:auto;margin:0 auto;">
                </a>
              </td>
            </tr>

            <!-- Hero Banner -->
            <tr>
              <td class="mobile-pad" style="padding:10px 32px 24px;text-align:center;">
                <div style="display:inline-block;padding:5px 14px;border-radius:20px;background:#fbeae5;color:#b63b20;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;margin-bottom:12px;">ORDER CANCELLED</div>
                <h1 style="margin:0 0 10px;font-family:Georgia,'Times New Roman',serif;font-size:32px;line-height:38px;color:#14233b;">Order Cancellation Notice</h1>
                <p style="margin:0;color:#657384;font-size:16px;line-height:24px;">Order #${escapeHtml(order.orderNumber || order.id)}</p>
              </td>
            </tr>

            <!-- Greeting & Message -->
            <tr>
              <td class="mobile-pad" style="padding:0 32px 20px;">
                <p style="margin:0 0 12px;font-size:16px;line-height:24px;color:#14233b;">Hi <strong>${escapeHtml(order.customerName || 'there')}</strong>,</p>
                <p style="margin:0 0 16px;font-size:15px;line-height:24px;color:#435166;">
                  This email confirms that your order <strong>${escapeHtml(order.orderNumber || order.id)}</strong> has been cancelled${cancelledBy === 'admin' ? ' by our team' : ''}.
                </p>
                ${reason ? `
                <div style="background:#fef7f5;border-left:4px solid #b63b20;padding:12px 16px;margin:0 0 16px;border-radius:0 6px 6px 0;">
                  <p style="margin:0;font-size:14px;line-height:20px;color:#8f392b;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>
                </div>
                ` : ''}
              </td>
            </tr>

            <!-- Refund Notice Box -->
            <tr>
              <td class="mobile-pad" style="padding:0 32px 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;background:#f5e8e1;border:1px solid #e7cabb;border-radius:8px;">
                  <tr>
                    <td style="padding:18px 20px;">
                      <p style="margin:0 0 6px;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:18px;line-height:24px;font-weight:700;">Refund Details</p>
                      <p style="margin:0;color:#14233b;font-size:14px;line-height:22px;">${refundNote}</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Order Summary Table -->
            <tr>
              <td class="mobile-pad" style="padding:0 32px 20px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #ebd9cf;border-radius:8px;overflow:hidden;background:#fffaf7;">
                  <tr style="background:#f8ede7;">
                    <th align="left" style="padding:10px 22px;color:#8f392b;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">Item</th>
                    <th align="center" style="padding:10px 8px;color:#8f392b;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">Qty</th>
                    <th align="right" style="padding:10px 22px;color:#8f392b;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">Price</th>
                  </tr>
                  ${itemRows}
                  <tr style="border-top:1px solid #ebd9cf;">
                    <td colspan="2" style="padding:10px 22px;color:#657384;font-size:14px;">Subtotal</td>
                    <td align="right" style="padding:10px 22px;color:#14233b;font-size:14px;font-weight:600;">${formatMerchEmailCurrency(order.subtotal || 0)}</td>
                  </tr>
                  ${Number(order.discountAmount || 0) > 0 ? `
                  <tr>
                    <td colspan="2" style="padding:6px 22px;color:#16a34a;font-size:14px;">Discount</td>
                    <td align="right" style="padding:6px 22px;color:#16a34a;font-size:14px;font-weight:600;">-${formatMerchEmailCurrency(order.discountAmount || 0)}</td>
                  </tr>
                  ` : ''}
                  <tr>
                    <td colspan="2" style="padding:6px 22px;color:#657384;font-size:14px;">Shipping</td>
                    <td align="right" style="padding:6px 22px;color:#14233b;font-size:14px;font-weight:600;">${formatMerchEmailCurrency(order.shippingCharge || 0)}</td>
                  </tr>
                  <tr style="border-top:1px solid #ebd9cf;background:#f5e8e1;">
                    <td colspan="2" style="padding:12px 22px;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:18px;font-weight:700;">Total Order Value</td>
                    <td align="right" style="padding:12px 22px;color:#ad3c22;font-family:Georgia,'Times New Roman',serif;font-size:20px;font-weight:700;">${formatMerchEmailCurrency(order.totalAmount || 0)}</td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Action Buttons -->
            <tr>
              <td class="mobile-pad" style="padding:10px 32px 30px;text-align:center;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                  <tr>
                    <td class="mobile-stack" style="width:50%;padding-right:6px;padding-bottom:10px;">
                      <a class="mobile-button" href="${escapeHtml(links.shop)}" style="display:block;text-align:center;padding:14px 16px;border-radius:6px;background:#b63b20;color:#ffffff;text-decoration:none;font-family:Georgia,'Times New Roman',serif;font-size:16px;font-weight:700;">Explore Wellness Products&nbsp;&rarr;</a>
                    </td>
                    <td class="mobile-stack" style="width:50%;padding-left:6px;padding-bottom:10px;">
                      <a class="mobile-button" href="${escapeHtml(links.home)}" style="display:block;text-align:center;padding:14px 16px;border:1px solid #b63b20;border-radius:6px;color:#ad3c22;text-decoration:none;font-family:Georgia,'Times New Roman',serif;font-size:16px;font-weight:700;background:#fffaf7;">Back to Home</a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td class="mobile-pad" align="center" style="padding:28px 24px 26px;background:#f4eee9;border-top:1px solid #ead8cd;text-align:center;">
                <div align="center" style="text-align:center;margin:0 auto 14px;">
                  <a href="${escapeHtml(links.home)}" style="display:inline-block;text-decoration:none;">
                    <img src="${escapeHtml(links.logo)}" width="140" alt="H2 House of Health logo" style="display:block;border:0;width:140px;max-width:140px;height:auto;margin:0 auto;">
                  </a>
                </div>
                <p style="margin:0 0 12px;color:#14233b;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:22px;font-weight:700;letter-spacing:1px;text-align:center;">PREVENTIVE TODAY, HEALTHIER TOMORROW.</p>
                <div style="border-top:1px solid #d2a08d;margin:16px auto;width:100%;max-width:520px;"></div>
                <div align="center" style="text-align:center;color:#14233b;font-size:14px;line-height:1.7;margin:0 auto;max-width:520px;">
                  <p style="margin:0 0 6px;">
                    ✉️ <a href="${escapeHtml(links.email)}" style="color:#14233b;text-decoration:none;font-weight:600;">hello@h2houseofhealth.com</a>
                    &nbsp;&bull;&nbsp;
                    📞 <a href="${escapeHtml(links.phone)}" style="color:#14233b;text-decoration:none;font-weight:600;">+91 91000 56979</a>
                  </p>
                  <p style="margin:0;">📍 47A, Journalist Colony, Road No:70, Jubilee Hills, Hyderabad - 500033</p>
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
    return { html, text };
  }

  function getMerchWhatsAppConfig() {
    const enabledValue = String(process.env.WHATSAPP_ORDER_CONFIRMATION_ENABLED || '').trim().toLowerCase();
    const token = String(
      process.env.WHATSAPP_ACCESS_TOKEN ||
      process.env.META_WHATSAPP_ACCESS_TOKEN ||
      process.env.WHATSAPP_TOKEN ||
      ''
    ).trim();
    const phoneNumberId = String(
      process.env.WHATSAPP_PHONE_NUMBER_ID ||
      process.env.META_WHATSAPP_PHONE_NUMBER_ID ||
      ''
    ).trim();
    const orderTemplate = String(
      process.env.WHATSAPP_MERCH_ORDER_TEMPLATE ||
      process.env.WHATSAPP_ORDER_TEMPLATE ||
      'merch_order_confirmation'
    ).trim();
    return {
      enabled: enabledValue === 'true' || (!['false', '0', 'no', 'off'].includes(enabledValue) && Boolean(token && phoneNumberId)),
      token,
      phoneNumberId,
      apiVersion: String(process.env.WHATSAPP_API_VERSION || 'v25.0').trim(),
      orderTemplate,
      templateLanguage: String(process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en').trim(),
    };
  }

  function normalizeMerchWhatsAppPhone(phone) {
    const normalized = normalizeWhatsAppMobile(phone);
    if (normalized) return normalized.replace(/^\+/, '');
    let digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return '';
    digits = digits.replace(/^0+/, '');
    if (digits.length === 10) return `91${digits}`;
    return digits;
  }

  function createMerchWhatsAppMessageLog({ orderId, orderNumber, to, status = 'pending', templateName = '' } = {}) {
    const result = db.prepare(`
      INSERT INTO merch_whatsapp_messages (order_id, order_number, recipient_phone, status, template_name)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      Number.isInteger(Number(orderId)) && Number(orderId) > 0 ? Number(orderId) : null,
      String(orderNumber || '').trim() || null,
      String(to || '').trim() || null,
      String(status || 'pending').trim() || 'pending',
      String(templateName || '').trim() || null
    );
    return Number(result.lastInsertRowid);
  }

  function updateMerchWhatsAppMessageLog(logId, patch = {}) {
    if (!Number.isInteger(Number(logId)) || Number(logId) <= 0) return;
    const fields = [];
    const values = [];
    const add = (column, value) => {
      fields.push(`${column} = ?`);
      values.push(value);
    };
    if (patch.status) add('status', String(patch.status));
    if (patch.graphMessageId !== undefined) add('graph_message_id', String(patch.graphMessageId || '') || null);
    if (patch.errorMessage !== undefined) add('error_message', String(patch.errorMessage || '').slice(0, 1000) || null);
    if (patch.response !== undefined) add('response_json', JSON.stringify(patch.response || {}));
    if (patch.deliveredAt !== undefined) add('delivered_at', patch.deliveredAt || null);
    if (patch.readAt !== undefined) add('read_at', patch.readAt || null);
    if (!fields.length) return;
    fields.push("updated_at = datetime('now')");
    db.prepare(`UPDATE merch_whatsapp_messages SET ${fields.join(', ')} WHERE id = ?`).run(...values, Number(logId));
  }

  function getLatestMerchWhatsAppMessageStatus(orderId) {
    if (!Number.isInteger(Number(orderId)) || Number(orderId) <= 0) return null;
    const row = db.prepare(`
      SELECT id, order_id AS orderId, order_number AS orderNumber, recipient_phone AS recipientPhone,
             status, graph_message_id AS graphMessageId, template_name AS templateName,
             error_message AS errorMessage, delivered_at AS deliveredAt, read_at AS readAt,
             created_at AS createdAt, updated_at AS updatedAt
      FROM merch_whatsapp_messages
      WHERE order_id = ?
      ORDER BY id DESC
      LIMIT 1
    `).get(Number(orderId));
    return row || null;
  }

  function formatMerchWhatsAppCurrency(paise) {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(paise || 0) / 100);
  }

  function buildMerchWhatsAppCardHtml({ order, items, req }) {
    const links = buildMerchEmailLinks(req, order.id);
    const expectedStart = addMerchEmailDays(order.createdAt, 5);
    const expectedEnd = addMerchEmailDays(order.createdAt, 9);
    const expectedDelivery = `${formatMerchEmailDate(expectedStart)} - ${formatMerchEmailDate(expectedEnd)}`;
    const firstItem = items[0] || {};
    const heroImage = links.hero;
    const logo = links.logo;
    const itemRows = (items.length ? items : [firstItem]).map((item) => `
      <div class="product-row">
        <img src="${escapeHtml(getMerchEmailAssetUrl(req, item.imageUrl || firstItem.imageUrl || links.placeholder))}" alt="">
        <div class="product-copy">
          <h3>${escapeHtml(item.productName || 'H2 House Merch')}</h3>
          <p>${escapeHtml(item.variantLabel || item.sku || 'Standard')} <span>|</span> Quantity: ${escapeHtml(String(item.quantity || 1))}</p>
        </div>
        <strong>${formatMerchWhatsAppCurrency(item.lineTotal || order.totalAmount || 0)}</strong>
      </div>
    `).join('');

    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; background: #FAF7F4; color: #2F2F2F; font-family: Arial, Helvetica, sans-serif; }
      .card { width: 760px; min-height: 1060px; margin: 0; background: #FAF7F4; border: 6px solid #fff; border-radius: 24px; overflow: hidden; box-shadow: 0 18px 44px rgba(87, 48, 26, .16); }
      .hero { position: relative; min-height: 278px; padding: 34px 36px 28px; background: linear-gradient(90deg, rgba(250,247,244,.98) 0%, rgba(250,247,244,.9) 48%, rgba(250,247,244,.35) 100%); }
      .hero::after { content: ""; position: absolute; inset: 0; background: url("${escapeHtml(heroImage)}") right center / 43% auto no-repeat; opacity: .98; }
      .hero-content { position: relative; z-index: 1; width: 58%; }
      .logo { width: 148px; height: auto; display: block; margin-bottom: 24px; }
      h1 { margin: 0; font-family: Georgia, 'Times New Roman', serif; color: #A0522D; font-size: 70px; line-height: .98; letter-spacing: 0; }
      .tagline { margin: 22px 0 0; color: #6e3826; font-family: Georgia, 'Times New Roman', serif; font-size: 22px; line-height: 1.28; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; }
      .rule { width: 62px; height: 1px; margin-top: 24px; background: #A0522D; }
      .confirmed { padding: 4px 44px 20px; text-align: center; }
      .success { display: inline-flex; align-items: center; justify-content: center; width: 54px; height: 54px; border-radius: 999px; margin-bottom: 14px; background: #2E7D32; color: #fff; font-size: 38px; font-weight: 700; }
      .confirmed h2 { margin: 0 0 8px; font-family: Georgia, 'Times New Roman', serif; font-size: 30px; line-height: 1.18; color: #141414; }
      .confirmed p { margin: 0 auto; max-width: 510px; font-size: 18px; line-height: 1.35; color: #111; }
      .info-grid { display: grid; grid-template-columns: repeat(4, 1fr); margin: 0 28px 8px; border: 1px solid #ead3c6; border-radius: 12px; overflow: hidden; background: rgba(255, 250, 247, .7); }
      .info { min-height: 130px; padding: 20px 12px 16px; text-align: center; border-right: 1px solid #ead3c6; }
      .info:last-child { border-right: 0; }
      .info .icon { margin-bottom: 12px; color: #A0522D; font-size: 28px; line-height: 1; }
      .info span { display: block; margin-bottom: 8px; font-size: 15px; color: #4d3328; }
      .info strong { display: block; color: #982d18; font-size: 15px; line-height: 1.28; word-break: break-word; }
      .products { margin: 8px 28px; display: grid; gap: 8px; }
      .product-row { min-height: 108px; display: grid; grid-template-columns: 122px 1fr 144px; align-items: center; gap: 12px; padding: 12px 22px; border: 1px solid #ead3c6; border-radius: 12px; background: rgba(255, 250, 247, .72); }
      .product-row img { width: 100px; height: 84px; object-fit: contain; }
      .product-row h3 { margin: 0 0 8px; font-family: Georgia, 'Times New Roman', serif; color: #171717; font-size: 24px; line-height: 1.15; }
      .product-row p { margin: 0; color: #111; font-size: 16px; line-height: 1.3; }
      .product-row p span { margin: 0 10px; color: #A0522D; }
      .product-row strong { justify-self: end; color: #111; font-size: 20px; white-space: nowrap; }
      .summary { margin: 8px 28px 12px; padding: 10px 14px 4px; border: 1px solid #ead3c6; border-radius: 12px; background: rgba(255, 250, 247, .72); }
      .summary-row { display: flex; justify-content: space-between; align-items: baseline; padding: 5px 0; font-size: 17px; line-height: 1.25; }
      .summary-row strong { font-weight: 500; }
      .summary-total { margin-top: 6px; padding-top: 12px; border-top: 1px dashed #ddbea9; color: #A0522D; font-family: Georgia, 'Times New Roman', serif; font-size: 22px; font-weight: 700; }
      .footer-note { margin: 0 28px; padding: 12px 6px 14px; border-top: 1px solid #dfc2b3; font-size: 16px; line-height: 1.35; }
      .footer-note p { margin: 0; }
      .footer { display: flex; align-items: center; min-height: 58px; padding: 0 30px; border-top: 1px solid #ead3c6; background: rgba(255, 250, 247, .75); }
      .footer img { width: 118px; height: auto; }
      .footer .divider { width: 1px; height: 32px; background: #dfc2b3; margin: 0 32px; }
      .follow { color: #5c3a2e; font-size: 15px; margin-right: 20px; }
      .social { display: flex; gap: 34px; color: #A0522D; font-size: 26px; font-weight: 700; align-items: center; }
      .time { margin-left: auto; color: #777; font-size: 15px; }
    </style>
  </head>
  <body>
    <article class="card">
      <section class="hero">
        <div class="hero-content">
          <img class="logo" src="${escapeHtml(logo)}" alt="H2 House of Health">
          <h1>Thank You!</h1>
          <p class="tagline">Preventive Today,<br>Healthier Tomorrow.</p>
          <div class="rule"></div>
        </div>
      </section>
      <section class="confirmed">
        <div class="success">✓</div>
        <h2>Your order is confirmed.</h2>
        <p>We're preparing your order with care and will notify you once it's on the way.</p>
      </section>
      <section class="info-grid">
        <div class="info"><div class="icon">□</div><span>Order ID</span><strong>${escapeHtml(order.orderNumber || `Order #${order.id}`)}</strong></div>
        <div class="info"><div class="icon">▦</div><span>Order Date</span><strong>${escapeHtml(formatMerchEmailDateTime(order.createdAt) || order.createdAt || '')}</strong></div>
        <div class="info"><div class="icon">₹</div><span>Total Paid</span><strong>${formatMerchWhatsAppCurrency(order.totalAmount || 0)}</strong></div>
        <div class="info"><div class="icon">▭</div><span>Estimated Delivery</span><strong>${escapeHtml(expectedDelivery)}<br>We'll keep you updated.</strong></div>
      </section>
      <section class="products">${itemRows}</section>
      <section class="summary">
        <div class="summary-row"><span>Subtotal</span><strong>${formatMerchWhatsAppCurrency(order.subtotal || 0)}</strong></div>
        <div class="summary-row"><span>Shipping</span><strong>${formatMerchWhatsAppCurrency(order.shippingCharge || 0)}</strong></div>
        <div class="summary-row"><span>GST (Inclusive)</span><strong>${formatMerchWhatsAppCurrency(order.gstAmount || 0)}</strong></div>
        <div class="summary-row summary-total"><span>Total Paid</span><strong>${formatMerchWhatsAppCurrency(order.totalAmount || 0)}</strong></div>
      </section>
      <section class="footer-note">
        <p>Thank you for choosing H2 House of Health.</p>
        <p>We truly appreciate your trust in us.</p>
      </section>
      <footer class="footer">
        <img src="${escapeHtml(logo)}" alt="H2 House of Health">
        <div class="divider"></div>
        <span class="follow">Follow us</span>
        <div class="social"><span>◎</span><span>f</span><span>▶</span></div>
        <span class="time">${escapeHtml(new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date()))}</span>
      </footer>
    </article>
  </body>
</html>`;
  }

  async function renderMerchWhatsAppCardImage({ order, items, req }) {
    if (!puppeteer) {
      throw new Error('Puppeteer is not available for WhatsApp card rendering');
    }
    let browser;
    try {
      browser = await puppeteer.launch({
        headless: 'new',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
      const page = await browser.newPage();
      await page.setViewport({ width: 760, height: 1100, deviceScaleFactor: 2 });
      await page.setContent(buildMerchWhatsAppCardHtml({ order, items, req }), { waitUntil: 'networkidle0', timeout: 30000 });
      const card = await page.$('.card');
      if (!card) throw new Error('WhatsApp card root was not rendered');
      return card.screenshot({ type: 'png' });
    } finally {
      if (browser) await browser.close();
    }
  }

  function submitWhatsAppMediaUpload({ config, toUploadBuffer, filename }) {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', 'image/png');
      form.append('file', toUploadBuffer, { filename, contentType: 'image/png' });
      const request = form.submit({
        protocol: 'https:',
        host: 'graph.facebook.com',
        path: `/${config.apiVersion}/${config.phoneNumberId}/media`,
        headers: { Authorization: `Bearer ${config.token}` },
      }, (error, response) => {
        if (error) {
          reject(error);
          return;
        }
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { body += chunk; });
        response.on('end', () => {
          let parsed = {};
          try {
            parsed = body ? JSON.parse(body) : {};
          } catch {
            parsed = { raw: body };
          }
          if (response.statusCode < 200 || response.statusCode >= 300 || !parsed.id) {
            reject(new Error(parsed?.error?.message || `WhatsApp media upload failed with HTTP ${response.statusCode}`));
            return;
          }
          resolve(parsed.id);
        });
      });
      request.on('error', reject);
    });
  }

  async function sendWhatsAppGraphMessage(config, payload) {
    const response = await fetch(`https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error?.message || `WhatsApp message failed with HTTP ${response.status}`);
    }
    return data;
  }

  function getWhatsAppGraphMessageId(response) {
    const messages = Array.isArray(response?.messages) ? response.messages : [];
    return String(messages[0]?.id || '').trim();
  }

  async function sendMerchWhatsAppActionMessage({ config, to, order, links }) {
    const actionText = "Choose an action below 👇\n\nWe're here to help!";
    if (config.actionTemplateName) {
      return sendWhatsAppGraphMessage(config, {
        to,
        type: 'template',
        template: {
          name: config.actionTemplateName,
          language: { code: config.templateLanguage },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: order.orderNumber || `Order #${order.id}` },
              ],
            },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: links.track }] },
            { type: 'button', sub_type: 'url', index: '1', parameters: [{ type: 'text', text: links.home }] },
            { type: 'button', sub_type: 'url', index: '2', parameters: [{ type: 'text', text: links.shop }] },
          ],
        },
      });
    }

    return sendWhatsAppGraphMessage(config, {
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: actionText },
        action: {
          buttons: [
            { type: 'reply', reply: { id: `track:${links.track}`, title: '📦 Track My Order' } },
            { type: 'reply', reply: { id: `home:${links.home}`, title: '🏠 Back to Home' } },
            { type: 'reply', reply: { id: `shop:${links.shop}`, title: '🛍 Continue Shopping' } },
          ],
        },
      },
    });
  }

  async function sendMerchWhatsAppOrderConfirmation(orderId, req) {
    const config = getMerchWhatsAppConfig();
    let logId = 0;
    const finish = (status, extra = {}) => ({ status, ...extra, logId: logId || null });

    if (!config.enabled) {
      logId = createMerchWhatsAppMessageLog({ orderId, status: 'skipped', templateName: config.orderTemplate });
      updateMerchWhatsAppMessageLog(logId, { status: 'skipped', errorMessage: 'WhatsApp order confirmations are disabled.' });
      return finish('skipped', { reason: 'disabled' });
    }
    if (!config.token || !config.phoneNumberId) {
      console.warn('[Merch] WhatsApp confirmation skipped: WhatsApp credentials are not configured.');
      logId = createMerchWhatsAppMessageLog({ orderId, status: 'skipped', templateName: config.orderTemplate });
      updateMerchWhatsAppMessageLog(logId, { status: 'skipped', errorMessage: 'WhatsApp credentials are not configured.' });
      return finish('skipped', { reason: 'missing_config' });
    }

    const data = getMerchOrderEmailData(orderId);
    const to = normalizeMerchWhatsAppPhone(data?.order?.customerPhone);
    logId = createMerchWhatsAppMessageLog({
      orderId,
      orderNumber: data?.order?.orderNumber || '',
      to,
      status: 'triggered',
      templateName: config.orderTemplate,
    });
    if (!data || !to) {
      console.warn('[Merch] WhatsApp confirmation skipped: customer phone is missing.');
      updateMerchWhatsAppMessageLog(logId, { status: 'skipped', errorMessage: 'Customer phone is missing.' });
      return finish('skipped', { reason: 'missing_phone' });
    }

    const customerName = String(data.order?.customerName || 'Valued Customer').trim();
    const orderNumber = String(data.order?.orderNumber || `Order #${data.order?.id}`).trim();
    const totalAmount = formatMerchWhatsAppCurrency(data.order?.totalAmount || 0);

    const payload = {
      to,
      type: 'template',
      template: {
        name: config.orderTemplate,
        language: { code: config.templateLanguage },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: customerName },
              { type: 'text', text: orderNumber },
              { type: 'text', text: totalAmount },
            ],
          },
        ],
      },
    };

    console.log('[Merch] Sending WhatsApp order confirmation template:', {
      to,
      template: config.orderTemplate,
      customerName,
      orderNumber,
      totalAmount,
    });

    try {
      let result;
      try {
        result = await sendWhatsAppGraphMessage(config, payload);
      } catch (sendErr) {
        // If template parameter sending fails, retry with body-only component as fallback
        if (payload.template.components.length > 1 && /button|parameter/i.test(sendErr.message)) {
          console.warn('[Merch] WhatsApp sending failed, retrying with body-only component:', sendErr.message);
          const fallbackPayload = {
            ...payload,
            template: {
              ...payload.template,
              components: [payload.template.components[0]],
            },
          };
          result = await sendWhatsAppGraphMessage(config, fallbackPayload);
        } else {
          throw sendErr;
        }
      }
      const messageId = result?.messages?.[0]?.id || '';
      console.log('[Merch] WhatsApp order confirmation accepted by Meta:', {
        orderId,
        to,
        messageId,
      });
      updateMerchWhatsAppMessageLog(logId, {
        status: 'sent',
        graphMessageId: messageId,
        response: result,
      });
      return finish('sent', { ok: true, messageId, to });
    } catch (error) {
      let friendlyMessage = error?.message || String(error);
      if (/132001/i.test(friendlyMessage)) {
        friendlyMessage = `Template "${config.orderTemplate}" is still pending approval in Meta WhatsApp Manager (or language code "${config.templateLanguage}" was not approved).`;
      }
      console.error('[Merch] Failed to send WhatsApp order confirmation:', friendlyMessage);
      updateMerchWhatsAppMessageLog(logId, {
        status: 'failed',
        errorMessage: friendlyMessage,
      });
      return finish('failed', { ok: false, message: friendlyMessage });
    }
  }

  async function sendMerchOrderConfirmationEmail(orderId, req) {
    const data = getMerchOrderEmailData(orderId);
    if (!data || !isValidMerchEmail(data.order.customerEmail)) {
      return { status: 'skipped', reason: 'missing_email' };
    }
    if (typeof sendMerchEmail !== 'function') {
      console.warn('[Merch] Order confirmation email skipped: email service is not configured.');
      return { status: 'skipped', reason: 'missing_config' };
    }
    const { html, text } = buildMerchOrderConfirmationHtml({ order: data.order, items: data.items, req });
    await sendMerchEmail({
      to: String(data.order.customerEmail || '').trim().toLowerCase(),
      subject: `Your H2 order is confirmed - ${data.order.orderNumber || `Order #${data.order.id}`}`,
      text,
      html,
    });
    return { status: 'sent' };
  }

  async function sendMerchOrderCancellationEmail(orderId, { cancelledBy = 'admin', reason = '' } = {}, req = null) {
    const data = getMerchOrderEmailData(orderId);
    if (!data) {
      return { status: 'skipped', reason: 'order_not_found' };
    }
    const recipientEmail = String(data.order.customerEmail || data.order.guestEmail || '').trim().toLowerCase();
    if (!isValidMerchEmail(recipientEmail)) {
      return { status: 'skipped', reason: 'missing_email' };
    }
    if (typeof sendMerchEmail !== 'function') {
      console.warn('[Merch] Order cancellation email skipped: email service is not configured.');
      return { status: 'skipped', reason: 'missing_config' };
    }
    const { html, text } = buildMerchOrderCancellationHtml({
      order: data.order,
      items: data.items,
      cancelledBy,
      reason,
      req,
    });
    await sendMerchEmail({
      to: recipientEmail,
      subject: `Your H2 order has been cancelled - ${data.order.orderNumber || `Order #${data.order.id}`}`,
      text,
      html,
    });
    return { status: 'sent' };
  }

  async function triggerMerchOrderConfirmationNotifications(orderId, req) {
    const result = {
      email: { status: 'skipped' },
      whatsapp: { status: 'skipped' },
    };

    try {
      result.email = await sendMerchOrderConfirmationEmail(orderId, req);
    } catch (error) {
      result.email = { status: 'failed', error: error?.message || String(error) };
      console.error('[Merch] Failed to send order confirmation email:', error?.message || error);
    }

    try {
      result.whatsapp = await sendMerchWhatsAppOrderConfirmation(orderId, req);
    } catch (error) {
      result.whatsapp = {
        status: 'failed',
        error: error?.message || String(error),
        latest: getLatestMerchWhatsAppMessageStatus(orderId),
      };
      console.error('[Merch] Failed to send WhatsApp order confirmation:', error?.message || error);
    }

    if (!result.whatsapp.latest) {
      result.whatsapp.latest = getLatestMerchWhatsAppMessageStatus(orderId);
    }
    return result;
  }

  function handleMerchWhatsAppStatusWebhook(body) {
    const entries = Array.isArray(body?.entry) ? body.entry : [];
    let updated = 0;
    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        const statuses = Array.isArray(change?.value?.statuses) ? change.value.statuses : [];
        for (const statusEvent of statuses) {
          const graphMessageId = String(statusEvent?.id || '').trim();
          const status = String(statusEvent?.status || '').trim().toLowerCase();
          if (!graphMessageId || !status) continue;
          const timestamp = Number(statusEvent?.timestamp || 0);
          const eventTime = timestamp > 0 ? new Date(timestamp * 1000).toISOString() : null;
          const updates = ['status = ?', 'updated_at = datetime(\'now\')'];
          const params = [status];
          if (status === 'delivered' && eventTime) {
            updates.push('delivered_at = COALESCE(delivered_at, ?)');
            params.push(eventTime);
          }
          if (status === 'read' && eventTime) {
            updates.push('read_at = COALESCE(read_at, ?)');
            params.push(eventTime);
          }
          params.push(graphMessageId);
          const result = db.prepare(`
            UPDATE merch_whatsapp_messages
            SET ${updates.join(', ')}
            WHERE graph_message_id = ?
          `).run(...params);
          updated += Number(result.changes || 0);
        }
      }
    }
    return updated;
  }

  app.post('/webhooks/whatsapp', (req, _res, next) => {
    try {
      handleMerchWhatsAppStatusWebhook(req.body);
    } catch (error) {
      console.error('[Merch] Failed to record WhatsApp webhook status:', error?.message || error);
    }
    next();
  });

  function requireAdmin(req, res, next) {
    const authHeader = String(req.headers.authorization || '').trim();
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : (authHeader || '');
    const token = req.cookies?.booking_portal_token || bearerToken;

    if (token) {
      try {
        const payload = jwt.verify(token, JWT_SECRET);
        if (payload.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
        req.user = payload;
        return next();
      } catch {
        // Token expired or invalid — check refresh session below
      }
    }

    // Fallback: If access token is expired or missing, check if a valid 30-day admin refresh session exists
    const refreshToken = String(req.cookies?.booking_portal_refresh || '').trim();
    if (refreshToken) {
      try {
        const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
        const session = db.prepare(
          `SELECT id, user_id AS userId, expires_at AS expiresAt, revoked_at AS revokedAt
           FROM auth_sessions WHERE refresh_token_hash = ?`
        ).get(tokenHash);

        if (session && !session.revokedAt && new Date(session.expiresAt).getTime() > Date.now()) {
          const user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(session.userId);
          if (user && user.role === 'admin') {
            const newToken = jwt.sign(
              { sub: user.id, name: user.name, email: user.email, role: user.role },
              JWT_SECRET,
              { expiresIn: '20m', jwtid: session.id, algorithm: 'HS256' }
            );
            res.cookie('booking_portal_token', newToken, {
              httpOnly: true,
              sameSite: 'lax',
              secure: false,
              path: '/',
              maxAge: 20 * 60 * 1000,
            });
            req.user = { sub: user.id, name: user.name, email: user.email, role: user.role };
            return next();
          }
        }
      } catch (sessionErr) {
        console.warn('[Merch requireAdmin] Session fallback failed:', sessionErr.message);
      }
    }

    return res.status(401).json({ error: 'Auth required' });
  }

  // ─── PUBLIC: Get all active products ───
  app.get('/api/merch/admin/orders/:id/whatsapp-confirmation', requireAdmin, (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: 'Invalid order id' });
    }
    const order = db.prepare('SELECT id, order_number AS orderNumber FROM merch_orders WHERE id = ?').get(orderId);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    return res.json({
      orderId,
      orderNumber: order.orderNumber,
      whatsapp: getLatestMerchWhatsAppMessageStatus(orderId),
    });
  });

  app.post('/api/merch/admin/orders/:id/whatsapp-confirmation', requireAdmin, async (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: 'Invalid order id' });
    }
    const order = db.prepare('SELECT id FROM merch_orders WHERE id = ?').get(orderId);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    try {
      const whatsapp = await sendMerchWhatsAppOrderConfirmation(orderId, req);
      return res.json({
        success: whatsapp.status === 'sent',
        whatsapp: {
          ...whatsapp,
          latest: getLatestMerchWhatsAppMessageStatus(orderId),
        },
      });
    } catch (error) {
      return res.status(502).json({
        success: false,
        error: error?.message || String(error),
        whatsapp: getLatestMerchWhatsAppMessageStatus(orderId),
      });
    }
  });

  app.post('/api/merch/admin/orders/:id/send-cancellation-email', requireAdmin, async (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: 'Invalid order id' });
    }
    const order = db.prepare('SELECT id, status, cancelled_by, cancellation_reason FROM merch_orders WHERE id = ?').get(orderId);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    try {
      const emailResult = await sendMerchOrderCancellationEmail(
        orderId,
        {
          cancelledBy: order.cancelled_by || 'admin',
          reason: req.body?.reason || order.cancellation_reason || '',
        },
        req
      );
      return res.json({
        success: emailResult.status === 'sent',
        emailResult,
      });
    } catch (error) {
      return res.status(502).json({
        success: false,
        error: error?.message || String(error),
      });
    }
  });

  function normalizeMerchCouponCode(code) {
    if (typeof normalizeCouponCode === 'function') {
      return normalizeCouponCode(code);
    }
    return String(code || '').trim().toUpperCase().replace(/\s+/g, '');
  }

  function parseCampaignVariantIds(campaign) {
    if (!campaign) return [];
    const raw = campaign.target_variant_ids ?? campaign.targetVariantIds;
    if (raw) {
      if (Array.isArray(raw)) {
        const ids = raw.map(Number).filter((n) => Number.isInteger(n) && n > 0);
        if (ids.length > 0) return ids;
      } else if (typeof raw === 'string' && raw.trim()) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const ids = parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
            if (ids.length > 0) return ids;
          }
        } catch (_) {
          const parts = raw.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
          if (parts.length > 0) return parts;
        }
      }
    }
    const fallbackId = Number(campaign.target_variant_id ?? campaign.targetVariantId ?? 0);
    return fallbackId > 0 ? [fallbackId] : [];
  }

  function formatVariantScopeMessage(targetVariants = [], allProductVariantsCount = 0, productName = 'bottle') {
    if (!targetVariants || targetVariants.length === 0) return '';
    const isAll = allProductVariantsCount > 1 && targetVariants.length >= allProductVariantsCount;
    const colors = targetVariants.map((v) => v.color).filter(Boolean);
    const size = targetVariants[0]?.size || '';
    const itemNoun = /bottle/i.test(productName) ? 'bottle' : 'item';

    const joinList = (arr) => {
      if (!arr || !arr.length) return '';
      if (arr.length === 1) return arr[0];
      if (arr.length === 2) return `${arr[0]} and ${arr[1]}`;
      return `${arr.slice(0, -1).join(', ')}, and ${arr[arr.length - 1]}`;
    };

    if (isAll) {
      if (colors.length > 1) {
        return `Valid on ${joinList(colors)}${size ? ` ${size}` : ''} ${itemNoun}s.`;
      }
      return `Valid on all colours of this ${itemNoun}.`;
    }

    if (targetVariants.length === 1) {
      const v = targetVariants[0];
      const desc = [v.color, v.size].filter(Boolean).join(' ');
      return `Valid on ${desc ? `${desc} ` : ''}${itemNoun}.`;
    }

    if (colors.length === targetVariants.length) {
      return `Valid on ${joinList(colors)}${size ? ` ${size}` : ''} ${itemNoun}s.`;
    }

    const titles = targetVariants.map((v) => [v.color, v.size].filter(Boolean).join(' ')).filter(Boolean);
    return `Valid on ${joinList(titles)} ${itemNoun}s.`;
  }

  function isRyanAttribution({ coupon, influencerId, campaignId, campaignSlug } = {}) {
    const infId = Number(influencerId || coupon?.influencerId || coupon?.influencer_id || 0);
    const code = String(coupon?.code || coupon?.couponCode || '').trim().toUpperCase();
    const infName = String(coupon?.influencerName || coupon?.influencer_name || coupon?.recipientName || coupon?.recipient_name || '').trim().toLowerCase();

    const activeRyanId = getActiveRyanInfluencerId();

    // If a coupon is provided, check if the coupon itself is Ryan's coupon
    if (coupon) {
      if (activeRyanId && infId === activeRyanId) return true;
      if (infId === 10) return true;
      if (code.startsWith('RYAN')) return true;
      if (infName.includes('ryan')) return true;
      return false;
    }

    if (activeRyanId && infId === activeRyanId) return true;
    if (infId === 10) return true;
    if (code.startsWith('RYAN')) return true;
    if (infName.includes('ryan')) return true;
    const slug = String(campaignSlug || '').trim().toLowerCase();
    if (slug.startsWith('ryan')) return true;
    if (campaignId) {
      try {
        const camp = db.prepare('SELECT influencer_id, slug FROM merch_campaigns WHERE id = ?').get(Number(campaignId));
        if (camp && ((activeRyanId && Number(camp.influencer_id) === activeRyanId) || Number(camp.influencer_id) === 10 || String(camp.slug || '').toLowerCase().startsWith('ryan'))) {
          return true;
        }
      } catch {}
    }
    return false;
  }

  function countMerchBottlesAndMists(items = [], fallbackArgs = {}) {
    let totalBottles = 0;
    let totalMists = 0;
    if (Array.isArray(items) && items.length > 0) {
      for (const item of items) {
        const itemCategory = String(item.category || '').trim().toLowerCase();
        const itemName = String(item.productName || item.name || '');
        if (
          Boolean(item.isCombo || Number(item.is_combo || 0) === 1) ||
          itemCategory === 'combos' ||
          itemCategory === 'combo' ||
          /\bcombo\b|\bbundle\b/i.test(itemName)
        ) {
          continue;
        }
        const isBottle = Number(item.productId || item.product_id) === 11 ||
          itemCategory === 'bottles' ||
          /bottle/i.test(itemName);
        const isMist = Number(item.productId || item.product_id) === 12 ||
          itemCategory === 'sprays' ||
          /(mist|spray)/i.test(itemName);
        const qty = Math.max(0, Number(item.quantity || 0));
        if (isBottle) totalBottles += qty;
        if (isMist) totalMists += qty;
      }
    } else {
      if (fallbackArgs.variantLineTotals) {
        for (const [varId, totalPaise] of Object.entries(fallbackArgs.variantLineTotals)) {
          const vId = Number(varId);
          const linePaise = Number(totalPaise || 0);
          if (linePaise <= 0) continue;
          if ([169, 170, 171, 172, 569, 570, 571, 572].includes(vId)) {
            totalBottles += Math.round(linePaise / 2299000);
          } else if ([173, 174, 175, 176, 573, 574].includes(vId)) {
            totalMists += Math.round(linePaise / 1199000);
          }
        }
      }
      if (totalBottles === 0 && fallbackArgs.productLineTotals) {
        if (fallbackArgs.productLineTotals[11]) {
          totalBottles += Math.round(Number(fallbackArgs.productLineTotals[11]) / 2299000);
        }
        if (fallbackArgs.productLineTotals[12]) {
          totalMists += Math.round(Number(fallbackArgs.productLineTotals[12]) / 1199000);
        }
      }
    }
    return { totalBottles, totalMists };
  }

  // Ryan landing-page pricing: bottle+mist pairs form a bundle (15% off), extra bottles/mists get 5% off.
  // Commission to Ryan: ₹2,300 per bottle + ₹1,000 per mist (a bundle therefore earns ₹3,300).

  // Active Ryan influencer row (by handle/email/name), used when an order comes from the /ryan landing page without a coupon.
  function getActiveRyanInfluencerId() {
    const row = db.prepare(`
      SELECT id FROM merch_influencers
      WHERE active = 1
        AND (
          LOWER(handle) = 'ryan_nutrition_coach'
          OR LOWER(email) = 'ryan@quahealth.com'
          OR LOWER(handle) = 'ryan_h2'
          OR LOWER(name) = 'ryan fernando'
          OR LOWER(name) = 'ryan'
        )
      ORDER BY id ASC
      LIMIT 1
    `).get();
    return row ? Number(row.id) : 0;
  }

  function classifyRyanItem(item) {
    if (Boolean(item?.isCombo || Number(item?.is_combo || 0) === 1)) {
      return { isBottle: false, isMist: false };
    }
    const pid = Number(item.productId || item.product_id);
    const name = String(item.productName || item.name || '');
    const isBottle = pid === 11 || String(item.category || '').toLowerCase() === 'bottles' || /bottle/i.test(name);
    const isMist = !isBottle && (pid === 12 || String(item.category || '').toLowerCase() === 'sprays' || /(mist|spray)/i.test(name));
    return { isBottle, isMist };
  }

  function isBottleMistComboItem(item) {
    if (!item) return false;
    const isCombo = Boolean(item.isCombo || Number(item.is_combo || 0) === 1);
    if (!isCombo) return false;
    const name = String(item.productName || item.name || '');
    if (/bottle/i.test(name) && /(mist|spray)/i.test(name)) return true;
    const pid = Number(item.productId || item.product_id || 0);
    if (pid > 0) {
      const comps = db.prepare(`
        SELECT p.name AS productName, p.category
        FROM merch_combo_items ci
        JOIN merch_products p ON p.id = ci.component_product_id
        WHERE ci.combo_product_id = ?
      `).all(pid);
      const hasBottle = comps.some((c) => /bottle/i.test(String(c.productName || '')) || String(c.category || '').toLowerCase() === 'bottles');
      const hasMist = comps.some((c) => /(mist|spray)/i.test(String(c.productName || '')) || String(c.category || '').toLowerCase() === 'sprays');
      if (hasBottle && hasMist) return true;
    }
    return false;
  }

  function getRyanPricing(items = []) {
    let bottleQty = 0;
    let mistQty = 0;
    let bottleTotal = 0;
    let mistTotal = 0;
    let comboBundleCount = 0;
    for (const item of (items || [])) {
      const qty = Math.max(0, Number(item.quantity || 0));
      if (qty <= 0) continue;
      if (isBottleMistComboItem(item)) {
        comboBundleCount += qty;
        continue;
      }
      const { isBottle, isMist } = classifyRyanItem(item);
      if (!isBottle && !isMist) continue;
      const rawUnit = Number(item.unitPrice || item.price || 0);
      const linePaise = Number(item.lineTotal) > 0
        ? Number(item.lineTotal)
        : qty * (rawUnit < 100000 ? rawUnit * 100 : rawUnit);
      if (isBottle) { bottleQty += qty; bottleTotal += linePaise; }
      else { mistQty += qty; mistTotal += linePaise; }
    }
    const standaloneBundleCount = Math.min(bottleQty, mistQty);
    const bundleCount = standaloneBundleCount + comboBundleCount;
    const bottleAvg = bottleQty ? bottleTotal / bottleQty : 0;
    const mistAvg = mistQty ? mistTotal / mistQty : 0;
    const extraBottles = bottleQty - standaloneBundleCount;
    const extraMists = mistQty - standaloneBundleCount;
    const standalonePairSubtotalPaise = Math.round(standaloneBundleCount * (bottleAvg + mistAvg));
    const comboSellingPricePaise = getActiveBottleMistComboPricePaise();
    const standaloneBaseBundleDiscountPaise = (standaloneBundleCount > 0 && comboSellingPricePaise > 0 && standalonePairSubtotalPaise > standaloneBundleCount * comboSellingPricePaise)
      ? (standalonePairSubtotalPaise - standaloneBundleCount * comboSellingPricePaise)
      : 0;
    const ryanExtraBundleDiscountPaise = bundleCount * RYAN_BUNDLE_EXTRA_DISCOUNT_PAISE;
    return {
      bottleQty,
      mistQty,
      comboBundleCount,
      standaloneBundleCount,
      bundleCount,
      extraBottles,
      extraMists,
      bundleSubtotalPaise: standalonePairSubtotalPaise,
      bundleDiscountPaise: standaloneBaseBundleDiscountPaise + ryanExtraBundleDiscountPaise,
      ryanExtraBundleDiscountPaise,
      individualDiscountPaise: (extraBottles * RYAN_BOTTLE_DISCOUNT_PAISE) + (extraMists * RYAN_MIST_DISCOUNT_PAISE),
      commissionPaise: (bottleQty + comboBundleCount) * RYAN_BOTTLE_COMMISSION_PAISE + (mistQty + comboBundleCount) * RYAN_MIST_COMMISSION_PAISE,
    };
  }

  function parseCouponScopeRules(raw) {
    if (!raw) return null;
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      return null;
    } catch {
      return null;
    }
  }

  function matchScopePart(item, scopePart) {
    const target = String(scopePart || '').trim().toLowerCase();
    if (target.startsWith('variant:')) {
      return Number(item.variantId) === Number(target.slice(8).trim());
    }
    if (target.startsWith('product:')) {
      return Number(item.productId) === Number(target.slice(8).trim());
    }
    const cat = target.startsWith('category:') ? target.slice(9).trim() : target;
    const itemCat = String(item.category || '').trim().toLowerCase();
    return itemCat === cat || (itemCat + 's' === cat) || (itemCat === cat + 's');
  }

  function enrichCartItem(item, dbInstance) {
    const variantId = Number(item.variantId || item.variant_id || item.id || 0);
    let productId = Number(item.productId || item.product_id || 0);
    let category = String(item.category || '').trim().toLowerCase();
    let productName = String(item.productName || item.name || '').trim();
    const quantity = Math.max(0, Number(item.quantity || 0));
    let unitPrice = Number(item.unitPrice || item.price || 0);
    let lineTotal = Number(item.lineTotal || 0);

    const activeDb = dbInstance || (typeof db !== 'undefined' ? db : null);
    if (activeDb && (!category || !productId)) {
      if (variantId > 0) {
        try {
          const row = activeDb.prepare(`
            SELECT v.id AS variant_id, v.product_id, v.price, p.category, p.name AS product_name
            FROM merch_variants v
            JOIN merch_products p ON p.id = v.product_id
            WHERE v.id = ?
          `).get(variantId);
          if (row) {
            if (!productId) productId = Number(row.product_id);
            if (!category && row.category) category = String(row.category).trim().toLowerCase();
            if (!productName && row.product_name) productName = String(row.product_name).trim();
            if (!unitPrice && row.price) unitPrice = Number(row.price);
          }
        } catch {}
      } else if (productId > 0) {
        try {
          const row = activeDb.prepare('SELECT category, name FROM merch_products WHERE id = ?').get(productId);
          if (row) {
            if (!category && row.category) category = String(row.category).trim().toLowerCase();
            if (!productName && row.name) productName = String(row.name).trim();
          }
        } catch {}
      }
    }

    if (unitPrice > 0 && unitPrice < 100000 && !lineTotal) {
      unitPrice = unitPrice * 100;
    }
    if (!lineTotal && unitPrice > 0 && quantity > 0) {
      lineTotal = unitPrice * quantity;
    }

    return {
      variantId,
      productId,
      category,
      productName,
      quantity,
      unitPrice,
      lineTotal,
      rawItem: item,
    };
  }

  function evaluateMerchCouponPricing(coupon, items = [], options = {}) {
    const scopeRules = Array.isArray(coupon?.scopeRules)
      ? coupon.scopeRules
      : parseCouponScopeRules(coupon?.scope_rules_json || coupon?.scopeRulesJson);

    if (!scopeRules || scopeRules.length === 0) {
      return {
        isValid: false,
        error: 'Coupon has no scope rules',
        totalDiscountPaise: 0,
        totalCommissionPaise: 0,
        lineDiscounts: new Map(),
        lineCommissions: new Map(),
        matchingItemCount: 0,
      };
    }

    const activeDb = options.db || (typeof db !== 'undefined' ? db : null);
    const rawEnrichedItems = (items || []).map((it) => enrichCartItem(it, activeDb));

    const bundleRules = [];
    const itemRules = [];
    for (const rule of scopeRules) {
      if (String(rule.scope || '').trim().toLowerCase().startsWith('bundle:')) {
        bundleRules.push(rule);
      } else {
        itemRules.push(rule);
      }
    }

    function getRuleSpecificity(rule) {
      const s = String(rule.scope || '').trim().toLowerCase();
      if (s.startsWith('variant:')) return 3;
      if (s.startsWith('product:')) return 2;
      return 1;
    }
    itemRules.sort((a, b) => getRuleSpecificity(b) - getRuleSpecificity(a));

    const expandedItems = [];
    const comboCapByKey = new Map();
    for (const item of rawEnrichedItems) {
      const directMatch = itemRules.some((rule) => matchScopePart(item, rule.scope));
      let expanded = false;
      if (!directMatch && activeDb && item.productId > 0) {
        try {
          const prodMeta = activeDb.prepare('SELECT is_combo FROM merch_products WHERE id = ?').get(Number(item.productId));
          if (Number(prodMeta?.is_combo || 0) === 1) {
            const compRows = activeDb.prepare(`
              SELECT ci.component_product_id AS productId, ci.component_variant_id AS variantId,
                     ci.quantity AS compQty,
                     p.name AS productName, p.category,
                     COALESCE(v.price, p.base_price, 0) AS unitPrice
              FROM merch_combo_items ci
              JOIN merch_products p ON p.id = ci.component_product_id
              LEFT JOIN merch_variants v ON v.id = ci.component_variant_id
              WHERE ci.combo_product_id = ?
              ORDER BY ci.id ASC
            `).all(Number(item.productId));
            if (compRows.length > 0) {
              const targetKey = Number(item.variantId || item.productId);
              comboCapByKey.set(targetKey, (comboCapByKey.get(targetKey) || 0) + item.lineTotal);
              for (const comp of compRows) {
                const compQty = Math.max(1, Number(comp.compQty || 1)) * item.quantity;
                const compUnitPrice = Math.max(0, Number(comp.unitPrice || 0));
                expandedItems.push({
                  variantId: Number(comp.variantId || 0),
                  productId: Number(comp.productId || 0),
                  category: String(comp.category || '').trim().toLowerCase(),
                  productName: String(comp.productName || '').trim(),
                  quantity: compQty,
                  unitPrice: compUnitPrice,
                  lineTotal: compUnitPrice * compQty,
                  targetLineKey: targetKey,
                  isFromCombo: true,
                  rawItem: item.rawItem,
                });
              }
              expanded = true;
            }
          }
        } catch {}
      }
      if (!expanded) {
        expandedItems.push({
          ...item,
          targetLineKey: Number(item.variantId || item.productId || 0),
          isFromCombo: false,
        });
      }
    }
    const enrichedItems = expandedItems;

    const itemMatches = enrichedItems.map((item) => {
      let matchedRule = null;
      for (const rule of itemRules) {
        if (matchScopePart(item, rule.scope)) {
          matchedRule = rule;
          break;
        }
      }
      return { item, matchedRule };
    });

    const bundleAllocations = new Map();
    for (let i = 0; i < enrichedItems.length; i++) {
      bundleAllocations.set(i, 0);
    }

    for (const bRule of bundleRules) {
      const rawScope = String(bRule.scope || '').slice(7).trim();
      const parts = rawScope.split('+').map((s) => s.trim());
      if (parts.length !== 2) continue;
      const [partA, partB] = parts;

      const indicesA = [];
      let qtyA = 0;
      const indicesB = [];
      let qtyB = 0;

      for (let i = 0; i < enrichedItems.length; i++) {
        const it = enrichedItems[i];
        if (matchScopePart(it, partA)) {
          indicesA.push(i);
          qtyA += it.quantity;
        } else if (matchScopePart(it, partB)) {
          indicesB.push(i);
          qtyB += it.quantity;
        }
      }

      const bundleCount = Math.min(qtyA, qtyB);
      if (bundleCount > 0) {
        let remainingA = bundleCount;
        for (const idx of indicesA) {
          const it = enrichedItems[idx];
          const avail = it.quantity - bundleAllocations.get(idx);
          const take = Math.min(remainingA, avail);
          bundleAllocations.set(idx, bundleAllocations.get(idx) + take);
          remainingA -= take;
          if (remainingA <= 0) break;
        }

        let remainingB = bundleCount;
        for (const idx of indicesB) {
          const it = enrichedItems[idx];
          const avail = it.quantity - bundleAllocations.get(idx);
          const take = Math.min(remainingB, avail);
          bundleAllocations.set(idx, bundleAllocations.get(idx) + take);
          remainingB -= take;
          if (remainingB <= 0) break;
        }

        bRule._activeBundleCount = bundleCount;
        bRule._partA = partA;
        bRule._partB = partB;
      }
    }

    const lineDiscounts = new Map();
    const lineCommissions = new Map();
    const bundleBreakdownMap = new Map();
    const itemBreakdownList = [];
    let totalDiscountPaise = 0;
    let totalCommissionPaise = 0;
    let totalMatchedUnits = 0;

    const formatRuleRateLabel = (dType, dVal) => {
      const val = Number(dVal || 0);
      if (String(dType || '').toLowerCase() === 'percentage') {
        return `${val % 1 === 0 ? val : Number(val.toFixed(2))}% off`;
      }
      const inr = val > 10000 ? Math.round(val / 100) : Math.round(val);
      return `₹${inr.toLocaleString('en-IN')} off`;
    };

    const formatBundleScopeLabel = (scope) => {
      const s = String(scope || '').toLowerCase();
      if (s.includes('bottle') && (s.includes('mist') || s.includes('spray'))) {
        return 'Bottle + Mist Bundle';
      }
      return String(scope || 'Bundle').replace(/^bundle:/i, '').replace(/\+/g, ' + ');
    };

    for (let i = 0; i < enrichedItems.length; i++) {
      const { item, matchedRule } = itemMatches[i];
      const key = Number(item.targetLineKey || item.variantId || item.productId || i);
      const bundledUnits = bundleAllocations.get(i) || 0;
      const unbundledUnits = Math.max(0, item.quantity - bundledUnits);

      let itemDiscount = 0;
      let itemCommission = 0;
      let matchedAnything = false;

      if (bundledUnits > 0) {
        matchedAnything = true;
        for (const bRule of bundleRules) {
          if (bRule._activeBundleCount > 0 && (matchScopePart(item, bRule._partA) || matchScopePart(item, bRule._partB))) {
            const bDiscountType = String(bRule.discountType || 'percentage').toLowerCase();
            const bDiscountVal = Number(bRule.discountValue || 0);
            const bundledLineTotal = bundledUnits * item.unitPrice;
            let partDiscount = 0;
            if (bDiscountType === 'percentage') {
              partDiscount = Math.round(bundledLineTotal * (bDiscountVal / 100));
            } else {
              const unitFlat = bDiscountVal > 10000 ? bDiscountVal : bDiscountVal * 100;
              partDiscount = Math.min(bundledLineTotal, bundledUnits * unitFlat);
            }
            itemDiscount += partDiscount;
            const bKey = String(bRule.scope || 'bundle').toLowerCase();
            const prev = bundleBreakdownMap.get(bKey) || {
              type: 'bundle',
              title: formatBundleScopeLabel(bRule.scope),
              rateLabel: formatRuleRateLabel(bDiscountType, bDiscountVal),
              quantity: Number(bRule._activeBundleCount || 1),
              originalPaise: 0,
              discountPaise: 0,
            };
            prev.originalPaise += bundledLineTotal;
            prev.discountPaise += partDiscount;
            bundleBreakdownMap.set(bKey, prev);
            break;
          }
        }
      }

      if (matchedRule) {
        matchedAnything = true;
        if (unbundledUnits > 0) {
          const dType = String(matchedRule.discountType || 'percentage').toLowerCase();
          const dVal = Number(matchedRule.discountValue || 0);
          const unbundledLineTotal = unbundledUnits * item.unitPrice;
          let partDiscount = 0;
          if (dType === 'percentage') {
            partDiscount = Math.round(unbundledLineTotal * (dVal / 100));
          } else {
            const unitFlat = dVal > 10000 ? dVal : dVal * 100;
            partDiscount = Math.min(unbundledLineTotal, unbundledUnits * unitFlat);
          }
          itemDiscount += partDiscount;
          if (partDiscount > 0) {
            itemBreakdownList.push({
              type: 'item',
              title: item.productName || 'Eligible Product',
              rateLabel: formatRuleRateLabel(dType, dVal),
              quantity: unbundledUnits,
              detail: `${unbundledUnits}× · ${formatRuleRateLabel(dType, dVal)}`,
              targetVariantId: key,
              isFromCombo: Boolean(item.isFromCombo),
              originalAmountInr: Math.round(unbundledLineTotal / 100),
              discountAmountInr: Math.round(partDiscount / 100),
              finalAmountInr: Math.max(0, Math.round((unbundledLineTotal - partDiscount) / 100)),
            });
          }
        }

        const cType = String(matchedRule.commissionType || 'flat').toLowerCase();
        const cVal = Number(matchedRule.commissionValue || 0);
        if (cType === 'percentage') {
          itemCommission = Math.round(item.lineTotal * (cVal / 100));
        } else {
          itemCommission = Math.round(cVal * item.quantity);
        }
      }

      itemDiscount = Math.min(item.lineTotal, Math.max(0, itemDiscount));
      itemCommission = Math.max(0, itemCommission);

      if (matchedAnything) {
        totalMatchedUnits += item.quantity;
      }

      lineDiscounts.set(key, (lineDiscounts.get(key) || 0) + itemDiscount);
      lineCommissions.set(key, (lineCommissions.get(key) || 0) + itemCommission);
      totalDiscountPaise += itemDiscount;
      totalCommissionPaise += itemCommission;
    }

    for (const [comboKey, maxPaise] of comboCapByKey.entries()) {
      const cur = lineDiscounts.get(comboKey) || 0;
      if (cur > maxPaise) {
        totalDiscountPaise -= (cur - maxPaise);
        lineDiscounts.set(comboKey, maxPaise);
      }
    }

    if (totalMatchedUnits === 0) {
      return {
        isValid: false,
        error: 'This coupon is not valid for the items in your cart.',
        totalDiscountPaise: 0,
        totalCommissionPaise: 0,
        lineDiscounts: new Map(),
        lineCommissions: new Map(),
        matchingItemCount: 0,
        offerBreakdown: [],
      };
    }

    const offerBreakdown = [
      ...[...bundleBreakdownMap.values()]
        .filter((entry) => entry.discountPaise > 0)
        .map((entry) => ({
          type: 'bundle',
          title: entry.title,
          rateLabel: entry.rateLabel,
          quantity: entry.quantity,
          detail: `${entry.quantity} pair${entry.quantity === 1 ? '' : 's'} · ${entry.rateLabel}`,
          originalAmountInr: Math.round(entry.originalPaise / 100),
          discountAmountInr: Math.round(entry.discountPaise / 100),
          finalAmountInr: Math.max(0, Math.round((entry.originalPaise - entry.discountPaise) / 100)),
        })),
      ...itemBreakdownList,
    ];

    return {
      isValid: true,
      error: null,
      totalDiscountPaise,
      totalCommissionPaise,
      lineDiscounts,
      lineCommissions,
      matchingItemCount: totalMatchedUnits,
      offerBreakdown,
    };
  }

  mountMerchApi.evaluateMerchCouponPricing = evaluateMerchCouponPricing;
  mountMerchApi.parseCouponScopeRules = parseCouponScopeRules;

  function signPrivateCouponTrackingProof({ couponId, couponCode, trackingSlug }) {
    if (!JWT_SECRET || !jwt) return '';
    return jwt.sign(
      {
        kind: 'private_coupon_tracking',
        couponId: Number(couponId),
        couponCode: normalizeMerchCouponCode(couponCode),
        trackingSlug: String(trackingSlug || '').trim(),
      },
      JWT_SECRET,
      { expiresIn: '30d' }
    );
  }

  function verifyPrivateCouponTrackingProof(rawToken, coupon) {
    if (!rawToken || !JWT_SECRET || !jwt || !coupon) return false;
    if (String(coupon.portal || 'booking').trim().toLowerCase() !== 'merch') return false;
    if (String(coupon.couponType || coupon.coupon_type || '').trim().toLowerCase() !== 'private') return false;
    const dbSlug = String(coupon.trackingSlug || coupon.tracking_slug || '').trim().toLowerCase();
    if (!dbSlug) return false;
    try {
      const decoded = jwt.verify(String(rawToken), JWT_SECRET);
      return Boolean(
        decoded &&
        decoded.kind === 'private_coupon_tracking' &&
        Number(decoded.couponId) === Number(coupon.id) &&
        normalizeMerchCouponCode(decoded.couponCode) === normalizeMerchCouponCode(coupon.code) &&
        String(decoded.trackingSlug || '').trim().toLowerCase() === dbSlug
      );
    } catch {
      return false;
    }
  }

  function countSuccessfulGuestMerchCouponOrders(couponId) {
    try {
      const row = db.prepare(`
        SELECT COUNT(*) AS total
        FROM merch_orders
        WHERE coupon_id = ?
          AND customer_user_id IS NULL
          AND discount_amount > 0
          AND (payment_status = 'paid' OR (payment_method = 'cod' AND payment_status IN ('cod_pending', 'paid')))
          AND status NOT IN ('cancelled', 'refunded', 'payment_failed')
      `).get(Number(couponId));
      return Number(row?.total || 0);
    } catch {
      return 0;
    }
  }

  function hasSuccessfulMerchCouponOrderForCustomer({ couponId, userId, userEmail, customerPhone }) {
    const numUserId = Number(userId || 0);
    const normalizedEmail = String(userEmail || '').trim().toLowerCase();
    const isRealCustomerEmail = Boolean(normalizedEmail && !normalizedEmail.endsWith('@h2houseofhealth.local'));
    const rawPhoneDigits = String(customerPhone || '').replace(/\D/g, '');
    const normalizedPhoneTail = rawPhoneDigits.length >= 10 ? rawPhoneDigits.slice(-10) : rawPhoneDigits;
    if (!numUserId && !isRealCustomerEmail && !normalizedPhoneTail) return false;
    try {
      const rows = db.prepare(`
        SELECT customer_user_id AS customerUserId, customer_email AS customerEmail,
               guest_email AS guestEmail, customer_phone AS customerPhone, guest_phone AS guestPhone
        FROM merch_orders
        WHERE coupon_id = ?
          AND discount_amount > 0
          AND (payment_status = 'paid' OR (payment_method = 'cod' AND payment_status IN ('cod_pending', 'paid')))
          AND status NOT IN ('cancelled', 'refunded', 'payment_failed')
      `).all(Number(couponId));
      return rows.some((row) => {
        if (numUserId > 0 && Number(row.customerUserId || 0) === numUserId) return true;
        if (isRealCustomerEmail) {
          const cEmail = String(row.customerEmail || '').trim().toLowerCase();
          const gEmail = String(row.guestEmail || '').trim().toLowerCase();
          if (cEmail === normalizedEmail || gEmail === normalizedEmail) return true;
          return false;
        }
        if (numUserId === 0 && normalizedPhoneTail) {
          for (const p of [row.customerPhone, row.guestPhone]) {
            const digits = String(p || '').replace(/\D/g, '');
            const tail = digits.length >= 10 ? digits.slice(-10) : digits;
            if (tail && tail === normalizedPhoneTail) return true;
          }
        }
        return false;
      });
    } catch {
      return false;
    }
  }

  function recordGuestCouponUsedByEmail(couponId, rawEmail) {
    const email = String(rawEmail || '').trim().toLowerCase();
    if (!Number.isInteger(Number(couponId)) || !email || email.endsWith('@h2houseofhealth.local')) return;
    try {
      const row = db.prepare('SELECT used_by FROM coupons WHERE id = ?').get(Number(couponId));
      if (!row) return;
      let existing = [];
      try {
        existing = JSON.parse(row.used_by || '[]');
      } catch {
        existing = [];
      }
      const usedBySet = new Set(Array.isArray(existing) ? existing.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean) : []);
      if (usedBySet.has(email)) return;
      usedBySet.add(email);
      db.prepare('UPDATE coupons SET used_by = ? WHERE id = ?').run(JSON.stringify(Array.from(usedBySet)), Number(couponId));
    } catch {}
  }

  function validateMerchCouponForUser(args) {
    if (typeof validateCouponForUser !== 'function') {
      return { error: 'Coupon validation is unavailable.' };
    }
    const items = Array.isArray(args.items) ? args.items : [];
    const productIds = Array.isArray(args.productIds) && args.productIds.length > 0
      ? args.productIds
      : items.map(it => Number(it.productId || it.product_id)).filter(id => Number.isInteger(id) && id > 0);
    const productLineTotals = args.productLineTotals && Object.keys(args.productLineTotals).length > 0
      ? { ...args.productLineTotals }
      : {};
    if (Object.keys(productLineTotals).length === 0 && items.length > 0) {
      items.forEach(it => {
        const pid = Number(it.productId || it.product_id);
        if (pid) {
          const itemPricePaise = Number(it.lineTotal || (Number(it.unitPrice || it.price || 0) * (Number(it.unitPrice || it.price || 0) < 100000 ? 100 : 1) * Number(it.quantity || 1)) || 0);
          productLineTotals[pid] = (productLineTotals[pid] || 0) + itemPricePaise;
        }
      });
    }
    const variantLineTotals = args.variantLineTotals && Object.keys(args.variantLineTotals).length > 0
      ? { ...args.variantLineTotals }
      : {};
    if (Object.keys(variantLineTotals).length === 0 && items.length > 0) {
      items.forEach(it => {
        const vid = Number(it.variantId || it.variant_id);
        if (vid) {
          const itemPricePaise = Number(it.lineTotal || (Number(it.unitPrice || it.price || 0) * (Number(it.unitPrice || it.price || 0) < 100000 ? 100 : 1) * Number(it.quantity || 1)) || 0);
          variantLineTotals[vid] = (variantLineTotals[vid] || 0) + itemPricePaise;
        }
      });
    }
    const candidateCoupon = typeof getCouponByCode === 'function' ? getCouponByCode(args.code) : null;
    const hasValidPrivateTrackingProof = verifyPrivateCouponTrackingProof(args.privateTrackingProofToken, candidateCoupon);
    const enrichedArgs = {
      ...args,
      productIds,
      productLineTotals,
      variantLineTotals,
    };
    const result = validateCouponForUser({
      ...enrichedArgs,
      appliesTo: 'merch',
      portal: 'merch',
      allowPrivateTrackingBypass: hasValidPrivateTrackingProof,
    });
    if (result?.error || !result?.coupon) return result;

    if (['private', 'public', 'seasonal', 'festival', 'first_purchase', 'influencer'].includes(result.coupon.couponType) && result.coupon.portal === 'merch') {
      const loggedInCount = Number(db.prepare('SELECT COUNT(*) AS total FROM coupon_redemptions WHERE coupon_id = ?').get(Number(result.coupon.id))?.total || 0);
      const guestCount = countSuccessfulGuestMerchCouponOrders(result.coupon.id);
      if (Number.isFinite(result.coupon.maxRedemptions) && result.coupon.maxRedemptions > 0 && (loggedInCount + guestCount) >= result.coupon.maxRedemptions) {
        return { error: 'This coupon has reached its maximum usage limit.' };
      }
    }

    if (hasValidPrivateTrackingProof) {
      if (hasSuccessfulMerchCouponOrderForCustomer({
        couponId: result.coupon.id,
        userId: args.userId,
        userEmail: args.userEmail,
        customerPhone: args.customerPhone,
      })) {
        return { error: 'You have already used this coupon.' };
      }
      result.privateTrackingLinkApplied = true;
    }

    if (result.coupon.influencerId) {
      const influencer = db.prepare('SELECT active, name FROM merch_influencers WHERE id = ?').get(Number(result.coupon.influencerId));
      if (!influencer || Number(influencer.active) !== 1) {
        return { error: 'This influencer coupon is no longer active.' };
      }
      if (influencer.name && !result.coupon.influencerName) {
        result.coupon.influencerName = influencer.name;
      }
    }

    // Resolve campaign linked to this coupon or provided in args
    let campaign = null;
    const isInfluencerCoupon = Boolean(Number(result.coupon?.influencerId || 0) > 0 || String(result.coupon?.couponType || '').toLowerCase() === 'influencer');
    const couponCode = normalizeMerchCouponCode(result.coupon?.code);
    const couponId = Number(result.coupon?.id || 0);

    // Only match campaigns that belong specifically to the coupon being validated
    if (couponId > 0 || couponCode) {
      if (args.campaignId) {
        campaign = db.prepare(`
          SELECT c.id, c.slug, c.name, c.target_product_id AS targetProductId, c.target_variant_id AS targetVariantId,
                 c.target_variant_ids AS targetVariantIds,
                 v.color AS variantColor, v.size AS variantSize, p.name AS productName,
                 i.name AS influencerName
          FROM merch_campaigns c
          LEFT JOIN merch_influencers i ON i.id = c.influencer_id
          LEFT JOIN merch_variants v ON v.id = c.target_variant_id
          LEFT JOIN merch_products p ON p.id = c.target_product_id
          WHERE c.id = ? AND c.is_active = 1 AND (c.coupon_id = ? OR LOWER(TRIM(c.coupon_code)) = LOWER(TRIM(?)))
        `).get(Number(args.campaignId), couponId, couponCode);
      }
      if (!campaign && args.campaignSlug) {
        campaign = db.prepare(`
          SELECT c.id, c.slug, c.name, c.target_product_id AS targetProductId, c.target_variant_id AS targetVariantId,
                 c.target_variant_ids AS targetVariantIds,
                 v.color AS variantColor, v.size AS variantSize, p.name AS productName,
                 i.name AS influencerName
          FROM merch_campaigns c
          LEFT JOIN merch_influencers i ON i.id = c.influencer_id
          LEFT JOIN merch_variants v ON v.id = c.target_variant_id
          LEFT JOIN merch_products p ON p.id = c.target_product_id
          WHERE LOWER(c.slug) = LOWER(?) AND c.is_active = 1
        `).get(String(args.campaignSlug).trim());
      }
      if (!campaign && isInfluencerCoupon) {
        campaign = db.prepare(`
          SELECT c.id, c.slug, c.name, c.target_product_id AS targetProductId, c.target_variant_id AS targetVariantId,
                 c.target_variant_ids AS targetVariantIds,
                 v.color AS variantColor, v.size AS variantSize, p.name AS productName,
                 i.name AS influencerName
          FROM merch_campaigns c
          LEFT JOIN merch_influencers i ON i.id = c.influencer_id
          LEFT JOIN merch_variants v ON v.id = c.target_variant_id
          LEFT JOIN merch_products p ON p.id = c.target_product_id
          WHERE (c.coupon_id = ? OR LOWER(TRIM(c.coupon_code)) = LOWER(TRIM(?)) OR c.influencer_id = ?) AND c.is_active = 1
          ORDER BY c.id DESC
          LIMIT 1
        `).get(couponId, couponCode, Number(result.coupon?.influencerId || 0));
      }
    }

    const campaignVariantIds = campaign ? parseCampaignVariantIds(campaign) : [];
    let targetVariants = [];
    let allProductVariants = [];
    if (campaign && campaign.targetProductId) {
      allProductVariants = db.prepare('SELECT id, sku, color, size, price FROM merch_variants WHERE product_id = ? AND is_active = 1').all(campaign.targetProductId);
      const varMap = new Map(allProductVariants.map((v) => [v.id, v]));
      targetVariants = campaignVariantIds.map((id) => varMap.get(id)).filter(Boolean);
    }
    const variantScopeMessage = campaign
      ? formatVariantScopeMessage(targetVariants, allProductVariants.length, campaign.productName || 'bottle')
      : '';

    if (result.coupon && !result.coupon.scopeRules && (result.coupon.scope_rules_json || result.coupon.scopeRulesJson)) {
      result.coupon.scopeRules = parseCouponScopeRules(result.coupon.scope_rules_json || result.coupon.scopeRulesJson);
    }
    const hasScopeRules = Boolean(result.coupon?.scopeRules && result.coupon.scopeRules.length > 0);

    if (hasScopeRules) {
      const pricing = evaluateMerchCouponPricing(result.coupon, items, { subtotalAmountPaise: args.subtotalAmountPaise, db });
      if (pricing.error) {
        return { error: pricing.error };
      }
      const subtotalPaise = Math.max(0, Math.round(Number(args.subtotalAmountPaise || result.originalAmountPaise || 0))) || items.reduce((sum, it) => sum + (Number(it.lineTotal) || (Number(it.unitPrice || it.price || 0) * Number(it.quantity || 1))), 0);

      result.discountAmountPaise = pricing.totalDiscountPaise;
      result.finalAmountPaise = Math.max(0, subtotalPaise - pricing.totalDiscountPaise);
      result.totalDiscountPaise = pricing.totalDiscountPaise;
      result.totalCommissionPaise = pricing.totalCommissionPaise;
      result.lineDiscounts = pricing.lineDiscounts;
      result.lineCommissions = pricing.lineCommissions;
      result.scopePricing = pricing;

      if (result.coupon) {
        result.coupon.influencerName = campaign?.influencerName || result.coupon.influencerName || '';
        result.coupon.campaignSlug = campaign?.slug || args.campaignSlug || '';
        result.coupon.targetVariantIds = [];
        result.coupon.targetVariants = [];
        result.coupon.allProductVariantsCount = null;
        result.coupon.variantScopeMessage = '';
        result.coupon.targetProductName = '';
      }
      return result;
    }

    const isRyan = isRyanAttribution({
      coupon: result.coupon,
      influencerId: result.coupon?.influencerId,
      campaignSlug: args.campaignSlug,
      campaignId: args.campaignId,
    });

    if (isRyan) {
      const pricing = getRyanPricing(items);
      if (pricing.bottleQty + pricing.mistQty + pricing.comboBundleCount === 0) {
        return { error: 'This coupon is only valid for the Hydrogen Water Bottle or Hydrogen Mist.' };
      }
      const subtotalPaise = Math.max(0, Math.round(Number(args.subtotalAmountPaise || 0)));

      result.discountAmountPaise = pricing.individualDiscountPaise + pricing.ryanExtraBundleDiscountPaise;
      result.finalAmountPaise = Math.max(0, subtotalPaise - pricing.bundleDiscountPaise - pricing.individualDiscountPaise);
      result.bundleDiscountPaise = pricing.bundleDiscountPaise;
      result.ryanCommissionPaise = pricing.commissionPaise;
      result.totalBottles = pricing.bottleQty;
      result.totalMists = pricing.mistQty;
      result.bundleCount = pricing.bundleCount;
      result.individualBottleCount = pricing.extraBottles;
      result.individualMistCount = pricing.extraMists;
      result.offerBreakdown = [
        ...(pricing.bundleCount > 0 ? [{
          type: 'ryan_bundle',
          title: 'Ryan Bottle + Mist Bonus',
          rateLabel: '₹1,748 off / pair',
          quantity: pricing.bundleCount,
          detail: `${pricing.bundleCount} pair${pricing.bundleCount === 1 ? '' : 's'} · ₹1,149 Bottle + ₹599 Mist`,
          discountAmountInr: Math.round(Number(pricing.ryanExtraBundleDiscountPaise || 0) / 100),
        }] : []),
        ...(pricing.extraBottles > 0 ? [{
          type: 'ryan_bottle',
          title: 'Ryan Bottle Discount',
          rateLabel: '₹1,149 off / bottle',
          quantity: pricing.extraBottles,
          detail: `${pricing.extraBottles}× standalone bottle · ₹1,149 off each`,
          discountAmountInr: pricing.extraBottles * Math.round(RYAN_BOTTLE_DISCOUNT_PAISE / 100),
        }] : []),
        ...(pricing.extraMists > 0 ? [{
          type: 'ryan_mist',
          title: 'Ryan Mist Discount',
          rateLabel: '₹599 off / mist',
          quantity: pricing.extraMists,
          detail: `${pricing.extraMists}× standalone mist · ₹599 off each`,
          discountAmountInr: pricing.extraMists * Math.round(RYAN_MIST_DISCOUNT_PAISE / 100),
        }] : []),
      ];

      if (result.coupon) {
        result.coupon.influencerName = campaign?.influencerName || result.coupon.influencerName || 'Ryan';
        result.coupon.campaignSlug = campaign?.slug || args.campaignSlug || '';
        result.coupon.targetVariantIds = campaignVariantIds;
        result.coupon.targetVariants = targetVariants;
        result.coupon.allProductVariantsCount = allProductVariants.length;
        result.coupon.variantScopeMessage = variantScopeMessage;
        result.coupon.targetProductName = campaign?.productName || 'H2 Water Bottle';
      }
      return result;
    }

    const couponAppliesTo = String(result?.coupon?.appliesTo || '').trim().toLowerCase();
    const isGeneralMerchCoupon = !isInfluencerCoupon && ['all', 'merch'].includes(couponAppliesTo);
    const hasCategoryOrProductScope = couponAppliesTo.startsWith('category:') || couponAppliesTo.startsWith('product:') || couponAppliesTo.startsWith('variant:');

    if (!isGeneralMerchCoupon && campaign && campaignVariantIds.length > 0 && !hasCategoryOrProductScope) {
      const cartVariantIds = (Array.isArray(args.variantIds) ? args.variantIds : []).map((id) => Number(id));
      const matchingVariantIds = campaignVariantIds.filter((id) => cartVariantIds.includes(id));

      if (matchingVariantIds.length === 0) {
        let variantLabel = [campaign.variantColor, campaign.variantSize].filter(Boolean).join(' ');
        if (targetVariants.length > 1) {
          variantLabel = targetVariants.map((v) => [v.color, v.size].filter(Boolean).join(' ')).join(' / ');
        }
        return {
          error: `This coupon is only valid for the ${variantLabel || 'selected'} variant(s) of ${campaign.productName || 'the product'}.`,
        };
      }

      // If matching variants are in the cart, calculate discount ONLY on matching variants' line total
      const matchingVariantsSubtotalPaise = matchingVariantIds.reduce((sum, vid) => sum + Number(args.variantLineTotals?.[vid] || 0), 0);
      if (matchingVariantsSubtotalPaise > 0) {
        let recalculatedDiscountPaise = 0;
        const discountType = String(result.coupon.discountType || '').trim().toLowerCase();
        const discountValue = Number(result.coupon.discountValue || 0);

        if (discountType === 'percentage') {
          recalculatedDiscountPaise = Math.round(matchingVariantsSubtotalPaise * (discountValue / 100));
        } else if (discountType === 'flat' || discountType === 'fixed') {
          recalculatedDiscountPaise = Math.min(matchingVariantsSubtotalPaise, Math.round(discountValue * 100));
        } else {
          recalculatedDiscountPaise = Math.min(matchingVariantsSubtotalPaise, Number(result.discountAmountPaise || 0));
        }

        result.discountAmountPaise = recalculatedDiscountPaise;
        result.finalAmountPaise = Math.max(0, Number(args.subtotalAmountPaise || 0) - recalculatedDiscountPaise);
        if (result.coupon) {
          result.coupon.targetVariantIds = campaignVariantIds;
          result.coupon.targetVariants = targetVariants;
          result.coupon.allProductVariantsCount = allProductVariants.length;
          result.coupon.targetVariantId = matchingVariantIds[0] || campaignVariantIds[0];
          result.coupon.targetVariantName = campaign.variantColor || 'selected';
          result.coupon.influencerName = campaign.influencerName || result.coupon.influencerName || '';
          result.coupon.variantScopeMessage = variantScopeMessage;
          result.coupon.targetProductName = campaign.productName || '';
        }
      }
    }

    return result;
  }

  function getMerchCommissionSnapshot(coupon, items = [], attribution = {}) {
    if (
      coupon?.couponType === 'friends_family' ||
      coupon?.coupon_type === 'friends_family' ||
      coupon?.couponType === 'private' ||
      coupon?.coupon_type === 'private' ||
      attribution?.attributionType === 'friends_family' ||
      attribution?.attributionType === 'private'
    ) {
      return { total: 0, byProduct: new Map() };
    }
    if (coupon && !coupon.scopeRules && (coupon.scope_rules_json || coupon.scopeRulesJson)) {
      coupon.scopeRules = parseCouponScopeRules(coupon.scope_rules_json || coupon.scopeRulesJson);
    }
    const hasScopeRules = Boolean(coupon?.scopeRules && coupon.scopeRules.length > 0);
    if (hasScopeRules) {
      const pricing = evaluateMerchCouponPricing(coupon, items, { db });
      return { total: pricing.totalCommissionPaise, byProduct: pricing.lineCommissions };
    }

    const isRyan = attribution.forceRyan || isRyanAttribution({ coupon, ...attribution });
    if (isRyan) {
      const lineCommissions = new Map();
      for (const item of (items || [])) {
        const qty = Math.max(0, Number(item.quantity || 0));
        let perUnit = 0;
        if (isBottleMistComboItem(item)) {
          perUnit = RYAN_BOTTLE_COMMISSION_PAISE + RYAN_MIST_COMMISSION_PAISE;
        } else {
          const { isBottle, isMist } = classifyRyanItem(item);
          perUnit = isBottle ? RYAN_BOTTLE_COMMISSION_PAISE : (isMist ? RYAN_MIST_COMMISSION_PAISE : 0);
        }
        const key = Number(item.variantId || item.id);
        lineCommissions.set(key, (lineCommissions.get(key) || 0) + qty * perUnit);
      }
      return { total: getRyanPricing(items).commissionPaise, byProduct: lineCommissions };
    }

    if (!coupon?.influencerId && !attribution?.influencerId) return { total: 0, byProduct: new Map() };
    const infCoupon = coupon || {};
    const commissionType = String(infCoupon.commissionType || infCoupon.commission_type || 'flat').toLowerCase();
    const fallback = Math.max(0, Math.round(Number(infCoupon.commissionPerOrderPaise || infCoupon.commission_per_order_paise || 0)));
    const commissionRate = Number(infCoupon.commissionRate || infCoupon.commission_rate || 0);
    const lineCommissions = new Map();
    let total = 0;
    if (commissionType === 'percentage' || commissionType === '%') {
      const orderSubtotalPaise = items.reduce((sum, item) => sum + Math.max(0, Math.round(Number(item.lineTotal || 0))), 0);
      total = Math.round(orderSubtotalPaise * (commissionRate / 100));
      for (const item of items) {
        const itemLineTotal = Math.max(0, Math.round(Number(item.lineTotal || 0)));
        lineCommissions.set(Number(item.variantId), Math.round(itemLineTotal * (commissionRate / 100)));
      }
    } else {
      total = items.length ? fallback : 0;
      for (const item of items) {
        lineCommissions.set(Number(item.variantId), fallback);
      }
    }
    return { total, byProduct: lineCommissions };
  }

  function getActiveBottleMistComboPricePaise() {
    const combos = db.prepare(`
      SELECT p.id, p.slug, p.base_price,
             COALESCE((
               SELECT MIN(v.price)
               FROM merch_variants v
               WHERE v.product_id = p.id AND v.is_active = 1
             ), p.base_price) AS selling_price
      FROM merch_products p
      WHERE p.is_combo = 1 AND p.is_active = 1 AND p.deleted_at IS NULL
      ORDER BY CASE WHEN LOWER(p.slug) = 'h2-bottle-merch-combo' THEN 0 ELSE 1 END, p.id ASC
    `).all();
    for (const combo of combos) {
      const comps = db.prepare(`
        SELECT p.id AS productId, p.name AS productName, p.category
        FROM merch_combo_items ci
        JOIN merch_products p ON p.id = ci.component_product_id AND p.is_active = 1 AND p.deleted_at IS NULL
        WHERE ci.combo_product_id = ?
      `).all(Number(combo.id));
      if (comps.length !== 2) continue;
      let hasBottle = false;
      let hasMist = false;
      for (const comp of comps) {
        const cls = classifyRyanItem(comp);
        if (cls.isBottle) hasBottle = true;
        else if (cls.isMist) hasMist = true;
      }
      if (hasBottle && hasMist) {
        return Math.max(0, Math.round(Number(combo.selling_price || 0)));
      }
    }
    return 3299000;
  }

  function getMerchBundleDiscountPaise(bundleCode, items = []) {
    const pricing = getRyanPricing(items);
    const bundleCount = Math.max(0, Number(pricing.bundleCount || 0));
    if (bundleCount <= 0) return 0;
    const pairSubtotalPaise = Math.max(0, Math.round(Number(pricing.bundleSubtotalPaise || 0)));
    const comboSellingPricePaise = getActiveBottleMistComboPricePaise();
    if (comboSellingPricePaise <= 0) return 0;
    const targetBundleTotalPaise = bundleCount * comboSellingPricePaise;
    if (targetBundleTotalPaise >= pairSubtotalPaise) return 0;
    return Math.max(0, pairSubtotalPaise - targetBundleTotalPaise);
  }

  function recordMerchCouponRedemption(payload) {
    if (typeof recordCouponRedemption !== 'function') return;
    recordCouponRedemption(payload);
  }

  function buildMerchCouponPreview(result) {
    const discountAmountPaise = Math.max(0, Math.round(Number(result?.discountAmountPaise || 0)));
    const originalAmountPaise = Math.max(0, Math.round(Number(result?.originalAmountPaise || 0)));
    const finalAmountPaise = Math.max(0, Math.round(Number(result?.finalAmountPaise || 0)));
    const rawLineDiscounts = result?.lineDiscounts instanceof Map
      ? result.lineDiscounts
      : (result?.scopePricing?.lineDiscounts instanceof Map ? result.scopePricing.lineDiscounts : null);
    const lineDiscountsInr = {};
    if (rawLineDiscounts) {
      for (const [k, paise] of rawLineDiscounts.entries()) {
        const inr = Math.round(Number(paise || 0) / 100);
        if (inr > 0) lineDiscountsInr[String(k)] = inr;
      }
    }
    return {
      code: result?.coupon?.code || result?.couponCode || '',
      description: result?.coupon?.description || '',
      discountType: result?.coupon?.discountType || '',
      discountValue: Number(result?.coupon?.discountValue || 0),
      appliesTo: result?.coupon?.appliesTo || 'merch',
      originalAmountInr: Math.round(originalAmountPaise / 100),
      discountAmountInr: Math.round(discountAmountPaise / 100),
      discountAmountExactInr: Number((discountAmountPaise / 100).toFixed(2)),
      payableAmountInr: Math.round(finalAmountPaise / 100),
      payableAmountExactInr: Number((finalAmountPaise / 100).toFixed(2)),
      couponType: result?.coupon?.couponType || '',
      validFrom: result?.coupon?.validFrom || null,
      validTill: result?.coupon?.validTill || null,
      influencerId: result?.coupon?.influencerId || null,
      influencerName: result?.coupon?.influencerName || '',
      influencerHandle: result?.coupon?.influencerHandle || '',
      targetVariantIds: result?.coupon?.targetVariantIds || [],
      targetVariants: result?.coupon?.targetVariants || [],
      allProductVariantsCount: result?.coupon?.allProductVariantsCount || null,
      variantScopeMessage: result?.coupon?.variantScopeMessage || '',
      targetProductName: result?.coupon?.targetProductName || '',
      bundleDiscountInr: Math.round(Number(result?.bundleDiscountPaise || 0) / 100),
      commissionAmountInr: Math.round(Number(result?.ryanCommissionPaise || 0) / 100),
      totalBottles: result?.totalBottles ?? null,
      bundleCount: result?.bundleCount ?? null,
      individualBottleCount: result?.individualBottleCount ?? null,
      hasScopeRules: Boolean(result?.coupon?.scopeRules?.length > 0),
      offerBreakdown: Array.isArray(result?.offerBreakdown)
        ? result.offerBreakdown
        : (Array.isArray(result?.scopePricing?.offerBreakdown) ? result.scopePricing.offerBreakdown : []),
      lineDiscountsInr,
    };
  }

  // ─── Influencer & Friends/Family Tracking Link Routes ───
  function resolveCouponTargetCatalogItems(couponRow) {
    const items = [];
    const unavailableItems = [];
    const seenVariantIds = new Set();
    const seenUnavailableKeys = new Set();

    const pushAvailableItem = (entry) => {
      if (!entry || !entry.variantId || seenVariantIds.has(Number(entry.variantId))) return;
      seenVariantIds.add(Number(entry.variantId));
      items.push(entry);
    };

    const pushUnavailableItem = (entry) => {
      if (!entry) return;
      const key = `${entry.productId || ''}:${entry.variantId || ''}:${entry.reason || ''}`;
      if (seenUnavailableKeys.has(key)) return;
      seenUnavailableKeys.add(key);
      unavailableItems.push(entry);
    };

    const pickDefaultVariantForProduct = (productId) => {
      const product = db.prepare(`
        SELECT id, name, slug, category, is_active, deleted_at
        FROM merch_products
        WHERE id = ?
        LIMIT 1
      `).get(Number(productId));
      if (!product || Number(product.is_active || 0) !== 1 || product.deleted_at) {
        if (product?.name) pushUnavailableItem({ productId: Number(productId), name: product.name, reason: 'inactive' });
        return;
      }
      const variants = db.prepare(`
        SELECT id, product_id AS productId, sku, color, size, price, stock, is_active AS isActive
        FROM merch_variants
        WHERE product_id = ? AND is_active = 1
        ORDER BY CASE WHEN stock > 0 THEN 0 ELSE 1 END ASC, id ASC
      `).all(Number(productId));
      const inStock = variants.find((v) => Number(v.stock || 0) > 0);
      if (!inStock) {
        pushUnavailableItem({ productId: Number(product.id), name: product.name, reason: 'out_of_stock' });
        return;
      }
      pushAvailableItem({
        productId: Number(product.id),
        productName: product.name,
        variantId: Number(inStock.id),
        sku: inStock.sku || '',
        color: inStock.color || '',
        size: inStock.size || '',
        price: Number(inStock.price || 0),
        stock: Number(inStock.stock || 0),
      });
    };

    const resolveSingleScope = (rawScope) => {
      const scope = String(rawScope || '').trim().toLowerCase();
      if (!scope || ['all', 'merch', 'services', 'membership'].includes(scope)) return;

      const prodMatch = scope.match(/^product:([\d,]+)$/);
      if (prodMatch) {
        const prodIds = [...new Set(prodMatch[1].split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))];
        for (const pid of prodIds) {
          pickDefaultVariantForProduct(pid);
        }
        return;
      }

      const varMatch = scope.match(/^variant:([\d,]+)$/);
      if (varMatch) {
        const varIds = [...new Set(varMatch[1].split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))];
        for (const vid of varIds) {
          const vRow = db.prepare(`
            SELECT v.id, v.product_id AS productId, v.sku, v.color, v.size, v.price, v.stock, v.is_active AS isActive,
                   p.name AS productName, p.is_active AS productActive, p.deleted_at AS productDeletedAt
            FROM merch_variants v
            JOIN merch_products p ON p.id = v.product_id
            WHERE v.id = ?
            LIMIT 1
          `).get(vid);
          if (!vRow || Number(vRow.isActive || 0) !== 1 || Number(vRow.productActive || 0) !== 1 || vRow.productDeletedAt) {
            if (vRow?.productName) pushUnavailableItem({ productId: Number(vRow.productId), variantId: vid, name: vRow.productName, reason: 'inactive' });
            continue;
          }
          if (Number(vRow.stock || 0) <= 0) {
            pushUnavailableItem({ productId: Number(vRow.productId), variantId: vid, name: vRow.productName, reason: 'out_of_stock' });
            continue;
          }
          pushAvailableItem({
            productId: Number(vRow.productId),
            productName: vRow.productName,
            variantId: Number(vRow.id),
            sku: vRow.sku || '',
            color: vRow.color || '',
            size: vRow.size || '',
            price: Number(vRow.price || 0),
            stock: Number(vRow.stock || 0),
          });
        }
        return;
      }

      const catMatch = scope.match(/^category:([a-z0-9_\-,]+)$/);
      if (catMatch) {
        const cats = [...new Set(catMatch[1].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))];
        if (cats.length) {
          const placeholders = cats.map(() => '?').join(',');
          const catProds = db.prepare(`
            SELECT id FROM merch_products
            WHERE LOWER(category) IN (${placeholders}) AND is_active = 1 AND deleted_at IS NULL
            ORDER BY id ASC
          `).all(...cats);
          for (const p of catProds) {
            pickDefaultVariantForProduct(p.id);
          }
        }
        return;
      }

      const bundleMatch = scope.match(/^bundle:([a-z0-9_+\-,]+)$/);
      if (bundleMatch) {
        const cats = [...new Set(bundleMatch[1].split(/[+,]/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
        if (cats.length) {
          const placeholders = cats.map(() => '?').join(',');
          const catProds = db.prepare(`
            SELECT id FROM merch_products
            WHERE LOWER(category) IN (${placeholders}) AND is_active = 1 AND deleted_at IS NULL
            ORDER BY id ASC
          `).all(...cats);
          for (const p of catProds) {
            pickDefaultVariantForProduct(p.id);
          }
        }
      }
    };

    resolveSingleScope(couponRow?.applies_to || couponRow?.appliesTo || '');

    const scopeRules = parseCouponScopeRules(couponRow?.scopeRules ?? couponRow?.scopeRulesJson ?? couponRow?.scope_rules_json);
    if (Array.isArray(scopeRules) && scopeRules.length > 0) {
      for (const rule of scopeRules) {
        if (rule?.scope) {
          resolveSingleScope(rule.scope);
        }
      }
    }

    return { items, unavailableItems };
  }

  app.get('/c/:slug', (req, res) => {
    const rawSlug = String(req.params.slug || '').trim();
    if (!rawSlug) {
      return res.redirect('/merch/wellness-products/');
    }
    const campaign = db.prepare(`
      SELECT c.id, c.slug, c.name, c.influencer_id AS influencerId, c.coupon_id AS couponId,
             c.coupon_code AS couponCode, c.target_product_id AS targetProductId,
             c.target_variant_id AS targetVariantId, c.target_variant_ids AS targetVariantIds, c.is_active AS isActive,
             i.name AS influencerName, i.active AS influencerActive,
             cp.is_active AS couponActive, cp.expires_at AS couponExpiresAt, cp.valid_till AS couponValidTill
      FROM merch_campaigns c
      JOIN merch_influencers i ON i.id = c.influencer_id
      JOIN coupons cp ON cp.id = c.coupon_id
      WHERE LOWER(c.slug) = LOWER(?)
      LIMIT 1
    `).get(rawSlug);

    if (campaign) {
      if (Number(campaign.isActive) !== 1 || Number(campaign.influencerActive) !== 1 || Number(campaign.couponActive) !== 1) {
        return res.redirect(`/merch/wellness-products/?coupon_error=inactive&coupon=${encodeURIComponent(campaign.couponCode || rawSlug)}`);
      }

      const expiry = campaign.couponExpiresAt || campaign.couponValidTill;
      if (expiry && new Date(expiry).getTime() < Date.now()) {
        return res.redirect(`/merch/wellness-products/?coupon_error=expired&coupon=${encodeURIComponent(campaign.couponCode || rawSlug)}`);
      }

      try {
        const ip = String(req.headers['x-forwarded-for']?.split(',')[0] || req.socket?.remoteAddress || '').slice(0, 80);
        const userAgent = String(req.headers['user-agent'] || '').slice(0, 500);
        const referer = String(req.headers['referer'] || req.headers['referrer'] || '').slice(0, 500);
        db.prepare(`
          INSERT INTO merch_campaign_clicks (campaign_id, influencer_id, ip_address, user_agent, referer, created_at)
          VALUES (?, ?, ?, ?, ?, datetime('now'))
        `).run(campaign.id, campaign.influencerId, ip, userAgent, referer);
      } catch (clickErr) {
        console.warn('[Campaign Click Error]:', clickErr?.message || clickErr);
      }

      const parsedVariantIds = parseCampaignVariantIds(campaign);
      const attribution = {
        campaignId: campaign.id,
        slug: campaign.slug,
        influencerId: campaign.influencerId,
        influencerName: campaign.influencerName || '',
        couponCode: campaign.couponCode,
        targetProductId: campaign.targetProductId || 11,
        targetVariantId: campaign.targetVariantId || parsedVariantIds[0] || 569,
        targetVariantIds: parsedVariantIds,
        timestamp: Date.now(),
      };
      res.clearCookie(PRIVATE_TRACKING_PROOF_COOKIE, { path: '/' });
      res.cookie('h2_campaign_attribution', JSON.stringify(attribution), {
        maxAge: 30 * 24 * 60 * 60 * 1000,
        sameSite: 'lax',
        path: '/',
        httpOnly: false,
      });

      return res.redirect(`/merch/wellness-products/?campaign=${encodeURIComponent(campaign.slug)}&open_cart=1`);
    }

    // Step 2: Check if slug matches a Friends & Family coupon OR an explicitly tracked Merch Public/Seasonal/Festival/Private/Influencer coupon
    const ffCoupon = db.prepare(`
      SELECT c.id, c.code, c.tracking_slug, c.is_active, c.active, c.valid_from, c.valid_till, c.expires_at,
             c.max_redemptions, c.coupon_type, c.discount_type, c.discount_value, c.description, c.portal,
             c.influencer_id, i.name AS influencer_name, COALESCE(i.active, 1) AS influencer_active
      FROM coupons c
      LEFT JOIN merch_influencers i ON i.id = c.influencer_id
      WHERE (
        (c.coupon_type = 'friends_family' AND (LOWER(c.tracking_slug) = LOWER(?) OR (c.tracking_slug IS NULL AND LOWER(c.code) = LOWER(?))))
        OR
        ((c.coupon_type IN ('private', 'public', 'seasonal', 'festival', 'first_purchase', 'influencer') OR c.influencer_id IS NOT NULL) AND c.portal = 'merch' AND c.tracking_slug IS NOT NULL AND TRIM(c.tracking_slug) != '' AND LOWER(c.tracking_slug) = LOWER(?))
      )
      LIMIT 1
    `).get(rawSlug, rawSlug, rawSlug);

    const isInfluencerTracked = Boolean(ffCoupon && (Number(ffCoupon.influencer_id || 0) > 0 || ffCoupon.coupon_type === 'influencer'));
    if (!ffCoupon || (Number(ffCoupon.is_active ?? ffCoupon.active ?? 0) !== 1) || (isInfluencerTracked && Number(ffCoupon.influencer_active ?? 1) !== 1)) {
      res.clearCookie(PRIVATE_TRACKING_PROOF_COOKIE, { path: '/' });
      res.clearCookie('h2_campaign_attribution', { path: '/' });
      const errCode = ffCoupon ? 'inactive' : 'invalid';
      return res.redirect(`/merch/wellness-products/?coupon_error=${errCode}&coupon=${encodeURIComponent(ffCoupon?.code || rawSlug)}`);
    }

    const ffExpiry = ffCoupon.valid_till || ffCoupon.expires_at;
    if (ffExpiry && new Date(ffExpiry).getTime() < Date.now()) {
      res.clearCookie(PRIVATE_TRACKING_PROOF_COOKIE, { path: '/' });
      res.clearCookie('h2_campaign_attribution', { path: '/' });
      return res.redirect(`/merch/wellness-products/?coupon_error=expired&coupon=${encodeURIComponent(ffCoupon.code || rawSlug)}`);
    }
    if (ffCoupon.valid_from && new Date(ffCoupon.valid_from).getTime() > Date.now()) {
      res.clearCookie(PRIVATE_TRACKING_PROOF_COOKIE, { path: '/' });
      res.clearCookie('h2_campaign_attribution', { path: '/' });
      return res.redirect(`/merch/wellness-products/?coupon_error=not_started&coupon=${encodeURIComponent(ffCoupon.code || rawSlug)}`);
    }

    // Check max_redemptions
    if (Number.isFinite(ffCoupon.max_redemptions) && ffCoupon.max_redemptions > 0) {
      let totalRedemptions = 0;
      try {
        const stats = db.prepare('SELECT COUNT(*) AS total FROM coupon_redemptions WHERE coupon_id = ?').get(ffCoupon.id);
        totalRedemptions = Number(stats?.total || 0);
        if (isInfluencerTracked || ['private', 'public', 'seasonal', 'festival', 'first_purchase'].includes(ffCoupon.coupon_type)) {
          totalRedemptions += countSuccessfulGuestMerchCouponOrders(ffCoupon.id);
        }
      } catch {}
      if (totalRedemptions >= ffCoupon.max_redemptions) {
        res.clearCookie(PRIVATE_TRACKING_PROOF_COOKIE, { path: '/' });
        res.clearCookie('h2_campaign_attribution', { path: '/' });
        return res.redirect(`/merch/wellness-products/?coupon_error=exhausted&coupon=${encodeURIComponent(ffCoupon.code || rawSlug)}`);
      }
    }

    // Record Click in merch_coupon_clicks
    const effectiveSlug = ffCoupon.tracking_slug || ffCoupon.code;
    const isPrivateTracking = ffCoupon.coupon_type === 'private';
    const isPublicTracking = !isInfluencerTracked && ['public', 'seasonal', 'festival', 'first_purchase'].includes(ffCoupon.coupon_type);
    try {
      const rawIp = String(req.headers['x-forwarded-for']?.split(',')[0] || req.socket?.remoteAddress || '').trim();
      const ipHash = rawIp ? crypto.createHash('sha256').update(rawIp + 'h2_clicks_salt_2026').digest('hex') : null;
      const userAgent = String(req.headers['user-agent'] || '').slice(0, 500);
      const referer = String(req.headers['referer'] || req.headers['referrer'] || '').slice(0, 500);

      db.prepare(`
        INSERT INTO merch_coupon_clicks (coupon_id, coupon_code, tracking_slug, ip_hash, user_agent, referer, created_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
      `).run(ffCoupon.id, ffCoupon.code, effectiveSlug, ipHash, userAgent, referer);
    } catch (clickErr) {
      console.warn('[FF Click Error]:', clickErr?.message || clickErr);
    }

    // Preserve influencer attribution when this tracked coupon belongs to an influencer; otherwise explicitly keep NO influencer attribution
    const trackedAttribution = isInfluencerTracked
      ? {
          attributionType: 'influencer',
          couponCode: ffCoupon.code,
          couponId: ffCoupon.id,
          trackingSlug: effectiveSlug,
          influencerId: Number(ffCoupon.influencer_id || 0) || null,
          influencerName: ffCoupon.influencer_name || '',
          timestamp: Date.now(),
        }
      : {
          attributionType: isPrivateTracking ? 'private' : (isPublicTracking ? 'public' : 'friends_family'),
          couponCode: ffCoupon.code,
          couponId: ffCoupon.id,
          trackingSlug: effectiveSlug,
          influencerId: null,
          influencerName: '',
          timestamp: Date.now(),
        };
    res.cookie('h2_campaign_attribution', JSON.stringify(trackedAttribution), {
      maxAge: 30 * 24 * 60 * 60 * 1000,
      sameSite: 'lax',
      path: '/',
      httpOnly: false,
    });

    if (isPrivateTracking) {
      const proofToken = signPrivateCouponTrackingProof({
        couponId: ffCoupon.id,
        couponCode: ffCoupon.code,
        trackingSlug: effectiveSlug,
      });
      if (proofToken) {
        res.cookie(PRIVATE_TRACKING_PROOF_COOKIE, proofToken, {
          maxAge: 30 * 24 * 60 * 60 * 1000,
          sameSite: 'lax',
          path: '/',
          httpOnly: true,
        });
      }
      return res.redirect(`/merch/wellness-products/?coupon=${encodeURIComponent(ffCoupon.code)}&track_slug=${encodeURIComponent(effectiveSlug)}&open_cart=1`);
    }

    res.clearCookie(PRIVATE_TRACKING_PROOF_COOKIE, { path: '/' });
    if (isPublicTracking || isInfluencerTracked) {
      return res.redirect(`/merch/wellness-products/?coupon=${encodeURIComponent(ffCoupon.code)}&track_slug=${encodeURIComponent(effectiveSlug)}&open_cart=1`);
    }
    return res.redirect(`/merch/wellness-products/?coupon=${encodeURIComponent(ffCoupon.code)}&ff_slug=${encodeURIComponent(effectiveSlug)}&open_cart=1`);
  });

  app.get('/api/merch/campaigns/resolve', (req, res) => {
    const rawSlug = String(req.query.slug || '').trim();
    if (!rawSlug) return res.status(400).json({ error: 'Slug is required' });
    const campaign = db.prepare(`
      SELECT c.id, c.slug, c.name, c.influencer_id AS influencerId, c.coupon_id AS couponId,
             c.coupon_code AS couponCode, c.target_product_id AS targetProductId,
             c.target_variant_id AS targetVariantId, c.target_variant_ids AS targetVariantIds, c.is_active AS isActive,
             i.name AS influencerName
      FROM merch_campaigns c
      JOIN merch_influencers i ON i.id = c.influencer_id
      JOIN coupons cp ON cp.id = c.coupon_id
      WHERE LOWER(c.slug) = LOWER(?) AND c.is_active = 1 AND i.active = 1 AND cp.is_active = 1
      LIMIT 1
    `).get(rawSlug);

    if (campaign) {
      const parsedVariantIds = parseCampaignVariantIds(campaign);
      const allProductVariants = db.prepare('SELECT id, sku, color, size, price FROM merch_variants WHERE product_id = ? AND is_active = 1').all(campaign.targetProductId || 11);
      const varMap = new Map(allProductVariants.map((v) => [v.id, v]));
      const targetVariants = parsedVariantIds.map((id) => varMap.get(id)).filter(Boolean);
      const prodRow = db.prepare('SELECT name FROM merch_products WHERE id = ?').get(campaign.targetProductId || 11);

      campaign.targetVariantIds = parsedVariantIds;
      campaign.targetVariants = targetVariants;
      campaign.allProductVariantsCount = allProductVariants.length;
      campaign.targetProductName = prodRow?.name || 'H2 Water Bottle';
      campaign.variantScopeMessage = formatVariantScopeMessage(targetVariants, allProductVariants.length, prodRow?.name || 'bottle');

      return res.json({ campaign });
    }

    // Step 2: Check if slug matches a Friends & Family coupon
    const ffCoupon = db.prepare(`
      SELECT id, code, tracking_slug, description, discount_type, discount_value, is_active, active
      FROM coupons
      WHERE coupon_type = 'friends_family'
        AND (LOWER(tracking_slug) = LOWER(?) OR (tracking_slug IS NULL AND LOWER(code) = LOWER(?)))
        AND (is_active = 1 OR active = 1)
      LIMIT 1
    `).get(rawSlug, rawSlug);

    if (ffCoupon) {
      return res.json({
        campaign: {
          id: null,
          slug: ffCoupon.tracking_slug || ffCoupon.code,
          name: ffCoupon.description || 'Friends & Family Offer',
          couponCode: ffCoupon.code,
          attributionType: 'friends_family',
          influencerId: null,
          influencerName: '',
          discountType: ffCoupon.discount_type,
          discountValue: ffCoupon.discount_value,
        }
      });
    }

    return res.status(404).json({ error: 'Campaign not found or inactive' });
  });

  app.get('/api/merch/coupons/resolve-tracking', (req, res) => {
    const rawSlug = String(req.query.slug || '').trim();
    const rawCoupon = String(req.query.coupon || '').trim();
    const lookup = rawSlug || rawCoupon;
    if (!lookup) {
      return res.status(400).json({ valid: false, reason: 'missing', message: 'Tracking slug or coupon code is required.' });
    }

    const couponRow = db.prepare(`
      SELECT c.*, i.name AS influencer_name, COALESCE(i.active, 1) AS influencer_active
      FROM coupons c
      LEFT JOIN merch_influencers i ON i.id = c.influencer_id
      WHERE (
        (c.tracking_slug IS NOT NULL AND TRIM(c.tracking_slug) != '' AND LOWER(c.tracking_slug) = LOWER(?))
        OR LOWER(c.code) = LOWER(?)
      )
      AND (c.portal = 'merch' OR c.coupon_type = 'friends_family')
      ORDER BY CASE WHEN LOWER(COALESCE(c.tracking_slug, '')) = LOWER(?) THEN 0 ELSE 1 END ASC, c.id DESC
      LIMIT 1
    `).get(lookup, rawCoupon || lookup, lookup);

    if (!couponRow) {
      return res.json({ valid: false, reason: 'invalid', message: 'This offer link is invalid or no longer available.', couponCode: rawCoupon || lookup });
    }

    const isInfluencerTracked = Boolean(Number(couponRow.influencer_id || 0) > 0 || couponRow.coupon_type === 'influencer');
    if (Number(couponRow.is_active ?? couponRow.active ?? 0) !== 1 || (isInfluencerTracked && Number(couponRow.influencer_active ?? 1) !== 1)) {
      return res.json({ valid: false, reason: 'inactive', message: `Coupon ${couponRow.code} is currently inactive.`, couponCode: couponRow.code });
    }

    const expiry = couponRow.valid_till || couponRow.expires_at;
    if (expiry && new Date(expiry).getTime() < Date.now()) {
      return res.json({ valid: false, reason: 'expired', message: `Coupon ${couponRow.code} has expired.`, couponCode: couponRow.code });
    }
    if (couponRow.valid_from && new Date(couponRow.valid_from).getTime() > Date.now()) {
      return res.json({ valid: false, reason: 'not_started', message: `Coupon ${couponRow.code} is not active yet.`, couponCode: couponRow.code });
    }

    if (Number.isFinite(couponRow.max_redemptions) && couponRow.max_redemptions > 0) {
      let totalRedemptions = 0;
      try {
        const stats = db.prepare('SELECT COUNT(*) AS total FROM coupon_redemptions WHERE coupon_id = ?').get(couponRow.id);
        totalRedemptions = Number(stats?.total || 0);
        if (isInfluencerTracked || ['private', 'public', 'seasonal', 'festival', 'first_purchase'].includes(couponRow.coupon_type)) {
          totalRedemptions += countSuccessfulGuestMerchCouponOrders(couponRow.id);
        }
      } catch {}
      if (totalRedemptions >= couponRow.max_redemptions) {
        return res.json({ valid: false, reason: 'exhausted', message: `Coupon ${couponRow.code} has reached its redemption limit.`, couponCode: couponRow.code });
      }
    }

    const { items, unavailableItems } = resolveCouponTargetCatalogItems(couponRow);
    const effectiveSlug = couponRow.tracking_slug || couponRow.code;

    return res.json({
      valid: true,
      coupon: {
        id: Number(couponRow.id),
        code: couponRow.code,
        trackingSlug: effectiveSlug,
        couponType: couponRow.coupon_type || 'public',
        discountType: couponRow.discount_type || 'percentage',
        discountValue: Number(couponRow.discount_value || 0),
        appliesTo: couponRow.applies_to || 'merch',
        description: couponRow.description || '',
        influencerId: Number(couponRow.influencer_id || 0) || null,
        influencerName: couponRow.influencer_name || '',
      },
      items,
      unavailableItems,
    });
  });

  app.get('/api/merch/products', (req, res) => {
    const hypeByProductId = new Map(
      getMerchHypeRows().map((row) => [Number(row.productId), getMerchHypeLabel(row)])
    );
    res.json(loadMerchProductCatalog({ includeInactive: false }).map((product) => ({
      ...product,
      hypeLabel: hypeByProductId.get(Number(product.id)) || '',
    })));
  });

  app.get('/api/ryan/products/:idOrSlug', (req, res) => {
    const rawKey = String(req.params.idOrSlug || '').trim();
    if (!rawKey) return res.status(400).json({ error: 'Product identifier is required' });
    const normalizedKey = rawKey.toLowerCase();
    const hypeByProductId = new Map(
      getMerchHypeRows().map((row) => [Number(row.productId), getMerchHypeLabel(row)])
    );
    const catalog = loadMerchProductCatalog({ includeInactive: false });
    let matched = catalog.find((p) => {
      if (/^\d+$/.test(rawKey) && Number(p.id) === Number(rawKey)) return true;
      return String(p.slug || '').trim().toLowerCase() === normalizedKey;
    });
    if (!matched && (normalizedKey === 'bottle' || normalizedKey === 'mist')) {
      matched = catalog.find((p) => {
        const cat = String(p.category || '').toLowerCase();
        const name = String(p.name || '').toLowerCase();
        const slug = String(p.slug || '').toLowerCase();
        const isCombo = Number(p.isCombo || p.is_combo || 0) === 1;
        if (isCombo) return false;
        if (normalizedKey === 'bottle') return cat.includes('bottle') || name.includes('bottle') || slug.includes('bottle');
        return cat.includes('mist') || cat.includes('spray') || name.includes('mist') || slug.includes('mist');
      });
    }
    if (!matched) {
      return res.status(404).json({ error: 'Product not found' });
    }
    return res.json({
      product: {
        ...matched,
        hypeLabel: hypeByProductId.get(Number(matched.id)) || '',
      },
    });
  });

  // Public promotional catalog. HYPE is deliberately separate from sales and
  // order statistics: admins control this merchandising section directly.
  app.get('/api/merch/trending-products', (req, res) => {
    const catalogById = new Map(
      loadMerchProductCatalog({ includeInactive: false }).map((product) => [Number(product.id), product])
    );
    const products = getMerchHypeRows().map((row) => ({
      ...(catalogById.get(Number(row.productId)) || {}),
      hypeLabel: getMerchHypeLabel(row),
    })).filter((product) => product.id);
    res.json(products);
  });

  function getMerchPurchaseVariant(variantId) {
    const variant = db.prepare(`
      SELECT v.*, p.name AS product_name, p.gst_rate, p.is_combo, p.category
      FROM merch_variants v
      JOIN merch_products p ON p.id = v.product_id
      WHERE v.id = ? AND v.is_active = 1 AND p.is_active = 1 AND p.deleted_at IS NULL
    `).get(Number(variantId));
    if (!variant) return null;
    const components = Number(variant.is_combo || 0) === 1
      ? db.prepare(`
          SELECT ci.component_variant_id AS variantId, ci.quantity, v.stock,
                 v.sku, v.size, v.color, p.name AS productName
          FROM merch_combo_items ci
          JOIN merch_variants v ON v.id = ci.component_variant_id AND v.is_active = 1
          JOIN merch_products p ON p.id = ci.component_product_id AND p.is_active = 1 AND p.deleted_at IS NULL
          WHERE ci.combo_product_id = ?
          ORDER BY ci.id ASC
        `).all(Number(variant.product_id))
      : [];
    if (Number(variant.is_combo || 0) === 1 && !components.length) return null;
    const stock = Number(variant.stock || 0);
    return { variant, components, stock };
  }

  /**
   * Rejects customer checkout payloads that attempt to override admin-configured
   * combo constituent variants.
   */
  function validateComboItemPayload(item, purchase) {
    if (!purchase || Number(purchase.variant?.is_combo || 0) !== 1) return null;
    const requestedOverrides = item?.comboItems || item?.components || item?.constituents || item?.componentVariantIds || item?.selectedVariants;
    if (Array.isArray(requestedOverrides) && requestedOverrides.length > 0) {
      const configuredIds = (purchase.components || []).map((c) => Number(c.variantId)).sort((a, b) => a - b);
      const requestedIds = requestedOverrides
        .map((entry) => Number(typeof entry === 'object' && entry !== null ? (entry.variantId || entry.component_variant_id || entry.id) : entry))
        .filter((id) => Number.isFinite(id) && id > 0)
        .sort((a, b) => a - b);
      if (requestedIds.length !== configuredIds.length || requestedIds.some((id, idx) => id !== configuredIds[idx])) {
        return 'Combo constituent variants are fixed by store configuration and cannot be modified.';
      }
    }
    return null;
  }

  function normalizeMerchImageInput(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^(https?:|data:|blob:)/i.test(raw) || raw.startsWith('/')) return raw;
    if (raw.startsWith('cdn/') || raw.startsWith('booking/') || raw.startsWith('uploads/')) return `/${raw}`;
    return `/cdn/shop/files/${raw}`;
  }

  function decrementMerchPurchaseVariant(variantId, quantity) {
    const purchase = getMerchPurchaseVariant(variantId);
    if (!purchase || purchase.stock < quantity) throw new Error('Insufficient stock for this product.');
    const result = db.prepare('UPDATE merch_variants SET stock = stock - ? WHERE id = ? AND stock >= ?')
      .run(quantity, Number(variantId), quantity);
    if (!result.changes) throw new Error(`Stock changed while confirming ${purchase.variant.product_name}.`);
    try { syncInventoryAlerts(); } catch (err) { console.error('[Merch] Alert sync error:', err?.message); }
  }

  // Put the inventory reserved by an order back when that order is cancelled
  // before shipment. Guaranteed to execute at most once using stock_deducted flag.
  function restoreMerchOrderStock(orderId) {
    const order = db.prepare('SELECT id, stock_deducted, status, payment_status FROM merch_orders WHERE id = ?').get(Number(orderId));
    if (!order || Number(order.stock_deducted || 0) === 0) {
      return false; // Stock was never deducted, or was already restored. Prevent duplicate restoration.
    }
    const items = db.prepare(`
      SELECT oi.variant_id AS variantId, oi.quantity, p.is_combo AS isCombo
      FROM merch_order_items oi
      JOIN merch_variants v ON v.id = oi.variant_id
      JOIN merch_products p ON p.id = v.product_id
      WHERE oi.order_id = ?
    `).all(Number(orderId));
    const increment = db.prepare('UPDATE merch_variants SET stock = stock + ? WHERE id = ?');
    for (const item of items) {
      increment.run(Number(item.quantity || 0), Number(item.variantId));
    }
    db.prepare('UPDATE merch_orders SET stock_deducted = 0 WHERE id = ?').run(Number(orderId));
    try { syncInventoryAlerts(); } catch (err) { console.error('[Merch] Alert sync error:', err?.message); }
    return true;
  }

  // ─── PUBLIC: Create Razorpay order for checkout ───
  app.get('/api/merch/coupons', (req, res) => {
    try {
      const rawProductIds = String(req.query?.productIds || '').split(',');
      const productIds = [...new Set(rawProductIds.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))];

      const hasInfluencerId = hasColumn('coupons', 'influencer_id');
      const hasCampaignsTable = hasTable('merch_campaigns');
      const hasCampaignInfluencerId = hasCampaignsTable && hasColumn('merch_campaigns', 'influencer_id');
      const hasCampaignCouponId = hasCampaignsTable && hasColumn('merch_campaigns', 'coupon_id');
      const hasCampaignCouponCode = hasCampaignsTable && hasColumn('merch_campaigns', 'coupon_code');
      const hasFestivalName = hasColumn('coupons', 'festival_name');
      const hasDescription = hasColumn('coupons', 'description');

      let campaignExclusion = '';
      if (hasCampaignsTable && hasCampaignInfluencerId && (hasCampaignCouponId || hasCampaignCouponCode)) {
        const campaignConditions = [];
        if (hasCampaignCouponId) {
          campaignConditions.push('(mc.coupon_id IS NOT NULL AND mc.coupon_id = coupons.id)');
        }
        if (hasCampaignCouponCode) {
          campaignConditions.push("(mc.coupon_code IS NOT NULL AND TRIM(mc.coupon_code) != '' AND LOWER(TRIM(mc.coupon_code)) = LOWER(TRIM(coupons.code)))");
        }
        campaignExclusion = `
          AND NOT EXISTS (
            SELECT 1 FROM merch_campaigns mc
            WHERE mc.influencer_id IS NOT NULL
              AND (${campaignConditions.join(' OR ')})
          )
        `;
      }

      let influencerCodeExclusion = '';
      if (hasTable('merch_influencers') && hasColumn('merch_influencers', 'coupon_code')) {
        influencerCodeExclusion = `
          AND NOT EXISTS (
            SELECT 1 FROM merch_influencers mi
            WHERE TRIM(COALESCE(mi.coupon_code, '')) != ''
              AND LOWER(TRIM(mi.coupon_code)) = LOWER(TRIM(coupons.code))
          )
        `;
      }

      const hasShowAtCheckout = hasColumn('coupons', 'show_at_checkout');
      const textSafetyNet = `
        ${hasFestivalName ? "AND LOWER(COALESCE(festival_name, '')) NOT LIKE '%influencer%'" : ''}
        ${hasDescription ? "AND LOWER(COALESCE(description, '')) NOT LIKE '%influencer%'" : ''}
      `;

      const rows = db.prepare(`
        SELECT id, code, description, discount_type AS discountType, discount_value AS discountValue,
               applies_to AS appliesTo, max_redemptions AS maxRedemptions, per_user_limit AS perUserLimit,
               active, is_active AS isActive, coupon_type AS couponType,
               ${hasShowAtCheckout ? 'COALESCE(show_at_checkout, 1)' : '1'} AS showAtCheckout,
               commission_type AS commissionType, commission_rate AS commissionRate,
               valid_from AS validFrom, valid_till AS validTill, expires_at AS expiresAt,
               festival_name AS festivalName, ${hasInfluencerId ? 'influencer_id' : 'NULL'} AS influencerId, created_at AS createdAt
        FROM coupons
        WHERE portal = 'merch'
          AND active = 1
          AND COALESCE(is_active, 1) = 1
          AND COALESCE(coupon_type, 'public') = 'public'
          ${hasShowAtCheckout ? 'AND COALESCE(show_at_checkout, 1) = 1' : ''}
          ${hasInfluencerId ? 'AND influencer_id IS NULL' : ''}
          ${campaignExclusion}
          ${influencerCodeExclusion}
          ${textSafetyNet}
          AND (valid_from IS NULL OR datetime(valid_from) <= datetime('now'))
          AND ((valid_till IS NOT NULL AND datetime(valid_till) > datetime('now'))
            OR (valid_till IS NULL AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))))
        ORDER BY datetime(created_at) DESC, id DESC
      `).all();
      const nowMs = Date.now();
      const coupons = rows.filter((row) => {
        if (Number(row.showAtCheckout ?? 1) !== 1) return false;
        if (row.validFrom) {
          const validFromMs = new Date(row.validFrom).getTime();
          if (Number.isFinite(validFromMs) && validFromMs > nowMs) return false;
        }
        const expiryRaw = row.validTill || row.expiresAt || null;
        if (expiryRaw) {
          const expiryMs = new Date(expiryRaw).getTime();
          if (Number.isFinite(expiryMs) && expiryMs <= nowMs) return false;
        }
        const maxRedemptions = Number(row.maxRedemptions);
        if (Number.isFinite(maxRedemptions) && maxRedemptions > 0) {
          const loggedInCount = Number(
            db.prepare('SELECT COUNT(*) AS total FROM coupon_redemptions WHERE coupon_id = ?').get(Number(row.id))?.total || 0
          );
          const guestCount = countSuccessfulGuestMerchCouponOrders(row.id);
          if (loggedInCount + guestCount >= maxRedemptions) return false;
        }
        const appliesTo = String(row.appliesTo || 'all').trim().toLowerCase();
        if (['all', 'merch'].includes(appliesTo)) return true;
        const match = appliesTo.match(/^product:([\d,]+)$/);
        if (match && productIds.some((id) => match[1].split(',').includes(String(id)))) return true;
        const catMatch = appliesTo.match(/^category:([a-z0-9_\-,]+)$/);
        if (catMatch) {
          const catSlugs = catMatch[1].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
          if (productIds.length > 0) {
            const placeholders = productIds.map(() => '?').join(',');
            const prodRows = db.prepare(`SELECT DISTINCT LOWER(category) AS category FROM merch_products WHERE id IN (${placeholders})`).all(...productIds);
            const inCartCats = prodRows.map((r) => String(r.category || '').toLowerCase());
            return catSlugs.some((cat) => inCartCats.includes(cat));
          }
          return true;
        }
        const varMatch = appliesTo.match(/^variant:([\d,]+)$/);
        if (varMatch) {
          const varIds = varMatch[1].split(',').map(Number).filter(Boolean);
          const rawVariantIds = String(req.query?.variantIds || '').split(',').map(Number).filter(Boolean);
          if (rawVariantIds.length > 0) {
            return varIds.some((id) => rawVariantIds.includes(id));
          }
          return true;
        }
        return false;
      }).map((row) => {
        const campaignText = `${row.festivalName || ''} ${row.description || ''}`.toLowerCase();
        const couponCategory = Number(row.influencerId || 0) > 0
          ? 'influencer'
          : campaignText.includes('festival')
          ? 'festival'
          : campaignText.includes('seasonal') || campaignText.includes('season')
            ? 'seasonal'
            : 'public';
        return {
          id: Number(row.id),
          code: row.code,
          description: row.description || '',
          discountType: row.discountType || 'flat',
          discountValue: Number(row.discountValue || 0),
          commissionType: row.commissionType || 'flat',
          commissionRate: Number(row.commissionRate || 0),
          appliesTo: row.appliesTo || 'all',
          couponType: row.couponType || 'public',
          couponCategory,
          influencerId: row.influencerId == null ? null : Number(row.influencerId),
          festivalName: row.festivalName || '',
          validFrom: row.validFrom || null,
          validTill: row.validTill || row.expiresAt || null,
          expiresAt: row.validTill || row.expiresAt || null,
          maxRedemptions: row.maxRedemptions == null ? null : Number(row.maxRedemptions),
          perUserLimit: Number(row.perUserLimit || 1),
        };
      });
      return res.json({ coupons });
    } catch (error) {
      console.error('[Merch] GET /api/merch/coupons error:', error);
      return res.status(500).json({ message: 'Failed to load merch coupons.' });
    }
  });

  app.post('/api/merch/preview-coupon', (req, res) => {
    const authUser = getMerchAuthUser(req);
    const couponCode = normalizeMerchCouponCode(req.body?.couponCode);
    if (!couponCode) {
      return res.status(400).json({ error: 'couponCode is required' });
    }

    const subtotalAmountPaise = Number(req.body?.subtotalAmountPaise || 0);
    const couponResult = validateMerchCouponForUser({
      code: couponCode,
      userId: authUser?.id ?? null,
      userEmail: req.body?.customerEmail || authUser?.email || null,
      customerPhone: req.body?.customerPhone || authUser?.mobile || null,
      productIds: req.body?.productIds || [],
      productLineTotals: req.body?.productLineTotals || {},
      variantIds: req.body?.variantIds || [],
      variantLineTotals: req.body?.variantLineTotals || {},
      campaignSlug: req.body?.campaignSlug || null,
      campaignId: req.body?.campaignId || null,
      items: req.body?.items || [],
      subtotalAmountPaise,
      privateTrackingProofToken: req.cookies?.[PRIVATE_TRACKING_PROOF_COOKIE] || '',
    });

    if (couponResult.error) {
      return res.status(400).json({ error: couponResult.error });
    }

    return res.json({ coupon: buildMerchCouponPreview(couponResult) });
  });

  function resolveOrderCampaignAttribution(req, couponResult) {
    let campaignAttribution = null;
    try {
      const rawCookie = req.cookies?.h2_campaign_attribution;
      if (rawCookie) {
        campaignAttribution = typeof rawCookie === 'object' ? rawCookie : JSON.parse(rawCookie);
      }
    } catch {}

    const trackedPublicTypes = ['friends_family', 'private', 'public', 'seasonal', 'festival', 'first_purchase'];
    const isFF = trackedPublicTypes.includes(couponResult?.coupon?.couponType) ||
                 trackedPublicTypes.includes(couponResult?.coupon?.coupon_type) ||
                 trackedPublicTypes.includes(campaignAttribution?.attributionType);
    if (isFF) {
      return { campaignId: null, influencerId: null };
    }

    if (!campaignAttribution && req.body?.campaignSlug) {
      const campaignRow = db.prepare('SELECT id, influencer_id, coupon_code, is_active FROM merch_campaigns WHERE LOWER(slug) = LOWER(?)').get(String(req.body.campaignSlug).trim());
      if (campaignRow && Number(campaignRow.is_active) === 1) {
        campaignAttribution = { campaignId: campaignRow.id, influencerId: campaignRow.influencer_id, couponCode: campaignRow.coupon_code };
      }
    }
    let campaignId = null;
    let influencerId = Number(couponResult?.coupon?.influencerId || 0) > 0 ? Number(couponResult.coupon.influencerId) : null;
    if (campaignAttribution?.campaignId) {
      const campaign = db.prepare('SELECT id, influencer_id, is_active FROM merch_campaigns WHERE id = ?').get(campaignAttribution.campaignId);
      if (campaign && Number(campaign.is_active) === 1) {
        campaignId = campaign.id;
        if (!influencerId && campaign.influencer_id) {
          influencerId = campaign.influencer_id;
        }
      }
    }
    return { campaignId, influencerId };
  }

  app.post('/api/merch/checkout', async (req, res) => {
    if (!razorpay || !RAZORPAY_KEY_SECRET) {
      return res.status(503).json({ error: 'Payment gateway not configured' });
    }

    const { items, customer, address, billingAddress } = req.body || {};
    const authUser = getMerchAuthUser(req);
    const merchProfile = authUser ? ensureMerchCustomerProfileForUser(authUser) : null;
    const couponCode = normalizeMerchCouponCode(req.body?.couponCode);
    const bundleCode = String(req.body?.bundleCode || '').trim().toUpperCase();
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Cart is empty' });
    }
    const incomingCustomerName = String(customer?.name || merchProfile?.fullName || authUser?.name || '').trim();
    const incomingCustomerPhone = String(customer?.phone || merchProfile?.mobile || authUser?.mobile || '').trim();
    const incomingCustomerEmail = String(customer?.email || '').trim().toLowerCase();

    const hasIncomingRealEmail = hasRealEmail(incomingCustomerEmail);
    const existingRealEmail = hasRealEmail(authUser?.email)
      ? String(authUser.email).trim().toLowerCase()
      : (hasRealEmail(merchProfile?.email) ? String(merchProfile.email).trim().toLowerCase() : '');
    const realEmailToUse = hasIncomingRealEmail ? incomingCustomerEmail : existingRealEmail;

    // Only fill the account email when it has none; never overwrite an existing real login email with the checkout email.
    if (hasIncomingRealEmail && authUser && !hasRealEmail(authUser.email)) {
      try {
        const emailOwner = db
          .prepare('SELECT id FROM users WHERE email = ? AND id != ? LIMIT 1')
          .get(incomingCustomerEmail, authUser.id);
        if (!emailOwner) {
          db.prepare('UPDATE users SET email = ? WHERE id = ?').run(incomingCustomerEmail, authUser.id);
          db.prepare("UPDATE merch_customer_profiles SET email = ?, updated_at = datetime('now') WHERE user_id = ?").run(incomingCustomerEmail, authUser.id);
          if (merchProfile) merchProfile.email = incomingCustomerEmail;
          authUser.email = incomingCustomerEmail;
        }
      } catch (err) {
        console.warn('[Merch] Failed to update user email during checkout:', err?.message || err);
      }
    }

    const dbCustomerEmail = realEmailToUse || '';
    const resolvedCustomer = {
      name: incomingCustomerName,
      email: realEmailToUse || null,
      phone: incomingCustomerPhone,
    };

    if (!resolvedCustomer.name || !resolvedCustomer.phone) {
      return res.status(400).json({ error: 'Customer name and phone number required' });
    }
    if (!isValidMerchName(resolvedCustomer.name)) {
      return res.status(400).json({ error: 'Name should contain letters and spaces only' });
    }
    if (!isValidMerchPhone(resolvedCustomer.phone)) {
      return res.status(400).json({ error: 'Enter a valid phone number' });
    }
    if (!authUser && !resolvedCustomer.phone && !realEmailToUse) {
      return res.status(400).json({ error: 'Customer phone or email required' });
    }
    if (address && typeof address === 'object') {
      if (address.recipientName && !isValidMerchName(address.recipientName)) {
        return res.status(400).json({ error: 'Name should contain letters and spaces only' });
      }
      if (address.phone && !isValidMerchPhone(address.phone, address.country)) {
        return res.status(400).json({ error: 'Enter a valid phone number' });
      }
      if (address.line1 && !isValidMerchAddress(address.line1)) {
        return res.status(400).json({ error: 'Enter a valid address' });
      }
      if (address.line2 && !isValidMerchAddress(address.line2)) {
        return res.status(400).json({ error: 'Enter a valid address' });
      }
      if (address.city && !isValidMerchCityOrState(address.city)) {
        return res.status(400).json({ error: 'Enter a valid city name' });
      }
      if (address.state && !isValidMerchCityOrState(address.state)) {
        return res.status(400).json({ error: 'Enter a valid state name' });
      }
      if (address.postalCode && !isValidMerchPostalCode(address.postalCode, address.country)) {
        return res.status(400).json({ error: 'Enter a valid postal code' });
      }
    }

    // Validate items and calculate totals
    let subtotal = 0;
    const validatedItems = [];

    const variantQuantities = {};
    for (const item of items) {
      const vid = Number(item.variantId || 0);
      const quantity = Math.max(1, Math.floor(Number(item.quantity || 0)));
      variantQuantities[vid] = (variantQuantities[vid] || 0) + quantity;
    }
    for (const [vid, totalQty] of Object.entries(variantQuantities)) {
      const purchase = getMerchPurchaseVariant(Number(vid));
      if (!purchase) {
        return res.status(400).json({ error: `Variant ${vid} not found` });
      }
      if (purchase.stock < totalQty) {
        return res.status(409).json({ error: `Insufficient stock for ${purchase.variant.product_name} (available: ${purchase.stock})` });
      }
    }
    for (const item of items) {
      const purchase = getMerchPurchaseVariant(Number(item.variantId || 0));
      const comboErr = validateComboItemPayload(item, purchase);
      if (comboErr) return res.status(400).json({ error: comboErr });
    }

    let campaignAttributionCookie = null;
    try {
      const rawCookie = req.cookies?.h2_campaign_attribution;
      if (rawCookie) {
        campaignAttributionCookie = typeof rawCookie === 'object' ? rawCookie : JSON.parse(decodeURIComponent(rawCookie));
      }
    } catch {}

    const campaignSlug = String(req.body?.campaignSlug || campaignAttributionCookie?.slug || '').trim();
    let effectiveCouponCode = normalizeMerchCouponCode(req.body?.couponCode || campaignAttributionCookie?.couponCode);
    if (!effectiveCouponCode && campaignSlug) {
      const campRow = db.prepare('SELECT coupon_code FROM merch_campaigns WHERE LOWER(slug) = LOWER(?) AND is_active = 1 LIMIT 1').get(campaignSlug);
      if (campRow?.coupon_code) effectiveCouponCode = normalizeMerchCouponCode(campRow.coupon_code);
    }

    let isInfluencerCampaignActive = Boolean(campaignSlug || campaignAttributionCookie?.influencerId || String(req.body?.landingPage || '').trim().toLowerCase() === 'ryan');
    if (!isInfluencerCampaignActive && effectiveCouponCode) {
      const cRow = db.prepare('SELECT influencer_id FROM coupons WHERE LOWER(code) = LOWER(?) LIMIT 1').get(effectiveCouponCode);
      if (cRow && Number(cRow.influencer_id) > 0) {
        isInfluencerCampaignActive = true;
      }
    }

    for (const item of items) {
      const purchase = getMerchPurchaseVariant(item.variantId);
      const variant = purchase?.variant;
      const quantity = Math.max(1, Math.floor(Number(item.quantity || 0)));
      const offer = isInfluencerCampaignActive ? null : getVariantActiveOffer(variant.id, variant.product_id);
      let unitPrice = Number(variant.price || 0);
      if (offer) {
        const isPercentage = String(offer.discountType || '').toLowerCase() === 'percentage';
        const discountPaise = isPercentage
          ? Math.round(unitPrice * Number(offer.discountValue || 0) / 100)
          : Math.round(Number(offer.discountValue || 0));
        unitPrice = Math.max(0, unitPrice - discountPaise);
      }
      const lineTotal = unitPrice * quantity;
      subtotal += lineTotal;
      const isBundle = Boolean(item.isBundle || item.source === 'bundle');
      validatedItems.push({
        variantId: variant.id,
        productId: Number(variant.product_id),
        productName: variant.product_name,
        category: variant.category || '',
        variantLabel: [variant.size, variant.color].filter(Boolean).join(' / '),
        sku: variant.sku,
        unitPrice,
        originalUnitPrice: Number(variant.price || 0),
        offerName: offer ? offer.name : null,
        quantity,
        lineTotal,
        isBundle,
        isCombo: Number(variant.is_combo || 0) === 1,
        source: isBundle ? 'bundle' : 'individual',
      });
    }

    // Coupon takes priority over bundle and other discounts
    let couponResult = effectiveCouponCode
      ? validateMerchCouponForUser({
          code: effectiveCouponCode,
          userId: authUser?.id,
          userEmail: realEmailToUse || authUser?.email || incomingCustomerEmail,
          customerPhone: resolvedCustomer.phone || '',
          productIds: validatedItems.map((item) => item.productId),
          productLineTotals: validatedItems.reduce((totals, item) => ({ ...totals, [item.productId]: Number(totals[item.productId] || 0) + item.lineTotal }), {}),
          variantIds: validatedItems.map((item) => Number(item.variantId)),
          variantLineTotals: validatedItems.reduce((totals, item) => ({ ...totals, [item.variantId]: Number(totals[item.variantId] || 0) + item.lineTotal }), {}),
          campaignSlug: campaignSlug || null,
          campaignId: req.body?.campaignId || campaignAttributionCookie?.campaignId || null,
          items: validatedItems,
          subtotalAmountPaise: subtotal,
          privateTrackingProofToken: req.cookies?.[PRIVATE_TRACKING_PROOF_COOKIE] || '',
        })
      : { coupon: null, couponCode: '', discountAmountPaise: 0, finalAmountPaise: subtotal };
    if (couponResult?.error) {
      console.warn('[Merch] Invalid or expired coupon during checkout, proceeding without coupon:', couponResult.error);
      couponResult = { coupon: null, couponCode: '', discountAmountPaise: 0, finalAmountPaise: subtotal };
    }

    const isFF = couponResult?.coupon?.couponType === 'friends_family' ||
                 couponResult?.coupon?.coupon_type === 'friends_family' ||
                 couponResult?.coupon?.couponType === 'private' ||
                 couponResult?.coupon?.coupon_type === 'private' ||
                 campaignAttributionCookie?.attributionType === 'friends_family' ||
                 (!couponResult?.coupon && campaignAttributionCookie?.attributionType === 'private');
    if (isFF) {
      isInfluencerCampaignActive = false;
    }
    const { campaignId, influencerId } = isFF ? { campaignId: null, influencerId: null } : resolveOrderCampaignAttribution(req, couponResult);
    // Orders from the /ryan landing page always get Ryan's pricing and commission, with or without a coupon.
    const isRyanLanding = !isFF && String(req.body?.landingPage || '').trim().toLowerCase() === 'ryan';
    const hasScopeRules = Boolean(couponResult?.coupon?.scopeRules?.length > 0);
    const isRyan = !isFF && !hasScopeRules && (isRyanLanding || isRyanAttribution({
      coupon: couponResult?.coupon,
      influencerId,
      campaignId,
      campaignSlug: campaignSlug || req.body?.campaignSlug,
    }));
    const finalInfluencerId = isFF ? null : (hasScopeRules
      ? (Number(couponResult?.coupon?.influencerId || couponResult?.coupon?.influencer_id || influencerId || 0) || null)
      : (isRyan
        ? (Number(couponResult?.coupon?.influencerId || influencerId || 0) || getActiveRyanInfluencerId() || null)
        : influencerId));

    const hasActiveCoupon = Boolean(couponResult?.coupon && (Number(couponResult.discountAmountPaise || 0) > 0 || isRyan || hasScopeRules));
    const isCouponInfluencer = Boolean(
      couponResult?.coupon &&
      (
        Number(couponResult.coupon.influencer_id || couponResult.coupon.influencerId || 0) > 0 ||
        couponResult.coupon.influencer_name ||
        couponResult.coupon.influencer ||
        isInfluencerCampaignActive ||
        isRyan ||
        hasScopeRules
      )
    );
    const hasActiveInfluencerCoupon = Boolean(
      isCouponInfluencer &&
      (Number(couponResult?.discountAmountPaise || 0) > 0 || isRyan || hasScopeRules)
    );
    const bundleDiscountPaise = getMerchBundleDiscountPaise(bundleCode, validatedItems);
    const shippingCharge = 0; // Free shipping by default as of now
    const discountAmount = isRyan
      ? Math.max(0, getRyanPricing(validatedItems).bundleDiscountPaise + getRyanPricing(validatedItems).individualDiscountPaise)
      : Math.min(subtotal, bundleDiscountPaise + Math.max(0, Math.round(Number(couponResult?.discountAmountPaise || 0))));
    const discountedSubtotal = Math.max(0, subtotal - discountAmount);
    // Product prices are GST-inclusive; derive included GST on discounted amount.
    const gstAmount = Math.max(0, discountedSubtotal - Math.round(discountedSubtotal / 1.18));
    const commissionSnapshot = getMerchCommissionSnapshot(couponResult.coupon, validatedItems, { influencerId: finalInfluencerId, campaignId, campaignSlug: campaignSlug || req.body?.campaignSlug, forceRyan: isRyan });
    const totalAmount = Math.max(100, subtotal + shippingCharge - discountAmount);
    const orderNumber = generateOrderNumber();
    const shippingAddressPayload = address || {};
    const billingAddressPayload = billingAddress || address || {};
    const isGuestCheckout = !authUser;
    const guestName = isGuestCheckout ? resolvedCustomer.name : null;
    const guestEmail = isGuestCheckout ? resolvedCustomer.email : null;
    const guestPhone = isGuestCheckout ? resolvedCustomer.phone : null;

    const requestedCurrency = normalizeCurrency(req.body?.currency) === 'USD' ? 'USD' : 'INR';
    if (requestedCurrency !== 'INR') {
      await refreshLiveFxRatesIfStale();
    }
    const convertedPayment = convertInrPaiseToCurrency(totalAmount, requestedCurrency);

    // Create Razorpay order
    razorpay.orders.create({
      amount: convertedPayment.razorpayAmount,
      currency: convertedPayment.currency,
      receipt: orderNumber,
      notes: { customerEmail: resolvedCustomer.email || '', orderNumber, couponCode: hasActiveCoupon ? String(couponResult.couponCode || effectiveCouponCode || '') : '', bundleCode: bundleDiscountPaise > 0 ? (bundleCode || 'H2BUNDLE15') : '', currency: convertedPayment.currency },
    }).then(rpOrder => {
      // Save order to DB
      const razorpayMode = getCurrentRazorpayMode();
      const insertOrder = db.prepare(`
        INSERT INTO merch_orders (order_number, customer_name, customer_email, customer_phone, guest_name, guest_email, guest_phone, is_guest, customer_user_id, customer_id, status, subtotal, gst_amount, shipping_charge, discount_amount, coupon_id, coupon_code, influencer_id, campaign_id, commission_amount_paise, commission_snapshot_at, total_amount, payment_method, payment_status, razorpay_order_id, razorpay_mode, shipping_address, billing_address, currency, exchange_rate, original_inr_amount, charged_amount)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, 'online', 'pending', ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const result = insertOrder.run(
        orderNumber, resolvedCustomer.name, dbCustomerEmail, resolvedCustomer.phone,
        guestName, isGuestCheckout ? (realEmailToUse || null) : null, guestPhone, isGuestCheckout ? 1 : 0, authUser?.id || null, merchProfile?.id || null,
        subtotal, gstAmount, shippingCharge, discountAmount, couponResult.coupon?.id || null, couponResult.couponCode || null, finalInfluencerId, campaignId, commissionSnapshot.total, totalAmount,
        rpOrder.id, razorpayMode, JSON.stringify(shippingAddressPayload || {}), JSON.stringify(billingAddressPayload || shippingAddressPayload || {}),
        convertedPayment.currency, convertedPayment.exchangeRate, convertedPayment.originalInrAmount, convertedPayment.chargedAmount
      );
      const orderId = result.lastInsertRowid;

      // Save order items
      const insertItem = db.prepare(`
        INSERT INTO merch_order_items (order_id, variant_id, product_name, variant_label, sku, unit_price, quantity, line_total, commission_amount_paise)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const item of validatedItems) {
        insertItem.run(orderId, item.variantId, item.productName, item.variantLabel, item.sku, item.unitPrice, item.quantity, item.lineTotal, commissionSnapshot.byProduct.get(Number(item.variantId)) || 0);
      }

      res.json({
        orderId,
        orderNumber,
        razorpayKeyId: RAZORPAY_KEY_ID,
        razorpayOrderId: rpOrder.id,
        amount: convertedPayment.razorpayAmount,
        currency: convertedPayment.currency,
        originalInrAmount: convertedPayment.originalInrAmount,
        exchangeRate: convertedPayment.exchangeRate,
        subtotal,
        gstAmount,
        shippingCharge,
        discountAmount,
        customer: resolvedCustomer,
        coupon: hasActiveCoupon ? buildMerchCouponPreview(couponResult) : null,
      });
    }).catch(err => {
      console.error('Merch Razorpay order create failed:', err?.message || err);
      res.status(500).json({ error: 'Payment service unavailable' });
    });
  });

  function getOrderItemsWithProductDetails(orderId) {
    try {
      return db.prepare(`
        SELECT 
          oi.*,
          COALESCE(p.weight_grams, 0) AS weight_grams,
          COALESCE(p.length_cm, 0) AS length_cm,
          COALESCE(p.breadth_cm, 0) AS breadth_cm,
          COALESCE(p.height_cm, 0) AS height_cm
        FROM merch_order_items oi
        LEFT JOIN merch_variants v ON v.id = oi.variant_id
        LEFT JOIN merch_products p ON p.id = v.product_id
        WHERE oi.order_id = ?
      `).all(orderId);
    } catch {
      return db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(orderId);
    }
  }

  async function autoCreateShiprocketOrder(orderId) {
    if (!shiprocket.isConfigured()) return null;

    try {
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
      if (!order) return null;

      if (String(order.status).toLowerCase() === 'stock_shortage' || Number(order.stock_deducted || 0) === 0) {
        console.warn(`[Shiprocket] Auto order creation skipped for order ${order.order_number}: Stock shortage or unallocated stock.`);
        return null;
      }
      const activeShortage = db.prepare('SELECT 1 FROM merch_order_stock_shortages WHERE order_id = ? AND is_resolved = 0 LIMIT 1').get(order.id);
      if (activeShortage) {
        console.warn(`[Shiprocket] Auto order creation skipped for order ${order.order_number}: Active shortage record exists.`);
        return null;
      }

      const items = getOrderItemsWithProductDetails(order.id);
      let shipmentId = order.shiprocket_shipment_id;

      // 1. Create order in Shiprocket if not yet created
      if (!shipmentId) {
        const createRes = await shiprocket.createOrder({ order, items });
        shipmentId = String(createRes.shipmentId);
        db.prepare(`
          UPDATE merch_orders
          SET shiprocket_order_id = ?,
              shiprocket_shipment_id = ?,
              shiprocket_status = ?,
              updated_at = datetime('now')
          WHERE id = ?
        `).run(String(createRes.orderId), shipmentId, String(createRes.status || 'NEW'), order.id);
      }

      // Check if auto-assign AWB is enabled via environment configuration
      const autoAssignAwb = String(process.env.SHIPROCKET_AUTO_ASSIGN_AWB || '').toLowerCase() === 'true';
      if (autoAssignAwb && shipmentId && !order.shiprocket_awb_code) {
        try {
          const parsedAddr = parseMerchShippingAddress(order.shipping_address) || {};
          const deliveryPostcode = parsedAddr.postalCode || parsedAddr.postal_code || parsedAddr.pincode || '452001';
          const isCod = String(order.payment_method || '').toLowerCase() === 'cod';

          const totalWeightGrams = items.reduce((sum, item) => {
            const itemWeight = Number(item.weight_grams ?? item.weightGrams ?? 0);
            const qty = Math.max(1, Number(item.quantity || item.units || 1));
            return sum + (itemWeight * qty);
          }, 0);
          const orderWeightKg = totalWeightGrams > 0
            ? Math.max(0.01, Number((totalWeightGrams / 1000).toFixed(3)))
            : shiprocket.defaultWeightKg;

          const couriers = await shiprocket.checkServiceability({
            deliveryPostcode,
            weight: orderWeightKg,
            cod: isCod,
          });

          // Couriers are sorted by price ascending: lowest price courier is first
          const lowestCourier = couriers && couriers.length > 0 ? couriers[0] : null;
          const courierId = lowestCourier?.courierCompanyId ? Number(lowestCourier.courierCompanyId) : null;

          const awbRes = await shiprocket.assignAwb({ shipmentId, courierId });
          let labelUrl = null;
          try {
            const labelRes = await shiprocket.generateLabel({ shipmentId });
            labelUrl = labelRes.labelUrl;
          } catch (labelErr) {
            console.warn('[Shiprocket] Auto label generation deferred:', labelErr.message);
          }

          const awbCode = String(awbRes.awbCode || '');
          const courierName = String(awbRes.courierName || lowestCourier?.courierName || 'Shiprocket');

          db.prepare(`
            UPDATE merch_orders
            SET shiprocket_awb_code = ?,
                shiprocket_courier_name = ?,
                tracking_number = ?,
                carrier_name = ?,
                shiprocket_status = 'AWB ASSIGNED',
                shiprocket_label_url = COALESCE(?, shiprocket_label_url),
                updated_at = datetime('now')
            WHERE id = ?
          `).run(awbCode, courierName, awbCode, courierName, labelUrl, order.id);

          return {
            orderId: order.shiprocket_order_id || shipmentId,
            shipmentId,
            awbCode,
            courierName,
            labelUrl,
            status: 'AWB ASSIGNED',
          };
        } catch (assignErr) {
          console.warn('[Shiprocket] Auto courier assign notice:', assignErr.message);
        }
      }

      return {
        orderId: order.shiprocket_order_id,
        shipmentId,
        status: order.shiprocket_status || 'NEW',
      };
    } catch (err) {
      console.warn('[Shiprocket] Auto-order creation notice:', err.message);
      return null;
    }
  }

  // ─── PUBLIC: Verify payment after Razorpay checkout ───
  app.post('/api/merch/verify-payment', async (req, res) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, order_number } = req.body || {};
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing payment details' });
    }

    // Verify signature
    const expectedSignature = crypto
      .createHmac('sha256', RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    if (expectedSignature !== razorpay_signature) {
      return res.status(400).json({ error: 'Invalid payment signature' });
    }

    // Update order atomically within transaction
    let order = db.prepare('SELECT id, order_number, status, payment_status, stock_deducted, customer_user_id AS customerUserId, customer_email AS customerEmail, guest_email AS guestEmail, coupon_id AS couponId, coupon_code AS couponCode, discount_amount AS discountAmount FROM merch_orders WHERE razorpay_order_id = ?').get(razorpay_order_id);
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    // Idempotency: if order is already processed and paid with this razorpay payment reference
    if (order.status !== 'pending') {
      const isShortage = order.status === 'stock_shortage';
      return res.json({
        success: true,
        stockShortage: isShortage,
        message: isShortage
          ? 'Payment verified. Due to high demand, your item(s) are currently on priority backorder for fulfillment.'
          : 'Payment verified, order confirmed',
        orderId: order.id,
        idempotent: true,
      });
    }

    let isShortageOutcome = false;

    const executePaymentVerification = () => {
      return db.transaction(() => {
        // Re-read order inside transaction with exclusive write lock
        const currentOrder = db.prepare('SELECT id, order_number, status, payment_status, stock_deducted, customer_user_id AS customerUserId, coupon_id AS couponId, coupon_code AS couponCode, discount_amount AS discountAmount FROM merch_orders WHERE razorpay_order_id = ?').get(razorpay_order_id);
        if (!currentOrder) {
          throw new Error('ORDER_NOT_FOUND');
        }
        if (currentOrder.status !== 'pending') {
          return {
            idempotent: true,
            isShortage: currentOrder.status === 'stock_shortage',
          };
        }

        const items = db.prepare('SELECT oi.*, v.sku AS variant_sku, v.stock AS current_variant_stock FROM merch_order_items oi LEFT JOIN merch_variants v ON v.id = oi.variant_id WHERE oi.order_id = ?').all(currentOrder.id);
        let allItemsInStock = true;
        const shortagesToRecord = [];

        for (const item of items) {
          const v = db.prepare('SELECT stock, sku FROM merch_variants WHERE id = ?').get(item.variant_id);
          const currentStock = Math.max(0, Number(v?.stock || 0));
          const itemQty = Math.max(1, Math.floor(Number(item.quantity || 1)));

          if (!v || currentStock < itemQty) {
            allItemsInStock = false;
            shortagesToRecord.push({
              orderItemId: item.id,
              variantId: item.variant_id,
              sku: item.sku || v?.sku || '',
              productName: item.product_name || '',
              variantLabel: item.variant_label || '',
              orderedQuantity: itemQty,
              availableStock: currentStock,
              missingQuantity: Math.max(0, itemQty - currentStock),
            });
          }
        }

        if (allItemsInStock) {
          // Normal path: Mark as paid, set stock_deducted = 1, and decrement stock
          db.prepare(`
            UPDATE merch_orders SET status = 'processing', payment_status = 'paid', stock_deducted = 1, razorpay_payment_id = ?, razorpay_mode = COALESCE(NULLIF(razorpay_mode, ''), ?), updated_at = datetime('now')
            WHERE id = ? AND status = 'pending'
          `).run(razorpay_payment_id, getCurrentRazorpayMode(), currentOrder.id);

          for (const item of items) {
            const itemQty = Math.max(1, Math.floor(Number(item.quantity || 1)));
            const resultDec = db.prepare('UPDATE merch_variants SET stock = stock - ? WHERE id = ? AND stock >= ?')
              .run(itemQty, Number(item.variant_id), itemQty);
            if (!resultDec.changes) {
              throw new Error(`CONCURRENCY_STOCK_DEPLETED:${item.variant_id}`);
            }
          }
          try { syncInventoryAlerts(); } catch (err) { console.error('[Merch] Alert sync error:', err?.message); }
          return { idempotent: false, isShortage: false };
        } else {
          // Race condition recovery path: Payment captured by Razorpay, but inventory depleted concurrently.
          // Do NOT throw 500, do NOT deduct negative stock, preserve razorpay_payment_id and mark as stock_shortage.
          console.warn(`[Merch] Concurrency race condition on order ${currentOrder.id} (${currentOrder.order_number}): Payment captured (${razorpay_payment_id}) but stock unavailable. Routing to stock shortage.`);
          db.prepare(`
            UPDATE merch_orders SET status = 'stock_shortage', payment_status = 'paid', stock_deducted = 0, razorpay_payment_id = ?, razorpay_mode = COALESCE(NULLIF(razorpay_mode, ''), ?), updated_at = datetime('now')
            WHERE id = ? AND status = 'pending'
          `).run(razorpay_payment_id, getCurrentRazorpayMode(), currentOrder.id);

          for (const shortage of shortagesToRecord) {
            const existing = db.prepare(`
              SELECT id FROM merch_order_stock_shortages
              WHERE order_id = ? AND (order_item_id = ? OR (variant_id = ? AND order_item_id IS NULL)) AND is_resolved = 0
              LIMIT 1
            `).get(currentOrder.id, shortage.orderItemId, shortage.variantId);

            if (existing) {
              db.prepare(`
                UPDATE merch_order_stock_shortages
                SET ordered_quantity = ?,
                    available_stock = ?,
                    sku = ?,
                    product_name = ?,
                    variant_label = ?,
                    updated_at = datetime('now')
                WHERE id = ?
              `).run(
                shortage.orderedQuantity,
                shortage.availableStock,
                shortage.sku,
                shortage.productName,
                shortage.variantLabel,
                existing.id
              );
            } else {
              db.prepare(`
                INSERT INTO merch_order_stock_shortages (
                  order_id, order_item_id, variant_id, sku, product_name, variant_label,
                  ordered_quantity, available_stock, reason, is_resolved, review_status,
                  customer_communication_status, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'ready_for_communication', 'pending', datetime('now'), datetime('now'))
              `).run(
                currentOrder.id,
                shortage.orderItemId,
                shortage.variantId,
                shortage.sku,
                shortage.productName,
                shortage.variantLabel,
                shortage.orderedQuantity,
                shortage.availableStock,
                'Payment captured successfully but stock was depleted prior to payment verification (checkout race condition)'
              );
            }
          }
          try { syncInventoryAlerts(); } catch (err) { console.error('[Merch] Alert sync error:', err?.message); }
          return { idempotent: false, isShortage: true };
        }
      })();
    };

    try {
      const outcome = executePaymentVerification();
      isShortageOutcome = outcome.isShortage;
      if (outcome.idempotent) {
        return res.json({
          success: true,
          stockShortage: outcome.isShortage,
          message: outcome.isShortage
            ? 'Payment verified. Due to high demand, your item(s) are currently on priority backorder for fulfillment.'
            : 'Payment verified, order confirmed',
          orderId: order.id,
          idempotent: true,
        });
      }
    } catch (err) {
      if (err.message && err.message.startsWith('CONCURRENCY_STOCK_DEPLETED')) {
        // Fallback for near-simultaneous race: route to stock shortage cleanly
        db.transaction(() => {
          db.prepare(`
            UPDATE merch_orders SET status = 'stock_shortage', payment_status = 'paid', stock_deducted = 0, razorpay_payment_id = ?, razorpay_mode = COALESCE(NULLIF(razorpay_mode, ''), ?), updated_at = datetime('now')
            WHERE id = ?
          `).run(razorpay_payment_id, getCurrentRazorpayMode(), order.id);

          const items = db.prepare('SELECT oi.*, v.sku AS variant_sku FROM merch_order_items oi LEFT JOIN merch_variants v ON v.id = oi.variant_id WHERE oi.order_id = ?').all(order.id);
          for (const item of items) {
            const v = db.prepare('SELECT stock, sku FROM merch_variants WHERE id = ?').get(item.variant_id);
            const currentStock = Math.max(0, Number(v?.stock || 0));
            const itemQty = Math.max(1, Math.floor(Number(item.quantity || 1)));
            if (currentStock < itemQty) {
              const existing = db.prepare(`
                SELECT id FROM merch_order_stock_shortages
                WHERE order_id = ? AND (order_item_id = ? OR (variant_id = ? AND order_item_id IS NULL)) AND is_resolved = 0
                LIMIT 1
              `).get(order.id, item.id, item.variant_id);

              if (existing) {
                db.prepare(`
                  UPDATE merch_order_stock_shortages
                  SET ordered_quantity = ?, available_stock = ?, updated_at = datetime('now')
                  WHERE id = ?
                `).run(itemQty, currentStock, existing.id);
              } else {
                db.prepare(`
                  INSERT INTO merch_order_stock_shortages (
                    order_id, order_item_id, variant_id, sku, product_name, variant_label,
                    ordered_quantity, available_stock, reason, is_resolved, review_status,
                    customer_communication_status, created_at, updated_at
                  )
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'ready_for_communication', 'pending', datetime('now'), datetime('now'))
                `).run(
                  order.id,
                  item.id,
                  item.variant_id,
                  item.sku || v?.sku || '',
                  item.product_name || '',
                  item.variant_label || '',
                  itemQty,
                  currentStock,
                  'Payment captured successfully but stock was depleted prior to payment verification (checkout race condition)'
                );
              }
            }
          }
          try { syncInventoryAlerts(); } catch (_) {}
        })();
        isShortageOutcome = true;
      } else {
        throw err;
      }
    }

    if (Number(order.couponId || 0) > 0 && Number(order.discountAmount || 0) > 0) {
      if (Number(order.customerUserId || 0) > 0) {
        recordMerchCouponRedemption({
          couponId: Number(order.couponId),
          userId: Number(order.customerUserId),
          contextType: 'merch_payment',
          contextRef: String(order.id),
          discountAmountPaise: Number(order.discountAmount || 0),
        });
      } else {
        recordGuestCouponUsedByEmail(Number(order.couponId), order.guestEmail || order.customerEmail);
      }
    }

    if (order.customerUserId) {
      const customerProfile = db.prepare('SELECT id FROM merch_customer_profiles WHERE user_id = ?').get(order.customerUserId);
      if (customerProfile) {
        db.prepare('DELETE FROM merch_customer_cart_items WHERE customer_id = ?').run(customerProfile.id);
      }
    }

    // Auto-generate order in Shiprocket only for prepaid orders with confirmed allocated stock
    let autoFulfill = null;
    if (!isShortageOutcome) {
      try {
        autoFulfill = await autoCreateShiprocketOrder(order.id);
      } catch (fulfillErr) {
        console.warn('[Shiprocket] Auto order generation notice:', fulfillErr.message);
      }
    }

    const notifications = await triggerMerchOrderConfirmationNotifications(order.id, req);

    res.json({
      success: true,
      stockShortage: isShortageOutcome,
      message: isShortageOutcome
        ? 'Payment verified. Due to high demand, your item(s) are currently on priority backorder for fulfillment.'
        : 'Payment verified, order confirmed',
      orderId: order.id,
      shiprocketOrderId: autoFulfill?.orderId || null,
      shiprocketShipmentId: autoFulfill?.shipmentId || null,
      trackingNumber: autoFulfill?.awbCode || null,
      carrierName: autoFulfill?.courierName || null,
      notifications,
    });
  });

  // ─── PUBLIC: Send/Resend WhatsApp order confirmation ───
  app.post('/api/merch/orders/:id/send-whatsapp', async (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid order ID' });
    }

    const order = db.prepare('SELECT id, customer_phone, order_number FROM merch_orders WHERE id = ?').get(orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const result = await sendMerchWhatsAppOrderConfirmation(orderId, req);
    if (!result.ok) {
      return res.status(502).json({
        success: false,
        message: result.message || 'Failed to send WhatsApp confirmation',
      });
    }

    return res.json({
      success: true,
      message: 'WhatsApp order confirmation sent',
      messageId: result.messageId || '',
      phone: result.to || '',
    });
  });

  // ─── COD Checkout ───
  app.post('/api/merch/checkout-cod', async (req, res) => {
    const { items, customer, address, billingAddress } = req.body || {};
    const authUser = getMerchAuthUser(req);
    const merchProfile = authUser ? ensureMerchCustomerProfileForUser(authUser) : null;
    const couponCode = normalizeMerchCouponCode(req.body?.couponCode);
    const bundleCode = String(req.body?.bundleCode || '').trim().toUpperCase();
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Cart is empty' });
    }
    const incomingCustomerName = String(customer?.name || merchProfile?.fullName || authUser?.name || '').trim();
    const incomingCustomerPhone = String(customer?.phone || merchProfile?.mobile || authUser?.mobile || '').trim();
    const incomingCustomerEmail = String(customer?.email || '').trim().toLowerCase();

    const hasIncomingRealEmail = hasRealEmail(incomingCustomerEmail);
    const existingRealEmail = hasRealEmail(authUser?.email)
      ? String(authUser.email).trim().toLowerCase()
      : (hasRealEmail(merchProfile?.email) ? String(merchProfile.email).trim().toLowerCase() : '');
    const realEmailToUse = hasIncomingRealEmail ? incomingCustomerEmail : existingRealEmail;

    // Only fill the account email when it has none; never overwrite an existing real login email with the checkout email.
    if (hasIncomingRealEmail && authUser && !hasRealEmail(authUser.email)) {
      try {
        const emailOwner = db
          .prepare('SELECT id FROM users WHERE email = ? AND id != ? LIMIT 1')
          .get(incomingCustomerEmail, authUser.id);
        if (!emailOwner) {
          db.prepare('UPDATE users SET email = ? WHERE id = ?').run(incomingCustomerEmail, authUser.id);
          db.prepare("UPDATE merch_customer_profiles SET email = ?, updated_at = datetime('now') WHERE user_id = ?").run(incomingCustomerEmail, authUser.id);
          if (merchProfile) merchProfile.email = incomingCustomerEmail;
          authUser.email = incomingCustomerEmail;
        }
      } catch (err) {
        console.warn('[Merch] Failed to update user email during COD checkout:', err?.message || err);
      }
    }

    const dbCustomerEmail = realEmailToUse || '';
    const resolvedCustomer = {
      name: incomingCustomerName,
      email: realEmailToUse || null,
      phone: incomingCustomerPhone,
    };

    if (!resolvedCustomer.name || !resolvedCustomer.phone) {
      return res.status(400).json({ error: 'Customer name and phone number required' });
    }
    if (!authUser && !resolvedCustomer.phone && !realEmailToUse) {
      return res.status(400).json({ error: 'Customer details required' });
    }

    let subtotal = 0;
    const validatedItems = [];

    const variantQuantities = {};
    for (const item of items) {
      const vid = Number(item.variantId || 0);
      const quantity = Math.max(1, Math.floor(Number(item.quantity || 0)));
      variantQuantities[vid] = (variantQuantities[vid] || 0) + quantity;
    }
    for (const [vid, totalQty] of Object.entries(variantQuantities)) {
      const purchase = getMerchPurchaseVariant(Number(vid));
      if (!purchase) return res.status(400).json({ error: `Variant ${vid} not found` });
      if (purchase.stock < totalQty) {
        return res.status(409).json({ error: `Insufficient stock for ${purchase.variant.product_name} (available: ${purchase.stock})` });
      }
    }
    for (const item of items) {
      const purchase = getMerchPurchaseVariant(Number(item.variantId || 0));
      const comboErr = validateComboItemPayload(item, purchase);
      if (comboErr) return res.status(400).json({ error: comboErr });
    }

    for (const item of items) {
      const purchase = getMerchPurchaseVariant(item.variantId);
      const variant = purchase?.variant;
      const quantity = Math.max(1, Math.floor(Number(item.quantity || 0)));
      const lineTotal = variant.price * quantity;
      subtotal += lineTotal;
      const isBundle = Boolean(item.isBundle || item.source === 'bundle');
      validatedItems.push({
        productId: Number(variant.product_id),
        variantId: variant.id,
        productName: variant.product_name,
        category: variant.category || '',
        variantLabel: [variant.size, variant.color].filter(Boolean).join(' / '),
        sku: variant.sku,
        unitPrice: variant.price,
        quantity,
        lineTotal,
        isBundle,
        isCombo: Number(variant.is_combo || 0) === 1,
        source: isBundle ? 'bundle' : 'individual',
      });
    }

    let campaignAttributionCookie = null;
    try {
      const rawCookie = req.cookies?.h2_campaign_attribution;
      if (rawCookie) {
        campaignAttributionCookie = typeof rawCookie === 'object' ? rawCookie : JSON.parse(decodeURIComponent(rawCookie));
      }
    } catch {}

    const campaignSlug = String(req.body?.campaignSlug || campaignAttributionCookie?.slug || '').trim();
    let effectiveCouponCode = normalizeMerchCouponCode(req.body?.couponCode || campaignAttributionCookie?.couponCode);
    if (!effectiveCouponCode && campaignSlug) {
      const campRow = db.prepare('SELECT coupon_code FROM merch_campaigns WHERE LOWER(slug) = LOWER(?) AND is_active = 1 LIMIT 1').get(campaignSlug);
      if (campRow?.coupon_code) effectiveCouponCode = normalizeMerchCouponCode(campRow.coupon_code);
    }

    let isInfluencerCampaignActive = Boolean(campaignSlug || campaignAttributionCookie?.influencerId || String(req.body?.landingPage || '').trim().toLowerCase() === 'ryan');
    if (!isInfluencerCampaignActive && effectiveCouponCode) {
      const cRow = db.prepare('SELECT influencer_id FROM coupons WHERE LOWER(code) = LOWER(?) LIMIT 1').get(effectiveCouponCode);
      if (cRow && Number(cRow.influencer_id) > 0) {
        isInfluencerCampaignActive = true;
      }
    }

    // Coupon takes priority over bundle and other discounts
    let couponResult = effectiveCouponCode
      ? validateMerchCouponForUser({
          code: effectiveCouponCode,
          userId: authUser?.id,
          userEmail: realEmailToUse || authUser?.email || incomingCustomerEmail,
          customerPhone: resolvedCustomer.phone || '',
          productIds: validatedItems.map((item) => item.productId),
          productLineTotals: validatedItems.reduce((totals, item) => ({ ...totals, [item.productId]: Number(totals[item.productId] || 0) + item.lineTotal }), {}),
          variantIds: validatedItems.map((item) => Number(item.variantId)),
          variantLineTotals: validatedItems.reduce((totals, item) => ({ ...totals, [item.variantId]: Number(totals[item.variantId] || 0) + item.lineTotal }), {}),
          campaignSlug: campaignSlug || null,
          campaignId: req.body?.campaignId || campaignAttributionCookie?.campaignId || null,
          items: validatedItems,
          subtotalAmountPaise: subtotal,
          privateTrackingProofToken: req.cookies?.[PRIVATE_TRACKING_PROOF_COOKIE] || '',
        })
      : { coupon: null, couponCode: '', discountAmountPaise: 0, finalAmountPaise: subtotal };
    if (couponResult?.error) {
      console.warn('[Merch] Invalid or expired coupon during COD checkout, proceeding without coupon:', couponResult.error);
      couponResult = { coupon: null, couponCode: '', discountAmountPaise: 0, finalAmountPaise: subtotal };
    }

    const isFF = couponResult?.coupon?.couponType === 'friends_family' ||
                 couponResult?.coupon?.coupon_type === 'friends_family' ||
                 couponResult?.coupon?.couponType === 'private' ||
                 couponResult?.coupon?.coupon_type === 'private' ||
                 campaignAttributionCookie?.attributionType === 'friends_family' ||
                 (!couponResult?.coupon && campaignAttributionCookie?.attributionType === 'private');
    if (isFF) {
      isInfluencerCampaignActive = false;
    }
    const { campaignId, influencerId } = isFF ? { campaignId: null, influencerId: null } : resolveOrderCampaignAttribution(req, couponResult);
    // Orders from the /ryan landing page always get Ryan's pricing and commission, with or without a coupon.
    const isRyanLanding = !isFF && String(req.body?.landingPage || '').trim().toLowerCase() === 'ryan';
    const hasScopeRules = Boolean(couponResult?.coupon?.scopeRules?.length > 0);
    const isRyan = !isFF && !hasScopeRules && (isRyanLanding || isRyanAttribution({
      coupon: couponResult?.coupon,
      influencerId,
      campaignId,
      campaignSlug: campaignSlug || req.body?.campaignSlug,
    }));
    const finalInfluencerId = isFF ? null : (hasScopeRules
      ? (Number(couponResult?.coupon?.influencerId || couponResult?.coupon?.influencer_id || influencerId || 0) || null)
      : (isRyan
        ? (Number(couponResult?.coupon?.influencerId || influencerId || 0) || getActiveRyanInfluencerId() || null)
        : influencerId));

    const hasActiveCoupon = Boolean(couponResult?.coupon && (Number(couponResult.discountAmountPaise || 0) > 0 || isRyan || hasScopeRules));
    const isCouponInfluencer = Boolean(
      couponResult?.coupon &&
      (
        Number(couponResult.coupon.influencer_id || couponResult.coupon.influencerId || 0) > 0 ||
        couponResult.coupon.influencer_name ||
        couponResult.coupon.influencer ||
        isInfluencerCampaignActive ||
        isRyan ||
        hasScopeRules
      )
    );
    const hasActiveInfluencerCoupon = Boolean(
      isCouponInfluencer &&
      (Number(couponResult?.discountAmountPaise || 0) > 0 || isRyan || hasScopeRules)
    );

    const bundleDiscountPaise = (hasActiveInfluencerCoupon && !isRyan && !hasScopeRules) ? 0 : getMerchBundleDiscountPaise(bundleCode, validatedItems);

    const shippingCharge = 0; // Free shipping by default as of now
    const codSurcharge = 5000; // ₹50
    const discountAmount = hasScopeRules
      ? Math.max(0, Math.round(Number(couponResult.discountAmountPaise || 0)))
      : (isRyan
        ? Math.max(0, getRyanPricing(validatedItems).bundleDiscountPaise + getRyanPricing(validatedItems).individualDiscountPaise)
        : (hasActiveInfluencerCoupon
          ? Math.max(0, Math.round(Number(couponResult.discountAmountPaise || 0)))
          : Math.min(subtotal, bundleDiscountPaise + Math.max(0, Math.round(Number(couponResult?.discountAmountPaise || 0))))));
    const discountedSubtotal = Math.max(0, subtotal - discountAmount);
    // Product prices are GST-inclusive; derive included GST on discounted amount.
    const gstAmount = Math.max(0, discountedSubtotal - Math.round(discountedSubtotal / 1.18));
    const commissionSnapshot = getMerchCommissionSnapshot(couponResult.coupon, validatedItems, { influencerId: finalInfluencerId, campaignId, campaignSlug: campaignSlug || req.body?.campaignSlug, forceRyan: isRyan });
    const totalAmount = Math.max(100, subtotal + shippingCharge + codSurcharge - discountAmount);
    const orderNumber = generateOrderNumber();
    const shippingAddressPayload = address || {};
    const billingAddressPayload = billingAddress || address || {};
    const isGuestCheckout = !authUser;
    const guestName = isGuestCheckout ? resolvedCustomer.name : null;
    const guestEmail = isGuestCheckout ? resolvedCustomer.email : null;
    const guestPhone = isGuestCheckout ? resolvedCustomer.phone : null;
    if (String(req.body?.currency || '').trim().toUpperCase() === 'USD') {
      return res.status(400).json({ error: 'Cash on Delivery is only available in INR' });
    }

    const result = db.prepare(`
      INSERT INTO merch_orders (order_number, customer_name, customer_email, customer_phone, guest_name, guest_email, guest_phone, is_guest, customer_user_id, customer_id, status, subtotal, gst_amount, shipping_charge, discount_amount, coupon_id, coupon_code, influencer_id, campaign_id, commission_amount_paise, commission_snapshot_at, total_amount, payment_method, payment_status, stock_deducted, shipping_address, billing_address, currency, exchange_rate, original_inr_amount, charged_amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, 'cod', 'cod_pending', 1, ?, ?, 'INR', 1, ?, ?)
    `).run(
      orderNumber,
      resolvedCustomer.name,
      dbCustomerEmail,
      resolvedCustomer.phone,
      guestName,
      isGuestCheckout ? (realEmailToUse || null) : null,
      guestPhone,
      isGuestCheckout ? 1 : 0,
      authUser?.id || null,
      merchProfile?.id || null,
      subtotal,
      gstAmount,
      shippingCharge,
      discountAmount,
      couponResult.coupon?.id || null,
      couponResult.couponCode || null,
      finalInfluencerId,
      campaignId,
      commissionSnapshot.total,
      totalAmount,
      JSON.stringify(shippingAddressPayload || {}),
      JSON.stringify(billingAddressPayload || shippingAddressPayload || {}),
      totalAmount / 100,
      totalAmount / 100
    );

    const orderId = result.lastInsertRowid;
    const insertItem = db.prepare('INSERT INTO merch_order_items (order_id, variant_id, product_name, variant_label, sku, unit_price, quantity, line_total, commission_amount_paise) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const item of validatedItems) {
      insertItem.run(orderId, item.variantId, item.productName, item.variantLabel, item.sku, item.unitPrice, item.quantity, item.lineTotal, commissionSnapshot.byProduct.get(Number(item.variantId)) || 0);
      decrementMerchPurchaseVariant(item.variantId, item.quantity);
    }

    if (Number(couponResult.coupon?.id || 0) > 0 && Number(couponResult.discountAmountPaise || 0) > 0) {
      if (Number(authUser?.id || 0) > 0) {
        recordMerchCouponRedemption({
          couponId: Number(couponResult.coupon.id),
          userId: Number(authUser.id),
          contextType: 'merch_cod',
          contextRef: String(orderId),
          discountAmountPaise: Number(couponResult.discountAmountPaise || 0),
        });
      } else {
        recordGuestCouponUsedByEmail(Number(couponResult.coupon.id), realEmailToUse);
      }
    }

    const customerUserId = authUser?.id || null;
    if (customerUserId) {
      const customerProfile = db.prepare('SELECT id FROM merch_customer_profiles WHERE user_id = ?').get(customerUserId);
      if (customerProfile) {
        db.prepare('DELETE FROM merch_customer_cart_items WHERE customer_id = ?').run(customerProfile.id);
      }
    }

    sendMerchOrderConfirmationEmail(orderId, req).catch((error) => {
      console.error('[Merch] Failed to send COD order confirmation email:', error?.message || error);
    });
    const notifications = await triggerMerchOrderConfirmationNotifications(orderId, req);

    res.json({
      success: true,
      orderNumber,
      orderId,
      currency: 'INR',
      subtotal,
      totalAmount,
      discountAmount,
      coupon: couponResult?.coupon ? buildMerchCouponPreview(couponResult) : null,
      notifications,
      message: 'COD order placed',
      customer: resolvedCustomer,
    });
  });

  // ─── ADMIN: Get all orders ───
  app.post('/api/merch/wishlist', requireMerchAuth, (req, res) => {
    const profile = ensureMerchCustomerProfileForUser(req.user);
    const productId = Number(req.body?.productId || 0) || null;
    const variantId = Number(req.body?.variantId || 0) || null;

    if (!profile || (!productId && !variantId)) {
      return res.status(400).json({ error: 'A product or variant is required' });
    }

    db.prepare(`
      INSERT OR IGNORE INTO merch_customer_wishlist_items (customer_id, product_id, variant_id)
      VALUES (?, ?, ?)
    `).run(profile.id, productId, variantId);

    const item = db.prepare(`
      SELECT id, customer_id AS customerId, product_id AS productId, variant_id AS variantId,
             created_at AS createdAt, updated_at AS updatedAt
      FROM merch_customer_wishlist_items
      WHERE customer_id = ?
        AND ((product_id = ?) OR (product_id IS NULL AND ? IS NULL))
        AND ((variant_id = ?) OR (variant_id IS NULL AND ? IS NULL))
      LIMIT 1
    `).get(profile.id, productId, productId, variantId, variantId);

    return res.json({ success: true, item });
  });

  app.delete('/api/merch/wishlist/:id', requireMerchAuth, (req, res) => {
    const profile = ensureMerchCustomerProfileForUser(req.user);
    const itemId = Number(req.params.id || 0);
    if (!profile || !itemId) {
      return res.status(400).json({ error: 'A wishlist item is required' });
    }

    const result = db.prepare(`
      DELETE FROM merch_customer_wishlist_items
      WHERE id = ? AND customer_id = ?
    `).run(itemId, profile.id);

    if (!result.changes) {
      return res.status(404).json({ error: 'Wishlist item not found' });
    }

    return res.json({ success: true, id: itemId });
  });

  // ─── CUSTOMER: Cart Endpoints (Account-isolated backend cart) ───
  app.get('/api/merch/cart', requireMerchAuth, (req, res) => {
    const profile = ensureMerchCustomerProfileForUser(req.user);
    if (!profile) {
      return res.status(404).json({ error: 'Customer profile not found' });
    }

    const rows = db.prepare(`
      SELECT c.id, c.customer_id AS customerId, c.variant_id AS variantId, c.quantity, c.is_bundle AS isBundle,
             v.product_id AS productId, v.sku, v.size, v.color, v.price, v.stock, v.image_url AS imageUrl,
             p.name AS productName, p.slug AS productSlug, p.is_active AS productActive, v.is_active AS variantActive
      FROM merch_customer_cart_items c
      JOIN merch_variants v ON v.id = c.variant_id
      JOIN merch_products p ON p.id = v.product_id
      WHERE c.customer_id = ? AND p.deleted_at IS NULL
      ORDER BY c.id ASC
    `).all(profile.id);

    const items = rows
      .filter((row) => row.variantActive && row.productActive && row.stock > 0)
      .map((row) => ({
        variantId: Number(row.variantId),
        productId: Number(row.productId),
        productName: row.productName,
        variantLabel: [row.size, row.color].filter(Boolean).join(' / '),
        price: Number(row.price),
        quantity: Math.min(Number(row.quantity || 1), Number(row.stock || 1)),
        isBundle: Boolean(row.isBundle),
        source: row.isBundle ? 'bundle' : 'individual',
        image: row.imageUrl,
        sku: row.sku,
      }));

    return res.json({ items });
  });

  app.put('/api/merch/cart', requireMerchAuth, (req, res) => {
    const profile = ensureMerchCustomerProfileForUser(req.user);
    if (!profile) {
      return res.status(404).json({ error: 'Customer profile not found' });
    }

    const incomingItems = Array.isArray(req.body?.items) ? req.body.items : [];

    const sync = db.transaction(() => {
      db.prepare('DELETE FROM merch_customer_cart_items WHERE customer_id = ?').run(profile.id);
      const insert = db.prepare(`
        INSERT INTO merch_customer_cart_items (customer_id, variant_id, quantity, is_bundle, updated_at)
        VALUES (?, ?, ?, ?, datetime('now'))
      `);
      for (const item of incomingItems) {
        const variantId = Number(item.variantId || item.id || 0);
        const quantity = Math.max(1, Math.min(99, Number(item.quantity || 1)));
        const isBundle = Boolean(item.isBundle || item.source === 'bundle') ? 1 : 0;
        if (variantId > 0) {
          const variantExists = db.prepare('SELECT id, stock FROM merch_variants WHERE id = ? AND is_active = 1').get(variantId);
          if (variantExists && variantExists.stock > 0) {
            insert.run(profile.id, variantId, Math.min(quantity, variantExists.stock), isBundle);
          }
        }
      }
    });

    try {
      sync();
    } catch (err) {
      console.error('[Merch] Failed to update customer cart:', err);
      return res.status(500).json({ error: 'Failed to update cart' });
    }

    return res.json({ success: true, count: incomingItems.length });
  });

  app.delete('/api/merch/cart', requireMerchAuth, (req, res) => {
    const profile = ensureMerchCustomerProfileForUser(req.user);
    if (!profile) {
      return res.status(404).json({ error: 'Customer profile not found' });
    }
    db.prepare('DELETE FROM merch_customer_cart_items WHERE customer_id = ?').run(profile.id);
    return res.json({ success: true });
  });

  app.get('/api/merch/profile', requireMerchAuth, (req, res) => {
    const profile = syncMerchGuestOrdersForUser(req.user) || ensureMerchCustomerProfileForUser(req.user);
    if (!profile) {
      return res.status(404).json({ message: 'Merch profile could not be created' });
    }

    const addresses = db
      .prepare(
        `SELECT id, customer_id AS customerId, label, address_type AS addressType, recipient_name AS recipientName,
                phone, alternate_phone AS alternatePhone, line1, line2,
                city, state, postal_code AS postalCode, country, is_default AS isDefault,
                created_at AS createdAt, updated_at AS updatedAt
         FROM merch_customer_addresses
         WHERE customer_id = ?
         ORDER BY isDefault DESC, datetime(createdAt) DESC, id DESC`
      )
      .all(profile.id);

    const cartItems = db
      .prepare(
        `SELECT id, customer_id AS customerId, variant_id AS variantId, quantity, created_at AS createdAt, updated_at AS updatedAt
         FROM merch_customer_cart_items
         WHERE customer_id = ?
         ORDER BY id DESC`
      )
      .all(profile.id);

    const wishlistItems = db
      .prepare(
        `SELECT id, customer_id AS customerId, product_id AS productId, variant_id AS variantId, created_at AS createdAt, updated_at AS updatedAt
         FROM merch_customer_wishlist_items
         WHERE customer_id = ?
         ORDER BY id DESC`
      )
      .all(profile.id);

    const includeEnvTestOrders = String(process.env.RAZORPAY_MODE || '').trim().toLowerCase() === 'test';
    const orders = loadMerchOrders({
      customerUserId: Number(req.user.id),
      customerId: Number(profile.id),
      includeUnconfirmed: true,
      includeTests: includeEnvTestOrders,
    }).filter((order) => !order.isInternalTest);

    const couponHistory = orders
      .filter((order) => Number(order.couponId || 0) > 0 || String(order.couponCode || '').trim() || String(order.influencerName || '').trim())
      .map((order) => ({
        orderId: Number(order.id),
        orderNumber: order.orderNumber || '',
        couponId: order.couponId == null ? null : Number(order.couponId),
        couponCode: String(order.couponCode || ''),
        influencerName: String(order.influencerName || ''),
        influencerCoupon: String(order.influencerName || '').trim()
          ? `${String(order.influencerName || '').trim()}${String(order.couponCode || '').trim() ? ` (${String(order.couponCode || '').trim()})` : ''}`
          : String(order.couponCode || '').trim(),
        discountAmount: Number(order.discountAmount || 0),
        createdAt: order.createdAt || null,
      }));

    const isReal = hasRealEmail(profile.email);
    const safeProfile = {
      ...profile,
      email: isReal ? profile.email : '',
      rawEmail: profile.email,
      hasRealEmail: isReal,
      displayEmail: isReal ? profile.email : 'Email not provided',
    };

    res.json({ profile: safeProfile, addresses, cartItems, wishlistItems, orders, couponHistory });
  });

  app.get('/api/merch/influencer-dashboard', requireMerchAuth, (req, res) => {
    const influencer = getInfluencerByEmail(req.user?.email);
    if (!influencer || Number(influencer.active ?? 1) !== 1) {
      return res.status(403).json({ message: 'influencer access is not available for this account' });
    }

    const dashboard = buildInfluencerDashboard(influencer, {
      page: req.query?.page || 1,
      pageSize: req.query?.pageSize || 8,
      search: req.query?.search || '',
      status: req.query?.status || '',
      startDate: req.query?.startDate || '',
      endDate: req.query?.endDate || '',
    });

    return res.json(dashboard);
  });

  async function sendFormattedInfluencerReportDownload(req, res, report, filenamePrefix = 'merch-influencer-report') {
    const format = String(req.query?.format || 'csv').toLowerCase();
    const influencerName = report?.influencer?.name || report?.influencer?.handle || `influencer-${report?.influencer?.id || 'report'}`;
    const slug = String(influencerName)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'influencer';

    if (format === 'pdf') {
      try {
        const pdfBuffer = await buildInfluencerReportPdfBuffer(report);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filenamePrefix}-${slug}.pdf"`);
        return res.send(pdfBuffer);
      } catch (err) {
        console.error('[Influencer Report PDF Error]:', err);
        return res.status(500).json({ message: err?.message || 'Unable to generate influencer report PDF.' });
      }
    }

    if (format === 'html') {
      const html = buildInfluencerAdminReportHtml(report);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filenamePrefix}-${slug}.html"`);
      return res.send(html);
    }

    if (format === 'json') {
      return res.json({ report });
    }

    const csv = buildInfluencerReportCsv(report);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filenamePrefix}-${slug}.csv"`);
    return res.send(csv);
  }

  app.get('/api/merch/influencer-dashboard/report', requireMerchAuth, async (req, res) => {
    const influencer = getInfluencerByEmail(req.user?.email);
    if (!influencer || Number(influencer.active ?? 1) !== 1) {
      return res.status(403).json({ message: 'Influencer access is not available for this account' });
    }

    const period = getInfluencerReportPeriod(req.query);
    const report = buildInfluencerAdminReport(influencer.id, {
      startDate: period.startDate,
      endDate: period.endDate,
      search: req.query?.search || '',
      status: req.query?.status || '',
    });
    if (!report) {
      return res.status(404).json({ message: 'Report data not found' });
    }

    return sendFormattedInfluencerReportDownload(req, res, report, 'h2-creator-report');
  });

  app.patch('/api/merch/profile', requireMerchAuth, (req, res) => {
    const profile = syncMerchGuestOrdersForUser(req.user) || ensureMerchCustomerProfileForUser(req.user);
    if (!profile) {
      return res.status(404).json({ message: 'Merch profile could not be created' });
    }

    const fullName = String(req.body?.fullName || req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const mobile = String(req.body?.mobile || req.body?.phone || '').trim();
    const avatarUrl = String(req.body?.avatarUrl || '').trim();
    const hasMobileField =
      Object.prototype.hasOwnProperty.call(req.body || {}, 'mobile') ||
      Object.prototype.hasOwnProperty.call(req.body || {}, 'phone');
    const hasEmailField = Object.prototype.hasOwnProperty.call(req.body || {}, 'email');

    if (fullName && !isValidMerchName(fullName)) {
      return res.status(400).json({ message: 'Name should contain letters and spaces only' });
    }
    if (hasMobileField && mobile) {
      if (!isValidMerchPhone(mobile)) {
        return res.status(400).json({ message: 'Enter a valid phone number' });
      }
      const incomingMobileNormalized = normalizeWhatsAppMobile(mobile) || mobile;
      const currentMobileNormalized = normalizeWhatsAppMobile(req.user?.mobile || profile?.phone || '') || String(req.user?.mobile || profile?.phone || '').trim();
      if (!currentMobileNormalized || incomingMobileNormalized !== currentMobileNormalized) {
        const existingMobileOwner = findUserByMobile(mobile, req.user.id);
        if (existingMobileOwner) {
          return res.status(409).json({ message: 'Mobile number is already linked to another account' });
        }
      }
    }
    if (hasEmailField && email) {
      if (!isValidMerchEmail(email)) {
        return res.status(400).json({ message: 'invalid email address' });
      }
      const existingEmailOwner = db
        .prepare('SELECT id FROM users WHERE lower(email) = ? AND id != ? LIMIT 1')
        .get(email, req.user.id);
      if (existingEmailOwner) {
        return res.status(409).json({ message: 'Email address already in use by another account' });
      }
    }

    const normalizedMobile = hasMobileField && mobile ? (normalizeWhatsAppMobile(mobile) || mobile) : null;
    const updates = [];
    const params = [];
    if (fullName) {
      updates.push('full_name = ?');
      params.push(fullName);
    }
    if (hasEmailField && email && hasRealEmail(email)) {
      updates.push('email = ?');
      params.push(email);
    }
    if (hasMobileField) {
      updates.push('mobile = ?');
      params.push(normalizedMobile || null);
    }
    if (avatarUrl) {
      updates.push('avatar_url = ?');
      params.push(avatarUrl);
    }

    if (updates.length) {
      updates.push("updated_at = datetime('now')");
      db.prepare(`UPDATE merch_customer_profiles SET ${updates.join(', ')} WHERE id = ?`).run(...params, profile.id);
    }
    if (hasMobileField && normalizedMobile) {
      db.prepare('UPDATE users SET mobile = ? WHERE id = ?').run(normalizedMobile, req.user.id);
    }
    if (hasEmailField && email && hasRealEmail(email)) {
      db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, req.user.id);
      req.user.email = email;
    }

    const nextProfile = getMerchCustomerProfileByUserId(req.user.id);
    const nextIsReal = hasRealEmail(nextProfile?.email);
    const safeNextProfile = nextProfile ? {
      ...nextProfile,
      email: nextIsReal ? nextProfile.email : '',
      rawEmail: nextProfile.email,
      hasRealEmail: nextIsReal,
      displayEmail: nextIsReal ? nextProfile.email : 'Email not provided',
    } : null;
    res.json({ profile: safeNextProfile || profile });
  });

  app.patch('/api/merch/influencer-profile', requireMerchAuth, (req, res) => {
    const influencer = getInfluencerByEmail(req.user?.email);
    if (!influencer || Number(influencer.active ?? 1) !== 1) {
      return res.status(403).json({ message: 'influencer access is not available for this account' });
    }

    const updates = [];
    const params = [];
    const name = String(req.body?.name || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const avatarUrl = String(req.body?.avatarUrl || req.body?.avatar_url || '').trim();
    const bio = String(req.body?.bio || '').trim();
    const preferredPaymentDetails = String(req.body?.preferredPaymentDetails || req.body?.preferred_payment_details || '').trim();
    const socialLinks = normalizeInfluencerPayload(req.body).socialLinks;

    if (phone && !/^[0-9+\-\s()]{7,20}$/.test(phone)) {
      return res.status(400).json({ message: 'invalid phone number' });
    }

    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'name') && name) {
      updates.push('name = ?');
      params.push(name);
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'phone')) {
      updates.push('phone = ?');
      params.push(phone || null);
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'avatarUrl') || Object.prototype.hasOwnProperty.call(req.body || {}, 'avatar_url')) {
      updates.push('avatar_url = ?');
      params.push(avatarUrl || null);
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'bio')) {
      updates.push('bio = ?');
      params.push(bio || null);
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'socialLinks') || Object.prototype.hasOwnProperty.call(req.body || {}, 'social_links')) {
      updates.push('social_links_json = ?');
      params.push(JSON.stringify(socialLinks || []));
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'preferredPaymentDetails') || Object.prototype.hasOwnProperty.call(req.body || {}, 'preferred_payment_details')) {
      updates.push('preferred_payment_details = ?');
      params.push(preferredPaymentDetails || null);
    }

    if (updates.length) {
      updates.push("updated_at = datetime('now')");
      db.prepare(`UPDATE merch_influencers SET ${updates.join(', ')} WHERE id = ?`).run(...params, influencer.id);
    }

    const updated = getInfluencerById(influencer.id);
    const dashboard = buildInfluencerDashboard(updated, { page: 1, pageSize: 8 });
    return res.json({
      influencer: serializeInfluencer(updated, dashboard?.couponPerformance || [], {
        totalOrders: dashboard?.summary?.totalOrdersReferred || 0,
        revenue: dashboard?.summary?.totalSalesGenerated || 0,
        couponUsage: dashboard?.summary?.couponUsage || 0,
      }, getInfluencerCommissionPayments(updated.id)),
      dashboard,
    });
  });

  function getMerchCustomerAddresses(customerId) {
    return db
      .prepare(
        `SELECT id, customer_id AS customerId, label, address_type AS addressType, recipient_name AS recipientName,
                phone, alternate_phone AS alternatePhone, line1, line2,
                city, state, postal_code AS postalCode, country, is_default AS isDefault,
                created_at AS createdAt, updated_at AS updatedAt
         FROM merch_customer_addresses
         WHERE customer_id = ?
         ORDER BY isDefault DESC, datetime(createdAt) DESC, id DESC`
      )
      .all(customerId);
  }

  function normalizeAddressInput(body = {}) {
    const rawAddressType = String(body.addressType || body.address_type || '').trim();
    const rawLabel = String(body.label || '').trim();
    const addressType = normalizeMerchAddressType(rawAddressType || rawLabel) || 'Home';
    return {
      label: addressType || rawLabel,
      addressType,
      recipientName: String(body.recipientName || body.recipient_name || '').trim(),
      phone: String(body.phone || body.mobile || '').trim(),
      alternatePhone: String(body.alternatePhone || body.alternate_phone || '').trim(),
      line1: String(body.line1 || '').trim(),
      line2: String(body.line2 || '').trim(),
      city: String(body.city || '').trim(),
      state: String(body.state || '').trim(),
      postalCode: String(body.postalCode || body.postal_code || '').trim(),
      country: String(body.country || 'India').trim() || 'India',
      isDefault: body.isDefault === true || body.is_default === true || body.isDefault === 1 || body.is_default === 1,
    };
  }

  function validateMerchAddressInput(address) {
    if (!address.recipientName || !address.phone || !address.line1) {
      return 'Recipient, phone, and address line 1 are required';
    }
    if (!isValidMerchName(address.recipientName)) {
      return 'Name should contain letters and spaces only';
    }
    if (!isValidMerchPhone(address.phone, address.country)) {
      return 'Enter a valid phone number';
    }
    if (address.alternatePhone && !isValidMerchPhone(address.alternatePhone, address.country)) {
      return 'Enter a valid alternate phone number';
    }
    if (!isValidMerchAddress(address.line1)) {
      return 'Enter a valid address';
    }
    if (address.line2 && !isValidMerchAddress(address.line2)) {
      return 'Enter a valid address';
    }
    if (address.city && !isValidMerchCityOrState(address.city)) {
      return 'Enter a valid city name';
    }
    if (address.state && !isValidMerchCityOrState(address.state)) {
      return 'Enter a valid state name';
    }
    if (address.postalCode && !isValidMerchPostalCode(address.postalCode, address.country)) {
      return 'Enter a valid postal code';
    }
    return '';
  }

  app.post('/api/merch/addresses', requireMerchAuth, (req, res) => {
    const profile = syncMerchGuestOrdersForUser(req.user) || ensureMerchCustomerProfileForUser(req.user);
    if (!profile) {
      return res.status(404).json({ message: 'Merch profile could not be created' });
    }

    const address = normalizeAddressInput(req.body);
    const validationError = validateMerchAddressInput(address);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    const existingCount = db
      .prepare('SELECT COUNT(*) AS count FROM merch_customer_addresses WHERE customer_id = ?')
      .get(profile.id).count;
    const shouldSetDefault = address.isDefault || existingCount === 0;

    if (shouldSetDefault) {
      db.prepare('UPDATE merch_customer_addresses SET is_default = 0 WHERE customer_id = ?').run(profile.id);
    }

    db
      .prepare(
        `INSERT INTO merch_customer_addresses
          (customer_id, label, address_type, recipient_name, phone, alternate_phone, line1, line2, city, state, postal_code, country, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
      )
      .run(
        profile.id,
        address.label || null,
        address.addressType || null,
        address.recipientName,
        address.phone,
        address.alternatePhone || null,
        address.line1,
        address.line2 || null,
        address.city || null,
        address.state || null,
        address.postalCode || null,
        address.country,
        shouldSetDefault ? 1 : 0
      );

    res.status(201).json({ addresses: getMerchCustomerAddresses(profile.id) });
  });

  app.patch('/api/merch/addresses/:id', requireMerchAuth, (req, res) => {
    const profile = syncMerchGuestOrdersForUser(req.user) || ensureMerchCustomerProfileForUser(req.user);
    if (!profile) {
      return res.status(404).json({ message: 'Merch profile could not be created' });
    }

    const addressId = Number(req.params.id);
    if (!Number.isInteger(addressId)) {
      return res.status(400).json({ message: 'Invalid address id' });
    }

    const existing = db
      .prepare('SELECT id FROM merch_customer_addresses WHERE id = ? AND customer_id = ?')
      .get(addressId, profile.id);
    if (!existing) {
      return res.status(404).json({ message: 'Address not found' });
    }

    const address = normalizeAddressInput(req.body);
    const validationError = validateMerchAddressInput(address);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    if (address.isDefault) {
      db.prepare('UPDATE merch_customer_addresses SET is_default = 0 WHERE customer_id = ?').run(profile.id);
    }

    db
      .prepare(
        `UPDATE merch_customer_addresses
         SET label = ?, address_type = ?, recipient_name = ?, phone = ?, alternate_phone = ?,
             line1 = ?, line2 = ?, city = ?, state = ?, postal_code = ?, country = ?,
             is_default = CASE WHEN ? THEN 1 ELSE is_default END,
             updated_at = datetime('now')
         WHERE id = ? AND customer_id = ?`
      )
      .run(
        address.label || null,
        address.addressType || null,
        address.recipientName,
        address.phone,
        address.alternatePhone || null,
        address.line1,
        address.line2 || null,
        address.city || null,
        address.state || null,
        address.postalCode || null,
        address.country,
        address.isDefault ? 1 : 0,
        addressId,
        profile.id
      );

    res.json({ addresses: getMerchCustomerAddresses(profile.id) });
  });

  app.patch('/api/merch/addresses/:id/default', requireMerchAuth, (req, res) => {
    const profile = syncMerchGuestOrdersForUser(req.user) || ensureMerchCustomerProfileForUser(req.user);
    if (!profile) {
      return res.status(404).json({ message: 'Merch profile could not be created' });
    }

    const addressId = Number(req.params.id);
    if (!Number.isInteger(addressId)) {
      return res.status(400).json({ message: 'Invalid address id' });
    }

    const existing = db
      .prepare('SELECT id FROM merch_customer_addresses WHERE id = ? AND customer_id = ?')
      .get(addressId, profile.id);
    if (!existing) {
      return res.status(404).json({ message: 'Address not found' });
    }

    db.prepare('UPDATE merch_customer_addresses SET is_default = 0 WHERE customer_id = ?').run(profile.id);
    db
      .prepare("UPDATE merch_customer_addresses SET is_default = 1, updated_at = datetime('now') WHERE id = ? AND customer_id = ?")
      .run(addressId, profile.id);

    res.json({ addresses: getMerchCustomerAddresses(profile.id) });
  });

  app.delete('/api/merch/addresses/:id', requireMerchAuth, (req, res) => {
    const profile = syncMerchGuestOrdersForUser(req.user) || ensureMerchCustomerProfileForUser(req.user);
    if (!profile) {
      return res.status(404).json({ message: 'Merch profile could not be created' });
    }

    const addressId = Number(req.params.id);
    if (!Number.isInteger(addressId)) {
      return res.status(400).json({ message: 'Invalid address id' });
    }

    const deleted = db
      .prepare('DELETE FROM merch_customer_addresses WHERE id = ? AND customer_id = ?')
      .run(addressId, profile.id);

    if (!deleted.changes) {
      return res.status(404).json({ message: 'Address not found' });
    }

    const addresses = getMerchCustomerAddresses(profile.id);
    if (addresses.length && !addresses.some((address) => Number(address.isDefault) === 1)) {
      db
        .prepare("UPDATE merch_customer_addresses SET is_default = 1, updated_at = datetime('now') WHERE id = ? AND customer_id = ?")
        .run(addresses[0].id, profile.id);
    }

    res.json({ addresses: getMerchCustomerAddresses(profile.id) });
  });

  app.get('/api/merch/orders', requireMerchAuth, (req, res) => {
    const profile = syncMerchGuestOrdersForUser(req.user) || ensureMerchCustomerProfileForUser(req.user);
    const includeEnvTestOrders = String(process.env.RAZORPAY_MODE || '').trim().toLowerCase() === 'test';
    const orders = loadMerchOrders({
      customerUserId: Number(req.user.id),
      customerId: Number(profile?.id || 0),
      includeUnconfirmed: true,
      includeTests: includeEnvTestOrders,
    }).filter((order) => {
      if (order.isInternalTest) return false;
      const status = String(order.status || '').toLowerCase();
      const paymentStatus = String(order.paymentStatus || '').toLowerCase();
      if (status === 'cancelled' && paymentStatus !== 'paid' && paymentStatus !== 'refunded') {
        return false;
      }
      return true;
    });

    res.json({ orders });
  });

  // Customers may cancel only while the order is still being prepared. The
  // ownership check is done against both the user and the linked merch profile
  // because older orders can have either identifier populated.
  app.post('/api/merch/orders/:id/cancel', requireMerchAuth, (req, res) => {
    const profile = syncMerchGuestOrdersForUser(req.user) || ensureMerchCustomerProfileForUser(req.user);
    const order = db.prepare(`
      SELECT * FROM merch_orders
      WHERE id = ? AND (customer_user_id = ? OR customer_id = ?)
    `).get(Number(req.params.id), Number(req.user.id), Number(profile?.id || 0));
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const currentStatus = String(order.status || '').toLowerCase();
    const currentPaymentStatus = String(order.payment_status || '').toLowerCase();

    // If order was pending / unpaid, cancel removes it completely from orders
    if ((currentStatus === 'pending' || currentPaymentStatus === 'pending') && currentPaymentStatus !== 'paid') {
      db.prepare('DELETE FROM merch_order_items WHERE order_id = ?').run(order.id);
      db.prepare('DELETE FROM merch_orders WHERE id = ?').run(order.id);
      return res.json({ success: true, removed: true, orderId: order.id });
    }

    if (currentStatus === 'cancelled') {
      const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(order.id);
      return res.json({ success: true, order: buildMerchOrderRecord(order, items) });
    }
    if (['delivered', 'returned'].includes(currentStatus)) {
      return res.status(409).json({ error: 'This order can no longer be cancelled because it has already been delivered.' });
    }

    const cancel = db.transaction(() => {
      const result = db.prepare(`
        UPDATE merch_orders
        SET status = 'cancelled',
            cancelled_by = 'customer',
            cancelled_at = datetime('now'),
            payment_status = CASE WHEN payment_status = 'cod_pending' THEN 'cancelled' ELSE payment_status END,
            updated_at = datetime('now')
        WHERE id = ? AND status NOT IN ('delivered', 'returned', 'cancelled')
      `).run(order.id);
      if (result.changes) {
        db.prepare(`
          UPDATE merch_order_stock_shortages
          SET is_resolved = 1, resolved_at = datetime('now'), resolved_by = 'cancelled_by_customer'
          WHERE order_id = ? AND is_resolved = 0
        `).run(order.id);
        if (['paid', 'cod_pending'].includes(String(order.payment_status || '').toLowerCase())) {
          restoreMerchOrderStock(order.id);
        }
      }
    });
    cancel();

    if (order.shiprocket_order_id && shiprocket.isConfigured()) {
      shiprocket.cancelOrder({ shiprocketOrderIds: [order.shiprocket_order_id] }).catch((err) => {
        console.warn('[Shiprocket] Customer cancel - Shiprocket cancel notice:', err.message);
      });
      db.prepare(`UPDATE merch_orders SET shiprocket_status = 'CANCELLED' WHERE id = ?`).run(order.id);
    }

    sendMerchOrderCancellationEmail(
      order.id,
      { cancelledBy: 'customer', reason: req.body?.reason || '' },
      req
    ).catch((err) => {
      console.error('[Merch] Customer cancel email notice:', err?.message || err);
    });

    const updated = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(order.id);
    const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(order.id);
    res.json({ success: true, order: buildMerchOrderRecord(updated, items) });
  });

  app.delete('/api/merch/orders/:id', requireMerchAuth, (req, res) => {
    const profile = syncMerchGuestOrdersForUser(req.user) || ensureMerchCustomerProfileForUser(req.user);
    const order = db.prepare(`
      SELECT * FROM merch_orders
      WHERE id = ? AND (customer_user_id = ? OR customer_id = ?)
    `).get(Number(req.params.id), Number(req.user.id), Number(profile?.id || 0));
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const currentStatus = String(order.status || '').toLowerCase();
    const currentPaymentStatus = String(order.payment_status || '').toLowerCase();

    if ((currentStatus === 'pending' || currentPaymentStatus === 'pending') && currentPaymentStatus !== 'paid') {
      db.prepare('DELETE FROM merch_order_items WHERE order_id = ?').run(order.id);
      db.prepare('DELETE FROM merch_orders WHERE id = ?').run(order.id);
      return res.json({ success: true, removed: true, orderId: order.id });
    }
  });

  app.get('/api/merch/admin/orders', requireAdmin, (req, res) => {
    const { status, startDate, endDate, includeUnconfirmed, includeTests } = req.query;
    const orders = loadMerchOrders({
      status: status === 'all' ? null : status,
      startDate,
      endDate,
      includeUnconfirmed: includeUnconfirmed === 'true' || includeUnconfirmed === '1',
      includeTests: includeTests === 'true' || includeTests === '1',
    });
    res.json({ orders, total: orders.length });
  });

  // ─── ADMIN: Create manual / in-store walk-in order ───
  app.post('/api/merch/admin/orders', requireAdmin, async (req, res) => {
    try {
      const incomingName = String(req.body?.customerName || req.body?.name || '').trim();
      const incomingPhone = String(req.body?.customerPhone || req.body?.phone || '').trim();
      const incomingEmail = String(req.body?.customerEmail || req.body?.email || '').trim().toLowerCase();
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

      if (!incomingName || incomingName.length < 2) {
        return res.status(400).json({ error: 'Customer name is required (at least 2 characters).' });
      }
      if (!incomingPhone || incomingPhone.length < 7) {
        return res.status(400).json({ error: 'Valid customer phone number is required.' });
      }
      if (!rawItems.length) {
        return res.status(400).json({ error: 'At least one product item is required.' });
      }

      // Check customer user ID / profile if exists
      let matchedUserId = null;
      let matchedCustomerId = null;
      if (incomingEmail && hasRealEmail(incomingEmail)) {
        const u = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1').get(incomingEmail);
        if (u) matchedUserId = u.id;
        const cp = db.prepare('SELECT id FROM merch_customer_profiles WHERE LOWER(email) = LOWER(?) LIMIT 1').get(incomingEmail);
        if (cp) matchedCustomerId = cp.id;
      }
      if (!matchedUserId && incomingPhone) {
        const u = db.prepare('SELECT id FROM users WHERE mobile = ? LIMIT 1').get(incomingPhone);
        if (u) matchedUserId = u.id;
        const cp = db.prepare('SELECT id FROM merch_customer_profiles WHERE mobile = ? LIMIT 1').get(incomingPhone);
        if (cp) matchedCustomerId = cp.id;
      }

      const isRealEmail = hasRealEmail(incomingEmail);
      const dbCustomerEmail = isRealEmail ? incomingEmail : '';

      // Validate items and check stock
      const validatedItems = [];
      let subtotalPaise = 0;

      for (const item of rawItems) {
        const variantId = Number(item.variantId);
        const qty = Math.max(1, Math.floor(Number(item.quantity || 1)));
        if (!Number.isInteger(variantId) || variantId <= 0) {
          return res.status(400).json({ error: `Invalid variant ID: ${item.variantId}` });
        }
        const purchase = getMerchPurchaseVariant(variantId);
        if (!purchase) {
          return res.status(400).json({ error: `Variant ID ${variantId} not found.` });
        }
        if (purchase.stock < qty) {
          return res.status(409).json({
            error: `Insufficient stock for ${purchase.variant.product_name} (${purchase.variant.size || ''} ${purchase.variant.color || ''} ${purchase.variant.sku}). Available: ${purchase.stock}, Requested: ${qty}`,
          });
        }

        const unitPricePaise = (item.unitPriceInr != null && Number(item.unitPriceInr) >= 0)
          ? Math.round(Number(item.unitPriceInr) * 100)
          : Number(purchase.variant.price || 0);

        const lineTotalPaise = unitPricePaise * qty;
        subtotalPaise += lineTotalPaise;

        validatedItems.push({
          variantId,
          productId: Number(purchase.variant.product_id),
          productName: purchase.variant.product_name,
          variantLabel: [purchase.variant.size, purchase.variant.color].filter(Boolean).join(' / '),
          sku: purchase.variant.sku,
          unitPrice: unitPricePaise,
          quantity: qty,
          lineTotal: lineTotalPaise,
        });
      }

      // Financials
      const discountPaise = Math.max(0, Math.round(Number(req.body?.discountAmountInr || 0) * 100));
      const shippingChargePaise = Math.max(0, Math.round(Number(req.body?.shippingChargeInr || 0) * 100));
      const discountedSubtotalPaise = Math.max(0, subtotalPaise - discountPaise);
      const gstAmountPaise = Math.max(0, discountedSubtotalPaise - Math.round(discountedSubtotalPaise / 1.18));
      const totalAmountPaise = Math.max(0, discountedSubtotalPaise + shippingChargePaise);

      // Delivery & Address
      const deliveryType = String(req.body?.deliveryType || 'pickup').trim().toLowerCase();
      const defaultStoreAddress = {
        line1: '47A, Journalist Colony, Road No:70',
        city: 'Hyderabad',
        state: 'Telangana',
        pincode: '500033',
        deliveryType: 'In-Store Pickup / Walk-in',
      };
      const shippingAddressPayload = deliveryType === 'delivery' && req.body?.shippingAddress && req.body?.shippingAddress?.line1
        ? {
            line1: String(req.body.shippingAddress.line1 || '').trim(),
            line2: String(req.body.shippingAddress.line2 || '').trim(),
            city: String(req.body.shippingAddress.city || '').trim(),
            state: String(req.body.shippingAddress.state || '').trim(),
            pincode: String(req.body.shippingAddress.pincode || '').trim(),
            deliveryType: 'Courier Delivery',
          }
        : defaultStoreAddress;

      // Payment Method & Status
      let paymentMethod = String(req.body?.paymentMethod || 'cash').trim().toLowerCase();
      if (!['cash', 'upi', 'card', 'bank_transfer', 'cod', 'other'].includes(paymentMethod)) {
        paymentMethod = 'cash';
      }

      let paymentStatus = String(req.body?.paymentStatus || '').trim().toLowerCase();
      if (!paymentStatus) {
        paymentStatus = paymentMethod === 'cod' ? 'cod_pending' : 'paid';
      }

      let orderStatus = String(req.body?.orderStatus || '').trim().toLowerCase();
      if (!orderStatus) {
        orderStatus = (deliveryType === 'pickup' && paymentStatus === 'paid') ? 'delivered' : 'processing';
      }

      const orderNumber = generateOrderNumber();

      // Atomic execution
      const orderTxn = db.transaction(() => {
        // 1. Deduct stock
        for (const item of validatedItems) {
          decrementMerchPurchaseVariant(item.variantId, item.quantity);
        }

        // 2. Insert order
        const orderInsert = db.prepare(`
          INSERT INTO merch_orders (
            order_number, customer_name, customer_email, customer_phone,
            guest_name, guest_email, guest_phone, is_guest,
            customer_user_id, customer_id, status, subtotal, gst_amount,
            shipping_charge, discount_amount, coupon_id, coupon_code,
            total_amount, payment_method, payment_status, stock_deducted,
            shipping_address, billing_address, currency, exchange_rate,
            original_inr_amount, charged_amount, created_at, updated_at, delivered_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'INR', 1, ?, ?, datetime('now'), datetime('now'), ?)
        `).run(
          orderNumber,
          incomingName,
          dbCustomerEmail,
          incomingPhone,
          matchedUserId ? null : incomingName,
          matchedUserId ? null : (isRealEmail ? incomingEmail : null),
          matchedUserId ? null : incomingPhone,
          matchedUserId ? 0 : 1,
          matchedUserId,
          matchedCustomerId,
          orderStatus,
          subtotalPaise,
          gstAmountPaise,
          shippingChargePaise,
          discountPaise,
          req.body?.couponId ? Number(req.body.couponId) : null,
          req.body?.couponCode ? String(req.body.couponCode).trim().toUpperCase() : null,
          totalAmountPaise,
          paymentMethod,
          paymentStatus,
          JSON.stringify(shippingAddressPayload),
          JSON.stringify(shippingAddressPayload),
          totalAmountPaise / 100,
          totalAmountPaise / 100,
          orderStatus === 'delivered' ? new Date().toISOString() : null
        );

        const newOrderId = orderInsert.lastInsertRowid;

        // 3. Insert items
        const itemInsert = db.prepare(`
          INSERT INTO merch_order_items (
            order_id, variant_id, product_name, variant_label, sku,
            unit_price, quantity, line_total, commission_amount_paise
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
        `);

        for (const item of validatedItems) {
          itemInsert.run(
            newOrderId,
            item.variantId,
            item.productName,
            item.variantLabel,
            item.sku,
            item.unitPrice,
            item.quantity,
            item.lineTotal
          );
        }

        return newOrderId;
      });

      const orderId = orderTxn();

      // Notifications
      if (isRealEmail && req.body?.sendConfirmationEmail !== false) {
        sendMerchOrderConfirmationEmail(orderId, req).catch((err) => {
          console.warn('[Merch Admin Order] Email notification error:', err?.message || err);
        });
      }
      if (incomingPhone && req.body?.sendWhatsApp !== false) {
        triggerMerchOrderConfirmationNotifications(orderId, req).catch((err) => {
          console.warn('[Merch Admin Order] WhatsApp notification error:', err?.message || err);
        });
      }

      return res.status(201).json({
        success: true,
        message: `Order ${orderNumber} created successfully. Payment: ${paymentMethod === 'cash' ? 'Paid in Cash' : paymentMethod.toUpperCase()}.`,
        orderId,
        orderNumber,
        totalAmountInr: totalAmountPaise / 100,
        paymentMethod,
        paymentStatus,
        status: orderStatus,
      });
    } catch (err) {
      console.error('[Merch Admin Order Error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to create admin order.' });
    }
  });

  app.get('/api/merch/admin/customers', requireAdmin, (req, res) => {
    const profiles = db
      .prepare(
        `SELECT id, user_id AS userId, full_name AS fullName, email, mobile AS phone,
                avatar_url AS avatarUrl, created_at AS createdAt, updated_at AS updatedAt
         FROM merch_customer_profiles
         ORDER BY datetime(created_at) DESC, id DESC`
      )
      .all();

    const profilesById = new Map(profiles.map((profile) => [Number(profile.id), profile]));
    const profilesByUserId = new Map(
      profiles
        .filter((profile) => Number(profile.userId || 0) > 0)
        .map((profile) => [Number(profile.userId), profile])
    );
    const profilesByEmail = new Map(
      profiles
        .filter((profile) => String(profile.email || '').trim())
        .map((profile) => [normalizeMerchCustomerEmail(profile.email), profile])
    );
    const profilesByPhone = new Map(
      profiles
        .filter((profile) => String(profile.phone || '').trim())
        .map((profile) => [normalizeMerchCustomerPhone(profile.phone), profile])
    );
    const customersByKey = new Map();

    const savedAddresses = db
      .prepare(
        `SELECT id, customer_id AS customerId, label, address_type AS addressType, recipient_name AS recipientName,
                phone, alternate_phone AS alternatePhone, line1, line2,
                city, state, postal_code AS postalCode, country, is_default AS isDefault,
                created_at AS createdAt, updated_at AS updatedAt
         FROM merch_customer_addresses
         ORDER BY datetime(created_at) DESC, id DESC`
      )
      .all();

    const orders = db
      .prepare(
        `SELECT id, order_number AS orderNumber, customer_name AS customerName, customer_email AS customerEmail,
                customer_phone AS customerPhone, guest_name AS guestName, guest_email AS guestEmail,
                customer_user_id AS customerUserId, customer_id AS customerId,
                total_amount AS totalAmount, discount_amount AS discountAmount, coupon_code AS couponCode,
                payment_method AS paymentMethod, payment_status AS paymentStatus, status,
                is_internal_test AS isInternalTest, razorpay_order_id AS razorpayOrderId, razorpay_payment_id AS razorpayPaymentId, razorpay_mode AS razorpayMode,
                created_at AS createdAt, shipping_address AS shippingAddress, billing_address AS billingAddress
         FROM merch_orders
         ORDER BY datetime(created_at) ASC, id ASC`
      )
      .all();

    function ensureCustomer(key, seed = {}) {
      if (!customersByKey.has(key)) {
        customersByKey.set(key, createMerchCustomerRecord(seed));
      }

      const customer = customersByKey.get(key);
      if (seed.profileId && !customer.profileId) customer.profileId = seed.profileId;
      if (seed.userId && !customer.userId) customer.userId = seed.userId;
      if (seed.name && !customer.name) customer.name = String(seed.name).trim();
      if (seed.email && !customer.email) customer.email = String(seed.email).trim().toLowerCase();
      if (seed.phone && !customer.phone) customer.phone = String(seed.phone).trim();
      if (seed.avatarUrl && !customer.avatarUrl) customer.avatarUrl = String(seed.avatarUrl).trim();
      if (seed.registrationDate && !customer.registrationDate) customer.registrationDate = seed.registrationDate;
      return customer;
    }

    for (const profile of profiles) {
      const customer = ensureCustomer(`profile:${profile.id}`, {
        id: Number(profile.id),
        profileId: Number(profile.id),
        userId: Number(profile.userId || 0) || null,
        name: profile.fullName || '',
        email: profile.email || '',
        phone: profile.phone || '',
        avatarUrl: profile.avatarUrl || '',
        registrationDate: profile.createdAt || null,
      });

      customer.id = Number(profile.id);
      customer.profileId = Number(profile.id);
      customer.userId = Number(profile.userId || 0) || null;
      customer.name = String(profile.fullName || customer.name || '').trim();
      customer.email = String(profile.email || customer.email || '').trim().toLowerCase();
      customer.phone = String(profile.phone || customer.phone || '').trim();
      customer.avatarUrl = String(profile.avatarUrl || customer.avatarUrl || '').trim();
      customer.registrationDate = customer.registrationDate || profile.createdAt || null;
    }

    for (const address of savedAddresses) {
      const profileId = Number(address.customerId || 0);
      if (!profileId) continue;
      const profile = profilesById.get(profileId);
      if (!profile) continue;

      const customer = ensureCustomer(`profile:${profile.id}`, {
        id: Number(profile.id),
        profileId: Number(profile.id),
        userId: Number(profile.userId || 0) || null,
        name: profile.fullName || '',
        email: profile.email || '',
        phone: profile.phone || '',
        avatarUrl: profile.avatarUrl || '',
        registrationDate: profile.createdAt || null,
      });
      addMerchCustomerAddress(customer, address, 'saved');
    }

    for (const order of orders) {
      if (!isVisibleMerchOrder(order)) {
        continue;
      }

      const linkedProfileId = Number(order.customerId || 0);
      const linkedUserId = Number(order.customerUserId || 0);
      const linkedProfile = linkedProfileId > 0
        ? profilesById.get(linkedProfileId)
        : linkedUserId > 0
          ? profilesByUserId.get(linkedUserId)
          : null;

      const normalizedEmail = normalizeMerchCustomerEmail(order.customerEmail);
      const normalizedPhone = normalizeMerchCustomerPhone(order.customerPhone);
      const matchedProfile = linkedProfile
        || (normalizedEmail ? profilesByEmail.get(normalizedEmail) : null)
        || (normalizedPhone ? profilesByPhone.get(normalizedPhone) : null)
        || null;
      const customerKey = matchedProfile
        ? `profile:${matchedProfile.id}`
        : normalizedEmail
          ? `guest-email:${normalizedEmail}`
          : normalizedPhone
            ? `guest-phone:${normalizedPhone}`
            : `guest-order:${order.id}`;

      const customer = ensureCustomer(customerKey, matchedProfile
        ? {
            id: Number(matchedProfile.id),
            profileId: Number(matchedProfile.id),
            userId: Number(matchedProfile.userId || 0) || null,
            name: matchedProfile.fullName || order.customerName || '',
            email: matchedProfile.email || order.customerEmail || '',
            phone: matchedProfile.phone || order.customerPhone || '',
            avatarUrl: matchedProfile.avatarUrl || '',
            registrationDate: matchedProfile.createdAt || order.createdAt || null,
          }
        : {
            id: customerKey,
            name: order.customerName || 'Guest Customer',
            email: order.customerEmail || '',
            phone: order.customerPhone || '',
            registrationDate: order.createdAt || null,
          });

      const orderTotal = Number(order.totalAmount || 0);
      const paymentStatus = String(order.paymentStatus || '').trim().toLowerCase();
      const orderTime = getMerchCustomerActivityTimestamp(order.createdAt);
      const registrationTime = getMerchCustomerActivityTimestamp(customer.registrationDate);

      customer.name = String(customer.name || order.customerName || '').trim();
      customer.email = String(customer.email || order.customerEmail || '').trim().toLowerCase();
      customer.phone = String(customer.phone || order.customerPhone || '').trim();
      customer.merchandiseOrders += 1;
      const couponCode = String(order.couponCode || '').trim();
      const discountAmount = Number(order.discountAmount || 0);
      if (couponCode) {
        customer.couponRedemptions.push({
          orderNumber: String(order.orderNumber || ''),
          couponCode,
          discountAmount,
          createdAt: order.createdAt || null,
        });
        customer.couponDiscountTotal += discountAmount;
      }
      if (paymentStatus === 'paid') {
        customer.lifetimeMerchSpend += orderTotal;
      }

      if (!customer.registrationDate || (registrationTime > 0 && orderTime > 0 && orderTime < registrationTime)) {
        customer.registrationDate = order.createdAt || customer.registrationDate;
      }

      if (!customer.lastOrderAt || orderTime >= customer.lastOrderAt) {
        customer.lastOrderAt = orderTime;
        customer.lastOrder = {
          orderNumber: order.orderNumber,
          createdAt: order.createdAt || null,
          status: order.status || 'pending',
          couponCode,
          discountAmount,
        };
      }

      const shippingAddress = parseMerchShippingAddress(order.shippingAddress);
      const billingAddress = parseMerchShippingAddress(order.billingAddress);
      if (shippingAddress) {
        addMerchCustomerAddress(customer, shippingAddress, 'order');
      }
      if (billingAddress) {
        addMerchCustomerAddress(customer, billingAddress, 'order');
      }
    }

    const customers = Array.from(customersByKey.values())
      .filter((customer) => !isTestMerchCustomer(customer) && customer.merchandiseOrders > 0)
      .map((customer) => finalizeMerchCustomerRecord(customer))
      .sort((left, right) => {
        const leftTime = getMerchCustomerActivityTimestamp(left.lastOrder?.createdAt || left.registrationDate);
        const rightTime = getMerchCustomerActivityTimestamp(right.lastOrder?.createdAt || right.registrationDate);
        return rightTime - leftTime;
      });

    res.json({ customers, total: customers.length });
  });

  app.get('/api/merch/admin/influencers', requireAdmin, (_req, res) => {
    const influencers = loadMerchInfluencers();
    const reportableSql = buildReportableInfluencerOrderSql('mo');
    const monthlyRows = db.prepare(`
      SELECT mo.influencer_id AS influencerId,
             substr(mo.created_at, 1, 7) AS month,
             COUNT(*) AS orders,
             COALESCE(SUM(CASE WHEN LOWER(COALESCE(mo.payment_status, '')) = 'paid' THEN 1 ELSE 0 END), 0) AS paidOrders,
             COALESCE(SUM(CASE WHEN LOWER(COALESCE(mo.payment_status, '')) = 'cod_pending' THEN 1 ELSE 0 END), 0) AS codPendingOrders,
             COALESCE(SUM(mo.total_amount), 0) AS revenue,
             COALESCE(SUM(mo.commission_amount_paise), 0) AS commission,
             SUM(CASE WHEN mo.coupon_id IS NOT NULL OR TRIM(COALESCE(mo.coupon_code, '')) != '' THEN 1 ELSE 0 END) AS couponUsage
      FROM merch_orders mo
      JOIN merch_influencers i ON i.id = mo.influencer_id
      WHERE mo.influencer_id IS NOT NULL
        AND ${reportableSql}
      GROUP BY mo.influencer_id, substr(mo.created_at, 1, 7)
      ORDER BY month DESC
    `).all();
    const monthlyByInfluencer = new Map();
    monthlyRows.forEach((row) => {
      const id = Number(row.influencerId);
      if (!monthlyByInfluencer.has(id)) monthlyByInfluencer.set(id, []);
      monthlyByInfluencer.get(id).push({
        month: row.month,
        monthLabel: formatMerchReportMonth(row.month),
        orders: Number(row.orders || 0),
        paidOrders: Number(row.paidOrders || 0),
        codPendingOrders: Number(row.codPendingOrders || 0),
        revenue: Number(row.revenue || 0),
        commission: Number(row.commission || 0),
        couponUsage: Number(row.couponUsage || 0),
      });
    });
    influencers.forEach((influencer) => {
      influencer.monthlySales = monthlyByInfluencer.get(Number(influencer.id)) || [];
    });
    const dailyRows = db.prepare(`
      SELECT mo.influencer_id AS influencerId,
             substr(mo.created_at, 1, 10) AS day,
             COUNT(*) AS orders,
             COALESCE(SUM(CASE WHEN LOWER(COALESCE(mo.payment_status, '')) = 'paid' THEN 1 ELSE 0 END), 0) AS paidOrders,
             COALESCE(SUM(CASE WHEN LOWER(COALESCE(mo.payment_status, '')) = 'cod_pending' THEN 1 ELSE 0 END), 0) AS codPendingOrders,
             COALESCE(SUM(mo.total_amount), 0) AS revenue,
             COALESCE(SUM(mo.commission_amount_paise), 0) AS commission,
             SUM(CASE WHEN mo.coupon_id IS NOT NULL OR TRIM(COALESCE(mo.coupon_code, '')) != '' THEN 1 ELSE 0 END) AS couponUsage
      FROM merch_orders mo
      JOIN merch_influencers i ON i.id = mo.influencer_id
      WHERE mo.influencer_id IS NOT NULL
        AND ${reportableSql}
      GROUP BY mo.influencer_id, substr(mo.created_at, 1, 10)
      ORDER BY day DESC
    `).all();
    const dailyByInfluencer = new Map();
    dailyRows.forEach((row) => {
      const id = Number(row.influencerId);
      if (!dailyByInfluencer.has(id)) dailyByInfluencer.set(id, []);
      dailyByInfluencer.get(id).push({
        day: row.day,
        orders: Number(row.orders || 0),
        revenue: Number(row.revenue || 0),
        commission: Number(row.commission || 0),
        couponUsage: Number(row.couponUsage || 0),
      });
    });
    influencers.forEach((influencer) => {
      influencer.dailySales = dailyByInfluencer.get(Number(influencer.id)) || [];
    });
    res.json({ influencers, total: influencers.length });
  });

  app.post('/api/merch/admin/influencers', requireAdmin, (req, res) => {
    const influencer = normalizeInfluencerPayload(req.body);
    if (!influencer.name || !influencer.handle) {
      return res.status(400).json({ message: 'Influencer name and social handle are required' });
    }
    if (influencer.email) {
      const existingByEmail = getInfluencerByEmail(influencer.email);
      if (existingByEmail) {
        db.prepare(`
          UPDATE merch_influencers
          SET name = ?, handle = ?, phone = ?, notes = ?, avatar_url = ?, bio = ?, social_links_json = ?,
             preferred_payment_details = ?, commission_per_order_paise = ?, paid_commission = ?, active = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(
          influencer.name,
          influencer.handle || null,
          influencer.phone || null,
          influencer.notes || null,
          influencer.avatarUrl || null,
          influencer.bio || null,
          influencer.socialLinks.length ? JSON.stringify(influencer.socialLinks) : null,
          influencer.preferredPaymentDetails || null,
          influencer.commissionPerOrderPaise,
          existingByEmail.paidCommission ?? existingByEmail.paid_commission ?? 0,
          influencer.active,
          existingByEmail.id
        );
        const updated = getInfluencerById(existingByEmail.id);
        return res.status(200).json({ influencer: serializeInfluencer(updated, [], {}, []) });
      }
    }

    const result = db.prepare(`
      INSERT INTO merch_influencers (name, handle, email, phone, notes, avatar_url, bio, social_links_json, preferred_payment_details, commission_per_order_paise, paid_commission, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
    `).run(
      influencer.name,
      influencer.handle || null,
      influencer.email || null,
      influencer.phone || null,
      influencer.notes || null,
      influencer.avatarUrl || null,
      influencer.bio || null,
      influencer.socialLinks.length ? JSON.stringify(influencer.socialLinks) : null,
      influencer.preferredPaymentDetails || null,
      influencer.commissionPerOrderPaise,
      0, // paid_commission always starts at 0 for new influencer
      influencer.active
    );

    const created = getInfluencerById(result.lastInsertRowid);
    res.status(201).json({ influencer: serializeInfluencer(created, [], {}, []) });
  });

  app.put('/api/merch/admin/influencers/:id', requireAdmin, (req, res) => {
    const influencerId = Number(req.params.id);
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'Invalid influencer id' });
    }
    const existing = getInfluencerById(influencerId);
    if (!existing) {
      return res.status(404).json({ message: 'Influencer not found' });
    }

    const influencer = normalizeInfluencerPayload({
      ...existing,
      ...req.body,
      active: Object.prototype.hasOwnProperty.call(req.body || {}, 'active') ? req.body.active : existing.active,
    });
    if (!influencer.name || !influencer.handle) {
      return res.status(400).json({ message: 'Influencer name and social handle are required' });
    }
    if (influencer.email) {
      const existingByEmail = getInfluencerByEmail(influencer.email);
      if (existingByEmail && Number(existingByEmail.id) !== influencerId) {
        return res.status(409).json({ message: 'An influencer with this email already exists.' });
      }
    }

    db.prepare(`
      UPDATE merch_influencers
      SET name = ?, handle = ?, email = ?, phone = ?, notes = ?, avatar_url = ?, bio = ?, social_links_json = ?,
          preferred_payment_details = ?, commission_per_order_paise = ?, paid_commission = ?, active = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      influencer.name,
      influencer.handle || null,
      influencer.email || null,
      influencer.phone || null,
      influencer.notes || null,
      influencer.avatarUrl || null,
      influencer.bio || null,
      influencer.socialLinks.length ? JSON.stringify(influencer.socialLinks) : null,
      influencer.preferredPaymentDetails || null,
      influencer.commissionPerOrderPaise,
      existing.paidCommission ?? existing.paid_commission ?? 0, // Locked: cannot be altered via normal PUT route
      influencer.active,
      influencerId
    );

    const updated = loadMerchInfluencers().find((item) => Number(item.id) === influencerId);
    res.json({ influencer: updated });
  });

  app.patch('/api/merch/admin/influencers/:id/active', requireAdmin, (req, res) => {
    const influencerId = Number(req.params.id);
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'Invalid influencer id' });
    }
    const active = req.body?.active === false || Number(req.body?.active) === 0 ? 0 : 1;
    const result = db.prepare(`
      UPDATE merch_influencers
      SET active = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(active, influencerId);
    if (!result.changes) {
      return res.status(404).json({ message: 'Influencer not found' });
    }
    const updated = loadMerchInfluencers().find((item) => Number(item.id) === influencerId);
    res.json({ influencer: updated });
  });

  app.put('/api/merch/admin/influencers/:id/coupons', requireAdmin, (req, res) => {
    const influencerId = Number(req.params.id);
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'Invalid influencer id' });
    }
    const influencer = getInfluencerById(influencerId);
    if (!influencer) {
      return res.status(404).json({ message: 'Influencer not found' });
    }

    const codes = Array.from(new Set(
      (Array.isArray(req.body?.couponCodes) ? req.body.couponCodes : String(req.body?.couponCodes || req.body?.coupons || '').split(/[\n,]/))
        .map((code) => normalizeMerchCouponCode(code))
        .filter(Boolean)
    ));

    const update = db.transaction(() => {
      db.prepare(`
        UPDATE coupons
        SET influencer_id = NULL
        WHERE portal = 'merch'
          AND influencer_id = ?
          ${codes.length ? `AND code NOT IN (${codes.map(() => '?').join(', ')})` : ''}
      `).run(influencerId, ...codes);

      if (!codes.length) return [];

      const rows = db.prepare(`
        SELECT id, code
        FROM coupons
        WHERE portal = 'merch'
          AND code IN (${codes.map(() => '?').join(', ')})
      `).all(...codes);
      const foundCodes = new Set(rows.map((row) => String(row.code || '').toUpperCase()));
      const missingCodes = codes.filter((code) => !foundCodes.has(code));
      if (missingCodes.length) {
        const error = new Error(`Coupon(s) not found for merch: ${missingCodes.join(', ')}`);
        error.status = 400;
        throw error;
      }

      db.prepare(`
        UPDATE coupons
        SET influencer_id = ?
        WHERE portal = 'merch'
          AND code IN (${codes.map(() => '?').join(', ')})
      `).run(influencerId, ...codes);

      return rows;
    });

    try {
      update();
    } catch (error) {
      return res.status(error.status || 500).json({ message: error.message || 'Unable to assign coupons' });
    }

    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'notes')) {
      db.prepare("UPDATE merch_influencers SET notes = ?, updated_at = datetime('now') WHERE id = ?")
        .run(String(req.body.notes || '').trim() || null, influencerId);
    }

    const updated = loadMerchInfluencers().find((item) => Number(item.id) === influencerId);
    res.json({ influencer: updated });
  });

  app.delete('/api/merch/admin/influencers/:id/coupons/:couponId', requireAdmin, (req, res) => {
    const influencerId = Number(req.params.id);
    const couponId = Number(req.params.couponId);
    if (!Number.isInteger(influencerId) || !Number.isInteger(couponId)) {
      return res.status(400).json({ message: 'Invalid influencer or coupon id' });
    }
    db.prepare(`
      UPDATE coupons
      SET influencer_id = NULL
      WHERE id = ?
        AND influencer_id = ?
        AND portal = 'merch'
    `).run(couponId, influencerId);
    const updated = loadMerchInfluencers().find((item) => Number(item.id) === influencerId);
    res.json({ influencer: updated || null });
  });

  // ─── Influencer Campaigns Admin Endpoints ───
  app.get('/api/merch/admin/campaigns', requireAdmin, (_req, res) => {
    try {
      const reportableSql = buildReportableInfluencerOrderSql('mo');
      const rows = db.prepare(`
        SELECT c.id, c.slug, c.name, c.influencer_id AS influencerId, c.coupon_id AS couponId,
               c.coupon_code AS couponCode, c.target_product_id AS targetProductId,
               c.target_variant_id AS targetVariantId, c.target_variant_ids AS targetVariantIds,
               c.is_active AS isActive, c.created_at AS createdAt,
               i.name AS influencerName, i.handle AS influencerHandle,
               p.name AS targetProductName,
               v.sku AS targetVariantSku,
               v.color AS targetVariantColor,
               v.size AS targetVariantSize,
               v.price AS targetVariantPrice,
               (SELECT COUNT(*) FROM merch_campaign_clicks WHERE campaign_id = c.id) AS clicksCount,
               (SELECT COUNT(*) FROM merch_orders mo WHERE mo.campaign_id = c.id AND ${reportableSql}) AS ordersCount,
               (SELECT COALESCE(SUM(mo.total_amount), 0) FROM merch_orders mo WHERE mo.campaign_id = c.id AND ${reportableSql}) AS revenuePaise
        FROM merch_campaigns c
        JOIN merch_influencers i ON i.id = c.influencer_id
        LEFT JOIN merch_products p ON p.id = c.target_product_id
        LEFT JOIN merch_variants v ON v.id = c.target_variant_id
        ORDER BY datetime(c.created_at) DESC, c.id DESC
      `).all();

      const allVariants = db.prepare('SELECT id, product_id, sku, color, size, price, is_active FROM merch_variants').all();
      const variantMap = new Map(allVariants.map((v) => [v.id, v]));

      const campaigns = rows.map((row) => {
        const clicks = Number(row.clicksCount || 0);
        const orders = Number(row.ordersCount || 0);
        const revenue = Number(row.revenuePaise || 0);
        const conversionRate = clicks > 0 ? Math.round((orders / clicks) * 1000) / 10 : 0;
        const parsedVariantIds = parseCampaignVariantIds(row);
        const targetVariants = parsedVariantIds.map((id) => variantMap.get(id)).filter(Boolean).map((v) => ({
          id: v.id,
          sku: v.sku,
          color: v.color,
          size: v.size,
          price: Number(v.price || 0),
        }));
        const productVariants = allVariants.filter((v) => Number(v.product_id) === Number(row.targetProductId) && Number(v.is_active ?? 1) === 1);
        const allProductVariantsCount = productVariants.length || 4;

        return {
          id: row.id,
          slug: row.slug,
          name: row.name,
          influencerId: row.influencerId,
          influencerName: row.influencerName,
          influencerHandle: row.influencerHandle,
          couponId: row.couponId,
          couponCode: row.couponCode,
          targetProductId: row.targetProductId,
          targetProductName: row.targetProductName || 'H2 Water Bottle',
          targetVariantId: row.targetVariantId,
          targetVariantIds: parsedVariantIds,
          targetVariants,
          allProductVariantsCount,
          targetVariantSku: row.targetVariantSku || '',
          targetVariantColor: row.targetVariantColor || '',
          targetVariantSize: row.targetVariantSize || '',
          targetVariantPrice: Number(row.targetVariantPrice || 0),
          isActive: Number(row.isActive) === 1,
          clicks,
          orders,
          revenue,
          conversionRate,
          createdAt: row.createdAt,
          url: `/c/${row.slug}`,
        };
      });

      res.json({ campaigns });
    } catch (err) {
      console.error('[Admin Campaigns Error]:', err);
      res.status(500).json({ error: 'Failed to load campaigns' });
    }
  });

  function handleSaveCampaign(req, res, overrideCampaignId = null) {
    try {
      const influencerId = Number(req.body?.influencerId);
      const rawCouponCode = String(req.body?.couponCode || '').trim();
      const rawSlug = String(req.body?.slug || '').trim();
      const campaignName = String(req.body?.name || '').trim() || `${rawSlug} Campaign`;
      let targetProductId = Number(req.body?.targetProductId) || 11;
      let targetVariantId = Number(req.body?.targetVariantId) || 569;
      const updateCampaignId = overrideCampaignId || Number(req.body?.campaignId);

      if (!influencerId || influencerId <= 0) {
        return res.status(400).json({ error: 'Influencer is required' });
      }
      const influencer = db.prepare('SELECT id, name, active FROM merch_influencers WHERE id = ?').get(influencerId);
      if (!influencer) {
        return res.status(404).json({ error: 'Influencer not found' });
      }

      if (!rawCouponCode) {
        return res.status(400).json({ error: 'Coupon code is required' });
      }
      const coupon = db.prepare(`
        SELECT id, code, is_active, active, valid_from, valid_till, expires_at, portal, applies_to, discount_type, discount_value
        FROM coupons
        WHERE LOWER(TRIM(code)) = LOWER(TRIM(?)) AND portal = 'merch'
        LIMIT 1
      `).get(rawCouponCode);

      if (!coupon) {
        return res.status(400).json({ error: `Coupon '${rawCouponCode}' does not exist in Merch portal` });
      }
      if (Number(coupon.is_active ?? coupon.active ?? 1) !== 1) {
        return res.status(400).json({ error: `Coupon '${coupon.code}' is currently inactive` });
      }
      const expiry = coupon.valid_till || coupon.expires_at;
      if (expiry && new Date(expiry).getTime() < Date.now()) {
        return res.status(400).json({ error: `Coupon '${coupon.code}' has expired` });
      }

      // Slug validation
      if (!rawSlug || !/^[A-Za-z0-9_-]{2,50}$/.test(rawSlug)) {
        return res.status(400).json({ error: 'Slug must be 2-50 alphanumeric characters (letters, numbers, hyphens, underscores)' });
      }

      // Check for update mode vs create mode
      if (updateCampaignId && updateCampaignId > 0) {
        const existingCampaign = db.prepare('SELECT id FROM merch_campaigns WHERE id = ?').get(updateCampaignId);
        if (!existingCampaign) {
          return res.status(404).json({ error: 'Campaign to update was not found' });
        }
        const conflict = db.prepare('SELECT id FROM merch_campaigns WHERE LOWER(slug) = LOWER(?) AND id != ?').get(rawSlug, updateCampaignId);
        if (conflict) {
          return res.status(409).json({ error: `Campaign slug '${rawSlug}' is already in use by another campaign.` });
        }

        // Parse target variants
        let incomingVariantIds = req.body?.targetVariantIds;
        if (!Array.isArray(incomingVariantIds) && req.body?.targetVariantId) incomingVariantIds = [req.body.targetVariantId];
        if (typeof incomingVariantIds === 'string') {
          try { incomingVariantIds = JSON.parse(incomingVariantIds); } catch (_) { incomingVariantIds = incomingVariantIds.split(',').map((s) => s.trim()); }
        }
        let validVariantIds = [];
        let validVariants = [];
        if (Array.isArray(incomingVariantIds) && incomingVariantIds.length > 0) {
          const cleanedIds = incomingVariantIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
          if (cleanedIds.length > 0) {
            validVariants = db.prepare(`SELECT id, product_id, sku, color, size, price FROM merch_variants WHERE id IN (${cleanedIds.map(() => '?').join(',')}) AND is_active = 1`).all(...cleanedIds);
            validVariantIds = validVariants.map((v) => v.id);
          }
        }
        if (validVariants.length === 0) {
          validVariants = db.prepare('SELECT id, product_id, sku, color, size, price FROM merch_variants WHERE product_id = ? AND is_active = 1').all(targetProductId);
          validVariantIds = validVariants.map((v) => v.id);
        }
        targetVariantId = validVariantIds[0] || 569;
        targetProductId = validVariants[0]?.product_id || targetProductId;
        const targetVariantIdsJson = JSON.stringify(validVariantIds);

        db.prepare(`
          UPDATE merch_campaigns
          SET slug = ?, name = ?, influencer_id = ?, coupon_id = ?, coupon_code = ?,
              target_product_id = ?, target_variant_id = ?, target_variant_ids = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(rawSlug, campaignName, influencerId, coupon.id, coupon.code, targetProductId, targetVariantId, targetVariantIdsJson, updateCampaignId);

        // Also ensure this coupon is associated with the influencer in coupons table
        try {
          db.prepare('UPDATE coupons SET influencer_id = ? WHERE (id = ? OR LOWER(TRIM(code)) = LOWER(TRIM(?))) AND (influencer_id IS NULL OR influencer_id = ?)').run(influencerId, coupon.id, coupon.code, influencerId);
        } catch (_) {}

        return res.json({
          campaign: {
            id: updateCampaignId,
            slug: rawSlug,
            name: campaignName,
            influencerId,
            influencerName: influencer.name,
            couponId: coupon.id,
            couponCode: coupon.code,
            targetProductId,
            targetVariantId,
            targetVariantIds: validVariantIds,
            isActive: true,
            url: `/c/${rawSlug}`,
          }
        });
      }

      const existingSlug = db.prepare('SELECT id, slug FROM merch_campaigns WHERE LOWER(slug) = LOWER(?) LIMIT 1').get(rawSlug);
      if (existingSlug) {
        return res.status(409).json({ error: `Campaign slug '${rawSlug}' already exists. Please choose a different slug or edit the existing campaign.` });
      }

      // Check target variants: support targetVariantIds (array) or targetVariantId (single)
      let incomingVariantIds = req.body?.targetVariantIds;
      if (!Array.isArray(incomingVariantIds) && (req.body?.targetVariantId || req.body?.targetVariantSku)) {
        if (req.body?.targetVariantId) {
          incomingVariantIds = [req.body.targetVariantId];
        }
      }
      if (typeof incomingVariantIds === 'string') {
        try { incomingVariantIds = JSON.parse(incomingVariantIds); } catch (_) { incomingVariantIds = incomingVariantIds.split(',').map((s) => s.trim()); }
      }

      let validVariantIds = [];
      let validVariants = [];

      if (Array.isArray(incomingVariantIds) && incomingVariantIds.length > 0) {
        const cleanedIds = incomingVariantIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
        if (cleanedIds.length > 0) {
          validVariants = db.prepare(`SELECT id, product_id, sku, color, size, price FROM merch_variants WHERE id IN (${cleanedIds.map(() => '?').join(',')}) AND is_active = 1`).all(...cleanedIds);
          validVariantIds = validVariants.map((v) => v.id);
        }
      }

      // Fallback verification by SKU or single targetVariantId if no array was provided or found
      if (validVariants.length === 0) {
        const rawSku = String(req.body?.targetVariantSku || '').trim();
        let fallbackVariant = null;
        if (rawSku) {
          fallbackVariant = db.prepare('SELECT id, product_id, sku, color, size, price FROM merch_variants WHERE sku = ? LIMIT 1').get(rawSku);
        }
        if (!fallbackVariant && targetVariantId) {
          fallbackVariant = db.prepare('SELECT id, product_id, sku, color, size, price FROM merch_variants WHERE id = ?').get(targetVariantId);
        }
        if (!fallbackVariant) {
          fallbackVariant = db.prepare('SELECT id, product_id, sku, color, size, price FROM merch_variants WHERE product_id = ? AND is_active = 1 LIMIT 1').get(targetProductId)
            || db.prepare("SELECT id, product_id, sku, color, size, price FROM merch_variants WHERE sku LIKE '%BTL%' AND is_active = 1 LIMIT 1").get()
            || db.prepare('SELECT id, product_id, sku, color, size, price FROM merch_variants WHERE is_active = 1 LIMIT 1').get();
        }
        if (fallbackVariant) {
          validVariants = [fallbackVariant];
          validVariantIds = [fallbackVariant.id];
        }
      }

      if (validVariants.length === 0) {
        return res.status(400).json({ error: 'At least one valid target variant must be selected' });
      }

      targetVariantId = validVariantIds[0];
      targetProductId = validVariants[0].product_id || targetProductId;
      const targetVariantIdsJson = JSON.stringify(validVariantIds);

      const insertResult = db.prepare(`
        INSERT INTO merch_campaigns (slug, name, influencer_id, coupon_id, coupon_code, target_product_id, target_variant_id, target_variant_ids, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))
      `).run(rawSlug, campaignName, influencerId, coupon.id, coupon.code, targetProductId, targetVariantId, targetVariantIdsJson);

      const campaignId = insertResult.lastInsertRowid;

      // Also ensure this coupon is associated with the influencer in coupons table if not already
      try {
        db.prepare('UPDATE coupons SET influencer_id = ? WHERE (id = ? OR LOWER(TRIM(code)) = LOWER(TRIM(?))) AND (influencer_id IS NULL OR influencer_id = ?)').run(influencerId, coupon.id, coupon.code, influencerId);
      } catch {}

      res.status(201).json({
        campaign: {
          id: campaignId,
          slug: rawSlug,
          name: campaignName,
          influencerId,
          influencerName: influencer.name,
          couponId: coupon.id,
          couponCode: coupon.code,
          targetProductId,
          targetVariantId,
          targetVariantIds: validVariantIds,
          isActive: true,
          url: `/c/${rawSlug}`,
        }
      });
    } catch (err) {
      console.error('[Save Campaign Error]:', err);
      res.status(500).json({ error: err?.message || 'Failed to save campaign' });
    }
  }

  app.post('/api/merch/admin/campaigns', requireAdmin, (req, res) => handleSaveCampaign(req, res));
  app.put('/api/merch/admin/campaigns/:id', requireAdmin, (req, res) => handleSaveCampaign(req, res, Number(req.params.id)));

  app.patch('/api/merch/admin/campaigns/:id/active', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (!id || id <= 0) return res.status(400).json({ error: 'Invalid campaign id' });
    const isActive = Boolean(req.body?.isActive);
    db.prepare("UPDATE merch_campaigns SET is_active = ?, updated_at = datetime('now') WHERE id = ?").run(isActive ? 1 : 0, id);
    res.json({ success: true, id, isActive });
  });

  function getInfluencerReportPeriod(query = {}) {
    const month = String(query.month || '').match(/^\d{4}-\d{2}$/)?.[0] || '';
    if (!month) return { startDate: query.startDate || '', endDate: query.endDate || '' };
    const start = new Date(`${month}-01T00:00:00Z`);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    return { startDate: month + '-01', endDate: end.toISOString().slice(0, 10) };
  }

  app.get('/api/merch/admin/influencers/:id/report', requireAdmin, (req, res) => {
    const influencerId = Number(req.params.id);
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'Invalid influencer id' });
    }
    const period = getInfluencerReportPeriod(req.query);
    const report = buildInfluencerAdminReport(influencerId, {
      startDate: period.startDate,
      endDate: period.endDate,
      search: req.query?.search || '',
      status: req.query?.status || '',
    });
    if (!report) {
      return res.status(404).json({ message: 'Influencer not found' });
    }
    res.json({ report });
  });

  app.get('/api/merch/admin/influencers/:id/report/download', requireAdmin, async (req, res) => {
    const influencerId = Number(req.params.id);
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'Invalid influencer id' });
    }
    const period = getInfluencerReportPeriod(req.query);
    const report = buildInfluencerAdminReport(influencerId, {
      startDate: period.startDate,
      endDate: period.endDate,
      search: req.query?.search || '',
      status: req.query?.status || '',
    });
    if (!report) {
      return res.status(404).json({ message: 'Influencer not found' });
    }

    return sendFormattedInfluencerReportDownload(req, res, report, 'merch-influencer-report');
  });

  app.post('/api/merch/admin/influencers/:id/report/email', requireAdmin, async (req, res) => {
    const influencerId = Number(req.params.id);
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'Invalid influencer id' });
    }

    const period = getInfluencerReportPeriod(req.body || {});
    const report = buildInfluencerAdminReport(influencerId, {
      startDate: period.startDate,
      endDate: period.endDate,
      search: req.body?.search || '',
      status: req.body?.status || '',
    });
    if (!report) {
      return res.status(404).json({ message: 'Influencer not found' });
    }

    const influencer = report.influencer || {};
    const recipientEmail = normalizeInfluencerEmail(req.body?.email || influencer.email);
    if (!isValidMerchEmail(recipientEmail)) {
      return res.status(400).json({ message: 'Influencer email is required to send the report.' });
    }

    const subject = `Merch influencer report - ${String(influencer.name || 'Influencer').trim()}`;
    const periodLabel = String(report.periodLabel || 'all available dates');
    const summary = report.summary || {};
    const codPendingCount = Number(summary.codPendingOrders || 0);
    const paidCount = Number(summary.confirmedPaidOrders ?? Math.max(0, Number(summary.totalOrdersReferred || 0) - codPendingCount));
    const orderBreakdownNote = codPendingCount > 0 ? ` (${paidCount} Paid, ${codPendingCount} COD Pending)` : '';
    const isDateFiltered = Boolean(summary.hasDateFilter);
    const periodEarnedAmt = Number(summary.periodCommissionEarned ?? summary.totalCommissionEarned ?? 0);
    const periodPaidAmt = Number(summary.periodCommissionPaid ?? summary.commissionPaid ?? 0);
    const lifetimeBalanceAmt = Number(summary.lifetimeCommissionPending ?? summary.commissionPending ?? 0);
    const text = [
      `Merch influencer report for ${String(influencer.name || 'Influencer').trim()}.`,
      `Period: ${periodLabel}.`,
      '',
      `Orders: ${summary.totalOrdersReferred || 0}${orderBreakdownNote}`,
      `Revenue: ${formatMerchCurrency(summary.totalSalesGenerated || 0)}`,
      `${isDateFiltered ? 'Commission earned (period)' : 'Commission earned'}: ${formatMerchCurrency(periodEarnedAmt)}`,
      `${isDateFiltered ? 'Commission paid (in period)' : 'Commission paid'}: ${formatMerchCurrency(periodPaidAmt)}`,
      `Outstanding balance (lifetime): ${formatMerchCurrency(lifetimeBalanceAmt)}`,
      '',
      'A detailed report is attached below for your records.',
    ].join('\n');
    const html = buildInfluencerAdminReportHtml(report);
    const attachmentSlug = String(influencer.name || `influencer-${influencerId}`)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `influencer-${influencerId}`;
    const attachmentName = `merch-influencer-report-${attachmentSlug}.html`;

    const transporter = getMerchReportTransporter();
    const fromEmail = String(process.env.SMTP_FROM || process.env.SMTP_USER || process.env.MAIL_FROM || 'support@h2houseofhealth.com').trim();

    try {
      if (transporter && fromEmail) {
        await transporter.sendMail({
          from: fromEmail,
          to: recipientEmail,
          subject,
          text,
          html,
          attachments: [
            {
              filename: attachmentName,
              content: html,
              contentType: 'text/html',
            },
          ],
        });
        return res.json({ message: `Influencer report emailed successfully to ${recipientEmail}.`, recipientEmail });
      }

      if (typeof sendMerchEmail === 'function') {
        await sendMerchEmail({
          to: recipientEmail,
          subject,
          text,
          html,
        });
        return res.json({ message: `Influencer report emailed successfully to ${recipientEmail}.`, recipientEmail });
      }

      return res.status(500).json({ message: 'Email service is not configured.' });
    } catch (error) {
      console.error('Failed to send influencer report email:', error);
      res.status(500).json({ message: error.message || 'Unable to send influencer report email.' });
    }
  });

  app.post('/api/merch/admin/influencers/:id/report/whatsapp', requireAdmin, async (req, res) => {
    const influencerId = Number(req.params.id);
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'Invalid influencer id' });
    }

    const period = getInfluencerReportPeriod(req.body || {});
    const report = buildInfluencerAdminReport(influencerId, {
      startDate: period.startDate,
      endDate: period.endDate,
      search: req.body?.search || '',
    });
    if (!report) {
      return res.status(404).json({ message: 'Influencer not found' });
    }

    const influencer = report.influencer || {};
    const rawPhone = String(req.body?.phone || influencer.phone || '').trim();
    const cleanPhone = normalizeMerchWhatsAppPhone(rawPhone);
    if (!cleanPhone) {
      return res.status(400).json({ message: 'Influencer phone number is required to send via WhatsApp.' });
    }

    const periodLabel = String(report.periodLabel || 'all available dates');
    const summary = report.summary || {};
    const couponList = Array.isArray(report.couponPerformance) && report.couponPerformance.length
      ? report.couponPerformance.map((c) => c.code).filter(Boolean).join(', ')
      : 'None';

    const codPendingCount = Number(summary.codPendingOrders || 0);
    const paidCount = Number(summary.confirmedPaidOrders ?? Math.max(0, Number(summary.totalOrdersReferred || 0) - codPendingCount));
    const orderBreakdownNote = codPendingCount > 0 ? ` (${paidCount} Paid, ${codPendingCount} COD Pending)` : '';

    const isDateFiltered = Boolean(summary.hasDateFilter);
    const periodEarnedAmt = Number(summary.periodCommissionEarned ?? summary.totalCommissionEarned ?? 0);
    const periodPaidAmt = Number(summary.periodCommissionPaid ?? summary.commissionPaid ?? 0);
    const lifetimeBalanceAmt = Number(summary.lifetimeCommissionPending ?? summary.commissionPending ?? 0);
    const textLines = [
      `*H2 House of Health - Influencer Performance Report*`,
      `Hello ${String(influencer.name || 'Partner').trim()}! Here is your latest performance report summary:`,
      ``,
      `📅 *Period:* ${periodLabel}`,
      `📦 *Orders Referred:* ${summary.totalOrdersReferred || 0}${orderBreakdownNote}`,
      `💰 *Sales Generated:* ${formatMerchCurrency(summary.totalSalesGenerated || 0)}`,
      `🏷️ *Active Coupons:* ${couponList}`,
      `💵 *${isDateFiltered ? 'Commission Earned (Period)' : 'Commission Earned'}:* ${formatMerchCurrency(periodEarnedAmt)}`,
      `✅ *${isDateFiltered ? 'Commission Paid (In Period)' : 'Commission Paid'}:* ${formatMerchCurrency(periodPaidAmt)}`,
      `⏳ *Outstanding Balance (Lifetime):* ${formatMerchCurrency(lifetimeBalanceAmt)}`,
      ``,
      `Thank you for being a valued H2 partner! Let us know if you need any assistance.`
    ];

    const messageText = textLines.join('\n');
    const shareUrl = `https://wa.me/${encodeURIComponent(cleanPhone)}?text=${encodeURIComponent(messageText)}`;

    let apiStatus = 'ready_for_web';
    try {
      const waConfig = getMerchWhatsAppConfig();
      if (waConfig.enabled && waConfig.accessToken && waConfig.phoneNumberId) {
        const response = await fetch(`https://graph.facebook.com/${waConfig.apiVersion}/${waConfig.phoneNumberId}/messages`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${waConfig.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: cleanPhone,
            type: 'text',
            text: { preview_url: false, body: messageText },
          }),
        });
        const json = await response.json().catch(() => ({}));
        if (response.ok && json.messages) {
          apiStatus = 'sent_via_api';
        }
      }
    } catch (waErr) {
      console.warn('[Merch] WhatsApp API direct dispatch failed, relying on share URL:', waErr.message);
    }

    res.json({
      success: true,
      shareUrl,
      recipientPhone: cleanPhone,
      influencerName: influencer.name,
      text: messageText,
      apiStatus,
      message: `WhatsApp report prepared for ${influencer.name || 'influencer'}. Click to send.`,
    });
  });

  // ─── ADMIN: Record Influencer Commission Payment & Send Invoices ───
  app.post('/api/merch/admin/influencers/:id/payments', requireAdmin, async (req, res) => {
    const influencerId = Number(req.params.id);
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'Invalid influencer id' });
    }
    const influencer = getInfluencerById(influencerId);
    if (!influencer) {
      return res.status(404).json({ message: 'Influencer not found' });
    }

    // Influencer Email is strictly required and validated
    const influencerEmail = String(req.body?.influencerEmail || req.body?.email || '').trim().toLowerCase();
    if (!influencerEmail || !isValidMerchEmail(influencerEmail)) {
      return res.status(400).json({
        message: 'A valid influencer email address is required before completing payment.',
      });
    }

    // Admin email is fixed to h2houseofhealth@gmail.com and not editable
    const ADMIN_INVOICE_RECIPIENT = FIXED_ADMIN_EMAIL;

    const amountPaise = Math.round(Number(req.body?.amountPaise ?? (Number(req.body?.amount || 0) * 100)));
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
      return res.status(400).json({ message: 'Payment amount must be greater than 0.' });
    }

    const referenceNumber = String(req.body?.referenceNumber || req.body?.reference_number || '').trim();
    if (!referenceNumber) {
      return res.status(400).json({ message: 'Payment reference number or transaction ID is required.' });
    }

    const paymentMethod = String(req.body?.paymentMethod || req.body?.payment_method || 'Bank Transfer').trim() || 'Bank Transfer';
    const note = String(req.body?.note || '').trim() || null;
    const confirmed = req.body?.confirmed === true || req.body?.confirmed === 'true' || req.body?.confirmPayment === true;
    if (!confirmed) {
      return res.status(400).json({ message: 'Payment confirmation is required before proceeding.' });
    }

    // Verify security question answer if configured
    const securityRow = db.prepare('SELECT answer FROM merch_admin_security_questions WHERE id = 1').get();
    if (securityRow && securityRow.answer && String(securityRow.answer).trim()) {
      const submittedAnswer = String(req.body?.securityAnswer || req.body?.answer || '').trim();
      const expectedAnswer = String(securityRow.answer || '').trim();
      if (!submittedAnswer || submittedAnswer.toLowerCase() !== expectedAnswer.toLowerCase()) {
        return res.status(401).json({ message: 'Wrong answer' });
      }
    }

    // Calculate current commission stats
    const statsRows = getInfluencerStatsRows([influencerId]);
    const stats = statsRows[0] || {};
    const commissionEarnedPaise = Math.round(Number(stats.totalCommissionEarned || 0));
    const previousPaidPaise = Math.round(Number(influencer.paidCommission ?? influencer.paid_commission ?? 0));
    const newCumulativePaidPaise = previousPaidPaise + amountPaise;

    // Strict validation: cumulative paid CANNOT exceed earned commission
    if (commissionEarnedPaise > 0 && newCumulativePaidPaise > commissionEarnedPaise) {
      return res.status(400).json({
        message: `Payment amount (${formatMerchCurrency(amountPaise)}) exceeds remaining commission balance (${formatMerchCurrency(Math.max(0, commissionEarnedPaise - previousPaidPaise))}). Commission paid cannot exceed total earned commission of ${formatMerchCurrency(commissionEarnedPaise)}.`,
      });
    }

    const balanceRemainingPaise = Math.max(0, commissionEarnedPaise - newCumulativePaidPaise);

    const now = new Date();
    const datePart = now.toISOString().slice(0, 10).replace(/-/g, '');
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const invoiceNumber = `H2-INV-COM-${datePart}-${randomSuffix}`;
    const formattedDate = new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    }).format(now);

    const createdBy = String(req.user?.email || req.user?.name || 'admin');

    // 1. Record payment in database and lock commission paid
    let paymentId;
    try {
      const execPayment = db.transaction(() => {
        const result = db.prepare(`
          INSERT INTO merch_influencer_commission_payments
            (influencer_id, amount_paise, payment_method, reference_number, status, paid_at, note, invoice_number, influencer_email, admin_email, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'paid', datetime('now'), ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
        `).run(
          influencerId,
          amountPaise,
          paymentMethod,
          referenceNumber,
          note,
          invoiceNumber,
          influencerEmail,
          ADMIN_INVOICE_RECIPIENT,
          createdBy
        );
        paymentId = result.lastInsertRowid;

        db.prepare(`
          UPDATE merch_influencers
          SET paid_commission = ?,
              email = COALESCE(NULLIF(?, ''), email),
              updated_at = datetime('now')
          WHERE id = ?
        `).run(newCumulativePaidPaise, influencerEmail, influencerId);
      });
      execPayment();
    } catch (dbErr) {
      console.error('[Merch] Failed to record influencer commission payment:', dbErr);
      return res.status(500).json({ message: 'Database error recording payment. Please try again.' });
    }

    // 2. Fetch coupons and construct invoice
    const coupons = getInfluencerCouponRows([influencerId]);
    const paymentRecord = {
      id: paymentId,
      influencerId,
      amountPaise,
      paymentMethod,
      referenceNumber,
      status: 'paid',
      paidAt: now.toISOString(),
      note,
      invoiceNumber,
      influencerEmail,
      adminEmail: ADMIN_INVOICE_RECIPIENT,
      createdBy,
    };

    const invoiceHtml = buildInfluencerCommissionInvoiceHtml({
      payment: paymentRecord,
      influencer: { ...influencer, email: influencerEmail },
      coupons,
      commissionEarnedPaise,
      commissionPaidPaise: amountPaise,
      cumulativePaidPaise: newCumulativePaidPaise,
      balanceRemainingPaise,
      formattedDate,
    });

    const invoiceText = buildInfluencerCommissionInvoiceText({
      payment: paymentRecord,
      influencer: { ...influencer, email: influencerEmail },
      coupons,
      commissionEarnedPaise,
      commissionPaidPaise: amountPaise,
      cumulativePaidPaise: newCumulativePaidPaise,
      balanceRemainingPaise,
      formattedDate,
    });

    // 3. Send payment email notification to Influencer and Admin
    let emailResults = {
      influencer: { to: influencerEmail, status: 'skipped' },
      admin: { to: ADMIN_INVOICE_RECIPIENT, status: 'skipped' },
    };

    const shouldSendEmail = req.body?.sendEmail !== false &&
      req.body?.sendEmail !== 'false' &&
      req.body?.sendPaymentEmail !== false &&
      req.body?.sendPaymentEmail !== 'false';

    if (shouldSendEmail) {
      emailResults = await sendInfluencerCommissionNotificationEmails({
        payment: paymentRecord,
        influencer: { ...influencer, email: influencerEmail },
        coupons,
        commissionEarnedPaise,
        commissionPaidPaise: amountPaise,
        cumulativePaidPaise: newCumulativePaidPaise,
        balanceRemainingPaise,
        formattedDate,
        req,
      });
    }

    const updatedInfluencer = loadMerchInfluencers().find((item) => Number(item.id) === influencerId);

    return res.status(201).json({
      success: true,
      message: 'Payment confirmed and invoices generated.',
      payment: paymentRecord,
      invoiceNumber,
      invoiceHtml,
      emailResults,
      influencer: updatedInfluencer,
    });
  });

  // ─── ADMIN: Correct Commission Paid (Secured with Authorization Audit & Email Integration) ───
  app.post('/api/merch/admin/influencers/:id/commission-correction', requireAdmin, async (req, res) => {
    const influencerId = Number(req.params.id);
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'Invalid influencer id' });
    }
    const influencer = getInfluencerById(influencerId);
    if (!influencer) {
      return res.status(404).json({ message: 'Influencer not found' });
    }

    // Verify security question answer
    const securityRow = db.prepare('SELECT answer FROM merch_admin_security_questions WHERE id = 1').get();
    if (!securityRow || !securityRow.answer || !String(securityRow.answer).trim()) {
      return res.status(400).json({ message: 'Security question is not configured yet. Please create security first.' });
    }

    const submittedAnswer = String(req.body?.securityAnswer || req.body?.answer || '').trim();
    const expectedAnswer = String(securityRow.answer || '').trim();
    if (!submittedAnswer || submittedAnswer.toLowerCase() !== expectedAnswer.toLowerCase()) {
      return res.status(401).json({ message: 'Wrong answer' });
    }

    const reason = String(req.body?.reason || req.body?.correctionReason || req.body?.note || '').trim();
    if (!reason || reason.length < 3) {
      return res.status(400).json({ message: 'A reason for the commission correction is required.' });
    }

    const newAmountPaise = Math.round(Number(req.body?.newAmountPaise ?? (Number(req.body?.newAmount || 0) * 100)));
    const payBalancePaise = Math.round(Number(req.body?.payBalancePaise ?? (Number(req.body?.payBalance || 0) * 100)));
    if (!Number.isFinite(newAmountPaise) || newAmountPaise < 0 || !Number.isFinite(payBalancePaise) || payBalancePaise < 0) {
      return res.status(400).json({ message: 'New commission paid amount must be a non-negative number.' });
    }

    const prevAmountPaise = Number(influencer.paidCommission ?? influencer.paid_commission ?? 0);
    const stats = getInfluencerStatsRows([influencerId])[0] || {};
    const commissionEarnedPaise = Math.max(0, Math.round(Number(stats.totalCommissionEarned || 0)));
    const cumulativePaidPaise = payBalancePaise > 0 ? prevAmountPaise + payBalancePaise : newAmountPaise;

    // Strict validation: Corrected Amount (₹) CANNOT be greater than commission earned by influencer
    if (newAmountPaise > commissionEarnedPaise) {
      return res.status(400).json({
        message: `Corrected Amount (${formatMerchCurrency(newAmountPaise)}) cannot be greater than commission earned by influencer (${formatMerchCurrency(commissionEarnedPaise)}).`,
      });
    }

    // Strict validation: cumulative paid CANNOT exceed earned commission
    if (cumulativePaidPaise > commissionEarnedPaise) {
      return res.status(400).json({
        message: `Commission paid (${formatMerchCurrency(cumulativePaidPaise)}) cannot exceed earned commission (${formatMerchCurrency(commissionEarnedPaise)}). Remaining balance is ${formatMerchCurrency(Math.max(0, commissionEarnedPaise - prevAmountPaise))}.`,
      });
    }

    const changedBy = String(req.user?.email || req.user?.name || 'admin');
    const influencerEmail = String(req.body?.influencerEmail || req.body?.email || influencer.email || '').trim().toLowerCase();
    const paymentMethod = String(req.body?.paymentMethod || req.body?.payment_method || 'Bank Transfer (NEFT/RTGS/IMPS)').trim();
    const referenceNumber = String(req.body?.referenceNumber || req.body?.reference_number || `ADJ-${Date.now().toString().slice(-6)}`).trim();
    const paymentDeltaPaise = Math.max(0, cumulativePaidPaise - prevAmountPaise);

    const now = new Date();
    const datePart = now.toISOString().slice(0, 10).replace(/-/g, '');
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const invoiceNumber = `H2-INV-COM-${datePart}-${randomSuffix}`;
    const formattedDate = new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    }).format(now);

    let paymentId = null;

    const update = db.transaction(() => {
      // 1. Audit log
      db.prepare(`
        INSERT INTO merch_influencer_commission_adjustments
          (influencer_id, previous_amount_paise, new_amount_paise, reason, changed_by, created_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
      `).run(influencerId, prevAmountPaise, cumulativePaidPaise, reason, changedBy);

      // 2. Update influencer record
      db.prepare(`
        UPDATE merch_influencers
        SET paid_commission = ?,
            email = COALESCE(NULLIF(?, ''), email),
            updated_at = datetime('now')
        WHERE id = ?
      `).run(cumulativePaidPaise, influencerEmail, influencerId);

      // 3. Insert payment invoice record
      const payResult = db.prepare(`
        INSERT INTO merch_influencer_commission_payments
          (influencer_id, amount_paise, payment_method, reference_number, status, paid_at, note, invoice_number, influencer_email, admin_email, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'paid', datetime('now'), ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
      `).run(
        influencerId,
        paymentDeltaPaise > 0 ? paymentDeltaPaise : cumulativePaidPaise,
        paymentMethod,
        referenceNumber,
        reason,
        invoiceNumber,
        influencerEmail || (influencer.email || ''),
        FIXED_ADMIN_EMAIL,
        changedBy
      );
      paymentId = payResult.lastInsertRowid;
    });

    try {
      update();
    } catch (err) {
      console.error('[Merch] Failed to adjust influencer commission:', err);
      return res.status(500).json({ message: 'Database error adjusting commission.' });
    }

    const updatedInfluencer = loadMerchInfluencers().find((item) => Number(item.id) === influencerId) || influencer;
    const coupons = getInfluencerCouponRows([influencerId]);
    const balanceRemainingPaise = Math.max(0, commissionEarnedPaise - cumulativePaidPaise);

    const paymentRecord = {
      id: paymentId,
      influencerId,
      amountPaise: paymentDeltaPaise > 0 ? paymentDeltaPaise : cumulativePaidPaise,
      paymentMethod,
      referenceNumber,
      status: 'paid',
      paidAt: now.toISOString(),
      note: reason,
      invoiceNumber,
      influencerEmail: influencerEmail || updatedInfluencer.email,
      adminEmail: FIXED_ADMIN_EMAIL,
      createdBy: changedBy,
    };

    const invoiceHtml = buildInfluencerCommissionInvoiceHtml({
      payment: paymentRecord,
      influencer: { ...updatedInfluencer, email: influencerEmail || updatedInfluencer.email },
      coupons,
      commissionEarnedPaise,
      commissionPaidPaise: paymentRecord.amountPaise,
      cumulativePaidPaise,
      balanceRemainingPaise,
      formattedDate,
    });

    let emailResults = {
      influencer: { to: influencerEmail || updatedInfluencer.email, status: 'skipped' },
      admin: { to: FIXED_ADMIN_EMAIL, status: 'skipped' },
    };

    const shouldSendEmail = req.body?.sendEmail === true ||
      req.body?.sendEmail === 'true' ||
      req.body?.sendPaymentEmail === true ||
      req.body?.sendPaymentEmail === 'true';

    if (shouldSendEmail && (influencerEmail || updatedInfluencer.email)) {
      try {
        emailResults = await sendInfluencerCommissionNotificationEmails({
          payment: paymentRecord,
          influencer: { ...updatedInfluencer, email: influencerEmail || updatedInfluencer.email },
          coupons,
          commissionEarnedPaise,
          commissionPaidPaise: paymentRecord.amountPaise,
          cumulativePaidPaise,
          balanceRemainingPaise,
          formattedDate,
          req,
        });
      } catch (mailErr) {
        console.error('[Merch] Failed to dispatch commission email:', mailErr);
      }
    }

    return res.json({
      success: true,
      message: 'Commission paid adjusted successfully.',
      prevAmountPaise,
      newAmountPaise: cumulativePaidPaise,
      paymentDeltaPaise,
      payment: paymentRecord,
      invoiceNumber,
      invoiceHtml,
      emailResults,
      changedBy,
      reason,
      influencer: updatedInfluencer,
    });
  });

  // ─── ADMIN: Security Question Configuration ───
  app.get('/api/merch/admin/security-question', requireAdmin, (req, res) => {
    const row = db.prepare('SELECT question, answer FROM merch_admin_security_questions WHERE id = 1').get();
    const isConfigured = Boolean(row && row.answer && String(row.answer).trim().length > 0);
    res.json({
      isConfigured,
      question: row?.question || 'First name of H2 House of Health..??',
    });
  });

  app.post('/api/merch/admin/security-question', requireAdmin, (req, res) => {
    const question = String(req.body?.question || 'First name of H2 House of Health..??').trim();
    const answer = String(req.body?.answer || '').trim();
    if (!answer) {
      return res.status(400).json({ message: 'Answer is required.' });
    }

    db.prepare(`
      INSERT INTO merch_admin_security_questions (id, question, answer, updated_at)
      VALUES (1, ?, ?, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET question = excluded.question, answer = excluded.answer, updated_at = excluded.updated_at
    `).run(question, answer);

    res.json({
      success: true,
      isConfigured: true,
      question,
      message: 'Security answer defined successfully.',
    });
  });

  // ─── ADMIN: Get Influencer Payment & Adjustment History ───
  app.get('/api/merch/admin/influencers/:id/payment-history', requireAdmin, (req, res) => {
    const influencerId = Number(req.params.id);
    if (!Number.isInteger(influencerId) || influencerId <= 0) {
      return res.status(400).json({ message: 'Invalid influencer id' });
    }
    const influencer = getInfluencerById(influencerId);
    if (!influencer) {
      return res.status(404).json({ message: 'Influencer not found' });
    }

    const payments = db.prepare(`
      SELECT id, influencer_id AS influencerId, amount_paise AS amountPaise, payment_method AS paymentMethod,
             reference_number AS referenceNumber, status, paid_at AS paidAt, note, invoice_number AS invoiceNumber,
             influencer_email AS influencerEmail, admin_email AS adminEmail, created_by AS createdBy, created_at AS createdAt
      FROM merch_influencer_commission_payments
      WHERE influencer_id = ?
      ORDER BY datetime(COALESCE(paid_at, created_at)) DESC, id DESC
    `).all(influencerId);

    const adjustments = db.prepare(`
      SELECT id, influencer_id AS influencerId, previous_amount_paise AS previousAmountPaise,
             new_amount_paise AS newAmountPaise, reason, changed_by AS changedBy, created_at AS createdAt
      FROM merch_influencer_commission_adjustments
      WHERE influencer_id = ?
      ORDER BY datetime(created_at) DESC, id DESC
    `).all(influencerId);

    return res.json({ payments, adjustments });
  });

  // ─── ADMIN: Get Single Payment Invoice HTML ───
  app.get('/api/merch/admin/influencers/:id/payments/:paymentId/invoice', requireAdmin, (req, res) => {
    const influencerId = Number(req.params.id);
    const paymentId = Number(req.params.paymentId);
    if (!Number.isInteger(influencerId) || !Number.isInteger(paymentId)) {
      return res.status(400).json({ message: 'Invalid influencer or payment id' });
    }
    const influencer = getInfluencerById(influencerId);
    if (!influencer) {
      return res.status(404).json({ message: 'Influencer not found' });
    }

    const payment = db.prepare(`
      SELECT id, influencer_id AS influencerId, amount_paise AS amountPaise, payment_method AS paymentMethod,
             reference_number AS referenceNumber, status, paid_at AS paidAt, note, invoice_number AS invoiceNumber,
             influencer_email AS influencerEmail, admin_email AS adminEmail, created_by AS createdBy, created_at AS createdAt
      FROM merch_influencer_commission_payments
      WHERE id = ? AND influencer_id = ?
    `).get(paymentId, influencerId);

    if (!payment) {
      return res.status(404).json({ message: 'Payment record not found' });
    }

    const coupons = getInfluencerCouponRows([influencerId]);
    const statsRows = getInfluencerStatsRows([influencerId]);
    const stats = statsRows[0] || {};
    const commissionEarnedPaise = Math.round(Number(stats.totalCommissionEarned || 0));
    const cumulativePaidPaise = Math.round(Number(influencer.paidCommission ?? influencer.paid_commission ?? 0));
    const balanceRemainingPaise = Math.max(0, commissionEarnedPaise - cumulativePaidPaise);

    const paidDate = payment.paidAt ? new Date(payment.paidAt) : new Date(payment.createdAt || Date.now());
    const formattedDate = new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    }).format(paidDate);

    const invoiceHtml = buildInfluencerCommissionInvoiceHtml({
      payment,
      influencer: { ...influencer, email: payment.influencerEmail || influencer.email },
      coupons,
      commissionEarnedPaise,
      commissionPaidPaise: payment.amountPaise,
      cumulativePaidPaise,
      balanceRemainingPaise,
      formattedDate,
    });

    if (req.query?.format === 'html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(invoiceHtml);
    }

    return res.json({ invoiceHtml, invoiceNumber: payment.invoiceNumber, payment });
  });

  // ─── ADMIN: Dispatch Commission Payment Email to Influencer & Admin ───
  app.post('/api/merch/admin/influencers/:id/payments/:paymentId/send-email', requireAdmin, async (req, res) => {
    const influencerId = Number(req.params.id);
    const paymentId = Number(req.params.paymentId);
    if (!Number.isInteger(influencerId) || !Number.isInteger(paymentId)) {
      return res.status(400).json({ message: 'Invalid influencer or payment id' });
    }
    const influencer = getInfluencerById(influencerId);
    if (!influencer) {
      return res.status(404).json({ message: 'Influencer not found' });
    }

    const payment = db.prepare(`
      SELECT id, influencer_id AS influencerId, amount_paise AS amountPaise, payment_method AS paymentMethod,
             reference_number AS referenceNumber, status, paid_at AS paidAt, note, invoice_number AS invoiceNumber,
             influencer_email AS influencerEmail, admin_email AS adminEmail, created_by AS createdBy, created_at AS createdAt
      FROM merch_influencer_commission_payments
      WHERE id = ? AND influencer_id = ?
    `).get(paymentId, influencerId);

    if (!payment) {
      return res.status(404).json({ message: 'Payment record not found' });
    }

    const influencerEmail = String(req.body?.influencerEmail || payment.influencerEmail || influencer.email || '').trim().toLowerCase();
    if (!influencerEmail || !isValidMerchEmail(influencerEmail)) {
      return res.status(400).json({ message: 'A valid influencer email address is required to send notification.' });
    }

    const coupons = getInfluencerCouponRows([influencerId]);
    const statsRows = getInfluencerStatsRows([influencerId]);
    const stats = statsRows[0] || {};
    const commissionEarnedPaise = Math.round(Number(stats.totalCommissionEarned || 0));
    const cumulativePaidPaise = Math.round(Number(influencer.paidCommission ?? influencer.paid_commission ?? 0));
    const balanceRemainingPaise = Math.max(0, commissionEarnedPaise - cumulativePaidPaise);

    const paidDate = payment.paidAt ? new Date(payment.paidAt) : new Date(payment.createdAt || Date.now());
    const formattedDate = new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    }).format(paidDate);

    const emailResults = await sendInfluencerCommissionNotificationEmails({
      payment: { ...payment, influencerEmail },
      influencer: { ...influencer, email: influencerEmail },
      coupons,
      commissionEarnedPaise,
      commissionPaidPaise: payment.amountPaise,
      cumulativePaidPaise,
      balanceRemainingPaise,
      formattedDate,
      req,
    });

    return res.json({
      success: true,
      message: `Commission payout notification email dispatched to influencer (${influencerEmail}) and admin (${FIXED_ADMIN_EMAIL}).`,
      emailResults,
    });
  });

  // ─── ADMIN: Stock Shortage Management ───
  app.get('/api/merch/admin/orders/stock-shortages', requireAdmin, (req, res) => {
    try {
      const shortages = getActiveMerchOrderStockShortages().map((s) => ({
        shortageId: s.shortage_id,
        orderId: s.order_id,
        orderNumber: s.order_number,
        customerName: s.customer_name,
        customerEmail: hasRealEmail(s.customer_email) ? s.customer_email : (hasRealEmail(s.guest_email) ? s.guest_email : ''),
        displayEmail: hasRealEmail(s.customer_email) ? s.customer_email : (hasRealEmail(s.guest_email) ? s.guest_email : 'Email not provided'),
        productName: s.product_name,
        variantColor: s.color || '',
        variantSize: s.size || '',
        variantLabel: [s.color, s.size].filter(Boolean).join(' · ') || 'Default',
        sku: s.sku,
        orderedQuantity: s.ordered_quantity,
        availableStock: s.available_stock,
        currentStock: s.current_variant_stock,
        paymentStatus: s.payment_status,
        orderStatus: s.order_status,
        statusLabel: 'STOCK SHORTAGE — FULFILMENT PENDING',
        createdAt: s.order_created_at,
        shortageCreatedAt: s.shortage_created_at,
        reason: s.reason,
        reviewStatus: s.review_status || 'awaiting_review',
        revisedDeliveryEstimate: s.revised_delivery_estimate || null,
        internalDelayNote: s.internal_delay_note || null,
        reviewedBy: s.reviewed_by || null,
        reviewedAt: s.reviewed_at || null,
        customerCommunicationStatus: s.customer_communication_status || 'pending',
        customerCommunicationSentTo: s.customer_communication_sent_to || null,
        customerCommunicationError: s.customer_communication_error || null,
        customerCommunicationAttempts: Number(s.customer_communication_attempts || 0),
        shipped: Boolean(s.tracking_number || s.shiprocket_awb_code || s.order_status === 'shipped'),
        delivered: Boolean(s.delivered_at || s.order_status === 'delivered'),
      }));
      const filterReviewStatus = req.query?.reviewStatus ? String(req.query.reviewStatus).trim().toLowerCase() : null;
      const filterCommStatus = req.query?.communicationStatus ? String(req.query.communicationStatus).trim().toLowerCase() : null;
      let resultShortages = shortages;
      if (filterReviewStatus && filterReviewStatus !== 'all') {
        resultShortages = resultShortages.filter((s) => s.reviewStatus.toLowerCase() === filterReviewStatus);
      }
      if (filterCommStatus && filterCommStatus !== 'all') {
        resultShortages = resultShortages.filter((s) => s.customerCommunicationStatus.toLowerCase() === filterCommStatus);
      }
      res.json({ success: true, count: resultShortages.length, shortages: resultShortages });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ─── ADMIN: Get order detail ───
  app.get('/api/merch/admin/orders/:id', requireAdmin, (req, res) => {
    const includeTests = req.query?.includeTests === 'true' || req.query?.includeTests === '1';
    const includeUnconfirmed = req.query?.includeUnconfirmed === 'true' || req.query?.includeUnconfirmed === '1';
    const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(req.params.id);
    if (order && !isVisibleMerchOrder(order, { includeTests, includeUnpaid: includeUnconfirmed })) {
      return res.status(404).json({ error: 'Order not found' });
    }
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(order.id);
    res.json({ order: buildMerchOrderRecord(order, items), items });
  });

  // ─── ADMIN: Mark or unmark an order as internal test for audit & report exclusion ───
  app.patch('/api/merch/admin/orders/:id/internal-test', requireAdmin, (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: 'Invalid order id' });
    }

    const existingOrder = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
    if (!existingOrder) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const rawFlag = req.body?.isInternalTest ?? req.body?.is_internal_test;
    let nextFlag = null;
    if (typeof rawFlag === 'boolean') {
      nextFlag = rawFlag;
    } else if (rawFlag === 1 || rawFlag === '1' || rawFlag === 'true') {
      nextFlag = true;
    } else if (rawFlag === 0 || rawFlag === '0' || rawFlag === 'false') {
      nextFlag = false;
    }
    if (nextFlag === null) {
      return res.status(400).json({ error: 'isInternalTest boolean flag is required' });
    }

    const reason = String(req.body?.reason ?? req.body?.internalTestReason ?? '').trim();
    if (nextFlag && !reason) {
      return res.status(400).json({ error: 'An audit reason is required when marking an order as an internal test.' });
    }

    const markedBy = String(req.user?.email || req.user?.name || req.user?.sub || 'admin').trim();
    const auditReason = nextFlag ? reason : (reason || 'Unmarked as internal test by admin');

    db.prepare(`
      UPDATE merch_orders
      SET is_internal_test = ?,
          internal_test_reason = ?,
          internal_test_marked_by = ?,
          internal_test_marked_at = datetime('now'),
          updated_at = datetime('now')
      WHERE id = ?
    `).run(nextFlag ? 1 : 0, auditReason, markedBy, orderId);

    const updatedOrder = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
    const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(orderId);
    return res.json({
      success: true,
      order: buildMerchOrderRecord(updatedOrder, items),
    });
  });

  // ─── ADMIN: Permanently delete explicitly selected cancelled/unpaid online orders ───
  app.delete('/api/merch/admin/orders', requireAdmin, async (req, res) => {
    const rawIds = Array.isArray(req.body?.orderIds) ? req.body.orderIds : [];
    const orderIds = [...new Set(rawIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
    if (!orderIds.length) {
      return res.status(400).json({ error: 'At least one valid orderId is required.' });
    }
    if (orderIds.length > 100) {
      return res.status(400).json({ error: 'Cannot delete more than 100 orders in a single request.' });
    }

    const placeholders = orderIds.map(() => '?').join(',');
    const rows = db.prepare(`SELECT * FROM merch_orders WHERE id IN (${placeholders})`).all(...orderIds);
    const rowById = new Map(rows.map((r) => [Number(r.id), r]));

    const eligible = [];
    const rejected = [];

    for (const id of orderIds) {
      const order = rowById.get(id);
      if (!order) {
        rejected.push({ id, orderNumber: '', reason: 'Order not found' });
        continue;
      }

      const orderNumber = String(order.order_number || `Order #${id}`);
      const paymentMethod = String(order.payment_method || '').trim().toLowerCase();
      const paymentStatus = String(order.payment_status || '').trim().toLowerCase();
      const orderStatus = String(order.status || '').trim().toLowerCase();
      const razorpayPaymentId = String(order.razorpay_payment_id || '').trim();
      const razorpayOrderId = String(order.razorpay_order_id || '').trim();

      if (paymentMethod === 'cod' || paymentStatus === 'cod_pending') {
        rejected.push({ id, orderNumber, reason: 'COD orders cannot be deleted' });
        continue;
      }
      if (['paid', 'refunded', 'captured'].includes(paymentStatus)) {
        rejected.push({ id, orderNumber, reason: `Order payment status is '${paymentStatus}'` });
        continue;
      }
      if (razorpayPaymentId) {
        rejected.push({ id, orderNumber, reason: 'Order has a Razorpay payment ID' });
        continue;
      }
      if (paymentMethod !== 'online' || !['pending', 'failed'].includes(paymentStatus)) {
        rejected.push({ id, orderNumber, reason: `Ineligible payment state (${paymentMethod || 'unknown'}/${paymentStatus || 'unknown'})` });
        continue;
      }
      if (orderStatus !== 'cancelled') {
        rejected.push({ id, orderNumber, reason: `Only cancelled unpaid checkouts can be deleted (status is '${orderStatus}')` });
        continue;
      }

      if (razorpay && razorpayOrderId && !razorpayOrderId.startsWith('order_test_') && typeof razorpay.orders?.fetchPayments === 'function') {
        try {
          const rpPayments = await razorpay.orders.fetchPayments(razorpayOrderId);
          const items = Array.isArray(rpPayments?.items) ? rpPayments.items : [];
          const hasCapturedOrAuth = items.some((p) => ['captured', 'authorized'].includes(String(p?.status || '').toLowerCase()));
          if (hasCapturedOrAuth) {
            rejected.push({ id, orderNumber, reason: 'Razorpay shows a captured or authorized payment for this order' });
            continue;
          }
        } catch (rpErr) {
          console.warn(`[Merch] Razorpay fetchPayments check skipped for ${orderNumber}:`, rpErr?.message || rpErr);
        }
      }

      eligible.push(order);
    }

    if (!eligible.length) {
      return res.status(409).json({
        error: rejected[0]?.reason || 'None of the selected orders are eligible for deletion.',
        deletedIds: [],
        deletedOrderNumbers: [],
        rejected,
      });
    }

    const adminIdentity = String(req.user?.email || req.user?.name || req.user?.sub || 'admin').trim();
    const adminUserId = Number.isInteger(Number(req.user?.id)) ? Number(req.user.id) : null;
    const eligibleIds = eligible.map((o) => Number(o.id));
    const eligibleOrderNumbers = eligible.map((o) => String(o.order_number || `Order #${o.id}`));
    const delPlaceholders = eligibleIds.map(() => '?').join(',');

    const deleteTx = db.transaction(() => {
      db.prepare(`DELETE FROM merch_order_items WHERE order_id IN (${delPlaceholders})`).run(...eligibleIds);
      db.prepare(`DELETE FROM merch_whatsapp_messages WHERE order_id IN (${delPlaceholders})`).run(...eligibleIds);
      if (hasTable('merch_stock_delay_notifications')) {
        db.prepare(`DELETE FROM merch_stock_delay_notifications WHERE order_id IN (${delPlaceholders})`).run(...eligibleIds);
      }
      if (hasTable('coupon_redemptions') && hasColumn('coupon_redemptions', 'order_id')) {
        db.prepare(`DELETE FROM coupon_redemptions WHERE order_id IN (${delPlaceholders})`).run(...eligibleIds);
      }
      const delRes = db.prepare(`DELETE FROM merch_orders WHERE id IN (${delPlaceholders})`).run(...eligibleIds);

      db.prepare(`
        INSERT INTO merch_admin_order_deletions (
          admin_user_id, admin_identity, deleted_order_ids_json, deleted_order_numbers_json, rejected_orders_json, deleted_count
        ) VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        adminUserId,
        adminIdentity,
        JSON.stringify(eligibleIds),
        JSON.stringify(eligibleOrderNumbers),
        JSON.stringify(rejected),
        Number(delRes.changes || eligibleIds.length)
      );
      return Number(delRes.changes || eligibleIds.length);
    });

    const deletedCount = deleteTx();
    console.log(`[Merch Admin] ${adminIdentity} permanently deleted ${deletedCount} unpaid cancelled order(s): ${eligibleOrderNumbers.join(', ')}`);

    return res.json({
      success: true,
      deletedCount,
      deletedIds: eligibleIds,
      deletedOrderNumbers: eligibleOrderNumbers,
      rejected,
    });
  });

  // ─── ADMIN: Update order status ───
  app.patch('/api/merch/admin/orders/:id/status', requireAdmin, (req, res) => {
    const { status, payment_status, tracking_number, carrier_name } = req.body || {};
    const validStatuses = ['pending', 'processing', 'shipped', 'delivered', 'cancelled', 'returned'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    const existingOrder = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(req.params.id);
    if (!existingOrder) return res.status(404).json({ error: 'Order not found' });
    const existingStatus = String(existingOrder.status || '').toLowerCase();
    if (String(status).toLowerCase() === 'cancelled' && ['delivered', 'returned'].includes(existingStatus)) {
      return res.status(409).json({ error: 'Delivered and returned orders cannot be cancelled.' });
    }
    if (['shipped', 'delivered'].includes(String(status).toLowerCase()) && !['shipped', 'delivered'].includes(existingStatus)) {
      const allocations = computeMerchFulfillmentAllocations();
      const orderAlloc = allocations.orderAllocations.get(Number(existingOrder.id));
      if (orderAlloc && orderAlloc.isBlocked) {
        return res.status(400).json({ error: `Cannot fulfill order ${existingOrder.order_number}: Insufficient stock allocated for fulfillment. Awaiting inventory replenishment.` });
      }
    }
    const updates = ['status = ?', "updated_at = datetime('now')"];
    const params = [status];
    if (String(status).toLowerCase() === 'delivered' && String(existingOrder.status || '').toLowerCase() !== 'delivered') {
      updates.push("delivered_at = datetime('now')");
    }
    if (String(status).toLowerCase() === 'cancelled' && String(existingOrder.status || '').toLowerCase() !== 'cancelled') {
      updates.push('cancelled_by = ?');
      params.push('admin');
      updates.push("cancelled_at = datetime('now')");
      if (req.body?.reason || req.body?.cancel_reason) {
        updates.push('cancellation_reason = ?');
        params.push(String(req.body.reason || req.body.cancel_reason).trim());
      }
      if (!payment_status && String(existingOrder.payment_status || '').toLowerCase() === 'cod_pending') {
        updates.push("payment_status = 'cancelled'");
      }
    }
    if (payment_status) {
      updates.push('payment_status = ?');
      params.push(String(payment_status));
    }
    if (tracking_number) { updates.push('tracking_number = ?'); params.push(tracking_number); }
    if (carrier_name) { updates.push('carrier_name = ?'); params.push(carrier_name); }
    params.push(req.params.id);

    const save = db.transaction(() => {
      const result = db.prepare(`UPDATE merch_orders SET ${updates.join(', ')} WHERE id = ?`).run(...params);
      if (result.changes && String(status).toLowerCase() === 'cancelled' && existingStatus !== 'cancelled') {
        db.prepare(`
          UPDATE merch_order_stock_shortages
          SET is_resolved = 1, resolved_at = datetime('now'), resolved_by = 'cancelled_by_admin'
          WHERE order_id = ? AND is_resolved = 0
        `).run(existingOrder.id);
        if (['paid', 'cod_pending'].includes(String(existingOrder.payment_status || '').toLowerCase())) {
          restoreMerchOrderStock(existingOrder.id);
        }
      }
      if (result.changes && ['shipped', 'delivered'].includes(String(status).toLowerCase()) && !['shipped', 'delivered'].includes(existingStatus)) {
        if (Number(existingOrder.stock_deducted || 0) === 0) {
          const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(existingOrder.id);
          for (const item of items) {
            if (item.variant_id) {
              decrementMerchPurchaseVariant(item.variant_id, Number(item.quantity || 1));
            }
          }
          db.prepare('UPDATE merch_orders SET stock_deducted = 1 WHERE id = ?').run(existingOrder.id);
        }
        db.prepare(`
          UPDATE merch_order_stock_shortages
          SET is_resolved = 1, resolved_at = datetime('now'), resolved_by = 'fulfilled_admin'
          WHERE order_id = ? AND is_resolved = 0
        `).run(existingOrder.id);
      }
      if (result.changes && String(status).toLowerCase() === 'returned' && existingStatus !== 'returned'
        && req.body?.restock_inventory === true) {
        restoreMerchOrderStock(existingOrder.id);
      }
    });
    save();

    if (String(status).toLowerCase() === 'cancelled' && existingStatus !== 'cancelled') {
      sendMerchOrderCancellationEmail(
        existingOrder.id,
        { cancelledBy: 'admin', reason: req.body?.reason || req.body?.cancel_reason || '' },
        req
      ).catch((err) => {
        console.error('[Merch] Failed to dispatch admin cancellation email:', err?.message || err);
      });
    }

    if (String(status).toLowerCase() === 'cancelled' && existingOrder.shiprocket_order_id && shiprocket.isConfigured()) {
      shiprocket.cancelOrder({ shiprocketOrderIds: [existingOrder.shiprocket_order_id] }).catch((err) => {
        console.warn('[Shiprocket] Admin cancel - Shiprocket cancel notice:', err.message);
      });
      db.prepare(`UPDATE merch_orders SET shiprocket_status = 'CANCELLED' WHERE id = ?`).run(existingOrder.id);
    }

    const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(req.params.id);
    const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(req.params.id);
    res.json({ success: true, order: buildMerchOrderRecord(order, items) });
  });

  // ADMIN: Record a refund from the confirmed edit action. Payment gateways
  // may be reconciled separately; the order is immediately marked refunded.
  app.post('/api/merch/admin/orders/:id/refund', requireAdmin, (req, res) => {
    const orderId = Number(req.params.id);
    const existingOrder = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
    if (!existingOrder) return res.status(404).json({ error: 'Order not found' });
    const shouldRestock = Boolean(req.body?.restock || req.body?.cancel_order || String(existingOrder.status).toLowerCase() === 'cancelled');
    const isPreShipment = !['shipped', 'delivered', 'returned'].includes(String(existingOrder.status || '').toLowerCase());

    db.transaction(() => {
      db.prepare("UPDATE merch_orders SET payment_status = 'refunded', updated_at = datetime('now') WHERE id = ?").run(orderId);
      if (req.body?.cancel_order) {
        db.prepare("UPDATE merch_orders SET status = 'cancelled', cancelled_by = 'admin', cancelled_at = datetime('now'), cancellation_reason = 'Order refunded and cancelled by merchant' WHERE id = ?").run(orderId);
      }
      if (shouldRestock && isPreShipment && Number(existingOrder.stock_deducted || 0) === 1) {
        restoreMerchOrderStock(orderId);
      }
    })();

    if (req.body?.cancel_order && String(existingOrder.status || '').toLowerCase() !== 'cancelled') {
      sendMerchOrderCancellationEmail(
        orderId,
        { cancelledBy: 'admin', reason: 'Order refunded and cancelled by merchant' },
        req
      ).catch((err) => {
        console.error('[Merch] Failed to dispatch refund cancellation email:', err?.message || err);
      });
    }

    const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
    const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(orderId);
    res.json({ success: true, order: buildMerchOrderRecord(order, items) });
  });

  // ─── ADMIN: Stock Shortage Actions ───

  app.post('/api/merch/admin/orders/:id/stock-shortage', requireAdmin, (req, res) => {
    try {
      const orderId = Number(req.params.id);
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
      if (!order) return res.status(404).json({ error: 'Order not found' });
      const isConfirmedOrder = String(order.payment_status).toLowerCase() === 'paid' ||
        (String(order.payment_method).toLowerCase() === 'cod' && ['cod_pending', 'pending'].includes(String(order.payment_status).toLowerCase()));
      if (!isConfirmedOrder) {
        return res.status(400).json({ error: 'Only paid or confirmed COD orders can be flagged for stock shortage.' });
      }
      if (['shipped', 'delivered', 'cancelled', 'returned'].includes(String(order.status).toLowerCase())) {
        return res.status(400).json({ error: `Cannot flag order with status '${order.status}' for stock shortage.` });
      }

      const reason = String(req.body?.reason || 'Required stock is unavailable for fulfillment').trim();
      const variantId = req.body?.variantId ? Number(req.body.variantId) : null;

      const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(orderId);
      const targetItems = variantId ? items.filter(i => Number(i.variant_id) === variantId) : items;

      if (!targetItems.length) {
        return res.status(400).json({ error: 'No matching order items found for this order.' });
      }

      db.transaction(() => {
        for (const item of targetItems) {
          const variant = item.variant_id ? db.prepare('SELECT stock FROM merch_variants WHERE id = ?').get(item.variant_id) : (item.sku ? db.prepare('SELECT stock FROM merch_variants WHERE sku = ?').get(item.sku) : null);
          const currentStock = Number(variant?.stock || 0);
          const existing = db.prepare(`
            SELECT id FROM merch_order_stock_shortages
            WHERE order_id = ? AND (variant_id = ? OR order_item_id = ? OR (sku IS NOT NULL AND sku = ?)) AND is_resolved = 0
          `).get(orderId, Number(item.variant_id || 0), Number(item.id || 0), String(item.sku || ''));
          if (!existing) {
            db.prepare(`
              INSERT INTO merch_order_stock_shortages (
                order_id, order_item_id, variant_id, sku, product_name, variant_label,
                ordered_quantity, available_stock, reason, is_resolved, created_at, updated_at
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now'), datetime('now'))
            `).run(
              orderId,
              item.id,
              item.variant_id || null,
              item.sku || null,
              item.product_name || item.productName || item.name || '',
              item.variant_label || item.variantLabel || '',
              Number(item.quantity || item.qty || 1),
              currentStock,
              reason
            );
          }
        }
        db.prepare(`UPDATE merch_orders SET status = 'stock_shortage', updated_at = datetime('now') WHERE id = ?`).run(orderId);
      })();

      const updated = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
      res.json({ success: true, order: buildMerchOrderRecord(updated, items) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/merch/admin/orders/:id/resolve-stock-shortage', requireAdmin, (req, res) => {
    try {
      const orderId = Number(req.params.id);
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
      if (!order) return res.status(404).json({ error: 'Order not found' });

      const variantId = req.body?.variantId ? Number(req.body.variantId) : null;
      const orderItemId = req.body?.orderItemId ? Number(req.body.orderItemId) : null;
      const adminUser = getMerchAuthUser(req);
      const resolvedBy = adminUser?.email || 'admin';

      const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(orderId);
      const targetItems = orderItemId
        ? items.filter((i) => Number(i.id) === orderItemId)
        : (variantId ? items.filter((i) => Number(i.variant_id) === variantId) : items);

      // Verify physical stock availability if stock was not previously deducted
      if (Number(order.stock_deducted || 0) === 0) {
        for (const item of targetItems) {
          const v = db.prepare('SELECT stock, sku FROM merch_variants WHERE id = ?').get(item.variant_id);
          const avail = Number(v?.stock || 0);
          const reqQty = Number(item.quantity || 1);
          if (avail < reqQty) {
            return res.status(400).json({
              error: `Cannot resolve shortage: Insufficient physical stock for SKU ${item.sku || v?.sku || item.variant_id} (Available: ${avail}, Needed: ${reqQty}). Replenish stock before resolving.`
            });
          }
        }
      }

      db.transaction(() => {
        if (Number(order.stock_deducted || 0) === 0) {
          for (const item of targetItems) {
            decrementMerchPurchaseVariant(item.variant_id, Number(item.quantity || 1));
          }
          db.prepare('UPDATE merch_orders SET stock_deducted = 1 WHERE id = ?').run(orderId);
        }

        if (orderItemId) {
          db.prepare(`
            UPDATE merch_order_stock_shortages
            SET is_resolved = 1, resolved_at = datetime('now'), resolved_by = ?
            WHERE order_id = ? AND order_item_id = ? AND is_resolved = 0
          `).run(resolvedBy, orderId, orderItemId);
        } else if (variantId) {
          db.prepare(`
            UPDATE merch_order_stock_shortages
            SET is_resolved = 1, resolved_at = datetime('now'), resolved_by = ?
            WHERE order_id = ? AND variant_id = ? AND is_resolved = 0
          `).run(resolvedBy, orderId, variantId);
        } else {
          db.prepare(`
            UPDATE merch_order_stock_shortages
            SET is_resolved = 1, resolved_at = datetime('now'), resolved_by = ?
            WHERE order_id = ? AND is_resolved = 0
          `).run(resolvedBy, orderId);
        }

        const remainingActive = db.prepare('SELECT COUNT(*) AS count FROM merch_order_stock_shortages WHERE order_id = ? AND is_resolved = 0').get(orderId).count;
        if (remainingActive === 0 && order.status === 'stock_shortage') {
          if (['paid', 'cod_pending'].includes(String(order.payment_status).toLowerCase()) && !['cancelled', 'refunded', 'returned'].includes(String(order.status).toLowerCase())) {
            db.prepare(`UPDATE merch_orders SET status = 'processing', updated_at = datetime('now') WHERE id = ?`).run(orderId);
          }
        }
      })();

      const updated = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
      res.json({ success: true, order: buildMerchOrderRecord(updated, items) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/merch/admin/orders/:id/stock-shortage/review', requireAdmin, (req, res) => {
    try {
      const orderId = Number(req.params.id);
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
      if (!order) return res.status(404).json({ error: 'Order not found' });

      const activeShortages = db.prepare('SELECT * FROM merch_order_stock_shortages WHERE order_id = ? AND is_resolved = 0').all(orderId);
      if (!activeShortages.length) {
        return res.status(400).json({ error: 'No active stock shortages found for this order.' });
      }

      const rawReviewStatus = String(req.body?.reviewStatus || 'ready_for_communication').trim().toLowerCase();
      const validStatuses = ['awaiting_review', 'reviewed', 'ready_for_communication'];
      if (!validStatuses.includes(rawReviewStatus)) {
        return res.status(400).json({ error: `Invalid review status. Allowed values: ${validStatuses.join(', ')}` });
      }

      const revisedDeliveryEstimate = req.body?.revisedDeliveryEstimate != null && String(req.body.revisedDeliveryEstimate).trim() !== ''
        ? String(req.body.revisedDeliveryEstimate).trim()
        : null;
      const internalDelayNote = req.body?.internalDelayNote != null && String(req.body.internalDelayNote).trim() !== ''
        ? String(req.body.internalDelayNote).trim()
        : null;
      const shortageId = req.body?.shortageId ? Number(req.body.shortageId) : null;
      const orderItemId = req.body?.orderItemId ? Number(req.body.orderItemId) : null;

      const adminUser = getMerchAuthUser(req);
      const reviewedBy = adminUser?.email || 'admin';

      db.transaction(() => {
        if (shortageId) {
          db.prepare(`
            UPDATE merch_order_stock_shortages
            SET review_status = ?,
                revised_delivery_estimate = ?,
                internal_delay_note = ?,
                reviewed_by = ?,
                reviewed_at = datetime('now'),
                updated_at = datetime('now')
            WHERE id = ? AND order_id = ? AND is_resolved = 0
          `).run(rawReviewStatus, revisedDeliveryEstimate, internalDelayNote, reviewedBy, shortageId, orderId);
        } else if (orderItemId) {
          db.prepare(`
            UPDATE merch_order_stock_shortages
            SET review_status = ?,
                revised_delivery_estimate = ?,
                internal_delay_note = ?,
                reviewed_by = ?,
                reviewed_at = datetime('now'),
                updated_at = datetime('now')
            WHERE order_item_id = ? AND order_id = ? AND is_resolved = 0
          `).run(rawReviewStatus, revisedDeliveryEstimate, internalDelayNote, reviewedBy, orderItemId, orderId);
        } else {
          db.prepare(`
            UPDATE merch_order_stock_shortages
            SET review_status = ?,
                revised_delivery_estimate = ?,
                internal_delay_note = ?,
                reviewed_by = ?,
                reviewed_at = datetime('now'),
                updated_at = datetime('now')
            WHERE order_id = ? AND is_resolved = 0
          `).run(rawReviewStatus, revisedDeliveryEstimate, internalDelayNote, reviewedBy, orderId);
        }
      })();

      const updated = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
      const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(orderId);
      res.json({
        success: true,
        message: 'Stock shortage review updated successfully.',
        order: buildMerchOrderRecord(updated, items),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ─── ADMIN: Customer Stock Delay Communication (Phase 3) ───

  function sanitizeErrorMessage(msg) {
    if (!msg) return 'Unknown delivery error';
    return String(msg)
      .replace(/(?:key|pass|password|token|secret|auth)[=:\s]+[^\s,;]+/gi, '[REDACTED]')
      .replace(/smtp:\/\/[^@]+@/gi, 'smtp://[REDACTED]@')
      .replace(/bearer\s+[a-z0-9_\-\.]+/gi, 'Bearer [REDACTED]')
      .slice(0, 500);
  }

  function parseSqliteUtcDate(val) {
    if (!val) return 0;
    const str = String(val).trim();
    if (!str) return 0;
    if (str.endsWith('Z')) return new Date(str).getTime();
    return new Date(str.replace(' ', 'T') + 'Z').getTime();
  }

  function parseCouponUsedBy(value) {
    if (!value) return [];
    try {
      const parsed = JSON.parse(String(value));
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((entry) => String(entry || '').trim().toLowerCase())
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  function evaluateCompensationCouponEligibility(couponRow, order, items = []) {
    if (!couponRow) {
      return { eligible: false, reason: 'Coupon not found.' };
    }

    // 1. Must be a Private Coupon (or assigned exclusively to a recipient)
    const couponType = String(couponRow.coupon_type || couponRow.couponType || '').trim().toLowerCase();
    const isPrivate = couponType === 'private' || Boolean(couponRow.assigned_user_email || couponRow.recipient_email);
    if (!isPrivate) {
      return { eligible: false, reason: 'Only private courtesy coupons can be selected as compensation.' };
    }

    // 2. Portal must be merch (or all/null)
    const portal = String(couponRow.portal || 'merch').trim().toLowerCase();
    if (portal !== 'merch' && portal !== 'all') {
      return { eligible: false, reason: 'Coupon is not valid for merch purchases.' };
    }

    // 3. Active status
    const isActive = Number(couponRow.active) === 1 && (couponRow.is_active == null || Number(couponRow.is_active) === 1);
    if (!isActive) {
      return { eligible: false, reason: 'Coupon is currently inactive or disabled.' };
    }

    // 4. Date validity: valid_from
    const now = Date.now();
    if (couponRow.valid_from) {
      const validFromTime = new Date(couponRow.valid_from).getTime();
      if (!isNaN(validFromTime) && validFromTime > now) {
        return { eligible: false, reason: `Coupon is not active yet (valid from ${String(couponRow.valid_from).split('T')[0]}).` };
      }
    }

    // 5. Date validity: valid_till / expires_at
    const expiryRaw = couponRow.valid_till || couponRow.expires_at;
    let expiryLabel = 'No expiration date';
    if (expiryRaw) {
      const expiryTime = new Date(expiryRaw).getTime();
      if (!isNaN(expiryTime)) {
        if (expiryTime <= now) {
          return { eligible: false, reason: `Coupon expired on ${String(expiryRaw).split('T')[0]}.` };
        }
        expiryLabel = String(expiryRaw).split('T')[0];
      }
    }

    // 6. Usage caps: max_redemptions
    const maxRedemptions = couponRow.max_redemptions != null ? Number(couponRow.max_redemptions) : null;
    const redemptionCount = db.prepare('SELECT COUNT(*) AS c FROM coupon_redemptions WHERE coupon_id = ?').get(couponRow.id)?.c || 0;
    const orderRedemptionCount = db.prepare(`
      SELECT COUNT(*) AS c FROM merch_orders
      WHERE coupon_id = ? AND discount_amount > 0
        AND (payment_status IN ('paid', 'cod_pending', 'refunded') OR status IN ('processing', 'shipped', 'delivered', 'cancelled', 'returned'))
    `).get(couponRow.id)?.c || 0;
    const totalUsage = Math.max(redemptionCount, orderRedemptionCount);
    if (maxRedemptions !== null && maxRedemptions > 0 && totalUsage >= maxRedemptions) {
      return { eligible: false, reason: `Coupon has reached its maximum usage limit (${maxRedemptions}/${maxRedemptions} used).` };
    }
    const remainingUsages = maxRedemptions !== null && maxRedemptions > 0 ? Math.max(0, maxRedemptions - totalUsage) : null;

    // 7. Assigned user email check
    const customerEmail = String(order?.customer_email || order?.customerEmail || order?.guest_email || order?.guestEmail || '').trim().toLowerCase();
    const assignedEmail = String(couponRow.assigned_user_email || couponRow.recipient_email || '').trim().toLowerCase();
    if (assignedEmail && customerEmail && assignedEmail !== customerEmail) {
      return { eligible: false, reason: `Coupon is assigned exclusively to another recipient (${assignedEmail}).` };
    }

    // 8. Customer already used check (used_by array)
    const usedBy = parseCouponUsedBy(couponRow.used_by);
    if (customerEmail && usedBy.includes(customerEmail)) {
      return { eligible: false, reason: 'Customer has already redeemed this coupon.' };
    }

    // 9. Applies to / product / variant / category restrictions
    const appliesTo = String(couponRow.applies_to || 'merch').trim().toLowerCase();
    let scopeLabel = 'All Merch';

    if (appliesTo.startsWith('product:')) {
      const rawIds = appliesTo.replace('product:', '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
      if (!rawIds.length) {
        return { eligible: false, reason: 'Coupon has an invalid product restriction.' };
      }
      try {
        const placeholders = rawIds.map(() => '?').join(',');
        const prodRows = db.prepare(`SELECT id, name FROM merch_products WHERE id IN (${placeholders})`).all(...rawIds);
        const prodNames = prodRows.map((p) => p.name);
        scopeLabel = prodNames.length ? `Selected Products (${prodNames.join(', ')})` : `Selected Products (#${rawIds.join(', #')})`;
      } catch {
        scopeLabel = `Selected Products (#${rawIds.join(', #')})`;
      }
    } else if (appliesTo.startsWith('variant:')) {
      scopeLabel = 'Specific Variants';
      const rawIds = appliesTo.replace('variant:', '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
      if (!rawIds.length) {
        return { eligible: false, reason: 'Coupon only applies to specific variants not included in this order.' };
      }
    } else if (appliesTo.startsWith('category:')) {
      scopeLabel = `Category (${appliesTo.replace('category:', '')})`;
      const rawCategories = appliesTo.replace('category:', '').split(',').map((c) => c.trim().toLowerCase());
      const targetCategories = new Set();
      for (const c of rawCategories) {
        targetCategories.add(c);
        if (c === 'bottle' || c.includes('bottle')) targetCategories.add('bottles');
        if (c === 'spray' || c.includes('spray') || c.includes('mist')) targetCategories.add('sprays');
        if (c === 'hoodie' || c.includes('hoodie')) targetCategories.add('hoodies');
        if (c === 'tshirt' || c.includes('t-shirt') || c.includes('tshirt')) targetCategories.add('t-shirt');
      }
      const orderProductIds = (items || []).map((it) => Number(it.product_id || it.productId)).filter(Boolean);
      if (!orderProductIds.length) {
        return { eligible: false, reason: 'Coupon only applies to specific categories not included in this order.' };
      }
      const placeholders = orderProductIds.map(() => '?').join(',');
      const productRows = db.prepare(`SELECT LOWER(category) AS cat FROM merch_products WHERE id IN (${placeholders})`).all(...orderProductIds);
      const matches = productRows.some((r) => targetCategories.has(r.cat));
      if (!matches) {
        return { eligible: false, reason: 'Coupon only applies to specific categories not included in this order.' };
      }
    } else if (['booking', 'services'].includes(appliesTo)) {
      return { eligible: false, reason: 'Coupon is restricted to bookings, not merchandise.' };
    }

    // 10. Format benefit text
    const discountType = String(couponRow.discount_type || 'flat').toLowerCase();
    const discountVal = Number(couponRow.discount_value || 0);
    const benefit = (discountType === 'percentage' || discountType === '%')
      ? `${discountVal}% OFF`
      : `₹${discountVal} OFF`;

    return {
      eligible: true,
      benefit,
      expiryLabel,
      scopeLabel,
      remainingUsages,
      maxRedemptions,
      totalUsage,
    };
  }

  function buildCustomerStockDelayEmail({ order, shortages = [], items = [], coupon = null, customApologyMessage = null }) {
    const customerName = String(order.customerName || order.customer_name || 'Valued Customer').trim();
    const orderNumber = String(order.orderNumber || order.order_number || `Order #${order.id}`).trim();

    // Determine delivery estimate from shortages
    const firstWithEstimate = shortages.find((s) => s.revisedDeliveryEstimate || s.revised_delivery_estimate);
    const rawEstimate = firstWithEstimate
      ? String(firstWithEstimate.revisedDeliveryEstimate || firstWithEstimate.revised_delivery_estimate).trim()
      : '';
    const hasEstimate = Boolean(rawEstimate);

    // Dynamic delivery update wording (strictly no invented dates)
    const deliveryEstimateLine = hasEstimate
      ? `Your revised estimated delivery date is ${rawEstimate}.`
      : "If we haven't confirmed a date yet, we'll share an update as soon as we have a verified timeline.";

    // Affected items list (never expose internal notes or stock counts)
    const affectedItemsList = shortages.length
      ? shortages.map((s) => ({
          name: s.productName || s.product_name || 'Product',
          variant: s.variantLabel || s.variant_label || 'Default',
          quantity: s.orderedQuantity || s.ordered_quantity || 1,
        }))
      : (Array.isArray(items) && items.length
          ? items.map((i) => ({
              name: i.productName || i.name || 'Product',
              variant: i.variantLabel || 'Default',
              quantity: i.quantity || i.qty || 1,
            }))
          : []);

    const itemsTextList = affectedItemsList.length
      ? `Affected item(s):\n` + affectedItemsList.map((i) => `• ${i.name} (${i.variant}) × ${i.quantity}`).join('\n')
      : '';

    const itemsHtmlList = affectedItemsList.length
      ? `<div style="margin: 16px 0; background: #fafafa; border: 1px solid #ebebeb; border-radius: 6px; padding: 12px 16px;">
           <p style="margin: 0 0 8px; font-weight: 600; font-size: 13px; color: #444;">Affected item(s):</p>
           <ul style="margin: 0; padding-left: 18px; font-size: 13px; color: #555;">
             ${affectedItemsList.map((i) => `<li style="margin-bottom: 4px;"><strong>${escapeHtml(i.name)}</strong> (${escapeHtml(i.variant)}) &times; ${i.quantity}</li>`).join('')}
           </ul>
         </div>`
      : '';

    const deliveryUpdateHtml = hasEstimate
      ? `<div style="background: #fff8f0; border-left: 4px solid #b85d3b; border-radius: 4px; padding: 12px 16px; margin: 16px 0;">
           <p style="margin: 0; font-size: 14px; color: #5a2c1d; font-weight: 600;">
             📦 Revised Estimated Delivery Date: <span style="color: #b85d3b;">${escapeHtml(rawEstimate)}</span>
           </p>
         </div>`
      : `<div style="background: #f7f9fa; border-left: 4px solid #8c9ba5; border-radius: 4px; padding: 12px 16px; margin: 16px 0;">
           <p style="margin: 0; font-size: 14px; color: #43515c;">
             📦 <strong>Delivery Timeline Update:</strong> Our team is actively confirming the revised timeline with our supply partners. We will share an update as soon as we have a verified timeline.
           </p>
         </div>`;

    // Courtesy Compensation block (Phase 4): strictly rendered only when approved coupon is provided
    let couponTextClause = '';
    let compensationHtml = '';
    let couponSummary = null;

    if (coupon && coupon.code) {
      const code = String(coupon.code).trim().toUpperCase();
      const benefit = String(coupon.benefit || '').trim();
      const expiry = String(coupon.expiryLabel || (coupon.validTill ? String(coupon.validTill).split('T')[0] : 'No expiration date')).trim();
      const scope = String(coupon.scopeLabel || (coupon.appliesTo && coupon.appliesTo !== 'merch' ? coupon.appliesTo : 'Entire Merch Store')).trim();
      couponSummary = { code, benefit, expiry, scope };

      const scopeText = scope.toLowerCase().includes('entire') || scope.toLowerCase() === 'all merch'
        ? 'across the entire store'
        : `on ${scope}`;

      couponTextClause = `As a courtesy, we've included your coupon ${code}, which provides ${benefit}. It is valid until ${expiry} ${scopeText} and can be redeemed under the applicable terms.`;

      compensationHtml = `
        <div style="background: #f6ffed; border: 1px solid #b7eb8f; border-radius: 8px; padding: 20px 24px; margin: 20px 0; text-align: center;">
          <p style="margin: 0 0 6px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #389e0d;">
            🎁 Courtesy Compensation
          </p>
          <p style="margin: 0 0 14px; font-size: 14px; color: #237804; line-height: 1.5;">
            To thank you for your patience, please accept this exclusive courtesy coupon for your next purchase:
          </p>
          <div style="display: inline-block; background: #ffffff; border: 2px dashed #52c41a; border-radius: 6px; padding: 10px 24px; margin-bottom: 12px;">
            <span style="font-family: monospace; font-size: 22px; font-weight: 700; color: #237804; letter-spacing: 2px;">${escapeHtml(code)}</span>
          </div>
          <p style="margin: 0 0 6px; font-size: 15px; font-weight: 700; color: #135200;">
            Courtesy Benefit: ${escapeHtml(benefit)}
          </p>
          <p style="margin: 0 0 6px; font-size: 13px; color: #389e0d;">
            Applies To: <strong>${escapeHtml(scope)}</strong>
          </p>
          <p style="margin: 0 0 12px; font-size: 13px; color: #52c41a;">
            Valid Until: <strong>${escapeHtml(expiry)}</strong>
          </p>
          <p style="margin: 0; font-size: 12px; color: #595959; line-height: 1.4;">
            To redeem, enter coupon code <strong style="color: #237804;">${escapeHtml(code)}</strong> at checkout on the H2 House of Health merch store.
          </p>
        </div>`;
    }

    // Default predefined apology message
    const defaultApologyMessage = [
      `We're sorry, but your H2 House of Health order ${orderNumber} has been delayed because an item in your order is temporarily unavailable.`,
      '',
      `Our team is working to resolve this. ${deliveryEstimateLine}`,
      '',
      `We sincerely apologize for the inconvenience and appreciate your patience.`,
    ].join('\n');

    const effectiveApologyMessage = (customApologyMessage && typeof customApologyMessage === 'string' && customApologyMessage.trim())
      ? customApologyMessage.trim()
      : defaultApologyMessage;

    const subject = `An update about your H2 House of Health order ${orderNumber}`;

    const textParts = [
      `Hi ${customerName},`,
      '',
      effectiveApologyMessage,
    ];
    if (itemsTextList) {
      textParts.push('', itemsTextList);
    }
    if (couponTextClause) {
      textParts.push('', couponTextClause);
    }
    textParts.push(
      '',
      `Regards,`,
      `H2 House of Health Team`
    );
    const text = textParts.join('\n');

    const apologyParagraphs = effectiveApologyMessage
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: #333333;">${escapeHtml(p)}</p>`)
      .join('\n');

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f6f6f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #333333;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color: #f6f6f6; padding: 24px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 580px; background-color: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,0.06);">
          <tr>
            <td style="background-color: #b85d3b; padding: 24px 32px; text-align: center;">
              <h1 style="margin: 0; color: #ffffff; font-size: 20px; font-weight: 600; letter-spacing: 0.5px;">H2 House of Health</h1>
              <p style="margin: 4px 0 0; color: rgba(255,255,255,0.85); font-size: 12px; text-transform: uppercase; letter-spacing: 1px;">Order Delay Update</p>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px 32px 24px;">
              <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.5; color: #333333;">Hi <strong>${escapeHtml(customerName)}</strong>,</p>
              ${apologyParagraphs}
              ${itemsHtmlList}
              ${deliveryUpdateHtml}
              ${compensationHtml}
              <p style="margin: 16px 0 0; font-size: 14px; line-height: 1.5; color: #333333;">
                Regards,<br>
                <strong>H2 House of Health Team</strong>
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color: #fbfbfb; border-top: 1px solid #eeeeee; padding: 20px 32px; text-align: center; font-size: 12px; color: #8c8c8c;">
              <p style="margin: 0 0 4px;">H2 House of Health &middot; Order #${escapeHtml(orderNumber)}</p>
              <p style="margin: 0;">Need assistance? Email us at <a href="mailto:support@h2houseofhealth.com" style="color: #b85d3b; text-decoration: none;">support@h2houseofhealth.com</a></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    return {
      subject,
      text,
      html,
      customerName,
      orderNumber,
      hasEstimate,
      revisedDeliveryEstimate: rawEstimate || null,
      affectedItems: affectedItemsList,
      compensationCoupon: couponSummary,
      defaultApologyMessage,
      effectiveApologyMessage,
    };
  }

  // ─── ADMIN: Compensation Coupons for Order (Phase 4) ───
  app.get('/api/merch/admin/orders/:id/compensation-coupons', requireAdmin, (req, res) => {
    try {
      const orderId = Number(req.params.id);
      if (!Number.isInteger(orderId) || orderId <= 0) {
        return res.status(400).json({ error: 'Invalid order ID.' });
      }

      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
      if (!order) return res.status(404).json({ error: 'Order not found' });

      const activeShortages = db.prepare('SELECT * FROM merch_order_stock_shortages WHERE order_id = ? AND is_resolved = 0').all(orderId);
      if (!activeShortages.length) {
        return res.status(400).json({ error: 'No active stock shortages found for this order.' });
      }

      const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(orderId);
      const customerEmail = String(order.customer_email || order.guest_email || '').trim().toLowerCase();

      // Query candidate Private Coupons (or coupons assigned to users) for merch
      const couponRows = db.prepare(`
        SELECT *
        FROM coupons
        WHERE (LOWER(COALESCE(coupon_type, '')) = 'private' OR assigned_user_email IS NOT NULL OR recipient_email IS NOT NULL)
          AND (portal IS NULL OR LOWER(portal) IN ('merch', 'all'))
        ORDER BY active DESC, datetime(created_at) DESC, id DESC
      `).all();

      const eligibleCoupons = [];
      const ineligibleCoupons = [];

      for (const c of couponRows) {
        const evalResult = evaluateCompensationCouponEligibility(c, order, items);
        const couponSummary = {
          id: c.id,
          code: c.code,
          description: c.description || '',
          discountType: c.discount_type || 'flat',
          discountValue: Number(c.discount_value || 0),
          benefit: evalResult.benefit,
          validTill: c.valid_till || c.expires_at || null,
          expiryLabel: evalResult.expiryLabel,
          maxRedemptions: c.max_redemptions != null ? Number(c.max_redemptions) : null,
          remainingUsages: evalResult.remainingUsages,
          remainingUsagesLabel: evalResult.remainingUsages !== null ? `${evalResult.remainingUsages} remaining` : 'Unlimited',
          appliesTo: c.applies_to || 'merch',
          scopeLabel: evalResult.scopeLabel,
          assignedUserEmail: c.assigned_user_email || c.recipient_email || null,
        };

        if (evalResult.eligible) {
          eligibleCoupons.push(couponSummary);
        } else {
          ineligibleCoupons.push({
            ...couponSummary,
            reason: evalResult.reason,
          });
        }
      }

      res.json({
        success: true,
        orderId: order.id,
        orderNumber: order.order_number,
        customerEmail,
        eligibleCoupons,
        ineligibleCoupons,
      });
    } catch (err) {
      console.error('[Merch Compensation Coupons] Error:', err);
      res.status(500).json({ error: sanitizeErrorMessage(err.message) });
    }
  });

  // ─── ADMIN: Create Courtesy Compensation Coupon for Order ───
  app.post('/api/merch/admin/orders/:id/compensation-coupons', requireAdmin, (req, res) => {
    try {
      const orderId = Number(req.params.id);
      if (!Number.isInteger(orderId) || orderId <= 0) {
        return res.status(400).json({ error: 'Invalid order ID.' });
      }

      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
      if (!order) return res.status(404).json({ error: 'Order not found' });

      const activeShortages = db.prepare('SELECT * FROM merch_order_stock_shortages WHERE order_id = ? AND is_resolved = 0').all(orderId);
      if (!activeShortages.length) {
        return res.status(400).json({ error: 'No active stock shortages found for this order.' });
      }

      const customerEmail = String(order.customer_email || order.guest_email || '').trim().toLowerCase();
      if (!customerEmail || !isValidMerchEmail(customerEmail)) {
        return res.status(400).json({ error: 'Order does not have a valid customer email on file for compensation coupon assignment.' });
      }

      const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(orderId);

      let code = normalizeMerchCouponCode(req.body?.code);
      if (!code) {
        return res.status(400).json({ error: 'Coupon code is required.' });
      }
      if (code.length < 3 || code.length > 30) {
        return res.status(400).json({ error: 'Coupon code must be between 3 and 30 characters.' });
      }
      if (!/^[A-Z0-9_\-]+$/.test(code)) {
        return res.status(400).json({ error: 'Coupon code may only contain uppercase letters, numbers, hyphens, and underscores.' });
      }

      const existingCoupon = db.prepare('SELECT id, portal FROM coupons WHERE LOWER(code) = LOWER(?)').get(code);
      if (existingCoupon) {
        return res.status(409).json({ error: `Coupon code '${code}' is already taken. Please choose a different code.` });
      }

      const discountTypeRaw = String(req.body?.discountType || 'percentage').trim().toLowerCase();
      const discountType = ['percentage', '%'].includes(discountTypeRaw) ? 'percentage' : 'flat';
      const discountValue = Number(req.body?.discountValue || 0);

      if (!Number.isFinite(discountValue) || discountValue <= 0) {
        return res.status(400).json({ error: 'Discount value must be greater than 0.' });
      }
      if (discountType === 'percentage' && discountValue > 100) {
        return res.status(400).json({ error: 'Percentage discount cannot exceed 100%.' });
      }
      if (discountType === 'flat' && discountValue > 10000000) {
        return res.status(400).json({ error: 'Discount value is too large.' });
      }

      const validTillRaw = String(req.body?.validTill || req.body?.expiresAt || '').trim();
      let validTill = null;
      if (validTillRaw) {
        const parsedExpiry = new Date(validTillRaw);
        if (Number.isNaN(parsedExpiry.getTime())) {
          return res.status(400).json({ error: 'Invalid expiration date format.' });
        }
        const todayDateStr = new Date().toISOString().split('T')[0];
        const expiryDateStr = validTillRaw.split('T')[0];
        if (expiryDateStr < todayDateStr) {
          return res.status(400).json({ error: 'Expiration date cannot be in the past.' });
        }
        validTill = expiryDateStr;
      } else {
        const d = new Date();
        d.setDate(d.getDate() + 30);
        validTill = d.toISOString().split('T')[0];
      }

      const maxRedemptionsRaw = req.body?.maxRedemptions;
      let maxRedemptions = (maxRedemptionsRaw === '' || maxRedemptionsRaw == null) ? 1 : Number(maxRedemptionsRaw);
      if (!Number.isInteger(maxRedemptions) || maxRedemptions <= 0) {
        return res.status(400).json({ error: 'Usage limit must be a positive integer.' });
      }

      const appliesToRaw = String(req.body?.appliesTo || 'merch').trim().toLowerCase();
      let appliesTo = 'merch';
      if (appliesToRaw === 'selected_products' || appliesToRaw.startsWith('product:') || (Array.isArray(req.body?.productIds) && req.body.productIds.length > 0)) {
        let productIds = Array.isArray(req.body?.productIds)
          ? req.body.productIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
          : (appliesToRaw.startsWith('product:') ? appliesToRaw.replace('product:', '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
        productIds = [...new Set(productIds)];
        if (productIds.length === 0) {
          return res.status(400).json({ error: 'At least one product must be selected when restricting to Selected Products.' });
        }
        const placeholders = productIds.map(() => '?').join(',');
        const validProds = db.prepare(`SELECT id, name FROM merch_products WHERE id IN (${placeholders})`).all(...productIds);
        if (validProds.length === 0) {
          return res.status(400).json({ error: 'None of the selected products exist in the store catalog.' });
        }
        const validIds = validProds.map((p) => p.id);
        appliesTo = `product:${validIds.join(',')}`;
      }
      const description = String(req.body?.description || `Courtesy delay compensation for order ${order.order_number}`).trim();

      const insertResult = db.prepare(`
        INSERT INTO coupons (
          code, description, discount_type, discount_value, applies_to, max_redemptions, per_user_limit,
          expires_at, active, coupon_type, assigned_user_email, used_by, is_active, valid_from, valid_till,
          recipient_email, recipient_name, email_status, portal, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 1, 'private', ?, '[]', 1, datetime('now'), ?, ?, ?, 'draft', 'merch', datetime('now'))
      `).run(
        code,
        description,
        discountType,
        discountValue,
        appliesTo,
        maxRedemptions,
        validTill,
        customerEmail,
        validTill,
        customerEmail,
        order.customer_name || ''
      );

      const createdCouponRow = db.prepare('SELECT * FROM coupons WHERE id = ?').get(insertResult.lastInsertRowid);
      const evalResult = evaluateCompensationCouponEligibility(createdCouponRow, order, items);

      res.status(201).json({
        success: true,
        message: `Courtesy compensation coupon ${code} created successfully for ${customerEmail}.`,
        coupon: {
          id: createdCouponRow.id,
          code: createdCouponRow.code,
          description: createdCouponRow.description || '',
          discountType: createdCouponRow.discount_type,
          discountValue: Number(createdCouponRow.discount_value),
          benefit: evalResult.benefit,
          validTill: createdCouponRow.valid_till,
          expiryLabel: evalResult.expiryLabel,
          maxRedemptions: createdCouponRow.max_redemptions,
          remainingUsages: evalResult.remainingUsages,
          remainingUsagesLabel: `${evalResult.remainingUsages ?? 1} remaining`,
          appliesTo: createdCouponRow.applies_to,
          scopeLabel: evalResult.scopeLabel,
          assignedUserEmail: createdCouponRow.assigned_user_email,
        },
      });
    } catch (err) {
      console.error('[Create Compensation Coupon] Error:', err);
      res.status(500).json({ error: sanitizeErrorMessage(err.message) });
    }
  });

  app.get('/api/merch/admin/orders/:id/stock-shortage/email-preview', requireAdmin, (req, res) => {
    try {
      const orderId = Number(req.params.id);
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
      if (!order) return res.status(404).json({ error: 'Order not found' });

      const activeShortages = db.prepare('SELECT * FROM merch_order_stock_shortages WHERE order_id = ? AND is_resolved = 0').all(orderId);
      if (!activeShortages.length) {
        return res.status(400).json({ error: 'No active stock shortages found for this order.' });
      }
      const recipientEmail = hasRealEmail(order.customer_email)
        ? order.customer_email
        : (hasRealEmail(order.guest_email) ? order.guest_email : null);

      if (!recipientEmail) {
        return res.status(400).json({ error: 'Customer has no valid contact email address on file.' });
      }

      const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(orderId);

      // Handle optional coupon selection (Phase 4)
      let selectedCoupon = null;
      const rawCouponId = req.query.couponId ? Number(req.query.couponId) : null;
      if (rawCouponId && Number.isInteger(rawCouponId) && rawCouponId > 0) {
        const couponRow = db.prepare('SELECT * FROM coupons WHERE id = ?').get(rawCouponId);
        if (!couponRow) {
          return res.status(400).json({ error: 'Selected coupon not found.' });
        }
        const evalResult = evaluateCompensationCouponEligibility(couponRow, order, items);
        if (!evalResult.eligible) {
          return res.status(400).json({
            error: `Selected coupon is ineligible: ${evalResult.reason}`,
            reason: evalResult.reason,
          });
        }
        selectedCoupon = {
          id: couponRow.id,
          code: couponRow.code,
          description: couponRow.description || '',
          discountType: couponRow.discount_type || 'flat',
          discountValue: Number(couponRow.discount_value || 0),
          benefit: evalResult.benefit,
          validTill: couponRow.valid_till || couponRow.expires_at || null,
          expiryLabel: evalResult.expiryLabel,
          maxRedemptions: couponRow.max_redemptions != null ? Number(couponRow.max_redemptions) : null,
          remainingUsages: evalResult.remainingUsages,
          remainingUsagesLabel: evalResult.remainingUsages !== null ? `${evalResult.remainingUsages} remaining` : 'Unlimited',
          appliesTo: couponRow.applies_to || 'merch',
          scopeLabel: evalResult.scopeLabel,
        };
      }

      const customApologyMessage = typeof req.query.customMessage === 'string' ? req.query.customMessage : null;

      const emailContent = buildCustomerStockDelayEmail({
        order,
        shortages: activeShortages,
        items,
        coupon: selectedCoupon,
        customApologyMessage,
      });

      // Evaluate dispatch status accurately
      const now = Date.now();
      const activeSending = activeShortages.find((s) => {
        if (s.customer_communication_status !== 'sending') return false;
        const updatedTime = parseSqliteUtcDate(s.updated_at || s.created_at);
        return (now - updatedTime) < 300000;
      });
      const isStaleSending = activeShortages.some((s) => {
        if (s.customer_communication_status !== 'sending') return false;
        const updatedTime = parseSqliteUtcDate(s.updated_at || s.created_at);
        return (now - updatedTime) >= 300000;
      });
      const allAlreadySent = activeShortages.length > 0 && activeShortages.every((s) => s.customer_communication_status === 'sent');
      const isFailed = activeShortages.some((s) => s.customer_communication_status === 'failed');

      let dispatchMode = 'first_time';
      let requiresResendReason = false;
      let buttonLabel = 'Send Customer Delay Email';

      if (activeSending) {
        dispatchMode = 'in_flight';
        requiresResendReason = false;
        buttonLabel = 'Sending In Progress...';
      } else if (isStaleSending) {
        dispatchMode = 'stale_recovery';
        requiresResendReason = true;
        buttonLabel = 'Authorize Resend (Recover Interrupted Dispatch)';
      } else if (allAlreadySent) {
        dispatchMode = 'resend_authorized';
        requiresResendReason = true;
        buttonLabel = 'Resend Delay Email';
      } else if (isFailed) {
        dispatchMode = 'retry_failed';
        requiresResendReason = false;
        buttonLabel = 'Retry Sending Customer Delay Email';
      } else {
        dispatchMode = 'first_time';
        requiresResendReason = false;
        buttonLabel = 'Send Customer Delay Email';
      }

      res.json({
        success: true,
        orderId: order.id,
        orderNumber: order.order_number,
        customerName: emailContent.customerName,
        recipientEmail,
        subject: emailContent.subject,
        text: emailContent.text,
        html: emailContent.html,
        hasEstimate: emailContent.hasEstimate,
        revisedDeliveryEstimate: emailContent.revisedDeliveryEstimate || activeShortages[0]?.revised_delivery_estimate || null,
        internalDelayNote: activeShortages[0]?.internal_delay_note || null,
        shortageItems: activeShortages.map((s) => ({
          id: s.id,
          orderItemId: s.order_item_id,
          variantId: s.variant_id,
          productName: s.product_name,
          variantLabel: s.variant_label,
          sku: s.sku,
          orderedQuantity: Number(s.ordered_quantity || 1),
          availableStock: Number(s.available_stock || 0),
          missingQuantity: Math.max(0, Number(s.ordered_quantity || 1) - Number(s.available_stock || 0)),
          reason: s.reason,
          revisedDeliveryEstimate: s.revised_delivery_estimate || '',
          internalDelayNote: s.internal_delay_note || '',
        })),
        affectedItems: emailContent.affectedItems,
        selectedCoupon,
        defaultApologyMessage: emailContent.defaultApologyMessage,
        effectiveApologyMessage: emailContent.effectiveApologyMessage,
        communicationStatus: activeShortages[0].customer_communication_status || 'pending',
        communicatedAt: activeShortages[0].customer_communicated_at || null,
        communicationSentTo: activeShortages[0].customer_communication_sent_to || null,
        communicationError: activeShortages[0].customer_communication_error || null,
        compensationCouponId: activeShortages[0].compensation_coupon_id || null,
        compensationCouponCode: activeShortages[0].compensation_coupon_code || null,
        compensationCouponBenefit: activeShortages[0].compensation_coupon_benefit || null,
        communicationAuthorizedBy: activeShortages[0].communication_authorized_by || null,
        dispatchMode,
        requiresResendReason,
        buttonLabel,
        isAlreadySent: allAlreadySent,
        isStaleSending,
        isActiveSending: Boolean(activeSending),
        isFailed,
      });
    } catch (err) {
      res.status(500).json({ error: sanitizeErrorMessage(err.message) });
    }
  });

  app.post('/api/merch/admin/orders/:id/stock-shortage/send-email', requireAdmin, async (req, res) => {
    try {
      const orderId = Number(req.params.id);
      if (!Number.isInteger(orderId) || orderId <= 0) {
        return res.status(400).json({ error: 'Invalid order ID.' });
      }

      // Force-retry / resend authorization audit:
      // A client-supplied boolean alone is NOT trusted as authorization.
      // Resending a previously delivered notification requires:
      // 1. Explicit admin authentication (verified via requireAdmin)
      // 2. confirmResend: true (or legacy forceRetry)
      // 3. resendReason: non-empty string (>= 5 chars) documenting the administrative rationale
      const confirmResend = Boolean(req.body?.confirmResend || req.body?.forceRetry);
      const resendReason = String(req.body?.resendReason || '').trim();
      const rawCouponId = req.body?.couponId ? Number(req.body.couponId) : null;
      const adminUser = getMerchAuthUser(req);
      const authorizedBy = adminUser?.email || 'admin';

      // Execute atomic pre-check, coupon re-validation, and claim transaction
      const claimResult = db.transaction(() => {
        const order = db.prepare(`
          SELECT id, order_number, customer_name, customer_email, guest_email, payment_status, status
          FROM merch_orders
          WHERE id = ?
        `).get(orderId);

        if (!order) {
          return { error: 'Order not found', status: 404 };
        }

        if (String(order.payment_status).toLowerCase() !== 'paid') {
          return { error: 'Delay notifications can only be sent for paid orders.', status: 400 };
        }

        if (['shipped', 'delivered', 'cancelled', 'returned'].includes(String(order.status).toLowerCase())) {
          return { error: `Cannot send delay notification for order with status '${order.status}'.`, status: 400 };
        }

        const activeShortages = db.prepare(`
          SELECT * FROM merch_order_stock_shortages WHERE order_id = ? AND is_resolved = 0
        `).all(orderId);

        if (!activeShortages.length) {
          return { error: 'No active stock shortages found for this order.', status: 400 };
        }

        const items = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(orderId);

        // Immediate coupon re-validation immediately before dispatch (Phase 4)
        let validatedCoupon = null;
        if (rawCouponId && Number.isInteger(rawCouponId) && rawCouponId > 0) {
          const couponRow = db.prepare('SELECT * FROM coupons WHERE id = ?').get(rawCouponId);
          if (!couponRow) {
            return { error: 'Selected coupon not found.', status: 400 };
          }
          const evalResult = evaluateCompensationCouponEligibility(couponRow, order, items);
          if (!evalResult.eligible) {
            return {
              error: `Selected coupon is ineligible: ${evalResult.reason}`,
              status: 400,
            };
          }
          validatedCoupon = {
            id: couponRow.id,
            code: couponRow.code,
            benefit: evalResult.benefit,
            validTill: couponRow.valid_till || couponRow.expires_at || null,
            expiryLabel: evalResult.expiryLabel,
            scopeLabel: evalResult.scopeLabel,
          };
        }

        // Check if an active non-stale sending request is currently in progress (< 5 minutes old)
        const now = Date.now();
        const activeSending = activeShortages.find((s) => {
          if (s.customer_communication_status !== 'sending') return false;
          const updatedTime = parseSqliteUtcDate(s.updated_at || s.created_at);
          // Stale threshold is 5 minutes (300,000 ms)
          return (now - updatedTime) < 300000;
        });

        if (activeSending) {
          return {
            error: 'A communication request is currently in progress for this order. Please wait.',
            status: 409,
          };
        }

        // Uncertain-outcome / Stale 'sending' check:
        // If a request was left in 'sending' for >= 5 minutes (e.g. previous server crash after provider handover),
        // we cannot guarantee whether the provider delivered it or dropped it without external verification.
        // Therefore, to prevent accidental duplicate delivery, retrying requires explicit confirmation and reason.
        const isStaleSending = activeShortages.some((s) => {
          if (s.customer_communication_status !== 'sending') return false;
          const updatedTime = parseSqliteUtcDate(s.updated_at || s.created_at);
          return (now - updatedTime) >= 300000;
        });

        if (isStaleSending && (!confirmResend || resendReason.length < 5)) {
          return {
            error: "A previous email dispatch attempt was interrupted or timed out. To prevent accidental duplicates if the provider previously accepted the email, retrying requires explicit confirmation ('confirmResend: true') and an administrative reason ('resendReason' >= 5 chars).",
            status: 409,
            staleRecovery: true,
            requiresReason: true,
          };
        }

        // Check if already sent
        const allAlreadySent = activeShortages.every((s) => s.customer_communication_status === 'sent');
        let isAuthorizedResend = false;

        if (allAlreadySent) {
          if (!confirmResend || resendReason.length < 5) {
            return {
              error: "Delay notification email has already been sent for this order. Resending requires explicit confirmation ('confirmResend: true') and a documented administrative reason ('resendReason' >= 5 chars).",
              communicatedAt: activeShortages[0].customer_communicated_at,
              sentTo: activeShortages[0].customer_communication_sent_to,
              status: 409,
              requiresReason: true,
            };
          }

          // Safety cooldown: prevent rapid resends within 60 seconds
          const lastSentTime = parseSqliteUtcDate(activeShortages[0].customer_communicated_at);
          if (lastSentTime && (now - lastSentTime) < 60000) {
            return {
              error: 'A notification was recently sent to this customer. Please wait at least 60 seconds before initiating a resend.',
              status: 429,
            };
          }

          isAuthorizedResend = true;
        }

        // If revised delivery estimate or internal note are provided in the dispatch body, persist them
        if (req.body?.revisedDeliveryEstimate !== undefined || req.body?.internalDelayNote !== undefined) {
          const newEst = req.body?.revisedDeliveryEstimate != null && String(req.body.revisedDeliveryEstimate).trim() !== ''
            ? String(req.body.revisedDeliveryEstimate).trim()
            : (req.body?.revisedDeliveryEstimate === null || req.body?.revisedDeliveryEstimate === '' ? null : undefined);
          const newNote = req.body?.internalDelayNote != null && String(req.body.internalDelayNote).trim() !== ''
            ? String(req.body.internalDelayNote).trim()
            : (req.body?.internalDelayNote === null || req.body?.internalDelayNote === '' ? null : undefined);

          if (newEst !== undefined || newNote !== undefined) {
            db.prepare(`
              UPDATE merch_order_stock_shortages
              SET revised_delivery_estimate = CASE WHEN ? = 1 THEN ? ELSE revised_delivery_estimate END,
                  internal_delay_note = CASE WHEN ? = 1 THEN ? ELSE internal_delay_note END,
                  updated_at = datetime('now')
              WHERE order_id = ? AND is_resolved = 0
            `).run(newEst !== undefined ? 1 : 0, newEst || null, newNote !== undefined ? 1 : 0, newNote || null, orderId);

            for (const s of activeShortages) {
              if (newEst !== undefined) s.revised_delivery_estimate = newEst || null;
              if (newNote !== undefined) s.internal_delay_note = newNote || null;
            }
          }
        }

        // Atomically claim the active shortage records by setting to 'sending'.
        // Stale 'sending' rows (>5m old) can be safely claimed with authorized confirmation.
        // Already 'sent' rows can only be claimed if isAuthorizedResend === true.
        const claimLock = db.prepare(`
          UPDATE merch_order_stock_shortages
          SET customer_communication_status = 'sending',
              customer_communication_attempts = customer_communication_attempts + 1,
              compensation_coupon_id = ?,
              compensation_coupon_code = ?,
              compensation_coupon_benefit = ?,
              communication_authorized_by = ?,
              resend_reason = CASE WHEN ? = 1 THEN ? ELSE resend_reason END,
              review_status = 'ready_for_communication',
              updated_at = datetime('now')
          WHERE order_id = ?
            AND is_resolved = 0
            AND (
              customer_communication_status IN ('pending', 'failed')
              OR (customer_communication_status = 'sending' AND updated_at < datetime('now', '-5 minutes') AND (? = 1 OR ? = 1))
              OR (? = 1 AND customer_communication_status = 'sent')
            )
        `).run(
          validatedCoupon ? validatedCoupon.id : null,
          validatedCoupon ? validatedCoupon.code : null,
          validatedCoupon ? validatedCoupon.benefit : null,
          authorizedBy,
          resendReason ? 1 : 0,
          resendReason || null,
          orderId,
          isAuthorizedResend ? 1 : 0,
          isStaleSending ? 1 : 0,
          isAuthorizedResend ? 1 : 0
        );

        if (!claimLock.changes) {
          return {
            error: 'Unable to claim shortage record for communication (it may be currently dispatching or modified).',
            status: 409,
          };
        }

        return {
          claimed: true,
          order,
          shortages: activeShortages,
          items,
          validatedCoupon,
          isAuthorizedResend,
          resendReason: resendReason || null,
        };
      })();

      if (!claimResult.claimed) {
        return res.status(claimResult.status || 400).json({
          error: claimResult.error,
          ...(claimResult.communicatedAt ? { communicatedAt: claimResult.communicatedAt } : {}),
          ...(claimResult.sentTo ? { sentTo: claimResult.sentTo } : {}),
          ...(claimResult.requiresReason ? { requiresReason: true } : {}),
          ...(claimResult.staleRecovery ? { staleRecovery: true } : {}),
          ...(claimResult.reviewStatus ? { reviewStatus: claimResult.reviewStatus } : {}),
        });
      }

      const { order, shortages, items, validatedCoupon } = claimResult;

      const recipientEmail = hasRealEmail(order.customer_email)
        ? order.customer_email
        : (hasRealEmail(order.guest_email) ? order.guest_email : null);

      if (!recipientEmail || !isValidMerchEmail(recipientEmail)) {
        // Rollback sending state to failed
        db.prepare(`
          UPDATE merch_order_stock_shortages
          SET customer_communication_status = 'failed',
              customer_communication_error = 'Customer has no valid contact email address on file.',
              updated_at = datetime('now')
          WHERE order_id = ? AND is_resolved = 0
        `).run(orderId);
        return res.status(400).json({ error: 'Customer has no valid contact email address on file.' });
      }

      const emailContent = buildCustomerStockDelayEmail({
        order,
        shortages,
        items,
        coupon: validatedCoupon,
        customApologyMessage: typeof req.body?.customMessage === 'string' ? req.body.customMessage : null,
      });

      let sendSuccess = false;
      let sendError = null;

      try {
        if (req.headers['x-test-simulate-email-failure'] === 'true') {
          throw new Error('Simulated mail provider gateway timeout');
        }
        if (req.headers['x-test-mock-email-success'] === 'true') {
          // Strictly mocked for automated verification without sending real emails
          sendSuccess = true;
        } else if (typeof sendMerchEmail === 'function') {
          await sendMerchEmail({
            to: recipientEmail,
            subject: emailContent.subject,
            text: emailContent.text,
            html: emailContent.html,
          });
          sendSuccess = true;
        } else {
          throw new Error('Email service is not configured');
        }
      } catch (err) {
        sendError = err?.message || String(err);
        console.error(`[Merch Delay Email] Error dispatching email for Order ${orderId}:`, sendError);
      }

      if (sendSuccess) {
        db.prepare(`
          UPDATE merch_order_stock_shortages
          SET customer_communication_status = 'sent',
              customer_communicated_at = datetime('now'),
              customer_communication_sent_to = ?,
              customer_communication_error = NULL,
              compensation_coupon_id = ?,
              compensation_coupon_code = ?,
              compensation_coupon_benefit = ?,
              communication_authorized_by = ?,
              resend_reason = COALESCE(?, resend_reason),
              updated_at = datetime('now')
          WHERE order_id = ? AND is_resolved = 0
        `).run(
          recipientEmail,
          validatedCoupon ? validatedCoupon.id : null,
          validatedCoupon ? validatedCoupon.code : null,
          validatedCoupon ? validatedCoupon.benefit : null,
          authorizedBy,
          claimResult.resendReason,
          orderId
        );

        // When delay communication succeeds, move the order out of action-required stock_shortage state into processing
        db.prepare(`
          UPDATE merch_orders
          SET status = 'processing',
              updated_at = datetime('now')
          WHERE id = ? AND status = 'stock_shortage'
        `).run(orderId);

        const updated = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(orderId);
        return res.json({
          success: true,
          message: validatedCoupon
            ? `Delay notification email with courtesy coupon ${validatedCoupon.code} sent successfully to ${recipientEmail}.`
            : `Delay notification email sent successfully to ${recipientEmail}.`,
          sentTo: recipientEmail,
          deliveryConfirmedByProvider: true,
          compensationCoupon: validatedCoupon ? {
            id: validatedCoupon.id,
            code: validatedCoupon.code,
            benefit: validatedCoupon.benefit,
          } : null,
          authorizedBy,
          order: buildMerchOrderRecord(updated, items),
        });
      } else {
        const sanitizedErr = sanitizeErrorMessage(sendError);
        db.prepare(`
          UPDATE merch_order_stock_shortages
          SET customer_communication_status = 'failed',
              customer_communication_error = ?,
              compensation_coupon_id = ?,
              compensation_coupon_code = ?,
              compensation_coupon_benefit = ?,
              communication_authorized_by = ?,
              resend_reason = COALESCE(?, resend_reason),
              updated_at = datetime('now')
          WHERE order_id = ? AND is_resolved = 0
        `).run(
          sanitizedErr,
          validatedCoupon ? validatedCoupon.id : null,
          validatedCoupon ? validatedCoupon.code : null,
          validatedCoupon ? validatedCoupon.benefit : null,
          authorizedBy,
          claimResult.resendReason,
          orderId
        );

        return res.status(502).json({
          error: `Failed to deliver delay notification email: ${sanitizedErr}`,
          retryAllowed: true,
          recipientEmail,
        });
      }
    } catch (err) {
      console.error('[Merch Delay Email] Unhandled exception in send-email:', err);
      res.status(500).json({ error: sanitizeErrorMessage(err.message) });
    }
  });

  // ─── ADMIN: Shiprocket Fulfillment Routes ───

  // Check Shiprocket connection status
  app.get('/api/merch/admin/shiprocket/status', requireAdmin, async (req, res) => {
    try {
      const configured = shiprocket.isConfigured();
      if (!configured) {
        return res.json({ configured: false, connected: false, message: 'Shiprocket credentials not configured in environment.' });
      }
      await shiprocket.getToken();
      res.json({
        configured: true,
        connected: true,
        email: shiprocket.email,
        pickupLocation: shiprocket.pickupLocation,
        message: 'Connected to Shiprocket API',
      });
    } catch (err) {
      res.status(500).json({ configured: true, connected: false, error: err.message });
    }
  });

  // Get available couriers and rates for an order
  app.get('/api/merch/admin/orders/:id/shiprocket/couriers', requireAdmin, async (req, res) => {
    try {
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(req.params.id);
      if (!order) return res.status(404).json({ error: 'Order not found' });

      if (['cancelled', 'returned'].includes(String(order.status || '').toLowerCase()) || String(order.shiprocket_status || '').toUpperCase() === 'CANCELLED') {
        return res.status(400).json({ error: `Cannot check courier rates for order ${order.order_number}: Order is cancelled.` });
      }

      const parsedAddr = parseMerchShippingAddress(order.shipping_address) || {};
      const deliveryPostcode = parsedAddr.postalCode || parsedAddr.postal_code || parsedAddr.pincode || '452001';
      const isCod = String(order.payment_method || '').toLowerCase() === 'cod';

      const items = getOrderItemsWithProductDetails(order.id);
      const totalWeightGrams = items.reduce((sum, item) => {
        const itemWeight = Number(item.weight_grams ?? item.weightGrams ?? 0);
        const qty = Math.max(1, Number(item.quantity || item.units || 1));
        return sum + (itemWeight * qty);
      }, 0);
      const orderWeightKg = totalWeightGrams > 0
        ? Math.max(0.01, Number((totalWeightGrams / 1000).toFixed(3)))
        : shiprocket.defaultWeightKg;

      // Ensure order exists in Shiprocket so live declared value, Auto Secured insurance, and dimensions are used
      let shiprocketOrderId = order.shiprocket_order_id;
      let shipmentId = order.shiprocket_shipment_id;
      if (!shiprocketOrderId && shiprocket.isConfigured()) {
        try {
          const createRes = await shiprocket.createOrder({ order, items });
          if (createRes?.orderId) {
            shiprocketOrderId = String(createRes.orderId);
            shipmentId = String(createRes.shipmentId || '');
            db.prepare(`
              UPDATE merch_orders
              SET shiprocket_order_id = ?,
                  shiprocket_shipment_id = ?,
                  shiprocket_status = ?,
                  updated_at = datetime('now')
              WHERE id = ?
            `).run(shiprocketOrderId, shipmentId, String(createRes.status || 'NEW'), order.id);
          }
        } catch (createErr) {
          console.warn('[Shiprocket] Auto order creation on rate check skipped:', createErr.message);
        }
      }

      const couriers = await shiprocket.checkServiceability({
        deliveryPostcode,
        weight: orderWeightKg,
        cod: isCod,
        orderId: shiprocketOrderId || null,
        shipmentId: shipmentId || null,
      });

      res.json({
        success: true,
        deliveryPostcode,
        weightKg: orderWeightKg,
        shiprocketOrderId,
        couriers,
      });
    } catch (err) {
      res.status(500).json({ error: err.message, details: err.details || null });
    }
  });

  // Push order to Shiprocket
  app.post('/api/merch/admin/orders/:id/shiprocket/create', requireAdmin, async (req, res) => {
    try {
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(req.params.id);
      if (!order) return res.status(404).json({ error: 'Order not found' });

      if (['cancelled', 'returned'].includes(String(order.status || '').toLowerCase()) || String(order.shiprocket_status || '').toUpperCase() === 'CANCELLED') {
        return res.status(400).json({ error: `Cannot fulfill order ${order.order_number}: Order is cancelled.` });
      }

      if (String(order.status).toLowerCase() === 'stock_shortage') {
        return res.status(400).json({ error: `Cannot fulfill order ${order.order_number}: Order is in stock shortage status. Resolve the shortage before shipping.` });
      }
      const allocations = computeMerchFulfillmentAllocations();
      const orderAlloc = allocations.orderAllocations.get(Number(order.id));
      if (orderAlloc && orderAlloc.isBlocked) {
        return res.status(400).json({ error: `Cannot fulfill order ${order.order_number}: Insufficient stock allocated for fulfillment. Awaiting inventory replenishment.` });
      }
      if (Number(order.stock_deducted || 0) === 0) {
        const orderItems = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(order.id);
        for (const it of orderItems) {
          if (it.variant_id) {
            decrementMerchPurchaseVariant(it.variant_id, Number(it.quantity || 1));
          }
        }
        db.prepare('UPDATE merch_orders SET stock_deducted = 1 WHERE id = ?').run(order.id);
        db.prepare(`
          UPDATE merch_order_stock_shortages
          SET is_resolved = 1, resolved_at = datetime('now'), resolved_by = 'shiprocket_fulfillment'
          WHERE order_id = ? AND is_resolved = 0
        `).run(order.id);
      }

      const items = getOrderItemsWithProductDetails(order.id);
      const customPickupLocation = req.body?.pickupLocation || null;
      const packageDimensions = req.body?.packageDimensions || null;

      const result = await shiprocket.createOrder({
        order,
        items,
        customPickupLocation,
        packageDimensions,
      });

      db.prepare(`
        UPDATE merch_orders
        SET shiprocket_order_id = ?,
            shiprocket_shipment_id = ?,
            shiprocket_status = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(String(result.orderId), String(result.shipmentId), String(result.status || 'NEW'), order.id);

      const updated = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(order.id);
      res.json({ success: true, result, order: buildMerchOrderRecord(updated, items) });
    } catch (err) {
      res.status(500).json({ error: err.message, details: err.details || null });
    }
  });

  // Assign courier partner and generate AWB
  app.post('/api/merch/admin/orders/:id/shiprocket/assign-awb', requireAdmin, async (req, res) => {
    try {
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(req.params.id);
      if (!order) return res.status(404).json({ error: 'Order not found' });

      if (['cancelled', 'returned'].includes(String(order.status || '').toLowerCase()) || String(order.shiprocket_status || '').toUpperCase() === 'CANCELLED') {
        return res.status(400).json({ error: `Cannot ship or assign courier for order ${order.order_number}: Order is cancelled.` });
      }

      if (String(order.status).toLowerCase() === 'stock_shortage') {
        return res.status(400).json({ error: `Cannot fulfill order ${order.order_number}: Order is in stock shortage status. Resolve the shortage before shipping.` });
      }
      const allocations = computeMerchFulfillmentAllocations();
      const orderAlloc = allocations.orderAllocations.get(Number(order.id));
      if (orderAlloc && orderAlloc.isBlocked) {
        return res.status(400).json({ error: `Cannot fulfill order ${order.order_number}: Insufficient stock allocated for fulfillment. Awaiting inventory replenishment.` });
      }
      if (Number(order.stock_deducted || 0) === 0) {
        const orderItems = db.prepare('SELECT * FROM merch_order_items WHERE order_id = ?').all(order.id);
        for (const it of orderItems) {
          if (it.variant_id) {
            decrementMerchPurchaseVariant(it.variant_id, Number(it.quantity || 1));
          }
        }
        db.prepare('UPDATE merch_orders SET stock_deducted = 1 WHERE id = ?').run(order.id);
        db.prepare(`
          UPDATE merch_order_stock_shortages
          SET is_resolved = 1, resolved_at = datetime('now'), resolved_by = 'shiprocket_fulfillment'
          WHERE order_id = ? AND is_resolved = 0
        `).run(order.id);
      }

      const items = getOrderItemsWithProductDetails(order.id);
      let shipmentId = order.shiprocket_shipment_id;

      // If order not yet created in Shiprocket, create it first
      if (!shipmentId) {
        const createRes = await shiprocket.createOrder({ order, items });
        shipmentId = String(createRes.shipmentId);
        db.prepare(`
          UPDATE merch_orders
          SET shiprocket_order_id = ?,
              shiprocket_shipment_id = ?,
              shiprocket_status = ?,
              updated_at = datetime('now')
          WHERE id = ?
        `).run(String(createRes.orderId), shipmentId, String(createRes.status || 'NEW'), order.id);
      }

      const courierId = req.body?.courierId ? Number(req.body.courierId) : null;
      const awbRes = await shiprocket.assignAwb({ shipmentId, courierId });

      // Generate label as well
      let labelUrl = null;
      try {
        const labelRes = await shiprocket.generateLabel({ shipmentId });
        labelUrl = labelRes.labelUrl;
      } catch (labelErr) {
        console.warn('Auto label generation error:', labelErr.message);
      }

      db.prepare(`
        UPDATE merch_orders
        SET shiprocket_awb_code = ?,
            shiprocket_courier_name = ?,
            tracking_number = ?,
            carrier_name = ?,
            status = 'shipped',
            shiprocket_status = 'AWB ASSIGNED',
            shiprocket_label_url = COALESCE(?, shiprocket_label_url),
            updated_at = datetime('now')
        WHERE id = ?
      `).run(
        String(awbRes.awbCode || ''),
        String(awbRes.courierName || 'Shiprocket'),
        String(awbRes.awbCode || ''),
        String(awbRes.courierName || 'Shiprocket'),
        labelUrl,
        order.id
      );

      const updated = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(order.id);
      res.json({ success: true, awbRes, labelUrl, order: buildMerchOrderRecord(updated, items) });
    } catch (err) {
      res.status(500).json({ error: err.message, details: err.details || null });
    }
  });

  // Generate / Download Shipping Label
  app.get('/api/merch/admin/orders/:id/shiprocket/label', requireAdmin, async (req, res) => {
    try {
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(req.params.id);
      if (!order) return res.status(404).json({ error: 'Order not found' });
      if (!order.shiprocket_shipment_id) {
        return res.status(400).json({ error: 'Order does not have a Shiprocket shipment ID yet.' });
      }

      const labelRes = await shiprocket.generateLabel({ shipmentId: order.shiprocket_shipment_id });
      if (labelRes.labelUrl) {
        db.prepare("UPDATE merch_orders SET shiprocket_label_url = ?, updated_at = datetime('now') WHERE id = ?").run(labelRes.labelUrl, order.id);
      }
      res.json({ success: true, labelUrl: labelRes.labelUrl });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Request Courier Pickup
  app.post('/api/merch/admin/orders/:id/shiprocket/pickup', requireAdmin, async (req, res) => {
    try {
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(req.params.id);
      if (!order) return res.status(404).json({ error: 'Order not found' });
      if (!order.shiprocket_shipment_id) {
        return res.status(400).json({ error: 'Order does not have a Shiprocket shipment ID yet.' });
      }

      const pickupRes = await shiprocket.requestPickup({ shipmentId: order.shiprocket_shipment_id });
      if (pickupRes.pickupTokenNumber) {
        db.prepare("UPDATE merch_orders SET shiprocket_pickup_token = ?, shiprocket_status = 'PICKUP SCHEDULED', updated_at = datetime('now') WHERE id = ?").run(String(pickupRes.pickupTokenNumber), order.id);
      }
      res.json({ success: true, pickupRes });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Live Tracking Scans (Admin)
  app.get('/api/merch/admin/orders/:id/shiprocket/track', requireAdmin, async (req, res) => {
    try {
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ?').get(req.params.id);
      if (!order) return res.status(404).json({ error: 'Order not found' });

      const awb = order.shiprocket_awb_code || order.tracking_number;
      if (!awb) return res.status(400).json({ error: 'Order does not have an AWB or tracking code yet.' });

      const trackRes = await shiprocket.trackAwb(awb);
      res.json({ success: true, track: trackRes });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Customer Live Order Tracking
  app.get('/api/merch/orders/:id/tracking', async (req, res) => {
    try {
      const queryId = req.params.id;
      const order = db.prepare('SELECT * FROM merch_orders WHERE id = ? OR order_number = ?').get(queryId, queryId);
      if (!order) return res.status(404).json({ error: 'Order not found' });

      const items = db.prepare(`
        SELECT oi.*, p.image_url AS imageUrl
        FROM merch_order_items oi
        LEFT JOIN merch_variants v ON v.id = oi.variant_id
        LEFT JOIN merch_products p ON p.id = v.product_id
        WHERE oi.order_id = ?
        ORDER BY oi.id ASC
      `).all(order.id);
      const awb = order.shiprocket_awb_code || order.tracking_number;
      let liveTracking = null;

      if (awb && shiprocket.isConfigured()) {
        try {
          liveTracking = await shiprocket.trackAwb(awb);
        } catch {
          liveTracking = null;
        }
      }

      res.json({
        success: true,
        order: buildMerchOrderRecord(order, items),
        liveTracking,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Shiprocket Webhook (receives status updates from Shiprocket)
  app.post('/api/merch/shiprocket/webhook', (req, res) => {
    try {
      const body = req.body || {};
      const awb = body.awb || body.awb_code || body.tracking_number;
      const currentStatus = String(body.current_status || body.status || '').toUpperCase();

      if (awb) {
        const order = db.prepare('SELECT id, status FROM merch_orders WHERE shiprocket_awb_code = ? OR tracking_number = ?').get(awb, awb);
        if (order) {
          let appStatus = order.status;
          if (['DELIVERED'].includes(currentStatus)) {
            appStatus = 'delivered';
          } else if (['IN TRANSIT', 'OUT FOR DELIVERY', 'PICKED UP', 'SHIPPED'].includes(currentStatus)) {
            appStatus = 'shipped';
          } else if (['CANCELLED', 'CANCELED'].includes(currentStatus)) {
            appStatus = 'cancelled';
          } else if (['RTO', 'RETURNED'].includes(currentStatus)) {
            appStatus = 'returned';
          }

          db.prepare(`
            UPDATE merch_orders
            SET shiprocket_status = ?,
                status = ?,
                delivered_at = CASE WHEN ? = 'delivered' THEN datetime('now') ELSE delivered_at END,
                updated_at = datetime('now')
            WHERE id = ?
          `).run(currentStatus, appStatus, appStatus, order.id);
        }
      }
      res.status(200).json({ success: true });
    } catch (err) {
      console.error('Shiprocket webhook error:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // ─── ADMIN: Dashboard stats ───
  app.get('/api/merch/admin/stats', requireAdmin, (req, res) => {
    const report = buildMerchReports();
    const summary = report.summary || {};
    res.json({
      totalOrders: summary.orderCount || 0,
      totalRevenue: summary.revenue || 0,
      pendingOrders: Number(report.statusBreakdown?.pending || 0),
      processingOrders: Number(report.statusBreakdown?.processing || 0),
      shippedOrders: Number(report.statusBreakdown?.shipped || 0),
      deliveredOrders: Number(report.statusBreakdown?.delivered || 0),
      todayOrders: Array.isArray(report.recentOrders)
        ? report.recentOrders.filter((order) => getMerchDateKey(order.createdAt) === getMerchDateKey(new Date())).length
        : 0,
      summary,
      statusBreakdown: report.statusBreakdown || {},
      monthlyRevenueSeries: report.monthlyRevenueSeries || [],
      recentOrders: report.recentOrders || [],
      recentPayments: report.recentPayments || [],
      recentCouponUsage: report.recentCouponUsage || [],
      recentCustomers: report.recentCustomers || [],
      notifications: report.notifications || [],
      topProducts: report.topProducts || [],
      topCategories: report.topCategories || [],
      revenueSeries: report.revenueSeries || [],
    });
  });

  // ─── ADMIN: Promotional HYPE configuration ───
  app.get('/api/merch/admin/settings', requireAdmin, (req, res) => {
    const row = db.prepare('SELECT settings_json AS settingsJson FROM merch_store_settings WHERE id = 1').get();
    let settings = {};
    try {
      settings = row?.settingsJson ? JSON.parse(row.settingsJson) : {};
    } catch {
      settings = {};
    }
    res.json({ settings: settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {} });
  });

  app.put('/api/merch/admin/settings', requireAdmin, (req, res) => {
    const submitted = req.body?.settings;
    if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted)) {
      return res.status(400).json({ message: 'settings must be an object.' });
    }
    const settings = Object.fromEntries(
      Object.entries(submitted).map(([key, value]) => [key, String(value ?? '').trim()])
    );
    db.prepare(`
      INSERT INTO merch_store_settings (id, settings_json, updated_at)
      VALUES (1, ?, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at
    `).run(JSON.stringify(settings));
    res.json({ settings });
  });

  app.get('/api/merch/admin/hype', requireAdmin, (req, res) => {
    res.json({ labels: MERCH_HYPE_LABELS, hypes: getMerchHypeRows({ includeInactive: true }) });
  });

  app.put('/api/merch/admin/hype', requireAdmin, (req, res) => {
    const submitted = Array.isArray(req.body?.hypes) ? req.body.hypes : [];
    const seenProductIds = new Set();
    const hypes = [];

    for (const item of submitted) {
      const productId = Number(item?.productId);
      const label = String(item?.label || '').trim();
      const customLabel = String(item?.customLabel || '').trim();
      if (!Number.isInteger(productId) || productId <= 0 || seenProductIds.has(productId)) {
        return res.status(400).json({ message: 'Each hyped product must be selected once.' });
      }
      if (!MERCH_HYPE_LABELS.includes(label)) {
        return res.status(400).json({ message: 'Choose a valid hype label for every product.' });
      }
      if (label === 'Custom Label' && (!customLabel || customLabel.length > 60)) {
        return res.status(400).json({ message: 'Custom labels must be between 1 and 60 characters.' });
      }
      const product = db.prepare('SELECT id FROM merch_products WHERE id = ? AND is_active = 1 AND deleted_at IS NULL').get(productId);
      if (!product) return res.status(400).json({ message: 'One or more selected products are unavailable.' });
      seenProductIds.add(productId);
      hypes.push({ productId, label, customLabel: label === 'Custom Label' ? customLabel : null });
    }

    const saveHypes = db.transaction(() => {
      db.prepare('DELETE FROM merch_product_hypes').run();
      const insert = db.prepare(`
        INSERT INTO merch_product_hypes (product_id, label, custom_label, updated_at)
        VALUES (?, ?, ?, datetime('now'))
      `);
      hypes.forEach((item) => insert.run(item.productId, item.label, item.customLabel));
    });
    saveHypes();
    res.json({ labels: MERCH_HYPE_LABELS, hypes: getMerchHypeRows({ includeInactive: true }) });
  });

  // ─── ADMIN: Get all products (including inactive) ───
  app.get('/api/merch/admin/products', requireAdmin, (req, res) => {
    // Legacy deletes were soft-deleted by disabling every variant. Keep those
    // tombstones out of the admin catalog while retaining normal archived
    // products, which still have active variants.
    const products = loadMerchProductCatalog({ includeInactive: true })
      .filter((product) => Array.isArray(product.variants) && product.variants.some((variant) => Number(variant.isActive ?? 1) === 1));
    res.json(products);
  });

  // ─── ADMIN: Deleted products / recycle bin ───
  app.get('/api/merch/admin/products/trash', requireAdmin, (req, res) => {
    const products = loadMerchProductCatalog({ includeInactive: true, includeDeleted: true })
      .filter((product) => product.isDeleted || product.variants?.some((variant) => variant.deletedAt))
      .map((product) => ({
        ...product,
        variantCount: Array.isArray(product.variants) ? product.variants.length : 0,
        deletedVariantCount: Array.isArray(product.variants) ? product.variants.filter((variant) => variant.deletedAt).length : 0,
      }));
    res.json(products);
  });

  function parseExplicitProductIds(body) {
    if (!Array.isArray(body?.productIds)) return null;
    return [...new Set(body.productIds
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value > 0))];
  }

  app.post('/api/merch/admin/products/trash', requireAdmin, (req, res) => {
    const productIds = parseExplicitProductIds(req.body);
    if (!productIds?.length) {
      return res.status(400).json({ message: 'Select at least one product to move to Bin.' });
    }
    const placeholders = productIds.map(() => '?').join(', ');
    const products = db.prepare(`SELECT id FROM merch_products WHERE id IN (${placeholders}) AND deleted_at IS NULL`).all(...productIds);
    if (products.length !== productIds.length) {
      return res.status(400).json({ message: 'Every selected product must be active and not already in Bin.' });
    }
    const deletedBy = String(req.user?.email || req.user?.id || 'admin');
    const reason = String(req.body?.reason || '').trim() || null;
    db.transaction(() => {
      db.prepare(`
        UPDATE merch_products
        SET deleted_previous_is_active = is_active,
            is_active = 0,
            deleted_at = datetime('now'),
            deleted_by = ?,
            deletion_reason = ?,
            updated_at = datetime('now')
        WHERE id IN (${placeholders}) AND deleted_at IS NULL
      `).run(deletedBy, reason, ...productIds);
      db.prepare(`
        UPDATE merch_variants
        SET deleted_previous_is_active = is_active,
            is_active = 0,
            deleted_at = datetime('now'),
            deleted_by = ?,
            deletion_reason = ?
        WHERE product_id IN (${placeholders}) AND deleted_at IS NULL
      `).run(deletedBy, reason, ...productIds);
    })();
    res.json({ trashedIds: productIds, trashedCount: productIds.length });
  });

  app.post('/api/merch/admin/variants/trash', requireAdmin, (req, res) => {
    const variantIds = parseExplicitProductIds(req.body);
    if (!variantIds?.length) {
      return res.status(400).json({ message: 'Select at least one variant to move to Bin.' });
    }
    const placeholders = variantIds.map(() => '?').join(', ');
    const variants = db.prepare(`
      SELECT v.id, v.product_id
      FROM merch_variants v
      JOIN merch_products p ON p.id = v.product_id
      WHERE v.id IN (${placeholders}) AND v.deleted_at IS NULL AND p.deleted_at IS NULL
    `).all(...variantIds);
    if (variants.length !== variantIds.length) {
      return res.status(400).json({ message: 'Every selected variant must be active and not already in Bin.' });
    }
    const deletedBy = String(req.user?.email || req.user?.id || 'admin');
    const reason = String(req.body?.reason || '').trim() || null;
    db.transaction(() => {
      db.prepare(`
        UPDATE merch_variants
        SET deleted_previous_is_active = is_active,
            is_active = 0,
            deleted_at = datetime('now'),
            deleted_by = ?,
            deletion_reason = ?
        WHERE id IN (${placeholders}) AND deleted_at IS NULL
      `).run(deletedBy, reason, ...variantIds);

      const parentProductIds = [...new Set(variants.map((v) => Number(v.product_id)).filter(Boolean))];
      for (const pid of parentProductIds) {
        const activeRemaining = db.prepare('SELECT count(*) as count FROM merch_variants WHERE product_id = ? AND deleted_at IS NULL').get(pid);
        if (Number(activeRemaining?.count || 0) === 0) {
          db.prepare(`
            UPDATE merch_products
            SET deleted_previous_is_active = is_active,
                is_active = 0,
                deleted_at = datetime('now'),
                deleted_by = ?,
                deletion_reason = 'All variants moved to Trash',
                updated_at = datetime('now')
            WHERE id = ? AND deleted_at IS NULL
          `).run(deletedBy, pid);
        }
      }
    })();
    res.json({ trashedIds: variantIds, trashedCount: variantIds.length });
  });

  app.post('/api/merch/admin/products/restore', requireAdmin, (req, res) => {
    const productIds = parseExplicitProductIds(req.body);
    if (!productIds?.length) {
      return res.status(400).json({ message: 'Select at least one deleted product to restore.' });
    }
    const placeholders = productIds.map(() => '?').join(', ');
    const deletedRows = db.prepare(`SELECT id FROM merch_products WHERE id IN (${placeholders}) AND deleted_at IS NOT NULL`).all(...productIds);
    if (deletedRows.length !== productIds.length) {
      return res.status(400).json({ message: 'Every selected product must be in Bin.' });
    }
    db.transaction(() => {
      db.prepare(`
        UPDATE merch_products
        SET is_active = COALESCE(deleted_previous_is_active, 1),
            deleted_at = NULL,
            deleted_by = NULL,
            deletion_reason = NULL,
            updated_at = datetime('now')
        WHERE id IN (${placeholders}) AND deleted_at IS NOT NULL
      `).run(...productIds);
      db.prepare(`
        UPDATE merch_variants
        SET is_active = COALESCE(deleted_previous_is_active, 1),
            deleted_at = NULL,
            deleted_by = NULL,
            deletion_reason = NULL
        WHERE product_id IN (${placeholders}) AND deleted_at IS NOT NULL
      `).run(...productIds);
    })();
    res.json({ restoredIds: productIds });
  });

  app.post('/api/merch/admin/variants/restore', requireAdmin, (req, res) => {
    const variantIds = parseExplicitProductIds(req.body);
    if (!variantIds?.length) {
      return res.status(400).json({ message: 'Select at least one deleted variant to restore.' });
    }
    const placeholders = variantIds.map(() => '?').join(', ');
    const deletedRows = db.prepare(`
      SELECT v.id, v.product_id
      FROM merch_variants v
      JOIN merch_products p ON p.id = v.product_id
      WHERE v.id IN (${placeholders}) AND v.deleted_at IS NOT NULL
    `).all(...variantIds);
    if (deletedRows.length !== variantIds.length) {
      return res.status(400).json({ message: 'Every selected variant must be in Bin under an active product.' });
    }
    db.transaction(() => {
      db.prepare(`
        UPDATE merch_variants
        SET is_active = COALESCE(deleted_previous_is_active, 1),
            deleted_at = NULL,
            deleted_by = NULL,
            deletion_reason = NULL
        WHERE id IN (${placeholders}) AND deleted_at IS NOT NULL
      `).run(...variantIds);

      const parentProductIds = [...new Set(deletedRows.map((r) => Number(r.product_id)).filter(Boolean))];
      for (const pid of parentProductIds) {
        db.prepare(`
          UPDATE merch_products
          SET is_active = 1,
              deleted_at = NULL,
              deleted_by = NULL,
              deletion_reason = NULL,
              updated_at = datetime('now')
          WHERE id = ? AND deleted_at IS NOT NULL
        `).run(pid);
      }
    })();
    res.json({ restoredIds: variantIds });
  });

  app.post('/api/merch/admin/products/permanent-delete', requireAdmin, (req, res) => {
    const productIds = parseExplicitProductIds(req.body);
    if (!productIds?.length) {
      return res.status(400).json({ message: 'Select at least one Bin product to permanently delete.' });
    }
    if (String(req.body?.confirmation || '').trim() !== 'PERMANENTLY DELETE') {
      return res.status(400).json({ message: 'Type PERMANENTLY DELETE to confirm this irreversible action.' });
    }
    const placeholders = productIds.map(() => '?').join(', ');
    const deletedRows = db.prepare(`SELECT id FROM merch_products WHERE id IN (${placeholders}) AND deleted_at IS NOT NULL`).all(...productIds);
    if (deletedRows.length !== productIds.length) {
      return res.status(400).json({ message: 'Every selected product must already be in Bin.' });
    }
    const permanentDelete = db.transaction(() => {
      const variantRows = db.prepare(`SELECT id FROM merch_variants WHERE product_id IN (${placeholders})`).all(...productIds);
      const variantIds = variantRows.map((row) => Number(row.id));
      if (variantIds.length) {
        const variantPlaceholders = variantIds.map(() => '?').join(', ');
        db.prepare(`DELETE FROM merch_customer_cart_items WHERE variant_id IN (${variantPlaceholders})`).run(...variantIds);
        db.prepare(`DELETE FROM merch_customer_wishlist_items WHERE variant_id IN (${variantPlaceholders})`).run(...variantIds);
        db.prepare(`DELETE FROM merch_inventory_alerts WHERE variant_id IN (${variantPlaceholders})`).run(...variantIds);
        db.prepare(`UPDATE merch_offers SET variant_id = NULL WHERE variant_id IN (${variantPlaceholders})`).run(...variantIds);
        db.prepare(`DELETE FROM merch_combo_items WHERE component_variant_id IN (${variantPlaceholders})`).run(...variantIds);
      }
      db.prepare(`DELETE FROM merch_customer_wishlist_items WHERE product_id IN (${placeholders})`).run(...productIds);
      db.prepare(`DELETE FROM merch_combo_items WHERE combo_product_id IN (${placeholders}) OR component_product_id IN (${placeholders})`).run(...productIds, ...productIds);
      db.prepare(`DELETE FROM merch_product_hypes WHERE product_id IN (${placeholders})`).run(...productIds);
      db.prepare(`DELETE FROM merch_inventory_alerts WHERE product_id IN (${placeholders})`).run(...productIds);
      db.prepare(`UPDATE merch_offers SET product_id = NULL WHERE product_id IN (${placeholders})`).run(...productIds);
      db.prepare(`DELETE FROM merch_variants WHERE product_id IN (${placeholders})`).run(...productIds);
      db.prepare(`DELETE FROM merch_products WHERE id IN (${placeholders})`).run(...productIds);
    });
    permanentDelete();
    res.json({ permanentlyDeletedIds: productIds });
  });

  app.post('/api/merch/admin/variants/permanent-delete', requireAdmin, (req, res) => {
    const variantIds = parseExplicitProductIds(req.body);
    if (!variantIds?.length) {
      return res.status(400).json({ message: 'Select at least one Bin variant to permanently delete.' });
    }
    if (String(req.body?.confirmation || '').trim() !== 'PERMANENTLY DELETE') {
      return res.status(400).json({ message: 'Type PERMANENTLY DELETE to confirm this irreversible action.' });
    }
    const placeholders = variantIds.map(() => '?').join(', ');
    const deletedRows = db.prepare(`SELECT id, product_id FROM merch_variants WHERE id IN (${placeholders}) AND deleted_at IS NOT NULL`).all(...variantIds);
    if (deletedRows.length !== variantIds.length) {
      return res.status(400).json({ message: 'Every selected variant must already be in Bin.' });
    }
    const permanentDelete = db.transaction(() => {
      db.prepare(`DELETE FROM merch_customer_cart_items WHERE variant_id IN (${placeholders})`).run(...variantIds);
      db.prepare(`DELETE FROM merch_customer_wishlist_items WHERE variant_id IN (${placeholders})`).run(...variantIds);
      db.prepare(`DELETE FROM merch_inventory_alerts WHERE variant_id IN (${placeholders})`).run(...variantIds);
      db.prepare(`UPDATE merch_offers SET variant_id = NULL WHERE variant_id IN (${placeholders})`).run(...variantIds);
      db.prepare(`DELETE FROM merch_combo_items WHERE component_variant_id IN (${placeholders})`).run(...variantIds);
      db.prepare(`DELETE FROM merch_variants WHERE id IN (${placeholders}) AND deleted_at IS NOT NULL`).run(...variantIds);

      // Clean up orphaned parent products that have zero remaining variants
      const parentProductIds = [...new Set(deletedRows.map((r) => Number(r.product_id)).filter(Boolean))];
      for (const pid of parentProductIds) {
        const remaining = db.prepare('SELECT count(*) as count FROM merch_variants WHERE product_id = ?').get(pid);
        if (Number(remaining?.count || 0) === 0) {
          db.prepare('DELETE FROM merch_customer_wishlist_items WHERE product_id = ?').run(pid);
          db.prepare('DELETE FROM merch_combo_items WHERE combo_product_id = ? OR component_product_id = ?').run(pid, pid);
          db.prepare('DELETE FROM merch_product_hypes WHERE product_id = ?').run(pid);
          db.prepare('DELETE FROM merch_inventory_alerts WHERE product_id = ?').run(pid);
          db.prepare('UPDATE merch_offers SET product_id = NULL WHERE product_id = ?').run(pid);
          db.prepare('DELETE FROM merch_products WHERE id = ?').run(pid);
        }
      }
    });
    permanentDelete();
    res.json({ permanentlyDeletedIds: variantIds });
  });

  // ADMIN: Store merch imagery in the server uploads directory and return the
  // same public path saved on the product record and rendered by the storefront.
  app.post('/api/merch/admin/upload-image', requireAdmin, (req, res) => {
    if (!merchImageUpload) return res.status(500).json({ message: 'Image uploads are not configured.' });
    merchImageUpload.single('image')(req, res, (error) => {
      if (error) return res.status(400).json({ message: error.message || 'Image upload failed.' });
      if (!req.file) return res.status(400).json({ message: 'Choose an image to upload.' });
      return res.status(201).json({ imageUrl: `/uploads/${req.file.filename}` });
    });
  });

  // ADMIN: Create a purchasable combo card from existing product variants.
  app.post('/api/merch/admin/combos', requireAdmin, (req, res) => {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const slug = String(body.slug || name).trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const priceRupees = Number(body.price || 0);
    const componentVariantIds = [...new Set((Array.isArray(body.componentVariantIds) ? body.componentVariantIds : [])
      .map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))];
    if (!name || !slug || !Number.isFinite(priceRupees) || priceRupees <= 0 || componentVariantIds.length < 2) {
      return res.status(400).json({ message: 'Combo name, price, and at least two product variants are required.' });
    }
    if (db.prepare('SELECT id FROM merch_products WHERE slug = ?').get(slug)) {
      return res.status(409).json({ message: 'A product or combo with this name already exists.' });
    }
    const placeholders = componentVariantIds.map(() => '?').join(', ');
    const components = db.prepare(`
      SELECT v.id AS variantId, v.product_id AS productId, v.sku, v.color, v.size, v.is_active AS isActive,
             p.name, COALESCE(v.image_url, p.image_url) AS imageUrl, p.is_combo AS isCombo, p.is_active AS productActive
      FROM merch_variants v JOIN merch_products p ON p.id = v.product_id
      WHERE v.id IN (${placeholders})
    `).all(...componentVariantIds);
    if (components.length !== componentVariantIds.length || components.some((item) => !item.isActive || !item.productActive || item.isCombo)) {
      return res.status(400).json({ message: 'All selected combo components must be active normal products.' });
    }
    const componentStocks = new Map(
      (Array.isArray(body.componentStocks) ? body.componentStocks : [])
        .map((item) => {
          const rawStock = item?.stock;
          const stock = rawStock === undefined || rawStock === null || String(rawStock).trim() === ''
            ? 10
            : Math.max(0, Math.floor(Number(rawStock)));
          return [Number(item?.variantId), Number.isFinite(stock) ? stock : 10];
        })
        .filter(([variantId]) => Number.isInteger(variantId) && variantId > 0)
    );
    const comboStock = Math.min(...components.map((item) => componentStocks.has(item.variantId) ? componentStocks.get(item.variantId) : 10));
    const comboSku = `COMBO-${slug.toUpperCase().slice(0, 38)}-${Date.now().toString().slice(-6)}`;
      const image = normalizeMerchImageInput(body.image) || normalizeMerchImageInput(components[0]?.imageUrl);
    const description = String(body.description || '').trim();
    try {
      const createCombo = db.transaction(() => {
        const productResult = db.prepare(`
          INSERT INTO merch_products (name, slug, description, specifications_json, category, base_price, image_url, is_active, gst_rate, weight_grams, combo_purchase, is_combo)
          VALUES (?, ?, ?, ?, 'combos', ?, ?, ?, 18, 0, 0, 1)
        `).run(name, slug, description, JSON.stringify({ 'Combo items': components.map((item) => item.name).join(', ') }), Math.round(priceRupees * 100), image, String(body.status || 'published').toLowerCase() === 'published' ? 1 : 0);
        const productId = Number(productResult.lastInsertRowid);
        const variantResult = db.prepare(`INSERT INTO merch_variants (product_id, sku, size, color, price, stock) VALUES (?, ?, NULL, NULL, ?, ?)`)
          .run(productId, comboSku, Math.round(priceRupees * 100), comboStock);
        const insertItem = db.prepare('INSERT INTO merch_combo_items (combo_product_id, component_product_id, component_variant_id, quantity) VALUES (?, ?, ?, 1)');
        components.forEach((item) => {
          insertItem.run(productId, item.productId, item.variantId);
        });
        return { productId, variantId: Number(variantResult.lastInsertRowid) };
      });
      const result = createCombo();
      const combo = loadMerchProductCatalog({ includeInactive: true }).find((item) => Number(item.id) === result.productId);
      return res.status(201).json(combo || { id: result.productId, variantId: result.variantId });
    } catch (error) {
      console.error('Failed to create merch combo:', error);
      return res.status(500).json({ message: error.message || 'Unable to create combo.' });
    }
  });

  // ADMIN: Remove selected product variants from every combo that contains them.
  app.post('/api/merch/admin/combos/remove-components', requireAdmin, (req, res) => {
    const variantIds = [...new Set((Array.isArray(req.body?.variantIds) ? req.body.variantIds : [])
      .map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))];
    if (!variantIds.length) return res.status(400).json({ message: 'At least one product variant is required.' });
    const placeholders = variantIds.map(() => '?').join(', ');
    try {
      const result = db.transaction(() => {
        const affected = db.prepare(`SELECT DISTINCT combo_product_id AS comboId FROM merch_combo_items WHERE component_variant_id IN (${placeholders})`).all(...variantIds);
        const removed = db.prepare(`DELETE FROM merch_combo_items WHERE component_variant_id IN (${placeholders})`).run(...variantIds);
        const deactivate = db.prepare(`UPDATE merch_products SET is_active = 0, updated_at = datetime('now') WHERE id = ? AND is_combo = 1`);
        const countItems = db.prepare('SELECT COUNT(*) AS count FROM merch_combo_items WHERE combo_product_id = ?');
        affected.forEach(({ comboId }) => {
          if (Number(countItems.get(comboId).count || 0) < 2) deactivate.run(comboId);
        });
        return { removed: Number(removed.changes || 0), combosUpdated: affected.length };
      })();
      return res.json(result);
    } catch (error) {
      return res.status(400).json({ message: error.message || 'Unable to remove products from combos.' });
    }
  });

  app.get('/api/merch/admin/combos/:id', requireAdmin, (req, res) => {
    const comboId = Number(req.params.id);
    const catalog = loadMerchProductCatalog({ includeInactive: true });
    const combo = catalog.find((item) => Number(item.id) === comboId && item.isCombo);
    if (!combo) return res.status(404).json({ message: 'Combo not found.' });
    return res.json({ combo });
  });

  app.patch('/api/merch/admin/combos/:id', requireAdmin, (req, res) => {
    const comboId = Number(req.params.id);
    const combo = db.prepare('SELECT id FROM merch_products WHERE id = ? AND is_combo = 1').get(comboId);
    if (!combo) return res.status(404).json({ message: 'Combo not found.' });
    const body = req.body || {};
    const productUpdates = [];
    const productParams = [];
    const addProductField = (column, value) => { productUpdates.push(`${column} = ?`); productParams.push(value); };
    if (body.name !== undefined) addProductField('name', String(body.name || '').trim());
    if (body.description !== undefined) addProductField('description', String(body.description || '').trim());
    if (body.image !== undefined) addProductField('image_url', normalizeMerchImageInput(body.image));
    if (body.status !== undefined) addProductField('is_active', String(body.status).toLowerCase() === 'published' ? 1 : 0);
    const price = body.price !== undefined ? Math.max(0, Math.round(Number(body.price || 0) * 100)) : null;
    if (price !== null) addProductField('base_price', price);
    if (productUpdates.length) {
      productUpdates.push("updated_at = datetime('now')");
      productParams.push(comboId);
    }
    const componentIds = body.componentVariantIds === undefined ? null : [...new Set((Array.isArray(body.componentVariantIds) ? body.componentVariantIds : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    const componentStocks = Array.isArray(body.componentStocks)
      ? new Map(body.componentStocks.map((item) => [Number(item?.variantId), Math.max(0, Math.floor(Number(item?.stock || 0)))]))
      : null;
    try {
      db.transaction(() => {
        if (productUpdates.length) db.prepare(`UPDATE merch_products SET ${productUpdates.join(', ')} WHERE id = ?`).run(...productParams);
        if (price !== null) db.prepare('UPDATE merch_variants SET price = ? WHERE product_id = ?').run(price, comboId);
        if (body.stock !== undefined) {
          db.prepare('UPDATE merch_variants SET stock = ? WHERE product_id = ?').run(Math.max(0, Math.floor(Number(body.stock))), comboId);
        }
        if (componentIds) {
          if (componentIds.length < 2) throw new Error('A combo needs at least two product variants.');
          const ph = componentIds.map(() => '?').join(', ');
          const valid = db.prepare(`SELECT v.id AS variantId, v.product_id AS productId, v.is_active AS isActive, p.is_active AS productActive, p.is_combo AS isCombo FROM merch_variants v JOIN merch_products p ON p.id = v.product_id WHERE v.id IN (${ph})`).all(...componentIds);
          if (valid.length !== componentIds.length || valid.some((item) => !item.isActive || !item.productActive || item.isCombo)) throw new Error('All combo components must be active normal products.');
          db.prepare('DELETE FROM merch_combo_items WHERE combo_product_id = ?').run(comboId);
          const insertItem = db.prepare('INSERT INTO merch_combo_items (combo_product_id, component_product_id, component_variant_id, quantity) VALUES (?, ?, ?, 1)');
          valid.forEach((item) => insertItem.run(comboId, item.productId, item.variantId));
        }
        if (componentStocks && body.stock === undefined) {
          const stockVariantIds = componentIds || db.prepare('SELECT component_variant_id AS variantId FROM merch_combo_items WHERE combo_product_id = ?').all(comboId).map((item) => Number(item.variantId));
          const stocks = stockVariantIds.filter((variantId) => componentStocks.has(variantId)).map((variantId) => componentStocks.get(variantId));
          if (stocks.length) {
            db.prepare('UPDATE merch_variants SET stock = ? WHERE product_id = ?').run(Math.min(...stocks), comboId);
          }
        }
      })();
      return res.json(loadMerchProductCatalog({ includeInactive: true }).find((item) => Number(item.id) === comboId) || { id: comboId });
    } catch (error) {
      return res.status(400).json({ message: error.message || 'Unable to update combo.' });
    }
  });

  // ADMIN: Create a product and its first purchasable variant.
  app.post('/api/merch/admin/products', requireAdmin, (req, res) => {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const sku = String(body.sku || '').trim();
    const category = String(body.category || '').trim().toLowerCase();
    const description = String(body.description || '').trim();
    const slug = String(body.slug || name).trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const priceRupees = Number(body.price || 0);
    const stock = Math.max(0, Math.floor(Number(body.stock || 0)));
    const specifications = body.specifications && typeof body.specifications === 'object' && !Array.isArray(body.specifications)
      ? body.specifications
      : {};
    const status = String(body.status || 'draft').toLowerCase();
    const comboPurchase = body.comboPurchase ? 1 : 0;
    const requestedImages = [...new Set((Array.isArray(body.images) ? body.images : (Array.isArray(body.imageUrls) ? body.imageUrls : [body.image]))
      .map(normalizeMerchImageInput).filter(Boolean))];
    const rawImage = String(body.image || '').trim() || (
      category === 'bottles' ? '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg' :
      category === 'sprays' ? '/cdn/shop/files/hero/h2-mist-transparent-source.png' :
      category === 'hoodies' ? '/cdn/shop/files/hero/h2-hoodie-transparent-source.png' :
      ''
    );
    const imageUrl = rawImage && !/^(https?:|data:|blob:|\/)/i.test(rawImage)
      ? `/${rawImage.startsWith('cdn/') || rawImage.startsWith('booking/') || rawImage.startsWith('uploads/') ? rawImage : `cdn/shop/files/${rawImage}`}`
      : rawImage;

    if (!name || !sku || !slug || !category || !Number.isFinite(priceRupees) || priceRupees <= 0) {
      return res.status(400).json({ message: 'Product name, SKU, category, and a valid price are required.' });
    }
    if (db.prepare('SELECT id FROM merch_products WHERE slug = ?').get(slug)) {
      return res.status(409).json({ message: 'A product with this name or slug already exists.' });
    }
    if (db.prepare('SELECT id FROM merch_variants WHERE sku = ?').get(sku)) {
      return res.status(409).json({ message: 'A product with this SKU already exists.' });
    }

    const insertProduct = db.prepare(`
      INSERT INTO merch_products (name, slug, description, specifications_json, category, base_price, image_url, images_json, is_active, gst_rate, weight_grams, combo_purchase)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertVariant = db.prepare(`
      INSERT INTO merch_variants (product_id, sku, size, color, price, stock)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const transaction = db.transaction(() => {
      const productResult = insertProduct.run(
        name,
        slug,
        description,
        JSON.stringify(specifications),
        category,
        Math.round(priceRupees * 100),
        imageUrl,
        JSON.stringify(requestedImages.length ? requestedImages : [imageUrl].filter(Boolean)),
        status === 'published' ? 1 : 0,
        Number(body.gstRate || 18),
        Math.max(0, Math.floor(Number(body.weightGrams || 0))),
        comboPurchase,
      );
      insertVariant.run(
        productResult.lastInsertRowid,
        sku,
        String(body.size || '').trim() || null,
        String(body.color || '').trim() || null,
        Math.round(priceRupees * 100),
        stock,
      );
      return Number(productResult.lastInsertRowid);
    });

    try {
      const productId = transaction();
      const product = loadMerchProductCatalog({ includeInactive: true }).find((item) => Number(item.id) === productId);
      return res.status(201).json(product || { id: productId, message: 'Product created.' });
    } catch (error) {
      console.error('Failed to create merch product:', error);
      return res.status(500).json({ message: error.message || 'Unable to create product.' });
    }
  });

  // ADMIN: Update a product and/or one of its variants.
  app.patch('/api/merch/admin/products/:id', requireAdmin, (req, res) => {
    const productId = Number(req.params.id);
    const body = req.body || {};
    const product = db.prepare('SELECT * FROM merch_products WHERE id = ? AND deleted_at IS NULL').get(productId);
    if (!product) return res.status(404).json({ message: 'Product not found.' });

    const variantId = Number(body.variantId || 0);
    let variant = null;
    if (variantId > 0) {
      variant = db.prepare('SELECT id FROM merch_variants WHERE id = ? AND product_id = ?').get(variantId, productId);
      if (!variant) return res.status(404).json({ message: 'Product variant not found.' });
    }

    const productUpdates = [];
    const productParams = [];
    const addProductField = (column, value) => {
      productUpdates.push(`${column} = ?`);
      productParams.push(value);
    };
    if (body.name !== undefined) addProductField('name', String(body.name || '').trim());
    if (body.category !== undefined) addProductField('category', String(body.category || '').trim().toLowerCase());
    if (body.description !== undefined) addProductField('description', String(body.description || '').trim());
    if (body.image !== undefined) addProductField('image_url', String(body.image || '').trim());
    if (body.images !== undefined || body.imageUrls !== undefined) {
      const imageValues = Array.isArray(body.images) ? body.images : body.imageUrls;
      const normalizedImages = [...new Set((Array.isArray(imageValues) ? imageValues : []).map(normalizeMerchImageInput).filter(Boolean))];
      addProductField('images_json', JSON.stringify(normalizedImages));
      if (normalizedImages.length && body.image === undefined) addProductField('image_url', normalizedImages[0]);
    }
    if (body.specifications !== undefined) addProductField('specifications_json', JSON.stringify(body.specifications || {}));
    if (body.status !== undefined) addProductField('is_active', String(body.status).toLowerCase() === 'published' ? 1 : 0);
    if (body.comboPurchase !== undefined) addProductField('combo_purchase', body.comboPurchase ? 1 : 0);
    if (body.price !== undefined) addProductField('base_price', Math.max(0, Math.round(Number(body.price || 0) * 100)));

    const variantUpdates = [];
    const variantParams = [];
    if (variant) {
      const addVariantField = (column, value) => { variantUpdates.push(`${column} = ?`); variantParams.push(value); };
      if (body.sku !== undefined) addVariantField('sku', String(body.sku || '').trim());
      if (body.size !== undefined) addVariantField('size', String(body.size || '').trim() || null);
      if (body.color !== undefined) addVariantField('color', String(body.color || '').trim() || null);
      if (body.price !== undefined) addVariantField('price', Math.max(0, Math.round(Number(body.price || 0) * 100)));
      if (body.stock !== undefined) addVariantField('stock', Math.max(0, Math.floor(Number(body.stock || 0))));
      if (body.imageUrl !== undefined) addVariantField('image_url', normalizeMerchImageInput(body.imageUrl));
      if (body.images !== undefined || body.imageUrls !== undefined) {
        const imageValues = Array.isArray(body.images) ? body.images : body.imageUrls;
        const normalizedImages = [...new Set((Array.isArray(imageValues) ? imageValues : []).map(normalizeMerchImageInput).filter(Boolean))];
        addVariantField('images_json', JSON.stringify(normalizedImages));
        if (normalizedImages.length && body.imageUrl === undefined) addVariantField('image_url', normalizedImages[0]);
      }
      if (variantUpdates.length) {
        variantParams.push(variantId, productId);
      }
    }

    db.transaction(() => {
      if (productUpdates.length) {
        productUpdates.push("updated_at = datetime('now')");
        productParams.push(productId);
        db.prepare(`UPDATE merch_products SET ${productUpdates.join(', ')} WHERE id = ?`).run(...productParams);
      }
      if (variantUpdates.length) {
        db.prepare(`UPDATE merch_variants SET ${variantUpdates.join(', ')} WHERE id = ? AND product_id = ?`).run(...variantParams);
      }
    })();
    try { syncInventoryAlerts(); } catch (err) { console.error('[Merch] Alert sync error:', err?.message); }
    const updated = loadMerchProductCatalog({ includeInactive: true }).find((item) => Number(item.id) === productId);
    return res.json(updated || { id: productId });
  });

  // ADMIN: Remove a product from the storefront without breaking historical orders.
  // Keep the catalog row as a reversible tombstone. Hard deletion loses the
  // original product IDs, images, prices, and inventory needed for recovery.
  app.delete('/api/merch/admin/products/:id', requireAdmin, (req, res) => {
    const productId = Number(req.params.id);
    if (!Number.isInteger(productId) || productId <= 0) {
      return res.status(400).json({ message: 'A valid product id is required.' });
    }
    const product = db.prepare(`
      SELECT p.id, p.name, p.is_active
      FROM merch_products p
      WHERE p.id = ?
        AND p.deleted_at IS NULL
      LIMIT 1
    `).get(productId);
    if (!product) return res.status(404).json({ message: 'Product not found.' });
    db.transaction(() => {
      const deletedBy = String(req.user?.email || req.user?.id || 'admin');
      const reason = String(req.body?.reason || '').trim() || null;
      db.prepare(`
        UPDATE merch_products
        SET deleted_previous_is_active = is_active,
            is_active = 0,
            deleted_at = datetime('now'),
            deleted_by = ?,
            deletion_reason = ?,
            updated_at = datetime('now')
        WHERE id = ? AND deleted_at IS NULL
      `).run(deletedBy, reason, Number(product.id));
      db.prepare(`
        UPDATE merch_variants
        SET deleted_previous_is_active = is_active,
            is_active = 0,
            deleted_at = datetime('now'),
            deleted_by = ?,
            deletion_reason = ?
        WHERE product_id = ? AND deleted_at IS NULL
      `).run(deletedBy, reason, Number(product.id));
    })();
    res.json({ message: 'Product moved to Bin.', id: Number(product.id), name: product.name, deleted: true });
  });

  // ─── ADMIN: Get inventory ───
  app.get('/api/merch/admin/inventory', requireAdmin, (req, res) => {
    const variants = db.prepare(`
      SELECT v.id, v.product_id AS productId, v.sku, v.size, v.color, v.price, v.stock, v.is_active AS isActive,
             v.created_at AS createdAt, p.name AS productName, p.category
      FROM merch_variants v
      JOIN merch_products p ON p.id = v.product_id AND p.deleted_at IS NULL
      ORDER BY v.stock ASC, v.id ASC
    `).all();
    res.json(variants);
  });

  app.get('/api/merch/admin/reports', requireAdmin, (req, res) => {
    const { startDate, endDate } = req.query;
    res.json(buildMerchReports({ startDate, endDate }));
  });

  app.post('/api/merch/admin/reports/email', requireAdmin, async (req, res) => {
    const { startDate, endDate, format = 'csv' } = req.body || {};
    const recipientEmail = String(req.body?.email || req.user?.email || '').trim().toLowerCase();
    if (!isValidMerchEmail(recipientEmail)) {
      return res.status(400).json({ message: 'A valid recipient email is required.' });
    }

    const transporter = getMerchReportTransporter();
    const fromEmail = String(process.env.SMTP_FROM || process.env.SMTP_USER || '').trim();
    if (!transporter || !fromEmail) {
      return res.status(500).json({ message: 'Email service is not configured.' });
    }

    const report = buildMerchReports({ startDate, endDate });
    const monthlyRows = Array.isArray(report.monthlyInfluencerReports) ? report.monthlyInfluencerReports : [];
    const influencerRows = Array.isArray(report.influencerReports) ? report.influencerReports : [];
    const summary = report.summary || {};
    const monthRangeLabel = [startDate, endDate].filter(Boolean).join(' to ') || 'all available dates';
    const subject = `Merch influencer report - ${monthRangeLabel}`;
    const text = [
      `Merch influencer report for ${monthRangeLabel}.`,
      '',
      `Orders: ${summary.orderCount || 0}`,
      `Revenue: ${formatMerchCurrency(summary.revenue || 0)}`,
      `Influencers: ${influencerRows.length}`,
      `Monthly rows: ${monthlyRows.length}`,
      '',
      'Attached is the month-wise influencer breakdown for download and sharing.',
    ].join('\n');
    const html = `
      <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1f2937;">
        <h2 style="margin: 0 0 12px;">Merch influencer report</h2>
        <p style="margin: 0 0 16px;">Period: ${escapeHtml(monthRangeLabel)}</p>
        <table cellpadding="0" cellspacing="0" style="border-collapse: collapse; width: 100%; max-width: 720px;">
          <tr>
            <td style="padding: 8px 12px; border: 1px solid #e5e7eb;">Orders</td>
            <td style="padding: 8px 12px; border: 1px solid #e5e7eb;">${escapeHtml(String(summary.orderCount || 0))}</td>
          </tr>
          <tr>
            <td style="padding: 8px 12px; border: 1px solid #e5e7eb;">Revenue</td>
            <td style="padding: 8px 12px; border: 1px solid #e5e7eb;">${escapeHtml(formatMerchCurrency(summary.revenue || 0))}</td>
          </tr>
          <tr>
            <td style="padding: 8px 12px; border: 1px solid #e5e7eb;">Influencer rows</td>
            <td style="padding: 8px 12px; border: 1px solid #e5e7eb;">${escapeHtml(String(influencerRows.length))}</td>
          </tr>
          <tr>
            <td style="padding: 8px 12px; border: 1px solid #e5e7eb;">Monthly rows</td>
            <td style="padding: 8px 12px; border: 1px solid #e5e7eb;">${escapeHtml(String(monthlyRows.length))}</td>
          </tr>
        </table>
      </div>
    `;

    const csvLines = [
      ['Period', monthRangeLabel],
      ['Orders', summary.orderCount || 0],
      ['Revenue', summary.revenue || 0],
      ['Influencers', influencerRows.length],
      ['Monthly rows', monthlyRows.length],
      [],
      ['Month', 'Influencer', 'Handle', 'Orders', 'Revenue', 'Commission', 'Coupon Usage'],
      ...monthlyRows.map((row) => [
        row.monthLabel || row.month || '',
        row.name || '',
        row.handle || '',
        row.orders || 0,
        row.revenue || 0,
        row.commission || 0,
        row.couponUsage || 0,
      ]),
    ];
    const csvContent = csvLines
      .map((line) => line.map(escapeCsvValue).join(','))
      .join('\n');
    const normalizedFormat = String(format || 'csv').toLowerCase();
    const attachmentExtension = normalizedFormat === 'excel' ? 'xls' : normalizedFormat === 'pdf' ? 'html' : 'csv';
    const attachmentContent = normalizedFormat === 'excel'
      ? csvContent.split('\n').map((line) => line.replace(/,/g, '\t')).join('\n')
      : normalizedFormat === 'pdf'
        ? html
        : csvContent;
    const attachmentContentType = normalizedFormat === 'excel'
      ? 'application/vnd.ms-excel'
      : normalizedFormat === 'pdf'
        ? 'text/html'
        : 'text/csv';
    const attachmentName = `merch-influencer-report-${String(startDate || 'start').replace(/[^0-9-]/g, '')}-${String(endDate || 'end').replace(/[^0-9-]/g, '')}.${attachmentExtension}`;

    try {
      await transporter.sendMail({
        from: fromEmail,
        to: recipientEmail,
        subject,
        text,
        html,
        attachments: [
          {
            filename: attachmentName,
            content: attachmentContent,
            contentType: attachmentContentType,
          },
        ],
      });

      res.json({ message: 'Report emailed successfully.', recipientEmail });
    } catch (error) {
      console.error('Failed to send merch report email:', error);
      res.status(500).json({ message: error.message || 'Unable to send report email.' });
    }
  });

  // ─── Merch Offers ───
  // Public: storefront fetches active offers (no auth required).
  app.get('/api/merch/offers', (req, res) => {
    try {
      const rows = db.prepare(`
        SELECT o.id, o.name, o.short_description AS shortDescription,
               o.full_description AS fullDescription, o.terms,
               o.discount_type AS discountType, o.discount_value AS discountValue,
               o.product_id AS productId, o.variant_id AS variantId,
               p.name AS productName, p.slug AS productSlug,
               p.image_url AS productImageUrl, p.images_json AS productImagesJson,
               v.sku AS variantSku, v.size AS variantSize, v.color AS variantColor,
               v.image_url AS variantImageUrl, v.images_json AS variantImagesJson,
               v.price AS variantPrice, v.stock AS variantStock
        FROM merch_offers o
        JOIN merch_products p ON p.id = o.product_id
          AND p.deleted_at IS NULL AND p.is_active = 1
        JOIN merch_variants v ON v.id = o.variant_id
          AND v.deleted_at IS NULL AND v.is_active = 1
        WHERE o.is_active = 1
        ORDER BY o.id DESC
      `).all().map((row) => ({
        ...row,
        productImages: parseMerchImages(row.productImagesJson),
        variantImages: parseMerchImages(row.variantImagesJson),
      }));
      return res.json({ offers: rows });
    } catch (err) {
      console.error('[Merch] GET /api/merch/offers error:', err);
      return res.status(500).json({ message: 'Failed to load offers' });
    }
  });

  // Admin: list all offers (active + inactive).
  app.get('/api/merch/admin/offers', requireAdmin, (req, res) => {
    try {
      const rows = db.prepare(`
        SELECT o.id, o.name, o.short_description AS shortDescription,
               o.full_description AS fullDescription, o.terms,
               o.discount_type AS discountType, o.discount_value AS discountValue,
               o.product_id AS productId, o.variant_id AS variantId,
               o.is_active AS isActive, o.created_at AS createdAt, o.updated_at AS updatedAt,
               p.name AS productName, p.image_url AS productImageUrl,
               v.sku AS variantSku, v.size AS variantSize, v.color AS variantColor,
               v.price AS variantPrice
        FROM merch_offers o
        LEFT JOIN merch_products p ON p.id = o.product_id AND p.deleted_at IS NULL
        LEFT JOIN merch_variants v ON v.id = o.variant_id AND v.deleted_at IS NULL
        ORDER BY o.id DESC
      `).all();
      return res.json({ offers: rows });
    } catch (err) {
      console.error('[Merch] GET /api/merch/admin/offers error:', err);
      return res.status(500).json({ message: 'Failed to load offers' });
    }
  });

  // Admin: create offer.
  // discountValue for flat offers arrives in paise (client converts rupees → paise before POST).
  app.post('/api/merch/admin/offers', requireAdmin, (req, res) => {
    const {
      name, shortDescription = '', fullDescription = '', terms = '',
      productId = null, variantId = null,
      discountType = 'percentage', discountValue = 0, isActive = 1,
    } = req.body || {};
    if (!String(name || '').trim()) {
      return res.status(400).json({ message: 'name is required' });
    }
    if (!['percentage', 'flat'].includes(discountType)) {
      return res.status(400).json({ message: 'discountType must be percentage or flat' });
    }
    const numericProductId = Number(productId);
    const numericVariantId = Number(variantId);
    const value = Number(discountValue);
    if (!Number.isInteger(numericProductId) || numericProductId <= 0 ||
        !Number.isInteger(numericVariantId) || numericVariantId <= 0) {
      return res.status(400).json({ message: 'A valid product variant is required.' });
    }
    if (!Number.isFinite(value) || value <= 0 ||
        (discountType === 'percentage' && value > 100)) {
      return res.status(400).json({
        message: discountType === 'percentage'
          ? 'Percentage discount must be greater than 0 and no more than 100.'
          : 'Rupee discount must be greater than 0.',
      });
    }
    try {
      const variant = db.prepare(`
        SELECT id
        FROM merch_variants
        WHERE id = ? AND product_id = ? AND deleted_at IS NULL
      `).get(numericVariantId, numericProductId);
      if (!variant) {
        return res.status(400).json({ message: 'The selected variant does not belong to the selected product.' });
      }
      const result = db.prepare(`
        INSERT INTO merch_offers
          (name, short_description, full_description, terms, product_id, variant_id,
           discount_type, discount_value, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
      `).run(
        String(name).trim(), String(shortDescription).trim(), String(fullDescription).trim(),
        String(terms).trim(),
        numericProductId,
        numericVariantId,
        discountType, value, isActive ? 1 : 0,
      );
      return res.json({ id: result.lastInsertRowid });
    } catch (err) {
      console.error('[Merch] POST /api/merch/admin/offers error:', err);
      return res.status(500).json({ message: 'Failed to create offer' });
    }
  });

  // Admin: update offer fields.
  app.patch('/api/merch/admin/offers/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const offer = db.prepare('SELECT id FROM merch_offers WHERE id = ?').get(id);
    if (!offer) return res.status(404).json({ message: 'Offer not found' });
    const {
      name, shortDescription, fullDescription, terms,
      productId, variantId, discountType, discountValue, isActive,
    } = req.body || {};
    const existing = db.prepare(`
      SELECT product_id AS productId, variant_id AS variantId,
             discount_type AS discountType, discount_value AS discountValue
      FROM merch_offers WHERE id = ?
    `).get(id);
    const nextDiscountType = discountType === undefined ? existing.discountType : discountType;
    const nextDiscountValue = discountValue === undefined ? existing.discountValue : Number(discountValue);
    if (!['percentage', 'flat'].includes(nextDiscountType)) {
      return res.status(400).json({ message: 'discountType must be percentage or flat' });
    }
    if (!Number.isFinite(nextDiscountValue) || nextDiscountValue <= 0 ||
        (nextDiscountType === 'percentage' && nextDiscountValue > 100)) {
      return res.status(400).json({
        message: nextDiscountType === 'percentage'
          ? 'Percentage discount must be greater than 0 and no more than 100.'
          : 'Rupee discount must be greater than 0.',
      });
    }
    const nextProductId = productId === undefined ? existing.productId : Number(productId);
    const nextVariantId = variantId === undefined ? existing.variantId : Number(variantId);
    if (!Number.isInteger(nextProductId) || nextProductId <= 0 ||
        !Number.isInteger(nextVariantId) || nextVariantId <= 0) {
      return res.status(400).json({ message: 'A valid product variant is required.' });
    }
    {
      const variant = db.prepare(`
        SELECT id FROM merch_variants
        WHERE id = ? AND product_id = ? AND deleted_at IS NULL
      `).get(nextVariantId, nextProductId);
      if (!variant) {
        return res.status(400).json({ message: 'The selected variant does not belong to the selected product.' });
      }
    }
    const fields = [];
    const params = [];
    if (name !== undefined)              { fields.push('name = ?');               params.push(String(name).trim()); }
    if (shortDescription !== undefined)  { fields.push('short_description = ?');  params.push(String(shortDescription).trim()); }
    if (fullDescription !== undefined)   { fields.push('full_description = ?');   params.push(String(fullDescription).trim()); }
    if (terms !== undefined)             { fields.push('terms = ?');              params.push(String(terms).trim()); }
    if (productId !== undefined)         { fields.push('product_id = ?');         params.push(productId ? Number(productId) : null); }
    if (variantId !== undefined)         { fields.push('variant_id = ?');         params.push(variantId ? Number(variantId) : null); }
    if (discountType !== undefined)      { fields.push('discount_type = ?');      params.push(discountType); }
    if (discountValue !== undefined)     { fields.push('discount_value = ?');     params.push(Number(discountValue)); }
    if (isActive !== undefined)          { fields.push('is_active = ?');          params.push(isActive ? 1 : 0); }
    if (!fields.length) return res.status(400).json({ message: 'No fields to update' });
    fields.push("updated_at = datetime('now')");
    try {
      db.prepare(`UPDATE merch_offers SET ${fields.join(', ')} WHERE id = ?`).run(...params, id);
      return res.json({ ok: true });
    } catch (err) {
      console.error('[Merch] PATCH /api/merch/admin/offers error:', err);
      return res.status(500).json({ message: 'Failed to update offer' });
    }
  });

  // Admin: hard-delete offer (offers have no order references, no Trash needed).
  app.delete('/api/merch/admin/offers/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    try {
      db.prepare('DELETE FROM merch_offers WHERE id = ?').run(id);
      return res.json({ ok: true });
    } catch (err) {
      console.error('[Merch] DELETE /api/merch/admin/offers error:', err);
      return res.status(500).json({ message: 'Failed to delete offer' });
    }
  });
};
