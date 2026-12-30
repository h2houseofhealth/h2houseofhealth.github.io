/**
 * RYAN FERNANDO × H2 HOUSE OF HEALTH — CORE APPLICATION LOGIC
 * Includes Search Popover, Cart Drawer, In-Cart Best Offers & In-Card Features
 */

/* ==========================================================================
   H2 PRODUCT CATALOGUE & BEST OFFERS DATA (Using only Section 3 assets)
   ========================================================================== */
const H2_CATALOGUE = [
  {
    id: 'bottle',
    productId: 'bottle',
    name: 'H2 Molecular Hydrogen Water Bottle',
    shortName: 'H2 Hydrogen Bottle',
    defaultVariant: 'Silver',
    price: 22990,
    originalPrice: 24200,
    offerDiscount: '5% OFF',
    image: 'assets/products/card-bottle-silver.jpg',
    inStock: true,
    url: '#product-bottle',
    targetCardSelector: '#product-bottle',
    keywords: ['bottle', 'water', 'molecular', 'hydrogen', 'h2', 'silver', 'black', 'gold', 'blue', '460ml', 'flask']
  },
  {
    id: 'mist',
    productId: 'mist',
    name: 'H2 Hydrogen Mist Spray',
    shortName: 'H2 Mist Spray',
    defaultVariant: 'White',
    price: 11990,
    originalPrice: 12267,
    offerDiscount: '2% OFF',
    image: 'assets/products/card-mist-white.jpg',
    inStock: true,
    url: '#product-mist',
    targetCardSelector: '#product-mist',
    keywords: ['mist', 'spray', 'face', 'hydrogen', 'h2', 'white', 'black', 'ultrasonic', 'skincare', '13ml']
  },
  {
    id: 'hoodie',
    productId: 'hoodie',
    name: 'H2 Hoodie',
    shortName: 'H2 Hoodie',
    defaultVariant: 'Terracotta · L',
    price: 3499,
    originalPrice: 3899,
    offerDiscount: 'Sold Out',
    image: 'assets/products/card-hoodie-terracotta.jpg',
    inStock: false,
    url: '#product-hoodie',
    targetCardSelector: '#product-hoodie',
    keywords: ['hoodie', 'apparel', 'sweatshirt', 'cotton', 'terracotta', 'merch', 'h2', 'wear']
  }
];

const BUNDLE_OFFER = {
  id: 'bundle-bottle-mist',
  productId: 'bundle',
  name: 'Bottle + Mist Bundle',
  variant: 'Silver Bottle + White Mist',
  price: 32990,
  originalPrice: 34980,
  savingsAmount: 1990,
  savingsPercent: '₹1,990 OFF',
  title: 'Bottle + Mist Bundle',
  desc: 'Includes: H2 Molecular Hydrogen Water Bottle + H2 Hydrogen Mist Spray',
  bottleThumb: 'assets/products/bottle-silver.png',
  mistThumb: 'assets/products/mist-white.png',
  cartImage: 'assets/products/bottle-silver.png'
};

const BEST_OFFERS_ITEMS = [
  {
    id: 'bottle-blue-offer',
    productId: 'bottle',
    name: 'H2 Bottle (Blue Edition)',
    variant: 'Blue',
    price: 22990,
    image: 'assets/products/card-bottle-blue.jpg',
    inStock: true
  },
  {
    id: 'bottle-gold-offer',
    productId: 'bottle',
    name: 'H2 Bottle (Gold Edition)',
    variant: 'Gold',
    price: 22990,
    image: 'assets/products/card-bottle-gold.jpg',
    inStock: true
  },
  {
    id: 'bottle-black-offer',
    productId: 'bottle',
    name: 'H2 Bottle (Midnight Black)',
    variant: 'Black',
    price: 22990,
    image: 'assets/products/card-bottle-black.jpg',
    inStock: true
  },
  {
    id: 'bottle-silver-offer',
    productId: 'bottle',
    name: 'H2 Bottle (Silver Edition)',
    variant: 'Silver',
    price: 22990,
    image: 'assets/products/card-bottle-silver.jpg',
    inStock: true
  },
  {
    id: 'mist-white-offer',
    productId: 'mist',
    name: 'H2 Mist Spray (White)',
    variant: 'White',
    price: 11990,
    image: 'assets/products/card-mist-white.jpg',
    inStock: true
  },
  {
    id: 'mist-black-offer',
    productId: 'mist',
    name: 'H2 Mist Spray (Black)',
    variant: 'Black',
    price: 11990,
    image: 'assets/products/card-mist-black.jpg',
    inStock: true
  }
];

/* ==========================================================================
   CART STORE MANAGEMENT (Single Source of Truth)
   ========================================================================== */
const DEFAULT_COUPON_CODE = 'RYANH2';
const DEFAULT_COUPON_DISCOUNT = 1149;
// Ryan pricing rules (must mirror getRyanPricing in booking/merch-api.js):
// Bottle discount: ₹1,149, Mist discount: ₹599, Bottle + Mist bundle (₹34,980): ₹1,748 when RYANH2 coupon is applied.
// Commission to Ryan: ₹2,300 per bottle + ₹1,000 per mist.
const DEFAULT_BOTTLE_MIST_COMBO_PRICE_RS = 32990;
const RYAN_BOTTLE_DISCOUNT_RS = 1149;
const RYAN_MIST_DISCOUNT_RS = 599;
const RYAN_BUNDLE_DISCOUNT_RS = RYAN_BOTTLE_DISCOUNT_RS + RYAN_MIST_DISCOUNT_RS;
// Money helpers: totals are exact to the paisa and are never rounded to whole rupees,
// so the page total always equals the amount the server sends to Razorpay.
const roundRs = (value) => Math.round(value * 100) / 100;
const formatRs = (value) => Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const getRyanPairPrice = () => H2_CATALOGUE[0].price + H2_CATALOGUE[1].price;
const VALID_RYAN_CODES = ['RYANH2'];

let currentCart = [];
let appliedCoupon = DEFAULT_COUPON_CODE;

function isPreMadeBundle(item) {
  return Boolean(
    item && (
      item.productId === 'bundle' ||
      item.productId === 'bundle-pair' ||
      item.id === 'bundle-bottle-mist' ||
      /bundle/i.test(String(item.productId || '')) ||
      /bundle/i.test(String(item.name || ''))
    )
  );
}

function isStandaloneBottle(item) {
  return Boolean(
    item &&
    !isPreMadeBundle(item) &&
    (
      item.productId === 'bottle' ||
      String(item.id || '').startsWith('bottle') ||
      /bottle/i.test(String(item.name || '')) ||
      /bottle/i.test(String(item.productId || ''))
    )
  );
}

function isStandaloneMist(item) {
  return Boolean(
    item &&
    !isPreMadeBundle(item) &&
    (item.productId === 'mist' || /(mist|spray)/i.test(String(item.name || '')))
  );
}

function getCartPreMadeBundleCount(cart = currentCart) {
  return (cart || []).reduce((count, item) => isPreMadeBundle(item) ? count + (Number(item.quantity) || 1) : count, 0);
}

function getCartStandaloneBottleCount(cart = currentCart) {
  return (cart || []).reduce((count, item) => isStandaloneBottle(item) ? count + (Number(item.quantity) || 1) : count, 0);
}

function getCartStandaloneMistCount(cart = currentCart) {
  return (cart || []).reduce((count, item) => isStandaloneMist(item) ? count + (Number(item.quantity) || 1) : count, 0);
}

// Auto-bundles formed by pairing standalone bottles and mists
function getCartAutoBundleCount(cart = currentCart) {
  return Math.min(getCartStandaloneBottleCount(cart), getCartStandaloneMistCount(cart));
}

// Total qualifying bundles in cart (both pre-made from Best Offers and auto-bundled standalone pairs)
function getCartTotalBundleCount(cart = currentCart) {
  return getCartPreMadeBundleCount(cart) + getCartAutoBundleCount(cart);
}

// Total bottles across all items (both inside bundles and standalone)
function getCartTotalBottleCount(cart = currentCart) {
  return getCartPreMadeBundleCount(cart) + getCartStandaloneBottleCount(cart);
}

// Only excess standalone bottles that are not paired into any bundle receive Ryan's customer discount
function getCartIndividualBottleCount(cart = currentCart) {
  return Math.max(0, getCartStandaloneBottleCount(cart) - getCartAutoBundleCount(cart));
}

// Excess standalone mists that are not paired into any bundle receive individual mist discount
function getCartIndividualMistCount(cart = currentCart) {
  return Math.max(0, getCartStandaloneMistCount(cart) - getCartAutoBundleCount(cart));
}

function initCartStore() {
  try {
    const rawCart = localStorage.getItem('merch_cart');
    let loaded = null;
    if (rawCart) {
      const parsed = JSON.parse(rawCart);
      // An empty array is a valid saved cart (user removed everything) and must not be re-seeded
      if (Array.isArray(parsed) && (parsed.length === 0 || (parsed[0].name && parsed[0].price))) {
        loaded = parsed;
      }
    }

    if (loaded) {
      currentCart = loaded;
    } else {
      // First visit: start with an empty cart
      currentCart = [];
      saveCart(currentCart);
    }

    // Ryan's offer (5% bottle/mist, 15% bundle) always applies on this page; there is no coupon to enter or remove.
    appliedCoupon = DEFAULT_COUPON_CODE;
    localStorage.removeItem('h2_applied_coupon');
  } catch (err) {
    console.warn('[H2 Cart] Failed to initialize cart store:', err);
    currentCart = [];
  }
}

function saveCart(cartItems) {
  currentCart = cartItems;
  try {
    const serialized = JSON.stringify(currentCart);
    localStorage.setItem('merch_cart', serialized);
    localStorage.setItem('h2_cart', serialized);
    localStorage.setItem('cart', serialized);
  } catch (e) {
    console.warn('[H2 Cart] LocalStorage write error:', e);
  }
  updateCartCounters();
  renderCartDrawer();
}

function getCartItemCount() {
  return currentCart.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
}

function updateCartCounters() {
  const count = getCartItemCount();
  const badge = document.getElementById('cartBadge');
  const drawerCount = document.getElementById('cartDrawerCount');

  if (badge) {
    badge.textContent = String(count);
    badge.setAttribute('aria-label', `${count} items in cart`);
    badge.style.display = 'inline-flex';
  }

  if (drawerCount) {
    drawerCount.textContent = String(count);
  }
}

function animateCartBadge() {
  const badge = document.getElementById('cartBadge');
  if (badge) {
    badge.style.transform = 'scale(1.35)';
    badge.style.transition = 'transform 0.18s cubic-bezier(0.16, 1, 0.3, 1)';
    setTimeout(() => {
      badge.style.transform = 'scale(1)';
    }, 220);
  }
}

function addToCart(item) {
  const existingIdx = currentCart.findIndex((i) => i.id === item.id);
  if (existingIdx > -1) {
    currentCart[existingIdx].quantity += item.quantity || 1;
  } else {
    currentCart.push({
      id: item.id,
      productId: item.productId,
      name: item.name,
      variant: item.variant || 'Standard',
      price: Number(item.price),
      quantity: item.quantity || 1,
      image: item.image
    });
  }
  saveCart(currentCart);
  animateCartBadge();
  openCartDrawer();
}

function updateItemQuantity(index, newQty) {
  if (index < 0 || index >= currentCart.length) return;
  if (newQty <= 0) {
    removeItemFromCart(index);
    return;
  }
  currentCart[index].quantity = newQty;
  saveCart(currentCart);
}

function removeItemFromCart(index) {
  if (index < 0 || index >= currentCart.length) return;
  currentCart.splice(index, 1);
  saveCart(currentCart);
}

/* ==========================================================================
   APP INITIALIZATION
   ========================================================================== */
/**
 * Locate a standalone Bottle or Mist catalog entry, ignoring combo/bundle products so combo price edits
 * never overwrite individual Bottle or Mist prices on the Ryan landing page.
 */
function findStandaloneRyanCatalogProduct(products, { productId, slug, category, namePattern }) {
  const list = Array.isArray(products) ? products : [];
  const standalone = list.filter((p) => {
    const cat = String(p?.category || '').trim().toLowerCase();
    return !p?.isCombo && cat !== 'combos' && cat !== 'combo';
  });
  return (
    standalone.find((p) => Number(p?.id) === Number(productId)) ||
    standalone.find((p) => String(p?.slug || '').trim().toLowerCase() === slug) ||
    standalone.find((p) => String(p?.category || '').trim().toLowerCase() === category) ||
    standalone.find((p) => namePattern.test(String(p?.name || ''))) ||
    null
  );
}

/**
 * Bottle and mist prices are owned by the database (edited in the admin portal). Read them once on load
 * so the page shows exactly what the server will charge; the hard-coded values above are only a fallback.
 */
let serverCatalogProducts = [];

async function syncPricesFromServer() {
  try {
    const res = await fetch('/api/merch/products', { credentials: 'include' });
    if (!res.ok) return;
    const products = await res.json();
    if (Array.isArray(products)) serverCatalogProducts = products;
    const priceOf = (spec) => {
      const product = findStandaloneRyanCatalogProduct(products, spec);
      const prices = ((product && product.variants) || [])
        .filter((v) => Number(v.isActive ?? 1) === 1 && !v.deletedAt)
        .map((v) => Number(v.price))
        .filter((n) => n > 0);
      return prices.length ? Math.min(...prices) / 100 : 0;
    };
    const bottlePrice = priceOf({ productId: 11, slug: 'h2-water-bottle', category: 'bottles', namePattern: /bottle/i });
    const mistPrice = priceOf({ productId: 12, slug: 'h2-mist-spray', category: 'sprays', namePattern: /(mist|spray)/i });
    if (!bottlePrice && !mistPrice) return;

    const unitPrices = { bottle: bottlePrice, mist: mistPrice };
    for (const [key, price] of Object.entries(unitPrices)) {
      if (!price) continue;
      const catalogueItem = H2_CATALOGUE.find((item) => item.id === key);
      if (catalogueItem) catalogueItem.price = price;
      BEST_OFFERS_ITEMS.filter((offer) => offer.productId === key).forEach((offer) => { offer.price = price; });
      if (typeof FEATURE_DATA !== 'undefined' && FEATURE_DATA[key]) {
        FEATURE_DATA[key].price = `₹${price.toLocaleString('en-IN')}`;
      }
      const priceLabel = document.querySelector(`[data-product="${key}"] .product-price`);
      if (priceLabel) priceLabel.textContent = `₹${price.toLocaleString('en-IN')}`;
      const addBtn = document.getElementById(`${key}AddToCartBtn`);
      if (addBtn) addBtn.dataset.price = String(price);
    }

    const pairPrice = getRyanPairPrice();
    BUNDLE_OFFER.originalPrice = pairPrice;
    BUNDLE_OFFER.price = Math.min(pairPrice, DEFAULT_BOTTLE_MIST_COMBO_PRICE_RS);
    BUNDLE_OFFER.savingsAmount = Math.max(0, pairPrice - BUNDLE_OFFER.price);
    BUNDLE_OFFER.savingsPercent = BUNDLE_OFFER.savingsAmount > 0 ? `₹${BUNDLE_OFFER.savingsAmount.toLocaleString('en-IN')} OFF` : '';

    currentCart.forEach((item) => {
      if (isPreMadeBundle(item)) {
        item.price = BUNDLE_OFFER.price;
        item.originalPrice = pairPrice;
      } else if (isStandaloneBottle(item) && bottlePrice) {
        item.price = bottlePrice;
      } else if (isStandaloneMist(item) && mistPrice) {
        item.price = mistPrice;
      }
    });
    saveCart(currentCart);
  } catch (err) {
    console.warn('[H2 Prices] Could not load live prices, using page defaults:', err);
  }
}

async function showRyanProductDetailPage(key, preferredColor = '') {
  const detailPage = document.getElementById('productDetail');
  const galleryEl = document.getElementById('productGallery');
  const infoEl = document.getElementById('productInfo');
  const faqEl = document.getElementById('productDetailFaq');
  const backBtn = document.getElementById('backToShopBtn');
  const mainContent = document.getElementById('mainContent');
  const checkoutPage = document.getElementById('checkoutPage');
  const bookingConfirmation = document.getElementById('bookingConfirmation');
  if (!detailPage || !galleryEl || !infoEl || !window.H2ProductDetail?.render) return;

  const specs = {
    bottle: { productId: 11, slug: 'h2-water-bottle', category: 'bottles', namePattern: /bottle/i },
    mist: { productId: 12, slug: 'h2-mist-spray', category: 'sprays', namePattern: /(mist|spray)/i },
  };
  const spec = specs[key];
  if (!spec) return;

  let rawProduct = null;
  try {
    const res = await fetch(`/api/ryan/products/${encodeURIComponent(key)}`, { credentials: 'include' });
    if (res.ok) {
      const data = await res.json();
      rawProduct = data?.product || null;
    }
  } catch {}

  if (!rawProduct) {
    if (!serverCatalogProducts.length) {
      try {
        const res = await fetch('/api/merch/products', { credentials: 'include' });
        if (res.ok) serverCatalogProducts = await res.json();
      } catch {}
    }
    rawProduct = findStandaloneRyanCatalogProduct(serverCatalogProducts, spec);
  }
  if (!rawProduct) return;

  const localItem = H2_CATALOGUE.find((item) => item.id === key);
  const activeVariants = (rawProduct.variants || []).filter((v) => Number(v.isActive ?? 1) === 1 && !v.deletedAt);
  const defaultColor = preferredColor || localItem?.defaultVariant || 'Silver';
  const initialVariant = activeVariants.find(
    (v) => String(v.color || '').trim().toLowerCase() === String(defaultColor).trim().toLowerCase()
  ) || activeVariants[0] || rawProduct.variants?.[0] || null;

  const addDetailToRyanCart = (product, variant, qty) => {
    const color = variant?.color || defaultColor;
    const priceInr = variant?.price != null
      ? Number(variant.price)
      : (localItem?.price || 0);
    const img = variant?.imageUrl || variant?.image || localItem?.image || '';
    const existing = currentCart.find((it) => it.id === key && it.color === color && !it.isPreMadeBundle);
    if (existing) {
      existing.quantity = (existing.quantity || 1) + qty;
    } else {
      currentCart.push({
        id: key,
        productId: Number(product.id) || spec.productId,
        variantId: variant?.id ? Number(variant.id) : undefined,
        name: product.name || localItem?.name || 'H2 Product',
        color,
        price: priceInr,
        quantity: qty,
        image: img,
      });
    }
    saveCart(currentCart);
    updateCartCounters();
  };

  window.H2ProductDetail.render({
    product: rawProduct,
    priceUnit: 'paise',
    variantId: initialVariant?.id,
    products: serverCatalogProducts,
    galleryEl,
    infoEl,
    faqEl,
    backBtn,
    showWishlist: false,
    onAddToCart: (product, variant, qty) => {
      addDetailToRyanCart(product, variant, qty);
      openCartDrawer();
    },
    onBuyNow: (product, variant, qty) => {
      addDetailToRyanCart(product, variant, qty);
      showCheckoutPage();
    },
    onBack: () => {
      returnToShop();
    },
  });

  if (mainContent) mainContent.hidden = true;
  if (checkoutPage) checkoutPage.hidden = true;
  if (bookingConfirmation) bookingConfirmation.hidden = true;
  detailPage.hidden = false;
  window.location.hash = `product-detail-${key}`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function getSelectedCardProductPayload(card, key) {
  const activeSwatch = card?.querySelector('.swatch-btn.active');
  const isBottle = key === 'bottle';
  const defaultVariant = isBottle ? 'Silver' : 'White';
  const defaultImg = isBottle ? 'assets/products/card-bottle-silver.jpg' : 'assets/products/card-mist-white.jpg';
  const variant = String(
    activeSwatch?.dataset?.variant ||
    activeSwatch?.getAttribute('aria-label') ||
    defaultVariant
  ).trim();
  const img = activeSwatch?.dataset?.img || defaultImg;
  const catalogEntry = isBottle ? H2_CATALOGUE[0] : H2_CATALOGUE[1];
  return {
    id: `${key}-${variant}`,
    productId: key,
    name: catalogEntry?.name || (isBottle ? 'H2 Molecular Hydrogen Water Bottle' : 'H2 Hydrogen Mist Spray'),
    variant,
    price: catalogEntry?.price || (isBottle ? 22990 : 11990),
    quantity: 1,
    image: img,
  };
}

function initBuyNowActions() {
  // Clicking product card (outside buttons, swatches, and feature gallery) opens in-page product detail
  document.querySelectorAll('.product-card[data-product]').forEach((card) => {
    const key = card.dataset.product;
    if (key !== 'bottle' && key !== 'mist') return;
    const clickableParts = [
      card.querySelector('.product-image-box'),
      card.querySelector('.product-title'),
    ].filter(Boolean);
    clickableParts.forEach((el) => {
      el.style.cursor = 'pointer';
      el.addEventListener('click', (e) => {
        if (e.target.closest('button, a, .swatch-btn')) return;
        e.preventDefault();
        const activeSwatch = card.querySelector('.swatch-btn.active');
        const selectedColor = String(
          activeSwatch?.dataset?.variant ||
          activeSwatch?.getAttribute('aria-label') ||
          ''
        ).trim();
        showRyanProductDetailPage(key, selectedColor);
      });
    });
  });

  // Clicking Buy Now on product card adds to cart and navigates directly to checkout
  document.querySelectorAll('[data-buy-now-product]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const key = btn.dataset.buyNowProduct;
      if (key !== 'bottle' && key !== 'mist') return;
      const card = btn.closest('.product-card');
      const payload = getSelectedCardProductPayload(card, key);
      addToCart(payload);
      showCheckoutPage();
    });
  });

  document.getElementById('backToShopBtn')?.addEventListener('click', () => {
    returnToShop();
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initCartStore();
  initCartCounter();
  initCtaNavigation();
  initSearchInteraction();
  initCartDrawer();
  initVariantSelectors();
  initAddToCartActions();
  initBuyNowActions();
  initFeatureGalleries();
  initFeatureLightbox();
  initRazorpayCheckout();
  initAuthSystem();
  syncPricesFromServer();
  loadRyanCurrencyConfig();

  if (window.location.hash) {
    const hash = window.location.hash;
    if (hash === '#checkout' && currentCart.length > 0) {
      showCheckoutPage();
    } else if (hash === '#product-detail-bottle' || hash === '#product-detail-mist') {
      const key = hash.replace('#product-detail-', '');
      showRyanProductDetailPage(key);
    } else if (hash.startsWith('#product-')) {
      setTimeout(() => navigateToProductCard(hash), 100);
    } else {
      const target = document.querySelector(hash);
      if (target) {
        setTimeout(() => target.scrollIntoView({ behavior: 'instant', block: 'start' }), 50);
      }
    }
  }

  window.addEventListener('hashchange', () => {
    const hash = window.location.hash;
    const checkoutPage = document.getElementById('checkoutPage');
    const detailPage = document.getElementById('productDetail');
    if (hash === '#checkout' && currentCart.length > 0) {
      if (checkoutPage && checkoutPage.hidden) showCheckoutPage();
    } else if (hash === '#product-detail-bottle' || hash === '#product-detail-mist') {
      showRyanProductDetailPage(hash.replace('#product-detail-', ''));
    } else if ((checkoutPage && !checkoutPage.hidden) || (detailPage && !detailPage.hidden)) {
      returnToShop();
    }
  });

  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('openCart') === 'true' || urlParams.get('openCart') === '1') {
    setTimeout(openCartDrawer, 120);
  }
});

