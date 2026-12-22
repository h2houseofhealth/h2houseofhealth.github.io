(function initH2ProductDetail(global) {
  'use strict';

  const FALLBACK_PRODUCT_IMAGE = '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg';
  const BOTTLE_DETAIL_FEATURE_IMAGE = '/cdn/shop/files/h2-bottle-transparent.png';
  const BOTTLE_DETAIL_FEATURE_SLIDES = [
    { src: '/cdn/shop/files/h2-bottle-product-features-front.png', label: 'Hydrogen water bottle front view' },
    { src: '/cdn/shop/files/h2-bottle-product-features-frontwithbag.png', label: 'Hydrogen water bottle with bag' },
    { src: '/cdn/shop/files/h2-bottle-product-features-bottom.png', label: 'Hydrogen water bottle bottom view' },
    { src: '/cdn/shop/files/h2-bottle-product-features-top.png', label: 'Hydrogen water bottle top view' },
  ];
  const MIST_DETAIL_FEATURE_SLIDES = {
    black: [
      { src: '/cdn/shop/files/products/h2-mist-product-features-front-black 1.png', label: 'Hydrogen mist sprayer black front view' },
      { src: '/cdn/shop/files/products/h2-mist-product-features-side-black-connected-cable 1.png', label: 'Hydrogen mist sprayer black side view with connected cable' },
    ],
    white: [
      { src: '/cdn/shop/files/products/h2-mist-product-features-front-correct-nozzle 1.png', label: 'Hydrogen mist sprayer white front view with correct nozzle' },
      { src: '/cdn/shop/files/products/h2-mist-product-features-side-connected-cable 1.png', label: 'Hydrogen mist sprayer white side view with connected cable' },
    ],
    default: [
      { src: '/cdn/shop/files/h2-mist-product-features-front.png', label: 'Hydrogen mist sprayer front view' },
      { src: '/cdn/shop/files/h2-mist-product-features-top.png', label: 'Hydrogen mist sprayer tank view' },
      { src: '/cdn/shop/files/h2-mist-product-features-chargeport.png', label: 'Hydrogen mist sprayer charge port view' },
      { src: '/cdn/shop/files/h2-mist-product-features-side.png', label: 'Hydrogen mist sprayer side view' },
    ],
  };
  const HOODIE_DETAIL_FEATURE_IMAGE = '/cdn/shop/files/h2-hoodie-product-features.png';
  const HOODIE_CARD_IMAGE = '/cdn/shop/files/hero/h2-hoodie-transparent-source.png';

  const BOTTLE_DETAIL_FAQS = [
    {
      q: 'How does the H2 Molecular Hydrogen Water Bottle work?',
      a: 'It uses solid polymer electrolyte (SPE) and proton exchange membrane (PEM) electrolysis to infuse drinking water with pure dissolved molecular hydrogen gas (up to 3,000+ ppb) in a single 5-minute cycle.',
    },
    {
      q: 'What water can I use in the bottle?',
      a: 'Use filtered drinking water, purified water, or mineral water. Avoid hot boiling water, carbonated soda, or juices in the bottle.',
    },
    {
      q: 'What materials is the bottle made of?',
      a: 'Built with a durable BPA-free glass body, a protective stainless steel shell, and platinum-titanium electrolysis electrodes.',
    },
    {
      q: 'How do I charge and clean the bottle?',
      a: 'Powered by a rechargeable 700mAh lithium polymer battery charged via USB-C. Hand wash the glass body with mild soap; keep the electronic base dry.',
    },
    {
      q: 'What is the warranty and return coverage?',
      a: 'Covered by a 7-day transit damage replacement upon delivery and a 6-month parts warranty for electrical and mechanical components.',
    },
  ];

  const MIST_DETAIL_FAQS = [
    {
      q: 'What is the H2 Hydrogen Mist Spray and how does it work?',
      a: 'Combines micro-electrolysis with ultrasonic atomization to produce a fine hydrogen-rich mist (1000 ppb concentration) for instant, refreshing facial hydration.',
    },
    {
      q: 'What is the tank capacity and battery life?',
      a: 'Features a 13ml water tank and a rechargeable 500mAh battery charged via Micro USB, providing multiple mist cycles on a single charge.',
    },
    {
      q: 'What type of water should I use in the mist spray?',
      a: 'Use clean drinking water or mineral water. Do not put essential oils, toners, or heavy lotions inside the tank to prevent nozzle clogging.',
    },
    {
      q: 'How compact and portable is it?',
      a: 'Weighing just 60g and measuring 103mm × 40mm, it fits easily in your pocket, handbag, or gym kit.',
    },
    {
      q: 'What is the warranty and return coverage?',
      a: 'Covered by a 7-day transit damage replacement upon delivery and a 6-month parts warranty for internal components.',
    },
  ];

  function escapeHtml(str) {
    if (str == null) return '';
    const div = document.createElement('div');
    div.textContent = String(str);
    return div.innerHTML;
  }

  function formatPrice(amountInr) {
    return '₹' + Number(amountInr || 0).toLocaleString('en-IN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    });
  }

  function normalizeProductImageUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (raw.includes('WhatsApp_Image_2026-02-06_at_16.09.32_27f7d.jpg') || raw.includes('WhatsApp_Image')) {
      return '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg';
    }
    if (/^(https?:|data:|blob:)/i.test(raw)) return raw;
    if (raw.startsWith('/')) return raw;
    if (raw.startsWith('cdn/') || raw.startsWith('booking/') || raw.startsWith('uploads/')) return `/${raw}`;
    return `/cdn/shop/files/${raw}`;
  }

  function isMistProduct(product) {
    const category = String(product?.category || '').trim().toLowerCase();
    const name = String(product?.name || '').trim().toLowerCase();
    return category === 'sprays' || category.includes('mist') || name.includes('mist') || name.includes('spray');
  }

  function isBottleProduct(product) {
    const category = String(product?.category || '').trim().toLowerCase();
    const name = String(product?.name || '').trim().toLowerCase();
    const slug = String(product?.slug || '').trim().toLowerCase();
    return slug === 'molecular-hydrogen-water-bottle' || category === 'bottles' || category.includes('bottle') || name.includes('water bottle');
  }

  function isHoodieProduct(product) {
    const category = String(product?.category || '').trim().toLowerCase();
    const name = String(product?.name || '').trim().toLowerCase();
    return category === 'hoodies' || name.includes('hoodie');
  }

  function getCategoryLabel(category) {
    const labels = {
      hoodies: 'Hoodies',
      bottles: 'Hydrogen Water Bottles',
      sprays: 'Hydrogen Mists',
    };
    if (labels[category]) return labels[category];
    return String(category || 'Products')
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function getProductFallbackImage(product) {
    const category = String(product?.category || '').toLowerCase();
    const name = String(product?.name || '').toLowerCase();
    const color = String(product?.color || '').toLowerCase();
    const sku = String(product?.sku || '').toUpperCase();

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

    if (category === 'sprays' || name.includes('mist') || name.includes('spray')) return '/cdn/shop/files/hero/h2-mist-transparent-source.png';
    if (category === 'bottles' || name.includes('bottle')) return '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg';
    if (category === 'hoodies' || name.includes('hoodie')) return HOODIE_CARD_IMAGE;
    return FALLBACK_PRODUCT_IMAGE;
  }

  function getVariantImageSources(variant, product = null) {
    const rawPrimary = variant?.imageUrl || variant?.image_url || variant?.image || '';
    const fallbackForVariant = getProductFallbackImage({
      ...variant,
      category: product?.category || variant?.category,
      name: product?.name || variant?.name,
    });
    const primary = normalizeProductImageUrl(rawPrimary || fallbackForVariant);
    const gallery = (Array.isArray(variant?.images) ? variant.images : [])
      .map(normalizeProductImageUrl)
      .filter(Boolean);
    const variantSources = [...new Set([primary, ...gallery].filter(Boolean))];
    if (variantSources.length) return variantSources;

    const productSources = (Array.isArray(product?.images) ? product.images : [])
      .map(normalizeProductImageUrl)
      .filter(Boolean);
    const productPrimary = normalizeProductImageUrl(product?.imageUrl || product?.image || '');
    return [...new Set([productPrimary, ...productSources].filter(Boolean))];
  }

  function getGalleryVariantFromThumb(product, index) {
    const category = String(product?.category || '').trim().toLowerCase();
    const variants = Array.isArray(product?.variants) ? product.variants : [];
    if (!variants.length) return null;
    if (category === 'hoodies') {
      return variants[index % variants.length] || variants[0] || null;
    }
    return variants[index] || variants[0] || null;
  }

  function getProductVideoSources(product) {
    const videos = [product?.videoUrl, product?.video_url, ...(Array.isArray(product?.videos) ? product.videos : [])]
      .map((video) => (typeof video === 'string' ? video : video?.src || video?.url || ''))
      .map(normalizeProductImageUrl)
      .filter(Boolean);
    return [...new Set(videos)];
  }

  function getMistFeatureSlides(variant, product = null) {
    const color = String(variant?.color || '').trim().toLowerCase();
    const featureSlides = MIST_DETAIL_FEATURE_SLIDES[color] || MIST_DETAIL_FEATURE_SLIDES.default;
    const primaryImage = getVariantImageSources(variant, product)[0];
    if (!primaryImage) return featureSlides;
    return [
      { src: primaryImage, label: `${product?.name || 'Hydrogen mist sprayer'} ${variant?.color || ''} product view`.trim() },
      ...featureSlides,
    ];
  }

  function getBottleFeatureSlides(variant, product = null) {
    const variantImages = getVariantImageSources(variant, product);
    const variantGalleryImages = (Array.isArray(variant?.images) ? variant.images : [])
      .map(normalizeProductImageUrl)
      .filter(Boolean);
    if (variantGalleryImages.length) {
      return variantImages.map((src, index) => ({
        src,
        label: `${product?.name || 'Hydrogen water bottle'} ${variant?.color || ''} view ${index + 1}`.trim(),
      }));
    }
    const primaryImage = variantImages[0];
    const featureSlides = BOTTLE_DETAIL_FEATURE_SLIDES.map((slide) => ({ ...slide }));
    return primaryImage
      ? [{ src: primaryImage, label: `${product?.name || 'Hydrogen water bottle'} ${variant?.color || ''} product view`.trim() }, ...featureSlides]
      : featureSlides;
  }

  function getProductGallerySlides(product, variant) {
    const videoSlides = getProductVideoSources(product).map((src, index) => ({
      src,
      type: 'video',
      label: `${product.name} video ${index + 1}`,
      productImageIndex: null,
    }));
    if (isMistProduct(product)) {
      return [
        ...getMistFeatureSlides(variant, product).map((slide) => ({ ...slide, productImageIndex: null })),
        ...videoSlides,
      ];
    }
    if (isBottleProduct(product)) {
      return [
        ...getBottleFeatureSlides(variant, product).map((slide) => ({ ...slide, productImageIndex: null })),
        ...videoSlides,
      ];
    }
    const variantImages = getVariantImageSources(variant, product);
    if (variantImages.length) {
      return variantImages.map((src, index) => ({
        src,
        label: `${product.name} ${variant?.color || ''} view ${index + 1}`.trim(),
        productImageIndex: null,
      }));
    }
    const productImages = (product.images || []).map(normalizeProductImageUrl).filter(Boolean);
    return [
      ...productImages.map((src, productImageIndex) => ({
        src,
        label: `${product.name} view ${productImageIndex + 1}`,
        productImageIndex,
      })),
      ...videoSlides,
    ];
  }

  function getProductDetailMainImage(product, variant) {
    const variantSources = getVariantImageSources(variant, product);
    if (variant && variantSources.length) return variantSources[0];

    const category = String(product?.category || '').toLowerCase();
    const name = String(product?.name || '').toLowerCase();
    const slug = String(product?.slug || '').toLowerCase();

    const isBottle = slug === 'molecular-hydrogen-water-bottle' || category === 'bottles';
    const isMist = category === 'sprays' || category.includes('mist') || name.includes('mist') || name.includes('spray');
    const isHoodie = category === 'hoodies' || name.includes('hoodie');
    return isBottle
      ? BOTTLE_DETAIL_FEATURE_IMAGE
      : isMist
        ? getMistFeatureSlides(variant, product)[0].src
        : isHoodie
          ? HOODIE_DETAIL_FEATURE_IMAGE
          : (product.images?.[0] || product.imageUrl || getProductFallbackImage(product));
  }

  function inferSpecifications(product) {
    const category = String(product?.category || '').toLowerCase();
    const name = String(product?.name || '').toLowerCase();
    if (category === 'bottles' || name.includes('bottle')) {
      return {
        'Product type': 'Hydrogen-rich water bottle',
        'Recommended use': 'Use with clean drinking water; follow the product cycle instructions',
      };
    }
    if (category === 'sprays' || name.includes('mist') || name.includes('spray')) {
      return {
        'Product type': 'Hydrogen mist sprayer',
        'Recommended use': 'Fill with clean water and use as directed',
      };
    }
    if (category === 'hoodies' || name.includes('hoodie')) {
      return { 'Product type': 'Premium pullover hoodie', Care: 'Machine wash cold; air dry' };
    }
    return {};
  }

  function normalizeSpecifications(value, product = null) {
    if (!value) return inferSpecifications(product);
    if (typeof value === 'object' && !Array.isArray(value)) return value;
    try {
      const parsed = JSON.parse(String(value));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : inferSpecifications(product);
    } catch {
      return inferSpecifications(product);
    }
  }

  function getProductSpecifications(product, variant = null) {
    const specifications = { ...normalizeSpecifications(product?.specifications, product) };
    const category = String(product?.category || '').toLowerCase();
    const selectedSize = String(variant?.size || '').trim();
    const selectedColor = String(variant?.color || '').trim();

    if (selectedSize && (category === 'bottles' || String(product?.name || '').toLowerCase().includes('bottle'))) {
      specifications.Capacity = selectedSize;
    }
    if (selectedSize && (category === 'sprays' || String(product?.name || '').toLowerCase().includes('mist') || String(product?.name || '').toLowerCase().includes('spray'))) {
      specifications['Product Size'] = selectedSize;
    }
    if (selectedColor && category === 'hoodies') {
      specifications.Colour = selectedColor;
    }
    if (selectedColor) {
      specifications['Selected Colour'] = selectedColor;
    }
    if (selectedSize) {
      specifications['Selected Size'] = selectedSize;
    }
    return specifications;
  }

  function renderProductSpecifications(product, variant = null) {
    const specifications = getProductSpecifications(product, variant);
    const entries = Object.entries(specifications).filter(([label, value]) => String(label).trim() && String(value).trim());
    if (!entries.length) return '';
    return `
      <div class="product-specifications" id="productSpecifications" hidden>
        <h2>Specifications</h2>
        <dl>${entries.map(([label, value]) => `<div class="product-specification"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>
      </div>
    `;
  }

  function renderAccordionChevron() {
    return `
      <svg class="accordion-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="6 9 12 15 18 9"></polyline>
      </svg>
    `;
  }

  function renderReplacementPolicyAccordion(product = null) {
    const isHoodie = product ? isHoodieProduct(product) : false;
    const warrantyHtml = isHoodie ? '' : `
      <h3>6-Month Parts Warranty</h3>
      <p>Replacement of eligible mechanical and electronic product parts is covered by a 6-month parts warranty.</p>
    `;
    return `
      <div class="replacement-policy-accordion">
        <button class="replacement-policy-accordion__button" id="replacementPolicyButton" type="button" aria-expanded="false" aria-controls="replacementPolicyContent">
          <span class="replacement-policy-accordion__heading">
            <svg class="replacement-policy-accordion__icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 11a8.1 8.1 0 0 0-14.4-4.8L4 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M4 4v4h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M4 13a8.1 8.1 0 0 0 14.4 4.8L20 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M20 20v-4h-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <span>${isHoodie ? '7-Day Return Policy (Shipment Damage)' : '7-Day Return &amp; 6-Month Parts Warranty'}</span>
          </span>
          <span class="replacement-policy-accordion__toggle" aria-hidden="true">${renderAccordionChevron()}</span>
        </button>
        <div class="replacement-policy-accordion__content" id="replacementPolicyContent" aria-hidden="true">
          <div class="replacement-policy-accordion__body">
            <p><strong>7-Day Return:</strong> A product can be returned within 7 days of delivery only if it arrives damaged or is not working due to a shipment/transport issue. This is not a general return policy and does not apply to change of mind.</p>
            ${warrantyHtml}
            <p><a href="/refund/" target="_blank" style="color:#ae5431;text-decoration:underline;font-weight:600;">View full return &amp; warranty policy &rarr;</a></p>
          </div>
        </div>
      </div>
    `;
  }

  function renderProductDetailFaq(product, faqContainer) {
    const target = faqContainer || document.getElementById('productDetailFaq');
    if (!target) return;

    let faqs = [];
    let title = '';
    let subtitle = '';

    if (isBottleProduct(product)) {
      faqs = BOTTLE_DETAIL_FAQS;
      title = 'H2 Water Bottle FAQs';
      subtitle = 'Common questions about bottle usage, SPE/PEM electrolysis technology, and maintenance.';
    } else if (isMistProduct(product)) {
      faqs = MIST_DETAIL_FAQS;
      title = 'H2 Hydrogen Mist Spray FAQs';
      subtitle = 'Answers about facial hydration, ultrasonic misting, maintenance, and charging.';
    }

    if (!faqs.length) {
      target.hidden = true;
      target.innerHTML = '';
      return;
    }

    target.hidden = false;
    target.innerHTML = `
      <div class="merch-faq__header">
        <h2 class="section-title">${escapeHtml(title)}</h2>
        <p class="merch-faq__subtitle">${escapeHtml(subtitle)}</p>
      </div>
      <div class="merch-faq__grid">
        ${faqs.map((item) => `
          <div class="merch-faq__item">
            <h3 class="merch-faq__question">${escapeHtml(item.q)}</h3>
            <div class="merch-faq__answer">
              <p>${escapeHtml(item.a)}</p>
            </div>
          </div>
        `).join('')}
      </div>
      <div class="merch-faq__footer">
        <p>Have more questions? <a href="/pages/contact.html">Contact our wellness team</a> or read our <a href="/refund/">7-day return and warranty policy</a>.</p>
      </div>
    `;
  }

  function normalizeApiProductToInr(rawProduct) {
    if (!rawProduct) return null;
    const toInr = (paise) => Math.max(0, Math.round(Number(paise || 0) / 100));
    const variants = (Array.isArray(rawProduct.variants) ? rawProduct.variants : []).map((v) => ({
      ...v,
      id: Number(v.id),
      price: toInr(v.price),
      stock: Number(v.stock || 0),
      imageUrl: normalizeProductImageUrl(v.imageUrl || v.image_url || v.image || ''),
      images: Array.isArray(v.images) ? v.images.map(normalizeProductImageUrl).filter(Boolean) : [],
    }));
    const productImages = (Array.isArray(rawProduct.images) ? rawProduct.images : [])
      .map(normalizeProductImageUrl)
      .filter(Boolean);
    const imageUrl = normalizeProductImageUrl(rawProduct.imageUrl || rawProduct.image_url || rawProduct.image || productImages[0] || getProductFallbackImage(rawProduct));
    return {
      ...rawProduct,
      id: Number(rawProduct.id),
      basePrice: toInr(rawProduct.basePrice ?? rawProduct.base_price),
      price: variants[0]?.price || toInr(rawProduct.basePrice ?? rawProduct.base_price),
      imageUrl,
      image: imageUrl,
      images: productImages.length ? productImages : (imageUrl ? [imageUrl] : []),
      specifications: normalizeSpecifications(rawProduct.specifications || rawProduct.specifications_json, rawProduct),
      variants,
    };
  }

  function render(options) {
    const product = options.priceUnit === 'paise'
      ? normalizeApiProductToInr(options.product)
      : options.product;
    if (!product) return null;

    const galleryEl = options.galleryEl || document.getElementById('productGallery');
    const infoEl = options.infoEl || document.getElementById('productInfo');
    const faqEl = options.faqEl || document.getElementById('productDetailFaq');
    const backBtn = options.backBtn || document.getElementById('backToShopBtn');
    const productsPool = Array.isArray(options.products) ? options.products : [product];
    const showWishlist = options.showWishlist !== false;

    let selectedVariant = options.selectedVariant
      || product.variants.find((v) => String(v.id) === String(options.variantId))
      || product.variants.find((v) => Number(v.stock || 0) > 0)
      || product.variants[0];
    let quantity = Math.max(1, Number(options.quantity || 1));

    const getVariantOfferDetails = typeof options.getVariantOfferDetails === 'function'
      ? options.getVariantOfferDetails
      : () => null;
    const getComboProductOfferBreakdown = typeof options.getComboProductOfferBreakdown === 'function'
      ? options.getComboProductOfferBreakdown
      : () => null;
    const isProductWishlisted = typeof options.isProductWishlisted === 'function'
      ? options.isProductWishlisted
      : () => false;

    if (backBtn && typeof options.onBack === 'function') {
      backBtn.onclick = (e) => {
        e.preventDefault();
        options.onBack();
      };
    }

    function renderGallery() {
      if (!galleryEl) return;
      const slides = getProductGallerySlides(product, selectedVariant);
      const mainImage = getProductDetailMainImage(product, selectedVariant)
        || slides[0]?.src
        || getProductFallbackImage(product);
      galleryEl.innerHTML = `
        <div class="gallery-main gallery-main--${escapeHtml(String(product.category || '').toLowerCase())}" tabindex="0" aria-label="${escapeHtml(product.name)} image gallery">
          <img id="galleryMainImg" src="${escapeHtml(mainImage)}" alt="${escapeHtml(product.name)}" width="600" height="600" onerror="this.onerror=null;this.src='${getProductFallbackImage(product)}'" />
          ${slides.some((slide) => slide.type === 'video') ? '<video id="galleryMainVideo" controls playsinline preload="metadata" hidden></video>' : ''}
          ${slides.length > 1 ? `
            <button class="gallery-nav gallery-nav--previous" type="button" data-gallery-direction="previous" aria-label="Previous product image">&#8592;</button>
            <button class="gallery-nav gallery-nav--next" type="button" data-gallery-direction="next" aria-label="Next product image">&#8594;</button>
          ` : ''}
        </div>
        ${slides.length > 1 ? `
          <div class="gallery-thumbs">
            ${slides.map((slide, i) => `
              <button class="gallery-thumb ${i === 0 ? 'is-active' : ''}" data-index="${i}" type="button" aria-label="View ${escapeHtml(slide.label)}">
                <img src="${escapeHtml(slide.src)}" alt="" width="80" height="80" loading="lazy" />
              </button>
            `).join('')}
          </div>
        ` : ''}
      `;

      let activeIndex = 0;
      const main = galleryEl.querySelector('.gallery-main');
      const mainImageElement = galleryEl.querySelector('#galleryMainImg');
      const mainVideoElement = galleryEl.querySelector('#galleryMainVideo');
      const setActiveSlide = (nextIndex) => {
        activeIndex = (nextIndex + slides.length) % slides.length;
        const slide = slides[activeIndex];
        const isVideo = slide.type === 'video';
        if (mainImageElement) mainImageElement.hidden = isVideo;
        if (mainVideoElement) {
          mainVideoElement.hidden = !isVideo;
          if (isVideo && mainVideoElement.src !== new URL(slide.src, window.location.href).href) {
            mainVideoElement.src = slide.src;
            mainVideoElement.load();
          }
        }
        if (!isVideo && mainImageElement) {
          mainImageElement.src = slide.src;
          mainImageElement.alt = slide.label;
        }
        galleryEl.querySelectorAll('.gallery-thumb').forEach((thumb, index) => {
          thumb.classList.toggle('is-active', index === activeIndex);
        });
        if (Number.isInteger(slide.productImageIndex)) {
          const galleryVariant = getGalleryVariantFromThumb(product, slide.productImageIndex);
          if (galleryVariant) {
            selectedVariant = galleryVariant;
            quantity = 1;
            if (typeof options.onVariantChange === 'function') {
              options.onVariantChange(selectedVariant, product);
            }
            renderInfo();
          }
        }
      };

      galleryEl.querySelectorAll('.gallery-thumb').forEach((thumb) => {
        thumb.addEventListener('click', () => setActiveSlide(Number(thumb.dataset.index)));
      });
      galleryEl.querySelectorAll('[data-gallery-direction]').forEach((button) => {
        button.addEventListener('click', () => setActiveSlide(activeIndex + (button.dataset.galleryDirection === 'next' ? 1 : -1)));
      });
      main?.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowRight') setActiveSlide(activeIndex + 1);
        if (event.key === 'ArrowLeft') setActiveSlide(activeIndex - 1);
      });
    }

    function renderInfo() {
      if (!infoEl) return;
      const variant = selectedVariant;
      const isHoodie = isHoodieProduct(product);
      const offerInfo = getVariantOfferDetails(variant, product) || getComboProductOfferBreakdown(product, variant);
      const isCombo = Boolean(product.isCombo && Array.isArray(product.comboItems) && product.comboItems.length);
      const getComboItemDisplayInfo = (item) => {
        const matchedProduct = productsPool.find((p) => Number(p.id) === Number(item.productId));
        const probe = {
          name: item.productName || item.name || matchedProduct?.name || '',
          slug: item.productSlug || matchedProduct?.slug || '',
          category: item.productCategory || matchedProduct?.category || '',
        };
        const isBottle = isBottleProduct(probe);
        const isMist = isMistProduct(probe);
        const matchedVariant = matchedProduct?.variants?.find((v) => Number(v.id) === Number(item.variantId))
          || matchedProduct?.variants?.[0];
        const size = String(item.size || matchedVariant?.size || (isBottle ? '460ml' : (isMist ? '13ml' : ''))).trim();
        const description = String(
          item.productDescription
          || (isBottle ? 'Portable PEM/SPE electrolysis bottle. Generates hydrogen-rich water in 5 minutes. BPA-free, USB-C rechargeable.' : '')
          || matchedProduct?.description
          || (isMist ? 'Compact hydrogen mist spray for skin rejuvenation. Antioxidant-rich hydrogen water delivery.' : '')
        ).trim();
        return { size, description, category: probe.category };
      };
      const productDescription = isBottleProduct(product)
        ? 'Portable PEM/SPE electrolysis bottle. Generates hydrogen-rich water in 5 minutes. BPA-free, USB-C rechargeable.'
        : product.description;
      const comboDescriptionHtml = isCombo ? (() => {
        const seen = new Set();
        const itemLines = product.comboItems.map((item) => {
          const key = String(item.productId || item.productName || '').toLowerCase();
          if (seen.has(key)) return '';
          seen.add(key);
          const info = getComboItemDisplayInfo(item);
          if (!info.description) return '';
          const title = `${item.productName}${info.size ? ` (${info.size})` : ''}`;
          return `<p><strong>${escapeHtml(title)}:</strong> ${escapeHtml(info.description)}</p>`;
        }).filter(Boolean).join('');
        const baseLine = productDescription ? `<p>${escapeHtml(productDescription)}</p>` : '';
        return `<div class="detail-description detail-description--combo">${baseLine}${itemLines}</div>`;
      })() : `<p class="detail-description">${escapeHtml(productDescription)}</p>`;

      const sizes = [...new Set(product.variants.map((v) => v.size).filter(Boolean))];
      const colors = [...new Set(product.variants.map((v) => v.color).filter(Boolean))];
      const wishlisted = isProductWishlisted(product, variant);

      infoEl.innerHTML = `
        <p class="detail-kicker">${escapeHtml(getCategoryLabel(product.category))}</p>
        <h1 class="detail-title">${escapeHtml(product.name)}</h1>
        ${offerInfo ? `
          <div class="detail-offer-banner">
            <span class="detail-offer-badge">${escapeHtml(offerInfo.discountLabel)}</span>
            ${offerInfo.name ? `<span class="detail-offer-name">${escapeHtml(offerInfo.name)}</span>` : ''}
          </div>
          <div class="detail-pricing-row">
            <span class="detail-price__original">${formatPrice(offerInfo.originalPrice)}</span>
            <strong class="detail-price__discounted">${formatPrice(offerInfo.offerPrice)}</strong>
            <span class="detail-price__savings">Save ${formatPrice(offerInfo.savings)}</span>
          </div>
        ` : `
          <p class="detail-price">${formatPrice(variant.price)}</p>
        `}
        ${comboDescriptionHtml}
        ${isCombo ? `
          <div class="combo-product-details">
            <strong>Included in this combo</strong>
            <div class="combo-product-details__items">
              ${product.comboItems.map((item) => {
                const info = getComboItemDisplayInfo(item);
                const fallback = getProductFallbackImage({
                  ...item,
                  name: item.productName || item.name,
                  category: info.category || (String(item.productName || '').toLowerCase().includes('bottle') ? 'bottles' : String(item.productName || '').toLowerCase().includes('mist') ? 'sprays' : ''),
                });
                const image = normalizeProductImageUrl(item.imageUrl || fallback);
                return `<div class="combo-product-details__item"><img src="${escapeHtml(image)}" alt="" onerror="this.onerror=null;this.src='${escapeHtml(fallback)}';" /><span>${escapeHtml(item.productName)}<small>${escapeHtml([info.size, item.color].filter(Boolean).join(' / ') || item.sku || 'Default variant')}</small></span></div>`;
              }).join('')}
            </div>
          </div>
        ` : ''}
        ${Object.keys(getProductSpecifications(product, variant)).length ? `<button class="more-details-button" id="moreDetailsButton" type="button" aria-expanded="false" aria-controls="productSpecifications">More details <span class="more-details-button__toggle" aria-hidden="true">${renderAccordionChevron()}</span></button>` : ''}
        ${renderProductSpecifications(product, variant)}

        ${sizes.length > 0 ? `
          <div class="variant-group">
            <span class="variant-label">Size</span>
            <div class="variant-options">
              ${sizes.map((size) => {
                const v = product.variants.find((x) => x.size === size && x.color === (variant.color || colors[0]));
                const isSelected = variant.size === size;
                const isSoldOut = v && Number(v.stock || 0) <= 0;
                const hasOffer = v && getVariantOfferDetails(v, product) !== null;
                return `<button class="variant-option ${isSelected ? 'is-selected' : ''} ${isSoldOut ? 'is-disabled' : ''} ${hasOffer ? 'has-offer' : ''}" data-size="${escapeHtml(size)}" type="button" ${!v ? 'disabled' : ''}>${escapeHtml(size)}${hasOffer ? ' <span class="variant-offer-dot" title="Special offer">•</span>' : ''}</button>`;
              }).join('')}
            </div>
          </div>
        ` : ''}

        ${colors.length > 0 ? `
          <div class="variant-group">
            <span class="variant-label">Color</span>
            <div class="variant-options">
              ${colors.map((color) => {
                const v = product.variants.find((x) => x.color === color && x.size === (variant.size || sizes[0]));
                const isSelected = variant.color === color;
                const isSoldOut = v && Number(v.stock || 0) <= 0;
                const hasOffer = v && getVariantOfferDetails(v, product) !== null;
                return `<button class="variant-option ${isSelected ? 'is-selected' : ''} ${isSoldOut ? 'is-disabled' : ''} ${hasOffer ? 'has-offer' : ''}" data-color="${escapeHtml(color)}" type="button" ${!v ? 'disabled' : ''}>${escapeHtml(color)}${hasOffer ? ' <span class="variant-offer-dot" title="Special offer">•</span>' : ''}</button>`;
              }).join('')}
            </div>
          </div>
        ` : ''}

        ${isBottleProduct(product) ? `
          <div class="bottle-color-policy-notice" style="margin: 8px 0 14px; padding: 10px 12px; background: #fff8f5; border: 1px solid #f2e2d8; border-left: 3px solid #ae5431; border-radius: 6px; font-size: 12px; color: #4b5563; line-height: 1.45;">
            <strong style="color: #ae5431;">Bottle Color Disclaimer:</strong> The color of the bottle may vary depending on availability. Customers may receive the bottle in any available color, and a specific color cannot be guaranteed. Product images are for illustrative purposes only.
          </div>
        ` : ''}

        <div class="quantity-control">
          <label>Quantity</label>
          <button class="qty-btn" id="qtyDec" type="button">-</button>
          <span class="qty-value" id="qtyValue">${quantity}</span>
          <button class="qty-btn" id="qtyInc" type="button">+</button>
        </div>

        ${renderReplacementPolicyAccordion(product)}

        <div class="detail-actions ${showWishlist ? '' : 'detail-actions--two'}">
          <button id="addToCartBtn" class="btn btn-primary btn-lg" type="button" ${variant.stock <= 0 ? 'disabled' : ''}>
            ${variant.stock <= 0 ? (isHoodie ? 'Sold Out' : 'Out of Stock') : 'Add to Cart'}
          </button>
          <button id="buyNowBtn" class="btn btn-secondary btn-lg" type="button" ${variant.stock <= 0 ? 'disabled' : ''}>
            ${variant.stock <= 0 ? 'Unavailable' : 'Buy Now'}
          </button>
          ${showWishlist ? `
            <button id="addToWishlistBtn" class="btn btn-outline btn-lg${wishlisted ? ' is-selected' : ''}" type="button" aria-pressed="${wishlisted}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 8.8c0 5.2-8.8 10.1-8.8 10.1S3.2 14 3.2 8.8A4.7 4.7 0 0 1 12 6.2a4.7 4.7 0 0 1 8.8 2.6Z" stroke-linejoin="round"/></svg><span>${wishlisted ? 'Wishlisted' : 'Add to Wishlist'}</span></button>
          ` : ''}
        </div>
      `;

      const moreDetailsButton = infoEl.querySelector('#moreDetailsButton');
      const specificationsPanel = infoEl.querySelector('#productSpecifications');
      moreDetailsButton?.addEventListener('click', () => {
        const isOpen = !specificationsPanel.hidden;
        specificationsPanel.hidden = isOpen;
        moreDetailsButton.setAttribute('aria-expanded', String(!isOpen));
      });

      const replacementPolicyButton = infoEl.querySelector('#replacementPolicyButton');
      const replacementPolicyContent = infoEl.querySelector('#replacementPolicyContent');
      replacementPolicyButton?.addEventListener('click', () => {
        const isOpen = replacementPolicyButton.getAttribute('aria-expanded') === 'true';
        replacementPolicyButton.setAttribute('aria-expanded', String(!isOpen));
        replacementPolicyContent?.setAttribute('aria-hidden', String(isOpen));
        replacementPolicyButton.closest('.replacement-policy-accordion')?.classList.toggle('is-open', !isOpen);
      });

      infoEl.querySelectorAll('[data-size]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const size = btn.dataset.size;
          const color = selectedVariant.color;
          const match = product.variants.find((v) => v.size === size && v.color === color)
            || product.variants.find((v) => v.size === size);
          if (match) {
            selectedVariant = match;
            quantity = 1;
            if (typeof options.onVariantChange === 'function') {
              options.onVariantChange(selectedVariant, product);
            }
            renderGallery();
            renderInfo();
          }
        });
      });

      infoEl.querySelectorAll('[data-color]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const color = btn.dataset.color;
          const size = selectedVariant.size;
          const match = product.variants.find((v) => v.color === color && v.size === size)
            || product.variants.find((v) => v.color === color);
          if (match) {
            selectedVariant = match;
            quantity = 1;
            if (typeof options.onVariantChange === 'function') {
              options.onVariantChange(selectedVariant, product);
            }
            renderGallery();
            renderInfo();
          }
        });
      });

      infoEl.querySelector('#qtyDec')?.addEventListener('click', () => {
        if (quantity > 1) {
          quantity--;
          const valEl = infoEl.querySelector('#qtyValue');
          if (valEl) valEl.textContent = quantity;
        }
      });

      infoEl.querySelector('#qtyInc')?.addEventListener('click', () => {
        if (quantity < Number(selectedVariant?.stock || 0)) {
          quantity++;
          const valEl = infoEl.querySelector('#qtyValue');
          if (valEl) valEl.textContent = quantity;
        }
      });

      infoEl.querySelector('#addToCartBtn')?.addEventListener('click', () => {
        if (selectedVariant && Number(selectedVariant.stock || 0) > 0 && typeof options.onAddToCart === 'function') {
          options.onAddToCart(product, selectedVariant, quantity);
        }
      });

      infoEl.querySelector('#buyNowBtn')?.addEventListener('click', () => {
        if (selectedVariant && Number(selectedVariant.stock || 0) > 0 && typeof options.onBuyNow === 'function') {
          options.onBuyNow(product, selectedVariant, quantity);
        }
      });

      infoEl.querySelector('#addToWishlistBtn')?.addEventListener('click', (event) => {
        if (typeof options.onWishlist === 'function') {
          options.onWishlist(event.currentTarget, product, selectedVariant);
        }
      });

      if (typeof options.afterInfoRender === 'function') {
        options.afterInfoRender(product, selectedVariant);
      }
    }

    renderGallery();
    renderInfo();
    renderProductDetailFaq(product, faqEl);

    return {
      getProduct: () => product,
      getSelectedVariant: () => selectedVariant,
      getQuantity: () => quantity,
      rerender: () => {
        renderGallery();
        renderInfo();
        renderProductDetailFaq(product, faqEl);
      },
    };
  }

  global.H2ProductDetail = {
    render,
    normalizeApiProductToInr,
    renderProductGallery: render,
    renderProductDetailFaq,
    getProductDetailMainImage,
    getProductGallerySlides,
    getVariantImageSources,
    getProductFallbackImage,
    getProductSpecifications,
    isBottleProduct,
    isMistProduct,
    isHoodieProduct,
    formatPrice,
  };
})(window);