function initCartCounter() {
  updateCartCounters();
}

function initCtaNavigation() {
  const ctaButtons = [
    document.getElementById('heroCtaBtn'),
    document.getElementById('headerShopBtn'),
    document.getElementById('cartEmptyShopBtn')
  ].filter(Boolean);

  ctaButtons.forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const targetId = btn.getAttribute('href');
      if (targetId && targetId.startsWith('#')) {
        const targetSection = document.querySelector(targetId);
        if (targetSection) {
          e.preventDefault();
          closeCartDrawer();
          targetSection.scrollIntoView({ behavior: 'smooth' });
          targetSection.focus();
        }
      }
    });
  });
}

/* ==========================================================================
   HEADER SEARCH INTERACTION & AUTOCOMPLETE
   ========================================================================== */
function initSearchInteraction() {
  const searchBtn = document.getElementById('searchToggleBtn');
  const searchDropdown = document.getElementById('searchDropdown');
  const searchInput = document.getElementById('searchInput');
  const searchClearBtn = document.getElementById('searchClearBtn');
  const searchResultsList = document.getElementById('searchResultsList');
  const searchEmptyState = document.getElementById('searchEmptyState');
  const searchEmptyQuery = document.getElementById('searchEmptyQuery');
  const searchViewAllBtn = document.getElementById('searchViewAllBtn');
  const searchQueryLabel = document.getElementById('searchQueryLabel');

  if (!searchBtn || !searchDropdown || !searchInput) return;

  function openSearch() {
    // Close mobile navigation drawer if open
    const mobileDrawer = document.getElementById('mobileNavDrawer');
    const mobileBackdrop = document.getElementById('mobileNavBackdrop');
    if (mobileDrawer && mobileDrawer.classList.contains('open')) {
      mobileDrawer.classList.remove('open');
      if (mobileBackdrop) mobileBackdrop.classList.remove('open');
      document.body.style.overflow = '';
      document.documentElement.style.overflow = '';
    }
    // Close cart drawer if open
    if (typeof closeCartDrawer === 'function') {
      closeCartDrawer();
    }

    searchDropdown.hidden = false;
    searchBtn.setAttribute('aria-expanded', 'true');
    searchInput.focus();
    filterSearchResults(searchInput.value.trim());
  }

  function closeSearch() {
    searchDropdown.hidden = true;
    searchBtn.setAttribute('aria-expanded', 'false');
  }

  searchBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (searchDropdown.hidden) {
      openSearch();
    } else {
      closeSearch();
    }
  });

  searchDropdown.addEventListener('click', (e) => {
    e.stopPropagation();
  });

  if (searchClearBtn) {
    searchClearBtn.addEventListener('click', () => {
      searchInput.value = '';
      searchClearBtn.hidden = true;
      filterSearchResults('');
      searchInput.focus();
    });
  }

  searchInput.addEventListener('input', () => {
    const query = searchInput.value.trim();
    if (searchClearBtn) {
      searchClearBtn.hidden = query.length === 0;
    }
    filterSearchResults(query);
  });

  // Handle Enter key in search input to filter Ryan's curated collection
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const query = searchInput.value.trim();
      closeSearch();
      filterCollectionBySearch(query);
    }
  });

  function filterSearchResults(query) {
    const q = query.toLowerCase();

    if (searchQueryLabel) {
      searchQueryLabel.textContent = query || 'all products';
    }
    if (searchViewAllBtn) {
      searchViewAllBtn.setAttribute('href', '#collection');
    }

    let matches = H2_CATALOGUE;
    if (q) {
      matches = H2_CATALOGUE.filter((product) => {
        return (
          product.name.toLowerCase().includes(q) ||
          product.shortName.toLowerCase().includes(q) ||
          product.keywords.some((kw) => kw.includes(q))
        );
      });
    }

    if (matches.length === 0) {
      if (searchResultsList) searchResultsList.innerHTML = '';
      if (searchEmptyState) searchEmptyState.hidden = false;
      if (searchEmptyQuery) searchEmptyQuery.textContent = query;
      if (searchViewAllBtn) searchViewAllBtn.hidden = true;
    } else {
      if (searchEmptyState) searchEmptyState.hidden = true;
      if (searchViewAllBtn) searchViewAllBtn.hidden = false;
      renderSearchResults(matches);
    }
  }

  function renderSearchResults(items) {
    if (!searchResultsList) return;
    searchResultsList.innerHTML = items
      .map(
        (product) => `
        <a class="search-result-item" role="option" href="${product.url}" data-target="${product.targetCardSelector}" data-product-id="${product.id}">
          <img src="${product.image}" alt="${product.name}" class="search-item-thumb" />
          <div class="search-item-info">
            <h4 class="search-item-name">${product.name}</h4>
            <div class="search-item-price">₹${product.price.toLocaleString('en-IN')}</div>
          </div>
          <span class="search-item-arrow" aria-hidden="true">&rsaquo;</span>
        </a>
      `
      )
      .join('');

    searchResultsList.querySelectorAll('.search-result-item').forEach((itemEl) => {
      itemEl.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        const targetSelector = itemEl.dataset.target || itemEl.getAttribute('href');
        closeSearch();
        navigateToProductCard(targetSelector);
        if (targetSelector && targetSelector.startsWith('#')) {
          try {
            history.pushState(null, '', targetSelector);
          } catch (_) {
            window.location.hash = targetSelector;
          }
        }
      });
    });
  }

  if (searchViewAllBtn) {
    searchViewAllBtn.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      const currentQuery = searchInput.value.trim();
      closeSearch();
      filterCollectionBySearch(currentQuery);
    });
  }

  // Close when clicking outside or pressing Escape
  document.addEventListener('click', (e) => {
    if (!searchDropdown.hidden && !searchDropdown.contains(e.target) && !searchBtn.contains(e.target)) {
      closeSearch();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !searchDropdown.hidden) {
      closeSearch();
      searchBtn.focus();
    }
  });

  // Bind clear collection filter button
  const clearFilterBtn = document.getElementById('clearCollectionFilterBtn');
  if (clearFilterBtn) {
    clearFilterBtn.addEventListener('click', () => {
      resetCollectionFilter();
    });
  }
}

function ensureMainContentVisible() {
  const mainContent = document.getElementById('mainContent');
  const checkoutPage = document.getElementById('checkoutPage');
  const bookingConfirmation = document.getElementById('bookingConfirmation');

  if (checkoutPage) checkoutPage.hidden = true;
  if (bookingConfirmation) bookingConfirmation.hidden = true;
  if (mainContent) mainContent.hidden = false;
}

function navigateToProductCard(selector) {
  if (!selector) return;
  ensureMainContentVisible();
  resetCollectionFilter();

  const cleanKey = selector.replace(/^#product-|^#/, '');
  const targetCard = document.querySelector(selector) || document.querySelector(`[data-product="${cleanKey}"]`);
  if (targetCard) {
    requestAnimationFrame(() => {
      targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    targetCard.classList.remove('pulse-highlight');
    void targetCard.offsetWidth; // Trigger reflow
    targetCard.classList.add('pulse-highlight');
    setTimeout(() => {
      targetCard.classList.remove('pulse-highlight');
    }, 1800);
  }
}

function filterCollectionBySearch(query) {
  ensureMainContentVisible();
  const q = String(query || '').trim().toLowerCase();
  const banner = document.getElementById('collectionFilterBanner');
  const querySpan = document.getElementById('collectionFilterQuery');
  const collectionSection = document.getElementById('collection');
  const cards = document.querySelectorAll('.collection-grid .product-card');

  if (!q) {
    resetCollectionFilter();
    if (collectionSection) {
      collectionSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    return;
  }

  let matchCount = 0;
  cards.forEach((card) => {
    const productKey = card.dataset.product;
    const catItem = H2_CATALOGUE.find((p) => p.id === productKey);
    const matches = catItem && (
      catItem.name.toLowerCase().includes(q) ||
      catItem.shortName.toLowerCase().includes(q) ||
      catItem.keywords.some((kw) => kw.includes(q))
    );

    if (matches) {
      card.hidden = false;
      card.style.display = '';
      card.classList.remove('pulse-highlight');
      void card.offsetWidth;
      card.classList.add('pulse-highlight');
      setTimeout(() => card.classList.remove('pulse-highlight'), 1800);
      matchCount++;
    } else {
      card.hidden = true;
      card.style.display = 'none';
    }
  });

  if (banner && querySpan) {
    querySpan.textContent = query;
    banner.hidden = false;
  }

  if (collectionSection) {
    collectionSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  try {
    history.pushState(null, '', '#collection');
  } catch (_) {}
}

function resetCollectionFilter() {
  const banner = document.getElementById('collectionFilterBanner');
  if (banner) banner.hidden = true;
  const cards = document.querySelectorAll('.collection-grid .product-card');
  cards.forEach((card) => {
    card.hidden = false;
    card.style.display = '';
  });
}

/* ==========================================================================
   CART DRAWER, COUPONS & IN-CART BEST OFFERS
   ========================================================================== */
function initCartDrawer() {
  const cartBtn = document.getElementById('cartToggleBtn');
  const cartDrawer = document.getElementById('cartDrawer');
  const cartBackdrop = document.getElementById('cartBackdrop');
  const cartCloseBtn = document.getElementById('cartCloseBtn');
  const couponInput = document.getElementById('couponInput');
  const couponApplyBtn = document.getElementById('couponApplyBtn');
  const couponRemoveBtn = document.getElementById('couponRemoveBtn');
  const cartCheckoutBtn = document.getElementById('cartCheckoutBtn');
  const bestOffersPrevBtn = document.getElementById('bestOffersPrevBtn');
  const bestOffersNextBtn = document.getElementById('bestOffersNextBtn');
  const bestOffersCarousel = document.getElementById('bestOffersCarousel');

  if (cartBtn) {
    cartBtn.addEventListener('click', () => {
      openCartDrawer();
    });
  }

  if (cartCloseBtn) {
    cartCloseBtn.addEventListener('click', () => {
      closeCartDrawer();
    });
  }

  if (cartBackdrop) {
    cartBackdrop.addEventListener('click', () => {
      closeCartDrawer();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && cartDrawer && !cartDrawer.hidden) {
      closeCartDrawer();
      if (cartBtn) cartBtn.focus();
    }
  });

  // Coupon Apply
  if (couponApplyBtn && couponInput) {
    couponApplyBtn.addEventListener('click', () => {
      applyCouponCode(couponInput.value.trim());
    });
    couponInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyCouponCode(couponInput.value.trim());
      }
    });
  }

  // Coupon Remove
  if (couponRemoveBtn) {
    couponRemoveBtn.addEventListener('click', () => {
      removeCouponCode();
    });
  }

  // Checkout Handler
  if (cartCheckoutBtn) {
    cartCheckoutBtn.addEventListener('click', () => {
      handleCheckout();
    });
  }

  // Best Offers Carousel Navigation & Auto-Scroll
  if (bestOffersPrevBtn && bestOffersCarousel) {
    bestOffersPrevBtn.addEventListener('click', () => {
      bestOffersCarousel.scrollBy({ left: -190, behavior: 'smooth' });
    });
  }
  if (bestOffersNextBtn && bestOffersCarousel) {
    bestOffersNextBtn.addEventListener('click', () => {
      bestOffersCarousel.scrollBy({ left: 190, behavior: 'smooth' });
    });
  }
  initBestOffersAutoScroll(bestOffersCarousel);

  renderCartDrawer();
  renderBestOffers();
}

function initBestOffersAutoScroll(carousel) {
  if (!carousel) return;
  if (window.__ryanBestOffersAutoScrollTimer) {
    clearInterval(window.__ryanBestOffersAutoScrollTimer);
    window.__ryanBestOffersAutoScrollTimer = null;
  }
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }

  let isPaused = false;
  const pause = () => { isPaused = true; };
  const resume = () => { isPaused = false; };
  if (!carousel.dataset.autoScrollBound) {
    carousel.dataset.autoScrollBound = '1';
    carousel.addEventListener('mouseenter', pause);
    carousel.addEventListener('mouseleave', resume);
    carousel.addEventListener('focusin', pause);
    carousel.addEventListener('focusout', resume);
    carousel.addEventListener('touchstart', pause, { passive: true });
    carousel.addEventListener('touchend', resume, { passive: true });
  }

  window.__ryanBestOffersAutoScrollTimer = setInterval(() => {
    const drawer = document.getElementById('cartDrawer');
    if (isPaused || !drawer || drawer.hidden || !drawer.classList.contains('open')) return;
    const maxScroll = carousel.scrollWidth - carousel.clientWidth;
    if (maxScroll <= 4) return;
    if (carousel.scrollLeft >= maxScroll - 4) {
      carousel.scrollTo({ left: 0, behavior: 'smooth' });
    } else {
      carousel.scrollBy({ left: 190, behavior: 'smooth' });
    }
  }, 2600);
}

function openCartDrawer() {
  const cartDrawer = document.getElementById('cartDrawer');
  const cartBackdrop = document.getElementById('cartBackdrop');
  if (!cartDrawer || !cartBackdrop) return;

  const searchDropdown = document.getElementById('searchDropdown');
  const searchBtn = document.getElementById('searchToggleBtn');
  if (searchDropdown && !searchDropdown.hidden) {
    searchDropdown.hidden = true;
    if (searchBtn) searchBtn.setAttribute('aria-expanded', 'false');
  }

  cartBackdrop.hidden = false;
  cartDrawer.hidden = false;
  // Trigger animation next frame
  requestAnimationFrame(() => {
    cartBackdrop.classList.add('open');
    cartDrawer.classList.add('open');
  });

  document.body.style.overflow = 'hidden';
}

function closeCartDrawer() {
  const cartDrawer = document.getElementById('cartDrawer');
  const cartBackdrop = document.getElementById('cartBackdrop');
  if (!cartDrawer || !cartBackdrop) return;

  cartBackdrop.classList.remove('open');
  cartDrawer.classList.remove('open');

  setTimeout(() => {
    cartBackdrop.hidden = true;
    cartDrawer.hidden = true;
    document.body.style.overflow = '';
  }, 320);
}

function applyCouponCode(code) {
  const messageEl = document.getElementById('couponMessage');
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) {
    showCouponMessage('Please enter a coupon code.', 'error');
    return;
  }

  if (VALID_RYAN_CODES.includes(normalized)) {
    const hasEligible = (getCartTotalBottleCount() > 0 || getCartStandaloneMistCount() > 0);
    if (currentCart.length > 0 && !hasEligible) {
      showCouponMessage('This coupon is valid for H2 Hydrogen Water Bottles and Mist Sprays.', 'error');
      return;
    }
    appliedCoupon = normalized;
    localStorage.setItem('h2_applied_coupon', normalized);
    showCouponMessage(`Coupon ${normalized} applied successfully!`, 'success');
    renderCartDrawer();
  } else {
    showCouponMessage(`Invalid coupon code. Try ${DEFAULT_COUPON_CODE}.`, 'error');
  }
}

function removeCouponCode() {
  appliedCoupon = null;
  localStorage.setItem('h2_applied_coupon', 'NONE');
  const couponInput = document.getElementById('couponInput');
  if (couponInput) couponInput.value = '';
  showCouponMessage('Coupon removed.', 'success');
  renderCartDrawer();
}

function showCouponMessage(text, type) {
  const messageEl = document.getElementById('couponMessage');
  if (!messageEl) return;
  messageEl.textContent = text;
  messageEl.className = `coupon-message ${type}`;
  messageEl.hidden = false;
  setTimeout(() => {
    messageEl.hidden = true;
  }, 3200);
}

function renderCartDrawer() {
  const itemsContainer = document.getElementById('cartItemsList');
  const emptyNotice = document.getElementById('cartEmptyNotice');
  const bundleDiscountBanner = document.getElementById('bundleDiscountBanner');
  const bundleDiscountLabel = document.getElementById('bundleDiscountLabel');
  const bundleDiscountVal = document.getElementById('bundleDiscountVal');
  const appliedCouponRow = document.getElementById('appliedCouponRow');
  const discountSummaryText = document.getElementById('discountSummaryText');
  const appliedCouponCode = document.getElementById('appliedCouponCode');
  const appliedCouponAmount = document.getElementById('appliedCouponAmount');
  const originalSubtotal = document.getElementById('cartOriginalSubtotal');
  const finalTotal = document.getElementById('cartFinalTotal');
  const savingsPillWrap = document.getElementById('cartSavingsPillWrap');
  const savingsText = document.getElementById('cartSavingsText');
  const checkoutBtn = document.getElementById('cartCheckoutBtn');

  // Breakdown Card Elements
  const breakdownSubtotalVal = document.getElementById('breakdownSubtotalVal');
  const breakdownBundleRow = document.getElementById('breakdownBundleRow');
  const breakdownBundleLabel = document.getElementById('breakdownBundleLabel');
  const breakdownBundleVal = document.getElementById('breakdownBundleVal');
  const breakdownProductRow = document.getElementById('breakdownProductRow');
  const breakdownProductLabel = document.getElementById('breakdownProductLabel');
  const breakdownProductVal = document.getElementById('breakdownProductVal');
  const breakdownCouponRow = document.getElementById('breakdownCouponRow');
  const breakdownCouponLabel = document.getElementById('breakdownCouponLabel');
  const breakdownCouponVal = document.getElementById('breakdownCouponVal');
  const breakdownShippingRow = document.getElementById('breakdownShippingRow');
  const breakdownTaxRow = document.getElementById('breakdownTaxRow');
  const breakdownTaxVal = document.getElementById('breakdownTaxVal');

  if (!itemsContainer) return;

  const rawSubtotal = currentCart.reduce((sum, item) => sum + item.price * (item.quantity || 1), 0);
  const preMadeBundleCount = getCartPreMadeBundleCount();
  const autoBundleCount = getCartAutoBundleCount();
  const totalBundleCount = getCartTotalBundleCount();
  const unbundledBottles = getCartIndividualBottleCount();
  const unbundledMists = getCartIndividualMistCount();

  // Ryan pricing rules:
  // Bundle shows ₹34,980; when RYANH2 coupon is applied: ₹1,748 off bundle (₹1,149 bottle + ₹599 mist).
  const bundleUnitDiscount = Math.max(0, getRyanPairPrice() - BUNDLE_OFFER.price);
  const bundleDiscount = roundRs(totalBundleCount * bundleUnitDiscount);
  const unbundledBottleDiscount = roundRs(unbundledBottles * RYAN_BOTTLE_DISCOUNT_RS);
  const unbundledMistDiscount = roundRs(unbundledMists * RYAN_MIST_DISCOUNT_RS);

  const hasEligibleItems = (getCartTotalBottleCount() > 0 || getCartStandaloneMistCount() > 0);
  const hasBottleInCart = getCartTotalBottleCount() > 0 || currentCart.some((item) => isStandaloneBottle(item) || isPreMadeBundle(item) || /bottle/i.test(String(item.name || item.productId || item.id || '')));
  const isCouponValid = Boolean(appliedCoupon && VALID_RYAN_CODES.includes(appliedCoupon) && hasEligibleItems);
  const ryanCustomerDiscount = isCouponValid
    ? roundRs((totalBundleCount * RYAN_BUNDLE_DISCOUNT_RS) + unbundledBottleDiscount + unbundledMistDiscount)
    : 0;

  // Total user discount: automatic bundle discount + applied Ryan coupon discount
  const totalUserDiscount = bundleDiscount + ryanCustomerDiscount;

  // Full retail subtotal before any discounts:
  const fullRetailSubtotal = currentCart.reduce((sum, item) => {
    const retail = isPreMadeBundle(item) ? (Number(item.originalPrice) || 34980) : item.price;
    return sum + retail * (item.quantity || 1);
  }, 0);

  const payable = Math.max(0, roundRs(fullRetailSubtotal - totalUserDiscount));
  const totalSavings = roundRs(totalUserDiscount);
  const gstIncluded = Math.max(0, roundRs(payable - Math.round(payable * 100 / 1.18) / 100));

  if (currentCart.length === 0) {
    itemsContainer.innerHTML = '';
    if (emptyNotice) emptyNotice.hidden = false;
    if (bundleDiscountBanner) bundleDiscountBanner.hidden = true;
    if (appliedCouponRow) {
      if (appliedCoupon) {
        appliedCouponRow.hidden = false;
        if (appliedCouponCode) appliedCouponCode.textContent = appliedCoupon;
        if (appliedCouponAmount) appliedCouponAmount.textContent = '₹0.00';
        const couponBadgeHighlight = document.getElementById('couponBadgeHighlight');
        if (couponBadgeHighlight) {
          couponBadgeHighlight.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
            </svg>
            <span>Coupon <strong>${appliedCoupon}</strong> active — saves <strong>₹1,149</strong> on Bottle, <strong>₹599</strong> on Mist, and <strong>₹1,748</strong> on Bottle + Mist bundle.</span>
          `;
        }
      } else {
        appliedCouponRow.hidden = true;
      }
    }
    const couponInput = document.getElementById('couponInput');
    if (couponInput && appliedCoupon && document.activeElement !== couponInput) {
      couponInput.value = appliedCoupon;
    }
    if (breakdownSubtotalVal) breakdownSubtotalVal.textContent = '₹0.00';
    if (breakdownBundleRow) breakdownBundleRow.hidden = true;
    if (breakdownProductRow) breakdownProductRow.hidden = true;
    if (breakdownCouponRow) {
      if (appliedCoupon) {
        breakdownCouponRow.hidden = false;
        if (breakdownCouponLabel) {
          breakdownCouponLabel.textContent = `Ryan's offer (₹1,149 Bottle / ₹599 Mist / ₹1,748 Bundle)`;
        }
        if (breakdownCouponVal) {
          breakdownCouponVal.textContent = '₹0.00';
        }
      } else {
        breakdownCouponRow.hidden = true;
      }
    }
    if (breakdownTaxVal) breakdownTaxVal.textContent = '₹0.00';
    if (originalSubtotal) originalSubtotal.hidden = true;
    if (savingsPillWrap) savingsPillWrap.hidden = true;
    if (finalTotal) finalTotal.textContent = '₹0.00';
    if (checkoutBtn) {
      checkoutBtn.disabled = true;
      checkoutBtn.style.opacity = '0.5';
      checkoutBtn.style.cursor = 'not-allowed';
    }
    return;
  }

  if (emptyNotice) emptyNotice.hidden = true;
  if (checkoutBtn) {
    checkoutBtn.disabled = false;
    checkoutBtn.style.opacity = '1';
    checkoutBtn.style.cursor = 'pointer';
  }

  // Render items list
  itemsContainer.innerHTML = currentCart
    .map(
      (item, idx) => `
      <div class="cart-item-card" data-index="${idx}">
        <img src="${item.image}" alt="${item.name}" class="cart-item-thumb" />
        <div class="cart-item-info">
          <h4 class="cart-item-title">${item.name}</h4>
          <div class="cart-item-variant">${item.variant}</div>
          <div class="cart-qty-ctrl-row">
            <button
              class="cart-item-trash-btn"
              type="button"
              aria-label="Remove ${item.name}"
              title="Remove product"
              data-action="remove"
              data-index="${idx}"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
            </button>
            <div class="cart-qty-pill">
              <button
                class="cart-qty-btn"
                type="button"
                aria-label="Decrease quantity"
                data-action="decrease"
                data-index="${idx}"
              >-</button>
              <span class="cart-qty-num">${item.quantity}</span>
              <button
                class="cart-qty-btn"
                type="button"
                aria-label="Increase quantity"
                data-action="increase"
                data-index="${idx}"
              >+</button>
            </div>
          </div>
        </div>
        <div class="cart-item-price">₹${formatRs((item.price * item.quantity))}</div>
      </div>
    `
    )
    .join('');

  // Wire quantity controls
  itemsContainer.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action;
      const idx = Number(btn.dataset.index);
      const currentItem = currentCart[idx];
      if (!currentItem) return;

      if (action === 'remove') {
        removeItemFromCart(idx);
      } else if (action === 'decrease') {
        updateItemQuantity(idx, currentItem.quantity - 1);
      } else if (action === 'increase') {
        updateItemQuantity(idx, currentItem.quantity + 1);
      }
    });
  });

  // Sync coupon input field with active coupon so it is never deceptively blank
  const couponInput = document.getElementById('couponInput');
  if (couponInput) {
    if (appliedCoupon) {
      couponInput.value = appliedCoupon;
    } else if (document.activeElement !== couponInput) {
      couponInput.value = '';
    }
  }

  // 1. Display automatic bundle discount independently from applied-coupon row
  if (bundleDiscountBanner) {
    if (totalBundleCount > 0) {
      bundleDiscountBanner.hidden = false;
      if (bundleDiscountLabel) {
        bundleDiscountLabel.textContent = `Bottle + Mist Bundle — ₹${bundleUnitDiscount.toLocaleString('en-IN')} off${totalBundleCount > 1 ? ` (${totalBundleCount} bundles)` : ''}`;
      }
      if (bundleDiscountVal) {
        bundleDiscountVal.textContent = `− ₹${bundleDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      }
    } else {
      bundleDiscountBanner.hidden = true;
    }
  }

  // 2. Show Ryan coupon row whenever appliedCoupon is active
  const couponBadgeHighlight = document.getElementById('couponBadgeHighlight');
  if (appliedCouponRow) {
    if (appliedCoupon) {
      appliedCouponRow.hidden = false;
      if (appliedCouponCode) appliedCouponCode.textContent = appliedCoupon;
      if (appliedCouponAmount) {
        if (ryanCustomerDiscount > 0) {
          appliedCouponAmount.textContent = `− ₹${ryanCustomerDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        } else {
          appliedCouponAmount.textContent = `₹0.00`;
        }
      }
      if (couponBadgeHighlight) {
        if (ryanCustomerDiscount > 0) {
          couponBadgeHighlight.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
            </svg>
            <span>Coupon <strong>${appliedCoupon}</strong> applied: <strong>−₹${ryanCustomerDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> discount</span>
          `;
        } else {
          couponBadgeHighlight.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
            </svg>
            <span>Coupon <strong>${appliedCoupon}</strong> active — saves <strong>₹1,149</strong> on Bottle, <strong>₹599</strong> on Mist, and <strong>₹1,748</strong> on Bottle + Mist bundle.</span>
          `;
        }
      }
    } else {
      appliedCouponRow.hidden = true;
    }
  }

  // 3. Itemized Estimated-Total Breakdown using authoritative values
  if (breakdownSubtotalVal) {
    breakdownSubtotalVal.textContent = `₹${formatRs(fullRetailSubtotal)}`;
  }

  if (breakdownBundleRow) {
    if (bundleDiscount > 0) {
      breakdownBundleRow.hidden = false;
      if (breakdownBundleLabel) {
        breakdownBundleLabel.textContent = `Bottle + Mist Bundle discount (${totalBundleCount} bundle${totalBundleCount > 1 ? 's' : ''})`;
      }
      if (breakdownBundleVal) {
        breakdownBundleVal.textContent = `−₹${bundleDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      }
    } else {
      breakdownBundleRow.hidden = true;
    }
  }

  if (breakdownProductRow) {
    breakdownProductRow.hidden = true;
  }

  if (breakdownCouponRow) {
    if (appliedCoupon) {
      breakdownCouponRow.hidden = false;
      if (ryanCustomerDiscount > 0) {
        let itemsLabel = '';
        if (totalBundleCount > 0 && unbundledBottles === 0 && unbundledMists === 0) {
          itemsLabel = totalBundleCount > 1 ? ` (${totalBundleCount} bundles)` : ' (Bottle + Mist)';
        } else if (unbundledBottles > 0 && unbundledMists === 0 && totalBundleCount === 0) {
          itemsLabel = unbundledBottles > 1 ? ` (${unbundledBottles} bottles)` : ' (1 bottle)';
        } else if (unbundledBottles === 0 && unbundledMists > 0 && totalBundleCount === 0) {
          itemsLabel = unbundledMists > 1 ? ` (${unbundledMists} mists)` : ' (1 mist)';
        }
        if (breakdownCouponLabel) {
          breakdownCouponLabel.textContent = `Ryan's offer (${appliedCoupon})${itemsLabel}`;
        }
        if (breakdownCouponVal) {
          breakdownCouponVal.textContent = `−₹${ryanCustomerDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        }
      } else {
        if (breakdownCouponLabel) {
          breakdownCouponLabel.textContent = `Ryan's offer (₹1,149 Bottle / ₹599 Mist / ₹1,748 Bundle)`;
        }
        if (breakdownCouponVal) {
          breakdownCouponVal.textContent = `₹0.00`;
        }
      }
    } else {
      // Hide inapplicable zero-value row
      breakdownCouponRow.hidden = true;
    }
  }

  if (breakdownTaxVal) {
    breakdownTaxVal.textContent = `₹${formatRs(gstIncluded)}`;
  }

  // Original Subtotal strike-through and savings pill in footer
  if (originalSubtotal) {
    if (totalSavings > 0) {
      originalSubtotal.hidden = false;
      originalSubtotal.textContent = `₹${formatRs(fullRetailSubtotal)}`;
    } else {
      originalSubtotal.hidden = true;
    }
  }

  if (savingsPillWrap) {
    if (totalSavings > 0) {
      savingsPillWrap.hidden = false;
      if (savingsText) {
        savingsText.textContent = `₹${formatRs(totalSavings)}`;
      }
    } else {
      savingsPillWrap.hidden = true;
    }
  }

  if (finalTotal) {
    finalTotal.textContent = `₹${formatRs(payable)}`;
  }
}

function renderBestOffers() {
  const carousel = document.getElementById('bestOffersCarousel');
  if (!carousel) return;

  const bundleCardHtml = `
    <div class="best-offer-bundle-card" data-bundle-card="true">
      <div class="bundle-card-top-row">
        <span class="bundle-save-badge">${BUNDLE_OFFER.savingsAmount > 0 ? `SAVE ₹${BUNDLE_OFFER.savingsAmount.toLocaleString('en-IN')}` : 'BUNDLE'}</span>
        <span class="bundle-tag">BUNDLE OFFER</span>
      </div>

      <div class="bundle-preview-box">
        <div class="bundle-preview-item">
          <div class="bundle-thumb-frame">
            <img src="${BUNDLE_OFFER.bottleThumb}" alt="H2 Bottle" class="bundle-thumb-img" />
          </div>
          <span class="bundle-item-label">Bottle</span>
        </div>

        <span class="bundle-plus-sign" aria-hidden="true">+</span>

        <div class="bundle-preview-item">
          <div class="bundle-thumb-frame">
            <img src="${BUNDLE_OFFER.mistThumb}" alt="H2 Mist Spray" class="bundle-thumb-img" />
          </div>
          <span class="bundle-item-label">Mist Spray</span>
        </div>
      </div>

      <div class="bundle-info-block">
        <h5 class="bundle-title">${BUNDLE_OFFER.title}</h5>
        <p class="bundle-desc">${BUNDLE_OFFER.desc}</p>
        <div class="bundle-pricing-row">
          <strong class="bundle-price-main">₹${formatRs(BUNDLE_OFFER.price)}</strong>
          ${BUNDLE_OFFER.savingsAmount > 0 ? `<span class="bundle-price-strike">₹${formatRs(BUNDLE_OFFER.originalPrice)}</span><span class="bundle-savings-pill">Save ₹${formatRs(BUNDLE_OFFER.savingsAmount)} (${BUNDLE_OFFER.savingsPercent})</span>` : ''}
        </div>
      </div>

      <button class="bundle-add-btn" id="bundleAddBtn" type="button">
        + ADD
      </button>
    </div>
  `;

  const itemsHtml = BEST_OFFERS_ITEMS.map(
    (offer, i) => `
    <div class="best-offer-card" data-offer-id="${offer.id}">
      <img src="${offer.image}" alt="${offer.name}" class="offer-card-img" />
      <h5 class="offer-card-title">${offer.name}</h5>
      <div class="offer-price-row">
        <span class="offer-price-val">₹${offer.price.toLocaleString('en-IN')}</span>
      </div>
      <button
        class="offer-add-btn"
        type="button"
        ${offer.inStock ? '' : 'disabled aria-disabled="true"'}
        data-offer-index="${i}"
      >
        ${offer.inStock ? '+ ADD' : 'Sold Out'}
      </button>
    </div>
  `
  ).join('');

  carousel.innerHTML = bundleCardHtml + itemsHtml;

  // Wire Bundle Offer Add button
  const bundleAddBtn = carousel.querySelector('#bundleAddBtn');
  if (bundleAddBtn) {
    bundleAddBtn.addEventListener('click', () => {
      const originalText = bundleAddBtn.textContent;
      bundleAddBtn.textContent = 'Added ✓';
      bundleAddBtn.style.background = 'var(--h2-terracotta)';
      bundleAddBtn.style.color = '#FFFFFF';
      bundleAddBtn.style.borderColor = 'var(--h2-terracotta)';

      addToCart({
        id: BUNDLE_OFFER.id,
        productId: BUNDLE_OFFER.productId,
        name: BUNDLE_OFFER.name,
        variant: BUNDLE_OFFER.variant,
        price: BUNDLE_OFFER.price,
        quantity: 1,
        image: BUNDLE_OFFER.cartImage
      });

      setTimeout(() => {
        bundleAddBtn.textContent = originalText;
        bundleAddBtn.style.background = '';
        bundleAddBtn.style.color = '';
        bundleAddBtn.style.borderColor = '';
      }, 1200);
    });
  }

  // Wire Individual Product Add buttons
  carousel.querySelectorAll('.offer-add-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.offerIndex);
      const offer = BEST_OFFERS_ITEMS[idx];
      if (!offer || !offer.inStock) return;

      const originalText = btn.textContent;
      btn.textContent = 'Added ✓';
      btn.style.background = 'var(--h2-terracotta)';
      btn.style.color = '#FFFFFF';

      addToCart({
        id: `${offer.productId}-${offer.variant}`,
        productId: offer.productId,
        name: offer.name,
        variant: offer.variant,
        price: offer.price,
        quantity: 1,
        image: offer.image
      });

      setTimeout(() => {
        btn.textContent = originalText;
        btn.style.background = '';
        btn.style.color = '';
      }, 1200);
    });
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function handleCheckout() {
  if (currentCart.length === 0) {
    openCartDrawer();
    return;
  }
  showCheckoutPage();
}

/**
 * Dedicated Shopify-style Checkout Page Navigation
 */
function showCheckoutPage() {
  if (currentCart.length === 0) {
    openCartDrawer();
    return;
  }
  closeCartDrawer();

  const mainContent = document.getElementById('mainContent');
  const detailPage = document.getElementById('productDetail');
  const checkoutPage = document.getElementById('checkoutPage');
  const bookingConfirmation = document.getElementById('bookingConfirmation');

  if (mainContent) mainContent.hidden = true;
  if (detailPage) detailPage.hidden = true;
  if (bookingConfirmation) bookingConfirmation.hidden = true;
  if (checkoutPage) checkoutPage.hidden = false;

  window.location.hash = 'checkout';
  renderCheckoutPage();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function returnToShop() {
  const mainContent = document.getElementById('mainContent');
  const detailPage = document.getElementById('productDetail');
  const checkoutPage = document.getElementById('checkoutPage');
  const bookingConfirmation = document.getElementById('bookingConfirmation');

  if (detailPage) detailPage.hidden = true;
  if (checkoutPage) checkoutPage.hidden = true;
  if (bookingConfirmation) bookingConfirmation.hidden = true;
  if (mainContent) mainContent.hidden = false;

  window.location.hash = '#collection';
  const target = document.getElementById('collection');
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

/**
 * Render Complete Dedicated Checkout Page with Razorpay Payment Section
 */
const RYAN_CURRENCY_META = {
  INR: { symbol: '₹', locale: 'en-IN', label: '₹ INR', fullName: 'Indian Rupee' },
  USD: { symbol: '$', locale: 'en-US', label: '$ USD', fullName: 'US Dollar' },
  AED: { symbol: 'د.إ ', locale: 'en-AE', label: 'د.إ AED', fullName: 'UAE Dirham' },
  GBP: { symbol: '£', locale: 'en-GB', label: '£ GBP', fullName: 'British Pound' },
  SGD: { symbol: 'S$', locale: 'en-SG', label: 'S$ SGD', fullName: 'Singapore Dollar' },
  AUD: { symbol: 'A$', locale: 'en-AU', label: 'A$ AUD', fullName: 'Australian Dollar' },
};

let ryanCurrency = (() => {
  try {
    const saved = String(localStorage.getItem('h2_currency') || 'INR').toUpperCase();
    return RYAN_CURRENCY_META[saved] ? saved : 'INR';
  } catch {
    return 'INR';
  }
})();

let ryanCurrencyConfig = {
  defaultCurrency: 'INR',
  supportedCurrencies: ['INR', 'USD', 'AED', 'GBP', 'SGD', 'AUD'],
  inrPerUsd: 92.5,
  rates: { INR: 1, USD: 92.5, AED: 25.2, GBP: 118, SGD: 71, AUD: 60 },
};

async function loadRyanCurrencyConfig() {
  try {
    const res = await fetch('/api/currency/config', { credentials: 'include' });
    if (!res.ok) return;
    const cfg = await res.json();
    if (cfg && (cfg.rates || cfg.inrPerUsd)) {
      ryanCurrencyConfig = {
        ...ryanCurrencyConfig,
        ...cfg,
        rates: { ...(ryanCurrencyConfig.rates || {}), ...(cfg.rates || {}) },
      };
      const checkoutPage = document.getElementById('checkoutPage');
      if (checkoutPage && !checkoutPage.hidden) {
        renderCheckoutPage();
      }
    }
  } catch {}
}

function convertInrToSelectedCurrency(amountInr) {
  const code = RYAN_CURRENCY_META[ryanCurrency] ? ryanCurrency : 'INR';
  const raw = Number(amountInr || 0);
  if (code === 'INR') return raw;
  const rates = ryanCurrencyConfig?.rates || {};
  const rate = Number(rates[code]) || (code === 'USD' ? Number(ryanCurrencyConfig?.inrPerUsd || 92.5) : 1);
  return Math.round((raw / rate) * 100) / 100;
}

function formatCheckoutMoney(amountInr) {
  const code = RYAN_CURRENCY_META[ryanCurrency] ? ryanCurrency : 'INR';
  const meta = RYAN_CURRENCY_META[code];
  const converted = convertInrToSelectedCurrency(amountInr);
  return meta.symbol + Number(converted || 0).toLocaleString(meta.locale, {
    minimumFractionDigits: code === 'INR' && Number.isInteger(converted) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function renderCheckoutPage() {
  const container = document.getElementById('checkoutPage');
  if (!container) return;

  const rawSubtotal = currentCart.reduce((sum, item) => sum + item.price * (item.quantity || 1), 0);
  const preMadeBundleCount = getCartPreMadeBundleCount();
  const autoBundleCount = getCartAutoBundleCount();
  const totalBundleCount = getCartTotalBundleCount();
  const unbundledBottles = getCartIndividualBottleCount();
  const unbundledMists = getCartIndividualMistCount();

  const bundleUnitDiscount = Math.max(0, getRyanPairPrice() - BUNDLE_OFFER.price);
  const bundleDiscount = roundRs(totalBundleCount * bundleUnitDiscount);
  const unbundledBottleDiscount = roundRs(unbundledBottles * RYAN_BOTTLE_DISCOUNT_RS);
  const unbundledMistDiscount = roundRs(unbundledMists * RYAN_MIST_DISCOUNT_RS);

  const hasEligibleItems = (getCartTotalBottleCount() > 0 || getCartStandaloneMistCount() > 0);
  const hasBottleInCart = getCartTotalBottleCount() > 0 || currentCart.some((item) => isStandaloneBottle(item) || isPreMadeBundle(item) || /bottle/i.test(String(item.name || item.productId || item.id || '')));
  const isCouponValid = Boolean(appliedCoupon && VALID_RYAN_CODES.includes(appliedCoupon) && hasEligibleItems);
  const ryanCustomerDiscount = isCouponValid
    ? roundRs((totalBundleCount * RYAN_BUNDLE_DISCOUNT_RS) + unbundledBottleDiscount + unbundledMistDiscount)
    : 0;

  const totalUserDiscount = bundleDiscount + ryanCustomerDiscount;

  const fullRetailSubtotal = currentCart.reduce((sum, item) => {
    const retail = isPreMadeBundle(item) ? (Number(item.originalPrice) || 34980) : item.price;
    return sum + retail * (item.quantity || 1);
  }, 0);

  const payable = Math.max(0, roundRs(fullRetailSubtotal - totalUserDiscount));
  const totalSavings = roundRs(totalUserDiscount);
  const gstIncluded = Math.max(0, roundRs(payable - Math.round(payable * 100 / 1.18) / 100));

  // Customer draft with auto-fill for authenticated user or saved guest info
  let draft = {};
  try {
    draft = JSON.parse(localStorage.getItem('h2_customer_details') || '{}');
  } catch (e) {}

  if (currentAuthUser) {
    if (!draft.email && currentAuthUser.email) draft.email = currentAuthUser.email;
    if (!draft.firstName && currentAuthUser.name) draft.firstName = currentAuthUser.name.split(' ')[0];
    if (!draft.lastName && currentAuthUser.name) draft.lastName = currentAuthUser.name.split(' ').slice(1).join(' ');
    if (!draft.phone && currentAuthUser.phone) draft.phone = currentAuthUser.phone;
    if (Array.isArray(currentAuthUser.savedAddresses) && currentAuthUser.savedAddresses.length > 0) {
      const lastAddr = currentAuthUser.savedAddresses[currentAuthUser.savedAddresses.length - 1];
      if (!draft.address && lastAddr.address) draft.address = lastAddr.address;
      if (!draft.city && lastAddr.city) draft.city = lastAddr.city;
      if (!draft.pincode && lastAddr.pincode) draft.pincode = lastAddr.pincode;
    }
  }

  const productsHtml = currentCart.map((item, idx) => {
    const isBundle = isPreMadeBundle(item);
    const linePrice = item.price;
    const qty = item.quantity || 1;
    const img = item.image || (isBundle ? 'assets/products/bottle-silver.png' : 'assets/products/card-bottle-silver.jpg');

    return `
      <div class="shopify-summary-product" data-item-idx="${idx}">
        <div class="shopify-summary-product__image">
          <img src="${img}" alt="${escapeHtml(item.name || 'H2 Product')}" />
          <span class="summary-qty-badge">${qty}</span>
        </div>
        <div class="shopify-summary-product__copy">
          <strong>${escapeHtml(item.name)}</strong>
          <small>${escapeHtml(item.variant || '')}</small>
          <div class="shopify-summary-product__stepper">
            <button class="shopify-summary-product__step-btn" type="button" data-action="checkout-qty-minus" data-idx="${idx}" aria-label="Decrease quantity">−</button>
            <span class="shopify-summary-product__step-qty">${qty}</span>
            <button class="shopify-summary-product__step-btn" type="button" data-action="checkout-qty-plus" data-idx="${idx}" aria-label="Increase quantity">+</button>
          </div>
        </div>
        <div class="shopify-summary-product__right">
          <div class="shopify-summary-product__price">
            ${formatCheckoutMoney(linePrice * qty)}
          </div>
          <button type="button" class="shopify-summary-product__remove" data-action="checkout-remove-item" data-idx="${idx}" title="Remove item" aria-label="Remove ${escapeHtml(item.name || 'item')}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg></button>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="shopify-checkout-nav-bar">
      <div class="shopify-checkout-breadcrumbs">
        <span>Cart</span>
        <span>&rsaquo;</span>
        <span class="is-active">Delivery &amp; Payment</span>
      </div>
      <a href="#collection" class="shopify-checkout-return-link" data-action="return-to-shop">
        &larr; Return to Store
      </a>
    </div>

    <div class="shopify-checkout__inner">
      <form id="shopifyCheckoutForm" class="shopify-checkout-form" novalidate>
        <!-- Contact Section -->
        <section class="shopify-section shopify-section--contact">
          <div class="shopify-section__head">
            <h1 id="checkoutPageTitle">Contact Information</h1>
          </div>

          ${currentAuthUser ? `
            <div class="shopify-checkout-auth-banner signed-in">
              <span>Signed in as <strong>${escapeHtml(currentAuthUser.name || 'Customer')}</strong> ${currentAuthUser.email ? `(${escapeHtml(currentAuthUser.email)})` : ''}</span>
              <button type="button" class="shopify-auth-link" id="checkoutSignOutPrompt">Switch account / Sign out</button>
            </div>
          ` : `
            <div class="shopify-checkout-auth-banner">
              <span>Have an account? <button type="button" class="shopify-auth-link" id="checkoutSignInPrompt">Sign in for faster checkout</button></span>
              <span>· Or continue below as guest</span>
            </div>
          `}

          <div class="shopify-field shopify-field--wide">
            <label class="shopify-field-label" for="checkoutCustEmail">Email Address <span class="req">*</span></label>
            <input type="email" id="checkoutCustEmail" name="email" value="${escapeHtml(draft.email || '')}" placeholder="name@example.com" required autocomplete="email" />
            <span class="shopify-field-hint">Your Razorpay receipt and tracking details will be sent here.</span>
          </div>
          <label class="shopify-check">
            <input type="checkbox" id="checkoutEmailOffers" name="emailOffers" checked />
            <span>Email me with exclusive wellness updates &amp; offers</span>
          </label>
        </section>

        <!-- Delivery Section -->
        <section class="shopify-section shopify-section--delivery">
          <div class="shopify-section__head">
            <h2>Delivery Address</h2>
          </div>
          <div class="shopify-field-grid">
            <div class="shopify-field shopify-field--wide">
              <label class="shopify-field-label" for="checkoutCountry">Country / Region <span class="req">*</span></label>
              <select id="checkoutCountry" name="country">
                <option value="India" selected>India</option>
                <option value="United States">United States</option>
                <option value="United Arab Emirates">United Arab Emirates</option>
                <option value="United Kingdom">United Kingdom</option>
                <option value="Singapore">Singapore</option>
                <option value="Canada">Canada</option>
              </select>
            </div>
            <div class="shopify-field">
              <label class="shopify-field-label" for="checkoutCustFirstName">First Name <span class="req">*</span></label>
              <input type="text" id="checkoutCustFirstName" name="firstName" value="${escapeHtml(draft.firstName || draft.name?.split(' ')[0] || '')}" placeholder="e.g. Rahul" required autocomplete="given-name" />
            </div>
            <div class="shopify-field">
              <label class="shopify-field-label" for="checkoutCustLastName">Last Name <span class="req">*</span></label>
              <input type="text" id="checkoutCustLastName" name="lastName" value="${escapeHtml(draft.lastName || draft.name?.split(' ').slice(1).join(' ') || '')}" placeholder="e.g. Sharma" required autocomplete="family-name" />
            </div>
            <div class="shopify-field shopify-field--wide">
              <label class="shopify-field-label" for="checkoutCustAddress">Address <span class="req">*</span></label>
              <input type="text" id="checkoutCustAddress" name="address" value="${escapeHtml(draft.address || '')}" placeholder="House / Flat / Street address" required autocomplete="street-address" />
            </div>
            <div class="shopify-field shopify-field--wide">
              <label class="shopify-field-label" for="checkoutCustApartment">Apartment, suite, etc. (optional)</label>
              <input type="text" id="checkoutCustApartment" name="apartment" value="${escapeHtml(draft.apartment || '')}" placeholder="Apartment, unit, floor" autocomplete="address-line2" />
            </div>
            <div class="shopify-field">
              <label class="shopify-field-label" for="checkoutCustCity">City <span class="req">*</span></label>
              <input type="text" id="checkoutCustCity" name="city" value="${escapeHtml(draft.city || '')}" placeholder="City" required autocomplete="address-level2" />
            </div>
            <div class="shopify-field">
              <label class="shopify-field-label" for="checkoutCustPincode">PIN Code <span class="req">*</span></label>
              <input type="text" id="checkoutCustPincode" name="pincode" value="${escapeHtml(draft.pincode || '')}" placeholder="6-digit PIN code" maxlength="6" inputmode="numeric" required autocomplete="postal-code" />
            </div>
            <div class="shopify-field shopify-field--wide">
              <label class="shopify-field-label" for="checkoutCustPhone">Phone Number <span class="req">*</span></label>
              <input type="tel" id="checkoutCustPhone" name="phone" value="${escapeHtml(draft.phone || '')}" placeholder="10-digit mobile number" maxlength="10" inputmode="numeric" required autocomplete="tel" />
              <span class="shopify-field-hint">Required for order verification and courier delivery tracking.</span>
            </div>
            <div class="shopify-field shopify-field--wide">
              <label class="shopify-field-label" for="checkoutCustAltPhone">Alternate Mobile Number (optional)</label>
              <input type="tel" id="checkoutCustAltPhone" name="alternatePhone" value="${escapeHtml(draft.alternatePhone || '')}" placeholder="Alternate 10-digit mobile number (optional)" maxlength="10" inputmode="numeric" autocomplete="tel" />
            </div>
            <div class="shopify-field shopify-field--wide">
              <span class="shopify-field-label">Address Label</span>
              <div role="radiogroup" aria-label="Address label" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px;">
                ${['Home', 'Office', 'Other'].map((labelOpt) => {
                  const activeLabel = ['Home', 'Office', 'Other'].includes(draft.addressType) ? draft.addressType : 'Home';
                  const checked = activeLabel === labelOpt;
                  return `<label style="display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border:1px solid ${checked ? '#AE5431' : '#D8CFC2'};background:${checked ? '#FFF7ED' : '#FFFFFF'};border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;"><input type="radio" name="addressType" value="${labelOpt}" ${checked ? 'checked' : ''} /><span>${labelOpt}</span></label>`;
                }).join('')}
              </div>
            </div>
          </div>
          <label class="shopify-check">
            <input type="checkbox" id="checkoutSaveInfo" name="saveInfo" checked />
            <span>Save this information for next time</span>
          </label>
        </section>

        <!-- Shipping Method -->
        <section class="shopify-section shopify-section--shipping">
          <div class="shopify-section__head">
            <h2>Shipping Method</h2>
          </div>
          <div class="shopify-shipping-box">
            <div class="shipping-icon-wrap" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="M1 3h15v13H1z"></path>
                <path d="M16 8h4l3 3v5h-7V8z"></path>
                <circle cx="5.5" cy="18.5" r="2.5"></circle>
                <circle cx="18.5" cy="18.5" r="2.5"></circle>
              </svg>
            </div>
            <div>
              <p>Free Standard Shipping across India (3–5 business days)</p>
            </div>
            <strong class="shipping-free">FREE</strong>
          </div>
        </section>

        <!-- Dedicated Razorpay Payment Section -->
        <section class="shopify-section shopify-section--payment">
          <div class="shopify-section__head">
            <h2>Payment Gateway</h2>
          </div>
          <p class="shopify-payment-sub">All transactions are encrypted and processed securely by Razorpay.</p>
          <div class="shopify-payment-box">
            <label class="shopify-payment-option">
              <div class="shopify-payment-option-left">
                <input type="radio" name="paymentMethod" value="razorpay" checked />
                <span class="shopify-payment-name">Razorpay (Cards, UPI, NetBanking, Wallets)</span>
              </div>
              <strong class="shopify-payment-badge">Razorpay</strong>
            </label>
            <div class="shopify-payment-gateway-note">
              <div class="payment-note-icon">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1B7A42" stroke-width="2">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
                </svg>
              </div>
              <div>
                <p>After clicking <strong>Continue to Payment</strong>, you will complete your purchase securely via Razorpay with <strong>UPI (GPay, PhonePe, Paytm), Credit &amp; Debit Cards, NetBanking, or Wallets</strong>.</p>
                <div class="shopify-payment-methods-logos">
                  <span class="payment-method-pill">UPI</span>
                  <span class="payment-method-pill">Google Pay</span>
                  <span class="payment-method-pill">PhonePe</span>
                  <span class="payment-method-pill">Paytm</span>
                  <span class="payment-method-pill">Visa / Mastercard / RuPay</span>
                  <span class="payment-method-pill">NetBanking (50+ Banks)</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <div id="checkoutFormErrorMessage" class="checkout-error-msg" hidden style="margin-bottom:14px;color:#C0392B;font-weight:600;font-size:13px;"></div>

        <div class="shopify-checkout-actions">
          <button type="submit" class="shopify-pay-button" id="shopifyPayBtn">
            <span>CONTINUE TO PAYMENT (${formatCheckoutMoney(payable)})</span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <line x1="5" y1="12" x2="19" y2="12"></line>
              <polyline points="12 5 19 12 12 19"></polyline>
            </svg>
          </button>
          <a href="#collection" class="shopify-continue-button" data-action="return-to-shop">
            RETURN TO SHOP
          </a>
        </div>

        <div class="shopify-checkout-policies">
          By placing your order, you agree to our 
          <a href="#policy-terms" data-ryan-policy="terms">Terms of Service</a>, 
          <a href="#policy-privacy" data-ryan-policy="privacy">Privacy Policy</a>, and 
          <a href="#policy-refund" data-ryan-policy="refund">Warranty Policy</a>.
        </div>
      </form>

      <!-- Right Column: Order Summary Aside -->
      <aside class="shopify-summary" aria-label="Order Summary">
        <div class="shopify-summary__header">
          <h2>Order summary</h2>
          <div class="checkout-currency-dropdown" id="checkoutCurrencyDropdown">
            <button type="button" class="checkout-currency-trigger" id="checkoutCurrencyTrigger" aria-haspopup="listbox" aria-expanded="false" aria-label="Select display currency">
              <span class="checkout-currency-trigger__code">${escapeHtml((RYAN_CURRENCY_META[ryanCurrency] || RYAN_CURRENCY_META.INR).label)}</span>
              <svg class="checkout-currency-trigger__chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </button>
            <div class="checkout-currency-menu" id="checkoutCurrencyMenu" role="listbox" aria-label="Currency options" hidden>
              ${(ryanCurrencyConfig.supportedCurrencies || Object.keys(RYAN_CURRENCY_META)).filter((code) => Boolean(RYAN_CURRENCY_META[code])).map((code) => {
                const meta = RYAN_CURRENCY_META[code];
                const isActive = ryanCurrency === code;
                return `
                  <button type="button" role="option" aria-selected="${isActive ? 'true' : 'false'}" class="checkout-currency-option ${isActive ? 'is-active' : ''}" data-currency="${escapeHtml(code)}">
                    <span class="checkout-currency-option__text"><strong>${escapeHtml(meta.label)}</strong> – ${escapeHtml(meta.fullName)}</span>
                    ${isActive ? '<span class="checkout-currency-option__check" aria-hidden="true">✓</span>' : ''}
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        </div>

        <div class="shopify-summary-products">
          ${productsHtml}
        </div>

        <div class="shopify-pricing">
          ${hasBottleInCart ? `
            <div class="shopify-disclaimer-box shopify-summary-disclaimer">
              <strong>Bottle Color Disclaimer:</strong> Bottle color availability may vary slightly depending on stock. All products are authentic and backed by H2 House of Health warranty.
            </div>
          ` : ''}
          <div class="shopify-price-row">
            <span>Original subtotal</span>
            <strong>${formatCheckoutMoney(fullRetailSubtotal)}</strong>
          </div>
          ${bundleDiscount > 0 ? `
            <div class="shopify-price-row shopify-price-row--discount">
              <span>Bottle + Mist Bundle discount (${totalBundleCount} bundle${totalBundleCount > 1 ? 's' : ''})</span>
              <strong>−${formatCheckoutMoney(bundleDiscount)}</strong>
            </div>
          ` : ''}
          ${ryanCustomerDiscount > 0 ? `
            <div class="shopify-price-row shopify-price-row--discount">
              <span>Ryan's offer (${appliedCoupon})</span>
              <strong>−${formatCheckoutMoney(ryanCustomerDiscount)}</strong>
            </div>
          ` : (appliedCoupon ? `
            <div class="shopify-price-row shopify-price-row--discount" style="opacity:0.85;">
              <span>Ryan's offer (₹1,149 Bottle / ₹599 Mist / ₹1,748 Bundle)</span>
              <strong>${formatCheckoutMoney(0)}</strong>
            </div>
          ` : '')}
          <div class="shopify-price-row">
            <span>Shipping</span>
            <strong style="color:#1B7A42;">FREE</strong>
          </div>
          <div class="shopify-price-row">
            <span>Tax (GST 18% included)</span>
            <strong>${formatCheckoutMoney(gstIncluded)}</strong>
          </div>
        </div>

        ${totalSavings > 0 ? `
          <div class="shopify-savings-breakdown">
            <span class="shopify-savings-breakdown__title">Discounts &amp; Savings</span>
            ${bundleDiscount > 0 ? `
              <div class="shopify-savings-breakdown__row">
                <div>
                  <strong>Bottle + Mist Bundle</strong>
                  <small>${BUNDLE_OFFER.savingsPercent || 'Bundle Savings'} (${totalBundleCount} bundle${totalBundleCount > 1 ? 's' : ''})</small>
                </div>
                <strong>${formatCheckoutMoney(bundleDiscount)}</strong>
              </div>
            ` : ''}
            ${ryanCustomerDiscount > 0 ? `
              <div class="shopify-savings-breakdown__row">
                <div>
                  <strong>Ryan Fernando Discount (${appliedCoupon})</strong>
                  <small>₹1,149 off Bottle · ₹599 off Mist · ₹1,748 off Bundle</small>
                </div>
                <strong>${formatCheckoutMoney(ryanCustomerDiscount)}</strong>
              </div>
            ` : ''}
            <div class="shopify-savings-breakdown__total">
              <span>Total Savings</span>
              <strong>${formatCheckoutMoney(totalSavings)}</strong>
            </div>
          </div>
        ` : ''}

        <div class="shopify-total">
          <span>Total</span>
          <strong><small>${escapeHtml(ryanCurrency)}</small>${formatCheckoutMoney(payable)}</strong>
          ${ryanCurrency !== 'INR' ? `<p class="shopify-total__fx">${ryanCurrency === 'USD' ? `Approx. ${formatCheckoutMoney(payable)} USD · Base ₹${formatRs(payable)}` : `Approx. ${formatCheckoutMoney(payable)} ${escapeHtml(ryanCurrency)} · Final payment will be charged in INR (₹${formatRs(payable)})`}</p>` : ''}
        </div>

        <div class="shopify-trust">
          <div class="shopify-trust-item">
            <div class="shopify-trust-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"></path></svg>
            </div>
            <span class="shopify-trust-text">100% Authentic<br>Products</span>
          </div>
          <div class="shopify-trust-item">
            <div class="shopify-trust-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
            </div>
            <span class="shopify-trust-text">256-Bit SSL<br>Razorpay Secure</span>
          </div>
          <div class="shopify-trust-item">
            <div class="shopify-trust-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 3h15v13H1z"></path><path d="M16 8h4l3 3v5h-7V8z"></path><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
            </div>
            <span class="shopify-trust-text">Fast &amp; Reliable<br>Delivery</span>
          </div>
          <div class="shopify-trust-item">
            <div class="shopify-trust-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>
            </div>
            <span class="shopify-trust-text">H2 Quality<br>Promise</span>
          </div>
        </div>
      </aside>
    </div>
  `;

  bindCheckoutPageEvents();
}

/**
 * Event Bindings for Checkout Page
 */
function bindCheckoutPageEvents() {
  const container = document.getElementById('checkoutPage');
  if (!container) return;

  // Currency Dropdown
  const currencyDropdown = container.querySelector('#checkoutCurrencyDropdown');
  const currencyTrigger = container.querySelector('#checkoutCurrencyTrigger');
  const currencyMenu = container.querySelector('#checkoutCurrencyMenu');
  const closeCurrencyMenu = () => {
    if (!currencyMenu || !currencyTrigger || !currencyDropdown) return;
    currencyMenu.hidden = true;
    currencyTrigger.setAttribute('aria-expanded', 'false');
    currencyDropdown.classList.remove('is-open');
  };
  currencyTrigger?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!currencyMenu) return;
    const willOpen = currencyMenu.hidden;
    currencyMenu.hidden = !willOpen;
    currencyTrigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    currencyDropdown?.classList.toggle('is-open', willOpen);
  });
  container.querySelectorAll('.checkout-currency-option').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const curr = String(btn.dataset.currency || '').toUpperCase();
      closeCurrencyMenu();
      if (curr && RYAN_CURRENCY_META[curr]) {
        ryanCurrency = curr;
        try { localStorage.setItem('h2_currency', curr); } catch {}
        renderCheckoutPage();
      }
    });
  });
  if (!window.__ryanCurrencyDropdownOutsideBound) {
    window.__ryanCurrencyDropdownOutsideBound = true;
    document.addEventListener('click', (e) => {
      const activeDropdown = document.getElementById('checkoutCurrencyDropdown');
      const activeMenu = document.getElementById('checkoutCurrencyMenu');
      const activeTrigger = document.getElementById('checkoutCurrencyTrigger');
      if (!activeDropdown || !activeMenu || activeMenu.hidden) return;
      if (!activeDropdown.contains(e.target)) {
        activeMenu.hidden = true;
        activeTrigger?.setAttribute('aria-expanded', 'false');
        activeDropdown.classList.remove('is-open');
      }
    });
  }

  // Return to Shop links
  container.querySelectorAll('[data-action="return-to-shop"]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      returnToShop();
    });
  });

  // Auth Prompts on Checkout Page
  const signInPrompt = container.querySelector('#checkoutSignInPrompt');
  if (signInPrompt) {
    signInPrompt.addEventListener('click', (e) => {
      e.preventDefault();
      openAuthModal('signin');
    });
  }

  const signOutPrompt = container.querySelector('#checkoutSignOutPrompt');
  if (signOutPrompt) {
    signOutPrompt.addEventListener('click', (e) => {
      e.preventDefault();
      handleSignOut();
    });
  }

  // Quantity Steppers
  container.querySelectorAll('[data-action="checkout-qty-plus"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      if (currentCart[idx]) {
        currentCart[idx].quantity = (currentCart[idx].quantity || 1) + 1;
        saveCart(currentCart);
        renderCheckoutPage();
      }
    });
  });

  container.querySelectorAll('[data-action="checkout-qty-minus"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      if (currentCart[idx]) {
        if ((currentCart[idx].quantity || 1) > 1) {
          currentCart[idx].quantity -= 1;
        } else {
          currentCart.splice(idx, 1);
        }
        saveCart(currentCart);
        updateCartCounters();
        if (currentCart.length === 0) {
          returnToShop();
        } else {
          renderCheckoutPage();
        }
      }
    });
  });

  container.querySelectorAll('[data-action="checkout-remove-item"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      if (currentCart[idx]) {
        currentCart.splice(idx, 1);
        saveCart(currentCart);
        updateCartCounters();
        if (currentCart.length === 0) {
          returnToShop();
        } else {
          renderCheckoutPage();
        }
      }
    });
  });

  // Coupon Apply & Remove
  const couponInput = container.querySelector('#checkoutCouponInput');
  const applyBtn = container.querySelector('#checkoutCouponApplyBtn');
  const removeBtn = container.querySelector('#checkoutCouponRemoveBtn');

  if (applyBtn && couponInput) {
    applyBtn.addEventListener('click', () => {
      const code = couponInput.value.trim().toUpperCase();
      if (!code) return;
      if (VALID_RYAN_CODES.includes(code)) {
        appliedCoupon = code;
        localStorage.setItem('h2_applied_coupon', code);
        renderCheckoutPage();
      } else {
        const msg = container.querySelector('#checkoutCouponMsg');
        if (msg) {
          msg.textContent = 'Invalid coupon code. Try RYANH2.';
          msg.className = 'shopify-coupon__message is-error';
          msg.hidden = false;
        }
      }
    });
  }

  if (removeBtn) {
    removeBtn.addEventListener('click', () => {
      appliedCoupon = null;
      localStorage.removeItem('h2_applied_coupon');
      renderCheckoutPage();
    });
  }

  container.querySelectorAll('[data-ryan-policy]').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const key = link.getAttribute('data-ryan-policy');
      if (key) openRyanPolicyModal(key);
    });
  });

  // Form Submit -> Initiate Razorpay Checkout
  const form = container.querySelector('#shopifyCheckoutForm');
  if (form) {
    ['#checkoutCustFirstName', '#checkoutCustLastName'].forEach((sel) => {
      const inp = form.querySelector(sel);
      if (inp) {
        inp.addEventListener('input', (e) => {
          e.target.value = String(e.target.value || '').replace(/[^A-Za-z\s]/g, '');
        });
      }
    });
    ['#checkoutCustPhone', '#checkoutCustAltPhone'].forEach((sel) => {
      const phoneInp = form.querySelector(sel);
      if (phoneInp) {
        phoneInp.addEventListener('input', (e) => {
          e.target.value = String(e.target.value || '').replace(/\D/g, '').slice(0, 10);
        });
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();

      const errorMsg = container.querySelector('#checkoutFormErrorMessage');
      const submitBtn = container.querySelector('#shopifyPayBtn');

      const firstName = (container.querySelector('#checkoutCustFirstName')?.value || '').replace(/[^A-Za-z\s]/g, '').trim();
      const lastName = (container.querySelector('#checkoutCustLastName')?.value || '').replace(/[^A-Za-z\s]/g, '').trim();
      const name = `${firstName} ${lastName}`.trim();
      const email = container.querySelector('#checkoutCustEmail')?.value.trim() || '';
      const address = container.querySelector('#checkoutCustAddress')?.value.trim() || '';
      const apartment = container.querySelector('#checkoutCustApartment')?.value.trim() || '';
      const city = container.querySelector('#checkoutCustCity')?.value.trim() || '';
      const pincode = container.querySelector('#checkoutCustPincode')?.value.trim() || '';
      const phone = container.querySelector('#checkoutCustPhone')?.value.trim() || '';
      const alternatePhone = container.querySelector('#checkoutCustAltPhone')?.value.trim() || '';
      const addressType = container.querySelector('input[name="addressType"]:checked')?.value || 'Home';

      if (!firstName || !lastName || !email || !address || !city || !pincode || !phone) {
        if (errorMsg) {
          errorMsg.textContent = 'Please fill in all required delivery fields.';
          errorMsg.hidden = false;
        }
        return;
      }

      if (!/^[A-Za-z]+(?:\s+[A-Za-z]+)*$/.test(firstName) || !/^[A-Za-z]+(?:\s+[A-Za-z]+)*$/.test(lastName)) {
        if (errorMsg) {
          errorMsg.textContent = 'First and last name should contain alphabetic characters only.';
          errorMsg.hidden = false;
        }
        return;
      }

      const cleanPhone = phone.replace(/\D/g, '');
      if (!/^[6-9]\d{9}$/.test(cleanPhone) || /^(\d)\1{9}$/.test(cleanPhone)) {
        if (errorMsg) {
          errorMsg.textContent = 'Please enter a valid 10-digit Indian mobile number.';
          errorMsg.hidden = false;
        }
        return;
      }

      const cleanAltPhone = alternatePhone.replace(/\D/g, '');
      if (cleanAltPhone && (!/^[6-9]\d{9}$/.test(cleanAltPhone) || /^(\d)\1{9}$/.test(cleanAltPhone))) {
        if (errorMsg) {
          errorMsg.textContent = 'Please enter a valid 10-digit alternate mobile number.';
          errorMsg.hidden = false;
        }
        return;
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        if (errorMsg) {
          errorMsg.textContent = 'Please enter a valid email address.';
          errorMsg.hidden = false;
        }
        return;
      }

      if (errorMsg) errorMsg.hidden = true;

      const country = document.getElementById('checkoutCountry')?.value || 'India';
      const customer = { name, firstName, lastName, phone: cleanPhone, alternatePhone: cleanAltPhone, addressType, email, address, apartment, city, pincode, country };
      try {
        localStorage.setItem('h2_customer_details', JSON.stringify(customer));
      } catch (err) {}

      await startRazorpayCheckout(customer, submitBtn, errorMsg);
    });
  }
}

/**
 * Resolve real merch variant IDs (bottle / mist) from the catalogue API and expand the cart into
 * the line items /api/merch/checkout expects. A pre-made bundle becomes one bottle + one mist so the
 * server prices bundles, extra bottles and extra mists with the same Ryan rules.
 */
async function buildMerchCheckoutItems(cart) {
  const res = await fetch('/api/merch/products', { credentials: 'include' });
  if (!res.ok) throw new Error('Unable to load product catalogue. Please try again.');
  const products = await res.json();
  const bottle = findStandaloneRyanCatalogProduct(products, {
    productId: 11,
    slug: 'h2-water-bottle',
    category: 'bottles',
    namePattern: /bottle/i,
  });
  const mist = findStandaloneRyanCatalogProduct(products, {
    productId: 12,
    slug: 'h2-mist-spray',
    category: 'sprays',
    namePattern: /(mist|spray)/i,
  });
  const pickVariant = (product, label) => {
    const variants = ((product && product.variants) || []).filter((v) => Number(v.isActive ?? 1) === 1 && !v.deletedAt);
    const wanted = String(label || '').toLowerCase();
    return variants.find((v) => wanted && String(v.color || '').toLowerCase() === wanted && wanted.length) || variants[0] || null;
  };
  const merged = new Map();
  const add = (product, label, qty) => {
    const variant = pickVariant(product, label);
    if (!variant) throw new Error('This product is currently unavailable.');
    merged.set(variant.id, (merged.get(variant.id) || 0) + qty);
  };
  for (const item of cart) {
    const qty = Number(item.quantity) || 1;
    const variantName = String(item.variant || '');
    if (isPreMadeBundle(item)) {
      const [bottleColor, mistColor] = variantName.split('+').map((part) => part.replace(/bottle|mist/i, '').trim());
      add(bottle, bottleColor, qty);
      add(mist, mistColor, qty);
    } else if (isStandaloneBottle(item)) {
      add(bottle, variantName, qty);
    } else if (isStandaloneMist(item)) {
      add(mist, variantName, qty);
    } else {
      throw new Error(`${item.name} is not available for online checkout yet.`);
    }
  }
  return Array.from(merged, ([variantId, quantity]) => ({ variantId, quantity }));
}

/**
 * Launch Razorpay Standard Checkout for the Dedicated Checkout Page
 */
async function startRazorpayCheckout(customer, submitBtn, errorMsg) {
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span>Connecting to Razorpay...</span>';
  }

  try {
    const enrichedCustomer = {
      ...customer,
      userId: currentAuthUser ? currentAuthUser.id : null,
      isGuest: !currentAuthUser || Boolean(currentAuthUser.isGuest)
    };

    const authToken = currentAuthToken || localStorage.getItem('h2_auth_token') || '';
    const checkoutHeaders = { 'Content-Type': 'application/json' };
    if (authToken) checkoutHeaders['Authorization'] = `Bearer ${authToken}`;
    const checkoutItems = await buildMerchCheckoutItems(currentCart);
    const orderRes = await fetch('/api/merch/checkout', {
      method: 'POST',
      credentials: 'include',
      headers: checkoutHeaders,
      body: JSON.stringify({
        items: checkoutItems,
        landingPage: 'ryan',
        currency: ryanCurrency || 'INR',
        customer: { name: customer.name, email: customer.email, phone: customer.phone },
        address: {
          label: customer.addressType || 'Home',
          addressType: customer.addressType || 'Home',
          recipientName: customer.name,
          phone: customer.phone,
          alternatePhone: customer.alternatePhone || '',
          line1: customer.address,
          line2: customer.apartment || '',
          city: customer.city,
          postalCode: customer.pincode,
          country: customer.country || 'India'
        }
      })
    });

    const orderData = await orderRes.json().catch(() => ({}));
    if (!orderRes.ok || !orderData.razorpayOrderId) {
      throw new Error(orderData.error || orderData.message || 'Failed to initialize payment.');
    }
    const payableRupees = orderData.originalInrAmount != null
      ? Number(orderData.originalInrAmount)
      : (Number(orderData.amount || 0) / 100);
    orderData.payableRupees = payableRupees;

    if (typeof Razorpay === 'undefined') {
      throw new Error('Razorpay SDK is loading. Please check your internet connection.');
    }

    const rzp = new Razorpay({
      key: orderData.razorpayKeyId,
      amount: orderData.amount,
      currency: orderData.currency || 'INR',
      name: 'H2 House of Health',
      description: 'Ryan Fernando × H2 Order',
      order_id: orderData.razorpayOrderId,
      prefill: {
        name: customer.name,
        email: customer.email,
        contact: customer.phone,
      },
      notes: {
        delivery_address: `${customer.address}, ${customer.city} - ${customer.pincode}`,
      },
      theme: {
        color: '#AE5431',
      },
      handler: async function (response) {
        if (submitBtn) submitBtn.innerHTML = '<span>Verifying payment...</span>';

        try {
          const verifyToken = currentAuthToken || localStorage.getItem('h2_auth_token') || '';
          const verifyHeaders = { 'Content-Type': 'application/json' };
          if (verifyToken) verifyHeaders['Authorization'] = `Bearer ${verifyToken}`;
          const verifyRes = await fetch('/api/merch/verify-payment', {
            method: 'POST',
            credentials: 'include',
            headers: verifyHeaders,
            body: JSON.stringify({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              order_number: orderData.orderNumber
            })
          });

          const verifyData = await verifyRes.json().catch(() => ({}));
          if (verifyRes.ok) {
            currentCart = [];
            saveCart(currentCart);
            showBookingConfirmation({
              paymentId: response.razorpay_payment_id,
              orderId: orderData.orderNumber || response.razorpay_order_id,
              amount: orderData.payableRupees,
              customer
            });
          } else {
            alert('Payment verification error: ' + (verifyData.error || verifyData.message || 'Please contact H2 support.'));
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.innerHTML = `<span>Proceed to Pay (₹${formatRs(orderData.payableRupees)})</span>`;
            }
          }
        } catch (err) {
          console.error('[Payment Verification Error]:', err);
          alert('Network error verifying payment. Please contact H2 support with payment ID: ' + response.razorpay_payment_id);
        }
      },
      modal: {
        ondismiss: function () {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = `<span>CONTINUE TO PAYMENT (₹${formatRs(orderData.payableRupees)})</span>`;
          }
        }
      }
    });

    rzp.on('payment.failed', function (resp) {
      console.error('[Razorpay Payment Failed]:', resp.error);
      if (errorMsg) {
        errorMsg.textContent = `Payment Failed: ${resp.error.description || 'Transaction cancelled or declined.'}`;
        errorMsg.hidden = false;
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `<span>Retry Payment (₹${formatRs(orderData.payableRupees)})</span>`;
      }
    });

    rzp.open();
  } catch (err) {
    console.error('[Checkout Error]:', err);
    if (errorMsg) {
      errorMsg.textContent = err.message || 'Payment service error. Please try again.';
      errorMsg.hidden = false;
    }
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = '<span>CONTINUE TO PAYMENT</span>';
    }
  }
}

/**
 * Display Confirmed Order Page (Shown after verified Razorpay payment)
 */
function showBookingConfirmation(confirmation) {
  const mainContent = document.getElementById('mainContent');
  const checkoutPage = document.getElementById('checkoutPage');
  const bookingConfirmation = document.getElementById('bookingConfirmation');

  if (mainContent) mainContent.hidden = true;
  if (checkoutPage) checkoutPage.hidden = true;

  if (bookingConfirmation) {
    bookingConfirmation.hidden = false;
    bookingConfirmation.innerHTML = `
      <div class="booking-confirmation__inner">
        <div class="booking-success-icon" aria-hidden="true">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20 6L9 17l-5-5"></path>
          </svg>
        </div>
        <h1>Order Confirmed!</h1>
        <p class="booking-sub">Thank you for your order, ${escapeHtml(confirmation.customer?.name || 'Valued Customer')}. Your hydrogen wellness journey begins now.</p>
        <div class="booking-order-card">
          <div class="booking-order-row">
            <span class="label">Payment ID:</span>
            <span class="val" id="confirmPaymentId">${escapeHtml(confirmation.paymentId || 'N/A')}</span>
          </div>
          <div class="booking-order-row">
            <span class="label">Order ID:</span>
            <span class="val" id="confirmOrderId">${escapeHtml(confirmation.orderId || 'N/A')}</span>
          </div>
          <div class="booking-order-row">
            <span class="label">Amount Paid:</span>
            <span class="val" id="confirmAmountPaid">₹${formatRs(Number(confirmation.amount || 0))}</span>
          </div>
          <div class="booking-order-row">
            <span class="label">Shipping Destination:</span>
            <span class="val" id="confirmShippingDestination">${escapeHtml(confirmation.customer?.address || '')}, ${escapeHtml(confirmation.customer?.city || '')} (${escapeHtml(confirmation.customer?.pincode || '')})</span>
          </div>
          <div class="booking-order-row">
            <span class="label">Payment Method:</span>
            <span class="val" id="confirmPaymentMethod" style="color:#0C2340;font-weight:800;">Razorpay Secure</span>
          </div>
        </div>
        <button type="button" class="btn btn-primary" id="confirmContinueShoppingBtn">
          Continue Shopping
        </button>
      </div>
    `;

    const continueBtn = document.getElementById('confirmContinueShoppingBtn');
    if (continueBtn) {
      continueBtn.addEventListener('click', () => {
        returnToShop();
      });
    }
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Backward compatibility helpers
function openCheckoutDeliveryModal() { showCheckoutPage(); }
function closeCheckoutDeliveryModal() { returnToShop(); }
function openOrderSuccessModal(paymentId, orderId, amount, customer) {
  showBookingConfirmation({ paymentId, orderId, amount, customer });
}
function closeOrderSuccessModal() { returnToShop(); }
function initRazorpayCheckout() {
  function syncCheckoutWithHash() {
    if (window.location.hash === '#checkout') {
      showCheckoutPage();
    } else {
      const checkoutPage = document.getElementById('checkoutPage');
      if (checkoutPage && !checkoutPage.hidden) {
        const mainContent = document.getElementById('mainContent');
        const bookingConfirmation = document.getElementById('bookingConfirmation');
        checkoutPage.hidden = true;
        if (bookingConfirmation) bookingConfirmation.hidden = true;
        if (mainContent) mainContent.hidden = false;

        const hash = window.location.hash.replace(/^#/, '');
        if (hash) {
          const target = document.getElementById(hash);
          if (target) {
            requestAnimationFrame(() => {
              target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
          }
        }
      }
    }
  }

  window.addEventListener('hashchange', syncCheckoutWithHash);
}

/* ==========================================================================
   SECTION 3: VARIANT SELECTORS & ADD TO CART INTEGRATION
   ========================================================================== */
/**
 * Variant Selection & Image Swapping Logic
 */
function initVariantSelectors() {
  const productCards = document.querySelectorAll('.product-card');

  productCards.forEach((card) => {
    const swatches = card.querySelectorAll('.swatch-btn');
    const mainImg = card.querySelector('.product-card-img');
    const ctaBtn = card.querySelector('.btn-card-cta');
    const stockBadge = card.querySelector('.out-of-stock-badge');
    const productKey = card.dataset.product;

    swatches.forEach((swatch) => {
      swatch.addEventListener('click', () => {
        if (swatch.classList.contains('active')) return;

        // Update active swatch state
        swatches.forEach((s) => {
          s.classList.remove('active');
          s.setAttribute('aria-checked', 'false');
        });
        swatch.classList.add('active');
        swatch.setAttribute('aria-checked', 'true');

        // Swap main product image
        const newImgSrc = swatch.dataset.img;
        const newAlt = swatch.dataset.alt;
        if (mainImg && newImgSrc) {
          mainImg.style.opacity = '0.3';
          mainImg.style.transform = 'scale(0.97)';
          setTimeout(() => {
            mainImg.src = newImgSrc;
            if (newAlt) mainImg.alt = newAlt;
            mainImg.style.opacity = '1';
            mainImg.style.transform = 'scale(1)';
          }, 120);
        }

        // Check stock state
        const inStock = swatch.dataset.inStock === 'true';

        if (ctaBtn) {
          const ctaText = ctaBtn.querySelector('.cta-text');
          const ctaArrow = ctaBtn.querySelector('.cta-arrow');

          if (inStock) {
            ctaBtn.disabled = false;
            ctaBtn.removeAttribute('aria-disabled');
            ctaBtn.classList.remove('btn-sold-out');
            if (ctaText) ctaText.textContent = 'Add to Cart';
            if (ctaArrow) ctaArrow.style.display = 'inline';
            if (stockBadge) stockBadge.style.display = 'none';
          } else {
            ctaBtn.disabled = true;
            ctaBtn.setAttribute('aria-disabled', 'true');
            ctaBtn.classList.add('btn-sold-out');
            if (ctaText) ctaText.textContent = 'Out of Stock';
            if (ctaArrow) ctaArrow.style.display = 'none';
            if (stockBadge) stockBadge.style.display = 'inline-block';
          }
        }

        // Sync with In-Card Product Feature Gallery
        const selectedVariant = swatch.dataset.variant;
        if (productKey && selectedVariant) {
          updateCardFeatures(productKey, selectedVariant);
        }
      });
    });
  });
}

/**
 * Add to Cart Button Feedback & Cart Integration
 */
function initAddToCartActions() {
  const bottleBtn = document.getElementById('bottleAddToCartBtn');
  const mistBtn = document.getElementById('mistAddToCartBtn');

  if (bottleBtn) {
    bottleBtn.addEventListener('click', () => {
      if (bottleBtn.disabled) return;
      const bottleCard = document.querySelector('[data-product="bottle"]');
      const activeSwatch = bottleCard ? bottleCard.querySelector('.swatch-btn.active') : null;
      const variant = activeSwatch ? activeSwatch.dataset.variant : 'Silver';
      const img = activeSwatch ? activeSwatch.dataset.img : 'assets/products/card-bottle-silver.jpg';

      provideBtnFeedback(bottleBtn);
      addToCart({
        id: `bottle-${variant}`,
        productId: 'bottle',
        name: 'H2 Molecular Hydrogen Water Bottle',
        variant: variant,
        price: H2_CATALOGUE[0].price,
        quantity: 1,
        image: img
      });
    });
  }

  if (mistBtn) {
    mistBtn.addEventListener('click', () => {
      if (mistBtn.disabled) return;
      const mistCard = document.querySelector('[data-product="mist"]');
      const activeSwatch = mistCard ? mistCard.querySelector('.swatch-btn.active') : null;
      const variant = activeSwatch ? activeSwatch.dataset.variant : 'White';
      const img = activeSwatch ? activeSwatch.dataset.img : 'assets/products/card-mist-white.jpg';

      provideBtnFeedback(mistBtn);
      addToCart({
        id: `mist-${variant}`,
        productId: 'mist',
        name: 'H2 Hydrogen Mist Spray',
        variant: variant,
        price: H2_CATALOGUE[1].price,
        quantity: 1,
        image: img
      });
    });
  }
}

function provideBtnFeedback(btn) {
  const ctaText = btn.querySelector('.cta-text');
  const ctaArrow = btn.querySelector('.cta-arrow');
  const originalText = ctaText ? ctaText.textContent : 'Add to Cart';

  if (ctaText) ctaText.textContent = 'Added ✓';
  if (ctaArrow) ctaArrow.style.display = 'none';
  btn.style.backgroundColor = 'var(--h2-terracotta-hover)';

  setTimeout(() => {
    if (!btn.disabled && ctaText) {
      ctaText.textContent = originalText;
      if (ctaArrow) ctaArrow.style.display = 'inline';
      btn.style.backgroundColor = '';
    }
  }, 1400);
}

/* ==========================================================================
   IN-CARD PRODUCT FEATURES & ZOOM-IN LIGHTBOX LOGIC
   ========================================================================== */

/**
 * Complete Feature Assets Mapping by Product and Variant
 */
const FEATURE_DATA = {
  bottle: {
    name: 'Molecular Hydrogen Water Bottle',
    price: '₹22,990',
    variants: {
      Silver: [
        {
          src: 'assets/features/h2-bottle-product-features-top.png',
          title: 'Leak-Proof Cap',
          caption: 'Precision-engineered leak-proof seal maintains optimal molecular hydrogen pressure.',
        },
        {
          src: 'assets/features/h2-bottle-product-features-bottom.png',
          title: 'Stainless Steel Interior',
          caption: 'Food-grade stainless steel interior and platinum-coated SPE/PEM electrolysis core.',
        },
        {
          src: 'assets/features/h2-bottle-product-features-frontwithbag.png',
          title: 'Lightweight & Portable',
          caption: 'Ergonomically designed for travel, workouts, and effortless daily hydration.',
        },
        {
          src: 'assets/features/h2-bottle-product-features-front.png',
          title: 'Ergonomic Body & Finish',
          caption: 'High borosilicate glass cylinder with refined tactile grip and balanced weight distribution.',
        },
      ],
      Black: [
        {
          src: 'assets/features/bottle-black-cap.png',
          title: 'Leak-Proof Cap',
          caption: 'Airtight matte black cap engineered for maximum pressure retention and zero leakage.',
        },
        {
          src: 'assets/features/bottle-black-interior.png',
          title: 'Stainless Steel Interior',
          caption: 'Electropolished stainless steel base with advanced dual-chamber SPE membrane.',
        },
        {
          src: 'assets/features/bottle-black-portable.png',
          title: 'Lightweight & Portable',
          caption: 'Understated matte finish built to withstand demanding daily gym and office routines.',
        },
        {
          src: 'assets/products/bottle-black.png',
          title: 'Ergonomic Body & Finish',
          caption: 'High borosilicate glass cylinder with matte black anodized sleeve and balanced grip.',
        },
      ],
      Gold: [
        {
          src: 'assets/features/bottle-gold-cap.png',
          title: 'Leak-Proof Cap',
          caption: 'Brushed gold metallic finish with hermetic silicone gasket to lock in hydrogen molecules.',
        },
        {
          src: 'assets/features/bottle-gold-interior.png',
          title: 'Stainless Steel Interior',
          caption: 'Premium stainless steel chamber with high-efficiency electrolysis electrode array.',
        },
        {
          src: 'assets/features/bottle-gold-portable.png',
          title: 'Lightweight & Portable',
          caption: 'Refined warm metallic aesthetic designed for effortless portability wherever you go.',
        },
        {
          src: 'assets/products/bottle-gold.png',
          title: 'Ergonomic Body & Finish',
          caption: 'High borosilicate glass cylinder with brushed gold metallic sleeve and balanced grip.',
        },
      ],
      Blue: [
        {
          src: 'assets/features/bottle-blue-cap.png',
          title: 'Leak-Proof Cap',
          caption: 'Anodized cobalt blue finish with precision thread lock to retain high saturation.',
        },
        {
          src: 'assets/features/bottle-blue-interior.png',
          title: 'Stainless Steel Interior',
          caption: 'Bio-inert medical grade interior and ultra-pure platinum-plated titanium core.',
        },
        {
          src: 'assets/features/bottle-blue-portable.png',
          title: 'Lightweight & Portable',
          caption: 'Vibrant blue accents crafted for travel, outdoor fitness, and everyday carry.',
        },
        {
          src: 'assets/products/bottle-blue.png',
          title: 'Ergonomic Body & Finish',
          caption: 'High borosilicate glass cylinder with cobalt blue anodized sleeve and balanced grip.',
        },
      ],
    },
  },
  mist: {
    name: 'Hydrogen Mist Spray',
    price: '₹11,990',
    variants: {
      White: [
        {
          src: 'assets/features/h2-mist-product-features-top.png',
          title: 'Large 15ml Water Tank',
          caption: 'High-capacity transparent 15ml reservoir delivers sustained hydration throughout the day.',
        },
        {
          src: 'assets/features/h2-mist-product-features-chargeport.png',
          title: 'Portable & Rechargeable',
          caption: 'Convenient USB Type-C charging port with long-lasting battery life on a single charge.',
        },
        {
          src: 'assets/features/h2-mist-product-features-side.png',
          title: 'Ultrasonic Mist Diffusion',
          caption: 'High-frequency ultrasonic atomization creates nano-sized mist for immediate skin absorption.',
        },
        {
          src: 'assets/features/h2-mist-product-features-front.png',
          title: 'Ergonomic Handheld Spray',
          caption: 'Gentle, soothing molecular hydrogen spray designed for facial soothing and anti-aging refresh.',
        },
      ],
      Black: [
        {
          src: 'assets/features/h2-mist-product-features-top.png',
          title: 'Large 15ml Water Tank',
          caption: 'High-capacity transparent 15ml reservoir delivers sustained hydration throughout the day.',
        },
        {
          src: 'assets/features/h2-mist-product-features-side-black-connected-cable.png',
          title: 'Portable & Rechargeable',
          caption: 'Seamless USB charging interface engineered for gym bags, desks, and rapid pocket recharges.',
        },
        {
          src: 'assets/features/h2-mist-product-features-front-black.png',
          title: 'Ultrasonic Mist Diffusion',
          caption: 'Matte black handheld profile generating micro-fine hydrogen particles for deeper dermal penetration.',
        },
        {
          src: 'assets/products/mist-black.png',
          title: 'Ergonomic Handheld Spray',
          caption: 'Compact matte black silhouette designed for effortless one-handed facial hydration.',
        },
      ],
    },
  },
  hoodie: {
    name: 'H2 Hoodie',
    price: '₹3,499',
    variants: {
      Terracotta: [
        {
          src: 'assets/features/hoodie-feature-cotton.png',
          title: 'Premium Organic Cotton',
          caption: 'Heavyweight 450 GSM organic cotton blend designed for lasting comfort, softness, and durability.',
        },
        {
          src: 'assets/features/hoodie-feature-print.png',
          title: 'High-Quality Durable Print',
          caption: 'High-density precision screen print with tactile gold-tone lettering: H2 GOT HYDROGEN?',
        },
        {
          src: 'assets/features/hoodie-feature-hood.png',
          title: 'Comfortable Hood & Fit',
          caption: 'Double-layered structured hood with matched drawstrings and relaxed comfortable neckline.',
        },
        {
          src: 'assets/features/hoodie-feature-fabric.png',
          title: 'Soft & Breathable Fabric',
          caption: 'Ultra-soft brushed fleece interior and breathable dense knit in earthy terracotta tone.',
        },
      ],
    },
  },
};

// Current active variants per product
const activeVariants = {
  bottle: 'Silver',
  mist: 'White',
  hoodie: 'Terracotta',
};

// Lightbox state
const lightboxState = {
  productKey: 'bottle',
  variant: 'Silver',
  items: [],
  currentIndex: 0,
  triggerElement: null,
};

/**
 * Initializes all in-card feature galleries
 */
function initFeatureGalleries() {
  renderCardFeatures('bottle', activeVariants.bottle);
  renderCardFeatures('mist', activeVariants.mist);
  renderCardFeatures('hoodie', activeVariants.hoodie);
}

/**
 * Renders the compact 4-column thumbnails grid inside a product card
 */
function renderCardFeatures(productKey, variant) {
  const grid = document.getElementById(`${productKey}CardFeaturesGrid`);
  if (!grid) return;

  const productData = FEATURE_DATA[productKey];
  if (!productData) return;

  const items = productData.variants[variant] || [];
  grid.innerHTML = '';

  items.forEach((item, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'card-feature-item';
    btn.setAttribute('role', 'listitem');
    btn.setAttribute('aria-label', `Zoom in on ${item.title}`);
    btn.dataset.product = productKey;
    btn.dataset.variant = variant;
    btn.dataset.index = String(index);

    btn.innerHTML = `
      <span class="card-feature-thumb-box">
        <img
          src="${item.src}"
          alt="${item.title}"
          class="card-feature-thumb-img"
          loading="eager"
        />
        <span class="card-feature-zoom-badge" aria-hidden="true">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            <line x1="11" y1="8" x2="11" y2="14"></line>
            <line x1="8" y1="11" x2="14" y2="11"></line>
          </svg>
        </span>
      </span>
      <span class="card-feature-caption">${item.title}</span>
    `;

    btn.addEventListener('click', () => {
      openLightbox(productKey, variant, index, btn);
    });

    grid.appendChild(btn);
  });
}

/**
 * Updates an in-card feature gallery when a variant swatch is chosen
 */
function updateCardFeatures(productKey, variant) {
  if (!FEATURE_DATA[productKey]) return;
  activeVariants[productKey] = variant;

  const grid = document.getElementById(`${productKey}CardFeaturesGrid`);
  if (grid) {
    grid.style.opacity = '0.35';
    grid.style.transform = 'translateY(2px)';
    setTimeout(() => {
      renderCardFeatures(productKey, variant);
      grid.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
      grid.style.opacity = '1';
      grid.style.transform = 'translateY(0)';
    }, 100);
  } else {
    renderCardFeatures(productKey, variant);
  }
}

/**
 * Lightbox Modal Controls & Keyboard Accessibility
 */
function initFeatureLightbox() {
  const lightbox = document.getElementById('featureLightbox');
  const backdrop = document.getElementById('lightboxBackdrop');
  const closeBtn = document.getElementById('lightboxCloseBtn');
  const prevBtn = document.getElementById('lightboxPrevBtn');
  const nextBtn = document.getElementById('lightboxNextBtn');

  if (!lightbox) return;

  const closeHandler = () => closeLightbox();
  if (closeBtn) closeBtn.addEventListener('click', closeHandler);
  if (backdrop) backdrop.addEventListener('click', closeHandler);

  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (lightboxState.currentIndex > 0) {
        lightboxState.currentIndex--;
        updateLightboxView();
      }
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      if (lightboxState.currentIndex < lightboxState.items.length - 1) {
        lightboxState.currentIndex++;
        updateLightboxView();
      }
    });
  }

  // Keyboard navigation: Escape, ArrowLeft, ArrowRight
  document.addEventListener('keydown', (e) => {
    if (!lightbox.classList.contains('is-open')) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      closeLightbox();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (lightboxState.currentIndex > 0) {
        lightboxState.currentIndex--;
        updateLightboxView();
      }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (lightboxState.currentIndex < lightboxState.items.length - 1) {
        lightboxState.currentIndex++;
        updateLightboxView();
      }
    }
  });
}

/**
 * Opens Lightbox for specific product, variant and item index
 */
function openLightbox(productKey, variant, index, triggerEl) {
  const lightbox = document.getElementById('featureLightbox');
  if (!lightbox) return;

  const productData = FEATURE_DATA[productKey];
  if (!productData) return;

  const items = productData.variants[variant] || [];
  if (!items.length) return;

  lightboxState.productKey = productKey;
  lightboxState.variant = variant;
  lightboxState.items = items;
  lightboxState.currentIndex = index;
  lightboxState.triggerElement = triggerEl || null;

  updateLightboxView();

  lightbox.removeAttribute('hidden');
  // Trigger transition
  requestAnimationFrame(() => {
    lightbox.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    const closeBtn = document.getElementById('lightboxCloseBtn');
    if (closeBtn) closeBtn.focus();
  });
}

/**
 * Updates Lightbox content and navigation state
 */
function updateLightboxView() {
  const { productKey, variant, items, currentIndex } = lightboxState;
  const currentItem = items[currentIndex];
  if (!currentItem) return;

  const productData = FEATURE_DATA[productKey];

  const productTitleEl = document.getElementById('lightboxProductTitle');
  const featureTitleEl = document.getElementById('lightboxFeatureTitle');
  const counterEl = document.getElementById('lightboxCounter');
  const imgEl = document.getElementById('lightboxImg');
  const captionEl = document.getElementById('lightboxCaption');
  const prevBtn = document.getElementById('lightboxPrevBtn');
  const nextBtn = document.getElementById('lightboxNextBtn');

  if (productTitleEl) {
    productTitleEl.textContent = `${productData.name} · ${variant} Edition`;
  }
  if (featureTitleEl) {
    featureTitleEl.textContent = currentItem.title;
  }
  if (counterEl) {
    counterEl.textContent = `${currentIndex + 1} / ${items.length}`;
  }
  if (captionEl) {
    captionEl.textContent = currentItem.caption || '';
  }

  if (imgEl) {
    imgEl.style.opacity = '0.4';
    imgEl.src = currentItem.src;
    imgEl.alt = `${currentItem.title} - ${productData.name} (${variant})`;
    imgEl.onload = () => {
      imgEl.style.opacity = '1';
    };
  }

  // Update nav button states
  if (prevBtn) {
    prevBtn.disabled = currentIndex <= 0;
    prevBtn.style.visibility = items.length > 1 ? 'visible' : 'hidden';
  }
  if (nextBtn) {
    nextBtn.disabled = currentIndex >= items.length - 1;
    nextBtn.style.visibility = items.length > 1 ? 'visible' : 'hidden';
  }
}

/**
 * Closes Lightbox and restores focus
 */
function closeLightbox() {
  const lightbox = document.getElementById('featureLightbox');
  if (!lightbox) return;

  lightbox.classList.remove('is-open');
  document.body.style.overflow = '';

  setTimeout(() => {
    lightbox.setAttribute('hidden', '');
    if (lightboxState.triggerElement && typeof lightboxState.triggerElement.focus === 'function') {
      lightboxState.triggerElement.focus();
    }
  }, 220);
}

/* ==============================================================================
   H2 CUSTOMER AUTHENTICATION, SESSIONS, GUEST & ORDER HISTORY MODULE
   ============================================================================== */
let currentAuthUser = null;
let currentAuthToken = localStorage.getItem('h2_auth_token') || null;

async function initAuthSystem() {
  // Check for Google OAuth callback token in URL hash
  if (window.location.hash && window.location.hash.includes('auth_token=')) {
    try {
      const hashContent = window.location.hash.startsWith('#') ? window.location.hash.substring(1) : window.location.hash;
      const params = new URLSearchParams(hashContent);
      const token = params.get('auth_token');
      const userName = params.get('user_name');
      if (token) {
        currentAuthToken = token;
        localStorage.setItem('h2_auth_token', token);
        // Clean URL hash without page reload
        history.replaceState(null, '', window.location.pathname + window.location.search);
        showAuthToast(`Welcome, ${userName || 'Customer'}!`);
      }
    } catch (e) {
      console.warn('[Auth] Error parsing hash auth token:', e);
    }
  }

  // Bind Header Account Button & Dropdown
  const authBtn = document.getElementById('h2AuthBtn') || document.getElementById('headerAccountBtn');
  const accountDropdownMenu = document.getElementById('accountDropdownMenu');
  const accountSignOutBtn = document.getElementById('accountSignOutBtn');
  const accountViewOrdersBtn = document.getElementById('accountViewOrdersBtn');
  const accountInfluencerDashboardBtn = document.getElementById('accountInfluencerDashboardBtn');

  if (accountInfluencerDashboardBtn) {
    accountInfluencerDashboardBtn.addEventListener('click', () => {
      if (accountDropdownMenu) accountDropdownMenu.hidden = true;
      openInfluencerDashboardModal();
    });
  }

  if (authBtn) {
    authBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (currentAuthUser && !currentAuthUser.isGuest) {
        if (accountDropdownMenu) {
          accountDropdownMenu.hidden = !accountDropdownMenu.hidden;
        }
      } else {
        openAuthModal('signin');
      }
    });
  }

  const drawerAuthBtnEl = document.getElementById('h2DrawerAuthBtn');
  if (drawerAuthBtnEl) {
    drawerAuthBtnEl.addEventListener('click', (e) => {
      if (!currentAuthUser || currentAuthUser.isGuest) {
        e.preventDefault();
        const drawerCloseBtn = document.getElementById('mobileNavClose');
        drawerCloseBtn?.click();
        openAuthModal('signin');
      }
    });
  }

  // Close dropdown on click outside
  document.addEventListener('click', (e) => {
    if (accountDropdownMenu && !accountDropdownMenu.hidden) {
      if (!e.target.closest('#userAccountWrapper')) {
        accountDropdownMenu.hidden = true;
      }
    }
  });

  if (accountSignOutBtn) {
    accountSignOutBtn.addEventListener('click', () => {
      handleSignOut();
    });
  }

  if (accountViewOrdersBtn) {
    accountViewOrdersBtn.addEventListener('click', () => {
      if (accountDropdownMenu) accountDropdownMenu.hidden = true;
      openMyOrdersModal();
    });
  }

  // Bind Auth Modal controls
  const authModalCloseBtn = document.getElementById('authModalCloseBtn');
  const authModalBackdrop = document.getElementById('authModalBackdrop');
  if (authModalCloseBtn) authModalCloseBtn.addEventListener('click', closeAuthModal);
  if (authModalBackdrop) authModalBackdrop.addEventListener('click', closeAuthModal);

  // Bind My Orders Modal controls
  const myOrdersCloseBtn = document.getElementById('myOrdersCloseBtn');
  const myOrdersBackdrop = document.getElementById('myOrdersBackdrop');
  const myOrdersModal = document.getElementById('myOrdersModal');
  if (myOrdersCloseBtn) myOrdersCloseBtn.addEventListener('click', closeMyOrdersModal);
  if (myOrdersBackdrop) myOrdersBackdrop.addEventListener('click', closeMyOrdersModal);
  if (myOrdersModal) {
    myOrdersModal.addEventListener('click', (e) => {
      if (e.target === myOrdersModal) closeMyOrdersModal();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (myOrdersModal && !myOrdersModal.hidden) closeMyOrdersModal();
      const authModal = document.getElementById('authModal');
      if (authModal && !authModal.hidden) closeAuthModal();
    }
  });

  // Tabs
  const tabs = document.querySelectorAll('.h2-auth-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      switchAuthTab(tab.dataset.tab);
    });
  });

  // OTP Sign-In Flow (Email Verification via AWS SES)
  const authSendOtpForm = document.getElementById('authSendOtpForm');
  const authVerifyOtpForm = document.getElementById('authVerifyOtpForm');
  const otpEmailInput = document.getElementById('otpEmailInput');
  const otpCodeInput = document.getElementById('otpCodeInput');
  const otpFlowStep1 = document.getElementById('otpFlowStep1');
  const otpFlowStep2 = document.getElementById('otpFlowStep2');
  const otpSentEmailTarget = document.getElementById('otpSentEmailTarget');
  const otpChangeEmailBtn = document.getElementById('otpChangeEmailBtn');
  const btnResendOtp = document.getElementById('btnResendOtp');
  const otpCountdownTimer = document.getElementById('otpCountdownTimer');
  const btnSendOtp = document.getElementById('btnSendOtp');
  const btnVerifyOtp = document.getElementById('btnVerifyOtp');

  let otpResendInterval = null;

  function startOtpCountdown(seconds = 30) {
    if (otpResendInterval) clearInterval(otpResendInterval);
    if (btnResendOtp) {
      btnResendOtp.disabled = true;
      btnResendOtp.style.opacity = '0.5';
      btnResendOtp.style.pointerEvents = 'none';
    }
    let remaining = seconds;
    if (otpCountdownTimer) otpCountdownTimer.textContent = `(${remaining}s)`;

    otpResendInterval = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(otpResendInterval);
        otpResendInterval = null;
        if (otpCountdownTimer) otpCountdownTimer.textContent = '';
        if (btnResendOtp) {
          btnResendOtp.disabled = false;
          btnResendOtp.style.opacity = '1';
          btnResendOtp.style.pointerEvents = 'auto';
        }
      } else {
        if (otpCountdownTimer) otpCountdownTimer.textContent = `(${remaining}s)`;
      }
    }, 1000);
  }

  async function triggerSendOtp(mobile) {
    hideAuthModalAlert();
    if (btnSendOtp) {
      btnSendOtp.disabled = true;
      btnSendOtp.textContent = 'Sending code...';
    }
    try {
      const res = await fetch('/api/auth/send-whatsapp-otp', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mobile })
      });
      const data = await res.json();
      if (res.ok && (data.ok || data.sent || data.success)) {
        if (otpFlowStep1) otpFlowStep1.hidden = true;
        if (otpFlowStep2) otpFlowStep2.hidden = false;
        if (otpSentEmailTarget) otpSentEmailTarget.textContent = mobile;
        if (otpCodeInput) {
          otpCodeInput.value = '';
          otpCodeInput.focus();
        }
        startOtpCountdown(30);
        showAuthModalAlert(`Verification code sent to ${mobile}`, 'success');
      } else {
        showAuthModalAlert(data.message || 'Failed to send verification code. Please try again.', 'error');
      }
    } catch (err) {
      showAuthModalAlert('Unable to reach server. Please try again.', 'error');
    } finally {
      if (btnSendOtp) {
        btnSendOtp.disabled = false;
        btnSendOtp.textContent = 'Send WhatsApp Code';
      }
    }
  }

  function isValidRyanAuthEmail(value) {
    const normalized = String(value || '').trim().toLowerCase();
    if (!normalized || normalized.length > 254 || /\s/.test(normalized)) return false;
    const parts = normalized.split('@');
    if (parts.length !== 2) return false;
    const [local, domain] = parts;
    if (!local || local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
    if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)) return false;
    if (!domain || domain.length < 3 || domain.length > 253 || !domain.includes('.') || domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;
    const labels = domain.split('.');
    if (labels.some((label) => !label || label.length > 63 || !/^[a-z0-9-]+$/i.test(label) || label.startsWith('-') || label.endsWith('-'))) return false;
    return /^[a-z]{2,}$/i.test(labels[labels.length - 1]);
  }

  function isValidRyanAuthPhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
    return /^[6-9]\d{9}$/.test(local) && !/^(\d)\1{9}$/.test(local);
  }

  if (authSendOtpForm) {
    authSendOtpForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const mobile = otpEmailInput ? otpEmailInput.value.trim() : '';
      if (!isValidRyanAuthPhone(mobile)) {
        showAuthModalAlert('Please enter a valid 10-digit Indian mobile number.', 'error');
        return;
      }
      await triggerSendOtp(mobile);
    });
  }

  if (otpChangeEmailBtn) {
    otpChangeEmailBtn.addEventListener('click', () => {
      if (otpResendInterval) clearInterval(otpResendInterval);
      if (otpFlowStep2) otpFlowStep2.hidden = true;
      if (otpFlowStep1) otpFlowStep1.hidden = false;
      hideAuthModalAlert();
      if (otpEmailInput) otpEmailInput.focus();
    });
  }

  if (btnResendOtp) {
    btnResendOtp.addEventListener('click', async () => {
      const email = otpEmailInput ? otpEmailInput.value.trim() : '';
      if (!email) return;
      await triggerSendOtp(email);
    });
  }

  if (authVerifyOtpForm) {
    authVerifyOtpForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = otpEmailInput ? otpEmailInput.value.trim() : '';
      const otp = otpCodeInput ? otpCodeInput.value.trim() : '';
      if (!email || !otp) return;

      if (otp.length !== 6) {
        showAuthModalAlert('Please enter the full 6-digit code.', 'error');
        return;
      }

      if (btnVerifyOtp) {
        btnVerifyOtp.disabled = true;
        btnVerifyOtp.textContent = 'Verifying...';
      }

      try {
        const res = await fetch('/api/auth/verify-whatsapp-otp', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mobile: email, otp })
        });
        const data = await res.json();
        if (res.ok && (data.token || data.user || data.ok)) {
          if (data.token) {
            currentAuthToken = data.token;
            localStorage.setItem('h2_auth_token', data.token);
          }
          if (data.user) currentAuthUser = data.user;
          else await fetchAuthUser();
          updateAuthHeaderUI();
          closeAuthModal();
          showAuthToast(`Signed in as ${currentAuthUser?.name || currentAuthUser?.email || email}`);
          const checkoutPage = document.getElementById('checkoutPage');
          if (checkoutPage && !checkoutPage.hidden) {
            renderCheckoutPage();
          }
        } else {
          showAuthModalAlert(data.message || 'Invalid or expired code.', 'error');
        }
      } catch (err) {
        showAuthModalAlert('Verification failed. Please try again.', 'error');
      } finally {
        if (btnVerifyOtp) {
          btnVerifyOtp.disabled = false;
          btnVerifyOtp.textContent = 'Verify & Sign In';
        }
      }
    });
  }

  // Sign In Form (Password Fallback)
  const signInForm = document.getElementById('authSignInForm');
  if (signInForm) {
    signInForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const identity = document.getElementById('signInIdentity')?.value.trim();
      const password = document.getElementById('signInPassword')?.value || '';
      const submitBtn = document.getElementById('btnSignInSubmit');

      if (!identity || !password) {
        showAuthModalAlert('Email and password are required.', 'error');
        return;
      }
      if (!isValidRyanAuthEmail(identity)) {
        showAuthModalAlert('Please enter a valid email address.', 'error');
        return;
      }
      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Signing in...'; }

      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: identity, password })
        });
        const data = await res.json();
        if (res.ok && (data.token || data.user || data.ok)) {
          if (data.token) {
            currentAuthToken = data.token;
            localStorage.setItem('h2_auth_token', data.token);
          }
          if (data.user) currentAuthUser = data.user;
          else await fetchAuthUser();
          updateAuthHeaderUI();
          closeAuthModal();
          showAuthToast(`Signed in as ${currentAuthUser?.name || currentAuthUser?.email || identity}`);
          // If checkout is open, re-render to autofill
          const checkoutPage = document.getElementById('checkoutPage');
          if (checkoutPage && !checkoutPage.hidden) {
            renderCheckoutPage();
          }
        } else {
          showAuthModalAlert(data.message || 'Invalid email or password.', 'error');
        }
      } catch (err) {
        showAuthModalAlert('Unable to connect to server. Please try again.', 'error');
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Sign In'; }
      }
    });
  }

  // Sign Up Form (2-step email OTP via /api/auth/register/start -> verify -> complete)
  const signUpForm = document.getElementById('authSignUpForm');
  const signUpPhoneInput = document.getElementById('signUpPhone');
  if (signUpPhoneInput) {
    signUpPhoneInput.addEventListener('input', (e) => {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 10);
    });
  }
  let signUpOtpSentEmail = '';
  if (signUpForm) {
    signUpForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('signUpName')?.value.trim();
      const email = document.getElementById('signUpEmail')?.value.trim().toLowerCase();
      const phone = document.getElementById('signUpPhone')?.value.trim() || '';
      const password = document.getElementById('signUpPassword')?.value.trim();
      const otpGroup = document.getElementById('signUpOtpGroup');
      const otpInput = document.getElementById('signUpOtpInput');
      const submitBtn = document.getElementById('btnSignUpSubmit');

      if (!name || !email || !password) {
        showAuthModalAlert('Name, email, and password are required.', 'error');
        return;
      }
      if (!isValidRyanAuthEmail(email)) {
        showAuthModalAlert('Please enter a valid email address.', 'error');
        return;
      }
      if (phone && !isValidRyanAuthPhone(phone)) {
        showAuthModalAlert('Please enter a valid 10-digit Indian mobile number.', 'error');
        return;
      }
      if (password.length < 8) {
        showAuthModalAlert('Password must be at least 8 characters.', 'error');
        return;
      }

      if (!signUpOtpSentEmail || signUpOtpSentEmail !== email) {
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Sending verification code...'; }
        try {
          const res = await fetch('/api/auth/register/start', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, email })
          });
          const data = await res.json();
          if (res.ok) {
            signUpOtpSentEmail = email;
            if (otpGroup) otpGroup.hidden = false;
            if (otpInput) { otpInput.required = true; otpInput.focus(); }
            showAuthModalAlert(`Verification code sent to ${email}. Enter it below to complete signup.`, 'success');
            if (submitBtn) submitBtn.textContent = 'Verify & Create Account';
          } else {
            showAuthModalAlert(data.message || 'Could not start registration.', 'error');
            if (submitBtn) submitBtn.textContent = 'Create Account';
          }
        } catch (err) {
          showAuthModalAlert('Unable to connect to server. Please try again.', 'error');
          if (submitBtn) submitBtn.textContent = 'Create Account';
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
        return;
      }

      const otp = otpInput?.value.trim() || '';
      if (!otp || otp.length < 4) {
        showAuthModalAlert('Please enter the verification code sent to your email.', 'error');
        return;
      }

      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Creating account...'; }
      try {
        const vRes = await fetch('/api/auth/register/verify', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, otp })
        });
        const vData = await vRes.json();
        if (!vRes.ok) {
          showAuthModalAlert(vData.message || 'Invalid verification code.', 'error');
          return;
        }

        const cRes = await fetch('/api/auth/register/complete', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        });
        const data = await cRes.json();
        if (cRes.ok && (data.token || data.user || data.ok)) {
          if (data.token) {
            currentAuthToken = data.token;
            localStorage.setItem('h2_auth_token', data.token);
          }
          if (data.user) currentAuthUser = data.user;
          else await fetchAuthUser();
          signUpOtpSentEmail = '';
          if (otpGroup) otpGroup.hidden = true;
          updateAuthHeaderUI();
          closeAuthModal();
          showAuthToast(`Account created! Welcome, ${currentAuthUser?.name || name}!`);
          const checkoutPage = document.getElementById('checkoutPage');
          if (checkoutPage && !checkoutPage.hidden) {
            renderCheckoutPage();
          }
        } else {
          showAuthModalAlert(data.message || 'Registration failed.', 'error');
        }
      } catch (err) {
        showAuthModalAlert('Unable to connect to server. Please try again.', 'error');
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Verify & Create Account'; }
      }
    });
  }

  // Guest Continue: checkout works without a login, so just close the modal
  const btnGuestContinue = document.getElementById('btnGuestContinue');
  if (btnGuestContinue) {
    btnGuestContinue.addEventListener('click', () => {
      closeAuthModal();
      showAuthToast('Continuing as guest');
    });
    updateAuthHeaderUI();
  }

  // The site's login session lives in an httpOnly cookie shared with /merch, so always ask the server who is signed in
  await fetchAuthUser();
}

async function fetchAuthUser() {
  try {
    const res = await fetch('/api/auth/me', {
      credentials: 'include',
      headers: currentAuthToken ? { 'Authorization': `Bearer ${currentAuthToken}` } : {}
    });
    if (res.ok) {
      const data = await res.json();
      if (data.user) {
        currentAuthUser = data.user;
        updateAuthHeaderUI();
        return;
      }
    }
  } catch (err) {}
  currentAuthUser = null;
  currentAuthToken = null;
  localStorage.removeItem('h2_auth_token');
  updateAuthHeaderUI();
}

function getInitials(name) {
  if (!name) return 'U';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function updateAuthHeaderUI() {
  const authBtn = document.getElementById('h2AuthBtn') || document.getElementById('headerAccountBtn');
  const drawerAuthBtn = document.getElementById('h2DrawerAuthBtn');
  const dropdownUserName = document.getElementById('dropdownUserName');
  const dropdownUserEmail = document.getElementById('dropdownUserEmail');
  const accountDropdownMenu = document.getElementById('accountDropdownMenu');

  if (currentAuthUser && !currentAuthUser.isGuest) {
    const rawName = String(currentAuthUser.name || currentAuthUser.email || 'Account').trim();
    const firstName = rawName.split(' ')[0];
    const displayName = firstName ? (firstName.charAt(0).toUpperCase() + firstName.slice(1)) : 'Account';
    const initials = getInitials(rawName);
    const tooltip = currentAuthUser.name ? `Account (${currentAuthUser.name})` : 'Account';

    if (authBtn) {
      authBtn.className = 'h2-navbar__btn h2-navbar__btn--profile';
      authBtn.href = '#';
      authBtn.setAttribute('title', tooltip);
      authBtn.setAttribute('aria-label', tooltip);
      authBtn.innerHTML = `<span class="h2-navbar__avatar">${initials}</span> <span>${displayName}</span>`;
    }

    if (drawerAuthBtn) {
      drawerAuthBtn.style.display = 'none';
      const drawerItem = drawerAuthBtn.closest('li');
      if (drawerItem) drawerItem.style.display = 'none';
    }

    if (dropdownUserName) dropdownUserName.textContent = currentAuthUser.name || 'H2 Customer';
    if (dropdownUserEmail) dropdownUserEmail.textContent = currentAuthUser.email || '';

    const accountInfluencerDashboardBtn = document.getElementById('accountInfluencerDashboardBtn');
    if (accountInfluencerDashboardBtn) {
      const email = String(currentAuthUser.email || '').trim().toLowerCase();
      const isInfluencer = email === 'ryan@quahealth.com' || email.includes('ryan') || Boolean(currentAuthUser.isInfluencer);
      accountInfluencerDashboardBtn.hidden = !isInfluencer;
    }
  } else if (currentAuthUser && currentAuthUser.isGuest) {
    const accountInfluencerDashboardBtn = document.getElementById('accountInfluencerDashboardBtn');
    if (accountInfluencerDashboardBtn) accountInfluencerDashboardBtn.hidden = true;
    if (authBtn) {
      authBtn.className = 'h2-navbar__btn h2-navbar__btn--outline';
      authBtn.href = '#auth';
      authBtn.setAttribute('title', 'Guest Account — Sign In');
      authBtn.setAttribute('aria-label', 'Guest Account');
      authBtn.innerHTML = 'Sign Up / Sign In';
    }
    if (drawerAuthBtn) {
      drawerAuthBtn.className = 'mobile-nav-link mobile-nav-auth';
      drawerAuthBtn.href = '#auth';
      drawerAuthBtn.innerHTML = 'Sign Up / Sign In';
      drawerAuthBtn.onclick = null;
    }
    if (dropdownUserName) dropdownUserName.textContent = currentAuthUser.name || 'Guest Customer';
    if (dropdownUserEmail) dropdownUserEmail.textContent = 'Guest Checkout Mode';
  } else {
    if (authBtn) {
      authBtn.className = 'h2-navbar__btn h2-navbar__btn--outline';
      authBtn.href = '#auth';
      authBtn.setAttribute('title', 'Sign Up / Sign In');
      authBtn.setAttribute('aria-label', 'Sign Up or Sign In');
      authBtn.innerHTML = 'Sign Up / Sign In';
    }

    if (drawerAuthBtn) {
      drawerAuthBtn.className = 'mobile-nav-link mobile-nav-auth';
      drawerAuthBtn.href = '#auth';
      drawerAuthBtn.innerHTML = 'Sign Up / Sign In';
      drawerAuthBtn.onclick = null;
    }

    if (accountDropdownMenu) accountDropdownMenu.hidden = true;
    const accountInfluencerDashboardBtn = document.getElementById('accountInfluencerDashboardBtn');
    if (accountInfluencerDashboardBtn) accountInfluencerDashboardBtn.hidden = true;
  }
}

function openAuthModal(defaultTab = 'signin') {
  const modal = document.getElementById('authModal');
  const backdrop = document.getElementById('authModalBackdrop');
  if (!modal || !backdrop) return;
  modal.hidden = false;
  backdrop.hidden = false;
  document.body.style.overflow = 'hidden';
  switchAuthTab(defaultTab);
  hideAuthModalAlert();
}

function closeAuthModal() {
  const modal = document.getElementById('authModal');
  const backdrop = document.getElementById('authModalBackdrop');
  if (modal) modal.hidden = true;
  if (backdrop) backdrop.hidden = true;
  document.body.style.overflow = '';
}

function switchAuthTab(tabName) {
  const tabs = document.querySelectorAll('.h2-auth-tab');
  tabs.forEach(t => {
    const isActive = t.dataset.tab === tabName;
    t.classList.toggle('active', isActive);
    t.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });

  const paneSignIn = document.getElementById('paneSignIn');
  const paneSignUp = document.getElementById('paneSignUp');
  const paneGuest = document.getElementById('paneGuest');

  if (paneSignIn) paneSignIn.hidden = (tabName !== 'signin');
  if (paneSignUp) paneSignUp.hidden = (tabName !== 'signup');
  if (paneGuest) paneGuest.hidden = (tabName !== 'guest');
  hideAuthModalAlert();
}

function showAuthModalAlert(msg, type = 'error') {
  const alertEl = document.getElementById('authModalAlert');
  if (!alertEl) return;
  alertEl.textContent = msg;
  alertEl.className = `h2-auth-alert ${type}`;
  alertEl.hidden = false;
}

function hideAuthModalAlert() {
  const alertEl = document.getElementById('authModalAlert');
  if (alertEl) alertEl.hidden = true;
}

async function handleSignOut() {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
  } catch (err) {}
  localStorage.removeItem('h2_auth_token');
  localStorage.removeItem('h2_customer_details');
  currentAuthToken = null;
  currentAuthUser = null;
  saveCart([]);
  updateAuthHeaderUI();
  showAuthToast('You have been signed out.');
  const checkoutPage = document.getElementById('checkoutPage');
  if (checkoutPage && !checkoutPage.hidden) {
    renderCheckoutPage();
  }
}

async function openRyanPolicyModal(policyKey) {
  const modal = document.getElementById('myOrdersModal');
  const backdrop = document.getElementById('myOrdersBackdrop');
  const listEl = document.getElementById('myOrdersList');
  const titleEl = document.getElementById('myOrdersTitle');
  const subtitleEl = document.getElementById('myOrdersSubtitle');
  if (!modal || !backdrop || !listEl) return;

  const policyMap = {
    terms: { title: 'Terms of Service', url: '/terms/' },
    privacy: { title: 'Privacy Policy', url: '/privacy/' },
    refund: { title: 'Return & Warranty Policy', url: '/refund/' },
  };
  const cfg = policyMap[policyKey] || policyMap.terms;

  if (titleEl) titleEl.textContent = cfg.title;
  if (subtitleEl) subtitleEl.textContent = 'H2 House of Health policy guidelines';
  modal.hidden = false;
  backdrop.hidden = false;
  document.body.style.overflow = 'hidden';
  listEl.innerHTML = '<div class="h2-orders-loading">Loading policy...</div>';

  try {
    const res = await fetch(cfg.url, { credentials: 'same-origin' });
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const content = doc.querySelector('.content') || doc.body;
    content.querySelectorAll('.nav-links, h1').forEach((el) => el.remove());
    listEl.innerHTML = `<div class="ryan-policy-body">${content.innerHTML}</div>`;
  } catch (err) {
    listEl.innerHTML = '<div class="h2-orders-empty">Unable to load policy details right now.</div>';
  }
}

async function openMyOrdersModal() {
  const modal = document.getElementById('myOrdersModal');
  const backdrop = document.getElementById('myOrdersBackdrop');
  const listEl = document.getElementById('myOrdersList');
  const titleEl = document.getElementById('myOrdersTitle');
  const subtitleEl = document.getElementById('myOrdersSubtitle');
  if (!modal || !backdrop || !listEl) return;

  if (titleEl) titleEl.textContent = 'My Orders';
  if (subtitleEl) subtitleEl.textContent = 'Your Ryan Fernando × H2 purchase orders and receipts.';
  modal.hidden = false;
  backdrop.hidden = false;
  document.body.style.overflow = 'hidden';
  listEl.innerHTML = '<div class="h2-orders-loading">Loading your order history...</div>';

  try {
    const res = await fetch('/api/merch/orders', {
      credentials: 'include',
      headers: currentAuthToken ? { 'Authorization': `Bearer ${currentAuthToken}` } : {}
    });
    const data = await res.json();
    if (res.ok && Array.isArray(data.orders) && data.orders.length > 0) {
      const formatPayStatus = (raw) => {
        const key = String(raw || 'pending').trim().toLowerCase();
        if (key === 'paid') return { label: 'Paid', cls: 'paid' };
        if (key === 'refunded') return { label: 'Refunded', cls: 'paid' };
        if (key === 'cod_pending') return { label: 'COD Pending', cls: 'pending' };
        if (key === 'cancelled' || key === 'failed') return { label: key.charAt(0).toUpperCase() + key.slice(1), cls: 'cancelled' };
        return { label: 'Pending Payment', cls: 'pending' };
      };
      const formatOrderStatusLabel = (raw) => {
        const label = String(raw || 'processing').replace(/_/g, ' ').trim();
        return label ? label.replace(/\b\w/g, (c) => c.toUpperCase()) : 'Processing';
      };
      const toInr = (paise) => Math.round(Number(paise || 0) / 100);

      const renderOrderDetails = (order) => {
        if (!order) return renderOrdersList();
        const dateStr = order.createdAt ? new Date(order.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Recent';
        const payInfo = formatPayStatus(order.paymentStatus);
        const orderStatusLabel = formatOrderStatusLabel(order.status || 'Confirmed');
        const rawStatus = String(order.status || '').toLowerCase();
        const rawPayStatus = String(order.paymentStatus || '').toLowerCase();
        const isPendingPayment = (rawStatus === 'pending' || rawPayStatus === 'pending') && rawStatus !== 'cancelled';
        const items = Array.isArray(order.items) ? order.items : [];
        const subtotalInr = order.subtotal != null ? toInr(order.subtotal) : toInr(order.totalAmount);
        const discountInr = toInr(order.discountAmount);
        const shippingInr = toInr(order.shippingCharge);
        const gstInr = toInr(order.gstAmount);
        const totalInr = order.totalAmount != null ? toInr(order.totalAmount) : (order.pricing?.payable || order.amount || 0);
        const couponCode = order.influencerCoupon || order.couponCode || order.coupon_code || '';

        listEl.innerHTML = `
          <div class="h2-order-details-view">
            <button type="button" class="h2-order-action-btn" id="ryanOrdersBackToListBtn">← Back to My Orders</button>
            <div class="h2-order-card" style="margin-top:12px;">
              <div class="h2-order-head">
                <div>
                  <div class="h2-order-id">Order #${escapeHtml(order.orderNumber || order.orderId || order.receipt || String(order.id || ''))}</div>
                  <div class="h2-order-date">Placed on ${dateStr}</div>
                </div>
                <div class="h2-order-badges">
                  <span class="h2-order-status-badge ${payInfo.cls}">${escapeHtml(payInfo.label)}</span>
                  <span class="h2-order-status-badge status">${escapeHtml(orderStatusLabel)}</span>
                </div>
              </div>

              <div class="h2-order-detail-section">
                <div class="h2-order-detail-title">Items Ordered (${items.length})</div>
                ${items.length ? items.map((item) => {
                  const qty = Number(item.quantity || item.qty || 1);
                  const lineTotalPaise = item.lineTotal != null ? Number(item.lineTotal) : (Number(item.unitPrice || item.price || 0) * qty);
                  return `
                    <div class="h2-order-detail-item">
                      <div>
                        <strong>${escapeHtml(item.productName || item.name || 'Item')}</strong>
                        <div class="h2-order-detail-sub">${item.variantLabel ? `${escapeHtml(item.variantLabel)} · ` : ''}Qty: ${qty}</div>
                      </div>
                      <strong>₹${formatRs(toInr(lineTotalPaise))}</strong>
                    </div>
                  `;
                }).join('') : '<div class="h2-order-detail-sub">Hydrogen Wellness Pack</div>'}
              </div>

              <div class="h2-order-detail-section">
                <div class="h2-order-detail-row"><span>Subtotal</span><span>₹${formatRs(subtotalInr)}</span></div>
                ${discountInr > 0 ? `<div class="h2-order-detail-row"><span>Discount${couponCode ? ` (${escapeHtml(couponCode)})` : ''}</span><span>-₹${formatRs(discountInr)}</span></div>` : ''}
                <div class="h2-order-detail-row"><span>Shipping</span><span>${shippingInr > 0 ? `₹${formatRs(shippingInr)}` : 'Free'}</span></div>
                ${gstInr > 0 ? `<div class="h2-order-detail-row"><span>GST (Included)</span><span>₹${formatRs(gstInr)}</span></div>` : ''}
                <div class="h2-order-total" style="margin-top:6px;">
                  <span>${payInfo.cls === 'paid' ? 'Paid Amount' : 'Total Amount'}</span>
                  <span>₹${formatRs(totalInr)}</span>
                </div>
              </div>

              ${order.shippingAddress ? `
                <div class="h2-order-detail-section">
                  <div class="h2-order-detail-title">Delivery Address</div>
                  <div class="h2-order-detail-sub">${escapeHtml(order.shippingAddress)}</div>
                </div>
              ` : ''}

              ${!isPendingPayment && order.id ? `
                <div class="h2-order-actions">
                  <button type="button" class="h2-order-action-btn" id="ryanDetailTrackBtn" data-order-id="${escapeHtml(String(order.id))}">Track Order</button>
                  <button type="button" class="h2-order-action-btn h2-order-action-btn--primary" id="ryanDetailInvoiceBtn" data-order-id="${escapeHtml(String(order.id))}">Invoice</button>
                </div>
              ` : ''}
            </div>
          </div>
        `;
        document.getElementById('ryanOrdersBackToListBtn')?.addEventListener('click', renderOrdersList);
        document.getElementById('ryanDetailTrackBtn')?.addEventListener('click', () => openRyanOrderTracking(order.id));
        document.getElementById('ryanDetailInvoiceBtn')?.addEventListener('click', () => openRyanOrderInvoice(order.id));
      };

      const openRyanOrderTracking = async (orderId) => {
        if (!orderId) return;
        listEl.innerHTML = '<div class="h2-orders-loading">Loading tracking details...</div>';
        try {
          const trackRes = await fetch(`/api/merch/orders/${encodeURIComponent(orderId)}/tracking`, {
            credentials: 'include',
            headers: currentAuthToken ? { 'Authorization': `Bearer ${currentAuthToken}` } : {}
          });
          const trackData = await trackRes.json();
          const tracked = trackData?.order || data.orders.find(o => String(o.id) === String(orderId));
          if (!trackRes.ok || !tracked) {
            throw new Error(trackData?.error || trackData?.message || 'Unable to load tracking details.');
          }
          const trackingEvents = Array.isArray(tracked.trackingTimeline) && tracked.trackingTimeline.length
            ? tracked.trackingTimeline
            : (Array.isArray(tracked.timeline) ? tracked.timeline : []);
          const awb = tracked.trackingNumber || tracked.shiprocketAwbCode || '';
          const courier = tracked.carrierName || tracked.shiprocketCourierName || '';
          listEl.innerHTML = `
            <div class="h2-order-tracking-view">
              <button type="button" class="h2-order-action-btn" id="ryanOrdersBackToListBtn">← Back to My Orders</button>
              <div class="h2-order-card" style="margin-top:12px;">
                <div class="h2-order-head">
                  <div>
                    <div class="h2-order-id">Order #${escapeHtml(tracked.orderNumber || String(tracked.id || ''))}</div>
                    <div class="h2-order-date">Status: ${escapeHtml(formatOrderStatusLabel(tracked.status || 'Confirmed'))}</div>
                  </div>
                  <button type="button" class="h2-order-action-btn h2-order-action-btn--primary" id="ryanTrackingInvoiceBtn" data-order-id="${escapeHtml(String(tracked.id || orderId))}">Invoice</button>
                </div>
                ${awb || courier ? `
                  <div class="h2-order-items" style="margin-top:8px;">
                    ${courier ? `<div><strong>Courier:</strong> ${escapeHtml(courier)}</div>` : ''}
                    ${awb ? `<div><strong>Tracking / AWB:</strong> ${escapeHtml(awb)}</div>` : ''}
                  </div>
                ` : `<div class="h2-order-items" style="margin-top:8px;">Your order is being prepared for dispatch.</div>`}
                ${trackingEvents.length ? `
                  <div class="h2-order-tracking-steps">
                    ${trackingEvents.map(step => `
                      <div class="h2-order-tracking-step">
                        <strong>${escapeHtml(step.label || step.status || 'Update')}</strong>
                        ${step.note ? `<span>${escapeHtml(step.note)}</span>` : ''}
                      </div>
                    `).join('')}
                  </div>
                ` : ''}
              </div>
            </div>
          `;
          document.getElementById('ryanOrdersBackToListBtn')?.addEventListener('click', renderOrdersList);
          document.getElementById('ryanTrackingInvoiceBtn')?.addEventListener('click', () => openRyanOrderInvoice(orderId));
        } catch (err) {
          showAuthToast(err?.message || 'Unable to load tracking details.', 'error');
          renderOrdersList();
        }
      };

      const renderOrdersList = () => {
        listEl.innerHTML = data.orders.map(order => {
          const dateStr = order.createdAt ? new Date(order.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Recent';
          const itemsSummary = (order.items || []).map(i => `${i.quantity || 1}× ${escapeHtml(i.productName || i.name || 'Item')}${i.variantLabel ? ` (${escapeHtml(i.variantLabel)})` : ''}`).join(', ');
          const totalInr = order.totalAmount != null ? toInr(order.totalAmount) : (order.pricing?.payable || order.amount || 0);
          const rawStatus = String(order.status || '').toLowerCase();
          const rawPayStatus = String(order.paymentStatus || '').toLowerCase();
          const statusLabel = formatOrderStatusLabel(order.status || order.paymentStatus || 'Confirmed');
          const payInfo = formatPayStatus(order.paymentStatus);
          const isPendingPayment = (rawStatus === 'pending' || rawPayStatus === 'pending') && rawStatus !== 'cancelled';
          return `
            <div class="h2-order-card">
              <div class="h2-order-head">
                <div>
                  <div class="h2-order-id">Order #${escapeHtml(order.orderNumber || order.orderId || order.receipt || String(order.id || ''))}</div>
                  <div class="h2-order-date">Placed on ${dateStr}</div>
                </div>
                <div class="h2-order-badges">
                  <span class="h2-order-status-badge ${payInfo.cls}">${escapeHtml(payInfo.label)}</span>
                  <span class="h2-order-status-badge status">${escapeHtml(statusLabel)}</span>
                </div>
              </div>
              <div class="h2-order-items">
                <strong>Items:</strong> ${itemsSummary || 'Hydrogen Wellness Pack'}
              </div>
              <div class="h2-order-total">
                <span>${payInfo.cls === 'paid' ? 'Paid Amount:' : 'Total Amount:'}</span>
                <span>₹${formatRs(totalInr)}</span>
              </div>
              ${order.id ? `
                <div class="h2-order-actions">
                  <button type="button" class="h2-order-action-btn" data-ryan-order-action="details" data-order-id="${escapeHtml(String(order.id))}">View Details</button>
                  ${!isPendingPayment ? `
                    <button type="button" class="h2-order-action-btn" data-ryan-order-action="track" data-order-id="${escapeHtml(String(order.id))}">Track Order</button>
                    <button type="button" class="h2-order-action-btn h2-order-action-btn--primary" data-ryan-order-action="invoice" data-order-id="${escapeHtml(String(order.id))}">Invoice</button>
                  ` : ''}
                </div>
              ` : ''}
            </div>
          `;
        }).join('');

        listEl.querySelectorAll('[data-ryan-order-action="details"]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const orderId = btn.getAttribute('data-order-id');
            const matched = data.orders.find(o => String(o.id) === String(orderId));
            if (matched) renderOrderDetails(matched);
          });
        });

        listEl.querySelectorAll('[data-ryan-order-action="track"]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const orderId = btn.getAttribute('data-order-id');
            if (orderId) openRyanOrderTracking(orderId);
          });
        });

        listEl.querySelectorAll('[data-ryan-order-action="invoice"]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const orderId = btn.getAttribute('data-order-id');
            if (orderId) openRyanOrderInvoice(orderId);
          });
        });
      };

      const openRyanOrderInvoice = async (orderId) => {
        try {
          const invRes = await fetch(`/api/merch/orders/${encodeURIComponent(orderId)}/invoice-link`, {
            credentials: 'include',
            headers: currentAuthToken ? { 'Authorization': `Bearer ${currentAuthToken}` } : {}
          });
          const invData = await invRes.json();
          if (!invRes.ok || !invData?.invoiceUrl) {
            throw new Error(invData?.error || invData?.message || 'Invoice unavailable.');
          }
          const opened = window.open(invData.invoiceUrl, '_blank');
          if (!opened || opened.closed || typeof opened.closed === 'undefined') {
            window.location.assign(invData.invoiceUrl);
          }
        } catch (err) {
          showAuthToast(err?.message || 'Unable to open invoice.', 'error');
        }
      };

      renderOrdersList();
    } else {
      listEl.innerHTML = `
        <div class="h2-orders-empty">
          <p>No past orders found under your account.</p>
          <a href="#collection" class="btn btn-ryans-collection" style="margin-top:10px;display:inline-block;" onclick="closeMyOrdersModal()">Shop Ryan's Collection</a>
        </div>
      `;
    }
  } catch (err) {
    listEl.innerHTML = '<div class="h2-orders-empty">Unable to fetch orders. Please sign in again.</div>';
  }
}

async function openInfluencerDashboardModal() {
  const modal = document.getElementById('myOrdersModal');
  const backdrop = document.getElementById('myOrdersBackdrop');
  const listEl = document.getElementById('myOrdersList');
  const titleEl = document.getElementById('myOrdersTitle');
  const subtitleEl = document.getElementById('myOrdersSubtitle');
  if (!modal || !backdrop || !listEl) return;

  if (titleEl) titleEl.textContent = 'Influencer Dashboard';
  if (subtitleEl) subtitleEl.textContent = 'Your Ryan Fernando × H2 creator performance and referrals.';
  modal.hidden = false;
  backdrop.hidden = false;
  document.body.style.overflow = 'hidden';
  listEl.innerHTML = '<div class="h2-orders-loading">Loading your influencer dashboard...</div>';

  try {
    const res = await fetch('/api/merch/influencer-dashboard?page=1&pageSize=100', {
      credentials: 'include',
      headers: currentAuthToken ? { 'Authorization': `Bearer ${currentAuthToken}` } : {}
    });
    const data = await res.json();
    if (!res.ok || !data) {
      listEl.innerHTML = `<div class="h2-orders-empty">${escapeHtml(data?.message || 'Influencer dashboard is not available for this account.')}</div>`;
      return;
    }

    const summary = data.summary || {};
    const formatPaise = (paise) => formatRs(Math.round(Number(paise || 0) / 100));
    const orders = Array.isArray(data.orders) ? data.orders : (Array.isArray(data.sales) ? data.sales : []);
    const coupons = Array.isArray(data.coupons) ? data.coupons : [];

    listEl.innerHTML = `
      <div class="ryan-inf-grid">
        <div class="ryan-inf-stat">
          <span>Orders Referred</span>
          <strong>${escapeHtml(String(summary.totalOrdersReferred ?? orders.length ?? 0))}</strong>
        </div>
        <div class="ryan-inf-stat">
          <span>Total Sales</span>
          <strong>₹${formatPaise(summary.totalSalesGenerated)}</strong>
        </div>
        <div class="ryan-inf-stat">
          <span>Commission Earned</span>
          <strong>₹${formatPaise(summary.totalCommissionEarned)}</strong>
        </div>
        <div class="ryan-inf-stat">
          <span>Pending Payout</span>
          <strong>₹${formatPaise(summary.commissionPending)}</strong>
        </div>
      </div>
      ${coupons.length ? `
        <div class="h2-order-card" style="margin-top:12px;">
          <div class="h2-order-id" style="margin-bottom:6px;">Active Coupons</div>
          <div class="h2-order-items" style="margin-bottom:0;">
            ${coupons.map((c) => `<code>${escapeHtml(c.code || '')}</code>`).join(' · ')}
          </div>
        </div>
      ` : ''}
      <div style="display:flex;justify-content:space-between;align-items:center;margin:14px 0 8px;">
        <strong style="font-size:13px;color:#2D2622;">Referred Orders (${orders.length})</strong>
        <a class="h2-order-action-btn" href="/api/merch/influencer-dashboard/report" target="_blank" rel="noopener">Download CSV</a>
      </div>
      ${orders.length ? orders.slice(0, 25).map((o) => {
        const dt = o.createdAt ? new Date(o.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Recent';
        const amt = formatPaise(o.orderAmount ?? o.totalAmount ?? 0);
        const comm = formatPaise(o.commissionEarned ?? o.commissionAmountPaise ?? 0);
        return `
          <div class="h2-order-card">
            <div class="h2-order-head">
              <div>
                <div class="h2-order-id">${escapeHtml(o.orderNumber || `Order #${o.id || o.orderId || ''}`)}</div>
                <div class="h2-order-date">${dt}${o.couponCode ? ` · ${escapeHtml(o.couponCode)}` : ''}</div>
              </div>
              <span class="h2-order-status-badge paid">${escapeHtml(String(o.paymentStatus || o.status || 'Paid').replace(/_/g, ' '))}</span>
            </div>
            <div class="h2-order-total">
              <span>Order: ₹${amt}</span>
              <span>Commission: ₹${comm}</span>
            </div>
          </div>
        `;
      }).join('') : '<div class="h2-orders-empty">No referred orders yet.</div>'}
    `;
  } catch (err) {
    listEl.innerHTML = '<div class="h2-orders-empty">Unable to load influencer dashboard. Please sign in again.</div>';
  }
}

function closeMyOrdersModal() {
  const modal = document.getElementById('myOrdersModal');
  const backdrop = document.getElementById('myOrdersBackdrop');
  if (modal) modal.hidden = true;
  if (backdrop) backdrop.hidden = true;
  document.body.style.overflow = '';
}

function showAuthToast(msg) {
  let toast = document.getElementById('h2AuthToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'h2AuthToast';
    toast.style.cssText = 'position:fixed;bottom:24px;right:24px;background:#243038;color:#FFFFFF;padding:12px 20px;border-radius:10px;font-size:13.5px;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,0.2);z-index:9999;transition:all 0.25s ease;display:flex;align-items:center;gap:10px;';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.style.opacity = '1';
  toast.style.transform = 'translateY(0)';
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
  }, 3500);
}

