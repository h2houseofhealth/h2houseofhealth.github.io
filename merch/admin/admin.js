// Merch Admin Core: state, API client, shared helpers, Dashboard, Products, Bin, Categories
'use strict';

  const SECTION_TITLES = {
    dashboard: 'Dashboard',
    products: 'Products',
    trash: 'Bin',
    offers: 'Offers',
    categories: 'Categories',
    orders: 'Orders',
    customers: 'Customers',
    coupons: 'Coupons',
    influencers: 'Influencers',
    reports: 'Reports',
    settings: 'Settings',
  };

  const APP_TIME_ZONE = 'Asia/Kolkata';
  const FIXED_ADMIN_EMAIL = 'h2houseofhealth@gmail.com';

  function getAppToday() {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: APP_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date()).reduce((result, part) => {
      if (part.type !== 'literal') result[part.type] = part.value;
      return result;
    }, {});
    // Use noon to keep calendar calculations stable regardless of the browser's local timezone.
    return new Date(`${parts.year}-${parts.month}-${parts.day}T12:00:00`);
  }

  function getAppTodayDateString() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: APP_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  function getViewFromLocation() {
    const hash = String(window.location.hash || '').replace(/^#\/?/, '').trim().toLowerCase();
    if (hash && SECTION_TITLES[hash]) {
      return hash;
    }
    const searchParams = new URLSearchParams(window.location.search);
    const sectionParam = String(searchParams.get('section') || searchParams.get('view') || '').trim().toLowerCase();
    if (sectionParam && SECTION_TITLES[sectionParam]) {
      return sectionParam;
    }
    return 'dashboard';
  }

  const today = getAppToday();
  const LOW_STOCK_THRESHOLD = 15;
  const NOTIFICATION_STATE_STORAGE_KEY = 'merch_admin_notification_state_v1';
  // Earthy chart palette based on the House of Health visual language.
  // Keep the terracotta accent first so the revenue chart and line mode lead
  // with the same color used throughout the admin UI.
  const REVENUE_BAR_COLORS = ['var(--admin-accent)', '#d9825e', '#a9472f', '#b9674b', '#8f392b', '#e0a080', 'var(--admin-accent)', '#c96d4b', '#9f4937', '#e7b49a', '#b85a40', '#d49372'];
  const ORDER_STATUS_COLORS = {
    pending: '#e7b49a',
    processing: '#c8652d',
    shipped: '#d9825e',
    delivered: '#b9674b',
    cancelled: '#8f392b',
    returned: '#a9472f',
    stock_shortage: '#b83220',
  };
  const REVENUE_PERIOD_OPTIONS = [
    { value: 'year', label: '12 Months (Jan-Dec)' },
    ...Array.from({ length: 12 }, (_, index) => ({
      value: `month-${String(index + 1).padStart(2, '0')}`,
      label: new Intl.DateTimeFormat('en-IN', { month: 'long' }).format(new Date(2000, index, 1)),
    })),
    { value: 'custom', label: 'Custom Range' },
  ];
  const ORDER_STATUS_PERIOD_OPTIONS = [
    { value: 'today', label: 'Today' },
    { value: 'week', label: 'This Week' },
    { value: 'month', label: 'This Month' },
    { value: 'quarter', label: 'This Quarter' },
    { value: 'year', label: 'This Year' },
    { value: 'custom', label: 'Custom Range' },
  ];

  function pad(num) {
    return String(num).padStart(2, '0');
  }

  function toISODate(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function getLocalDateInputMax() {
    return toISODate(new Date());
  }

  function daysAgo(days) {
    const date = new Date(today);
    date.setDate(date.getDate() - days);
    return toISODate(date);
  }

  function money(paise) {
    const amount = Number(paise || 0) / 100;

    return '\u20B9' + amount.toLocaleString('en-IN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    });
  }

  function catalogPrice(value) {
    return '\u20B9' + Number(value || 0).toLocaleString('en-IN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    });
  }

  function dateLabel(value) {
    const parsed = parseAppTimestamp(value);
    if (Number.isNaN(parsed.getTime())) return String(value || 'N/A');
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: APP_TIME_ZONE,
    }).format(parsed);
  }

  function timeLabel(value) {
    const parsed = parseAppTimestamp(value);
    if (Number.isNaN(parsed.getTime())) return String(value || '');
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: APP_TIME_ZONE,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(parsed);
  }

  function escapeHtml(value) {
    const div = document.createElement('div');
    div.textContent = String(value ?? '');
    return div.innerHTML;
  }

  function initials(name) {
    const raw = String(name || '').trim();
    if (!raw) return 'H2';
    if (/^h2\b/i.test(raw)) return 'H2';
    const parts = raw.split(/\s+/).filter(Boolean);
    if (parts.length === 1 && parts[0].length <= 2) return parts[0].toUpperCase();
    return parts
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'H2';
  }

  function slugify(value) {
    return String(value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function statusClass(status) {
    return `admin-badge--${String(status || 'draft').toLowerCase().replace(/_/g, '-')}`;
  }

  function getCouponTypeValue(coupon) {
    const explicitType = String(coupon?.couponType || coupon?.coupon_type || coupon?.couponCategory || coupon?.ownerType || '').trim().toLowerCase();
    if (explicitType === 'friends_family') return 'friends_family';
    if (Number(coupon?.influencerId || 0) > 0 || coupon?.influencerName || coupon?.influencer) return 'influencer';
    if (explicitType === 'first_purchase') return 'first_purchase';
    if (explicitType === 'seasonal') return 'seasonal';
    if (explicitType === 'festival') return 'festival';
    if (explicitType === 'private') return 'private';
    if (explicitType === 'influencer') return 'influencer';
    const campaignName = String(coupon?.festivalName || '').trim().toLowerCase();
    if (campaignName.includes('first')) return 'first_purchase';
    if (campaignName.includes('festival')) return 'festival';
    if (campaignName.includes('season')) return 'seasonal';
    if (explicitType === 'public' || explicitType === 'general') return 'general';
    return 'general';
  }

  function getCouponTypeLabel(coupon) {
    const typeValue = getCouponTypeValue(coupon);
    if (typeValue === 'friends_family') return 'Friends & Family Coupon';
    if (typeValue === 'influencer') return 'Influencer Coupon';
    if (typeValue === 'private') return 'Private Coupon';
    if (typeValue === 'first_purchase') return 'First Purchase Coupon';
    if (typeValue === 'seasonal') return 'Seasonal Coupon';
    if (typeValue === 'festival') return 'Festival Coupon';
    return 'General Coupon';
  }

  function formatCount(value) {
    return Number(value || 0).toLocaleString('en-IN');
  }

  function getLowStockProducts(products = state.products) {
    return (Array.isArray(products) ? products : [])
      .filter((product) => !product.archived && Number(product.stock || 0) > 0 && Number(product.stock || 0) <= LOW_STOCK_THRESHOLD)
      .sort((a, b) => Number(a.stock || 0) - Number(b.stock || 0));
  }

  function getLowStockLabel(product) {
    const stock = Number(product?.stock || 0);
    if (stock <= 0) return 'Out of stock';
    if (stock <= LOW_STOCK_THRESHOLD) return `Low stock (${stock} left)`;
    return `In stock (${stock})`;
  }

  function getStockClass(product) {
    return Number(product?.stock || 0) <= LOW_STOCK_THRESHOLD ? 'admin-stock-value--low' : 'admin-stock-value--ok';
  }

  const ORDER_STATUS_META = {
    pending: { label: 'Pending', color: ORDER_STATUS_COLORS.pending },
    processing: { label: 'Processing', color: ORDER_STATUS_COLORS.processing },
    shipped: { label: 'Shipped', color: ORDER_STATUS_COLORS.shipped },
    delivered: { label: 'Delivered', color: ORDER_STATUS_COLORS.delivered },
    cancelled: { label: 'Cancelled', color: ORDER_STATUS_COLORS.cancelled },
    returned: { label: 'Returned', color: ORDER_STATUS_COLORS.returned },
    stock_shortage: { label: 'Stock Shortage', color: ORDER_STATUS_COLORS.stock_shortage },
  };

  function normalizeOrderStatus(status) {
    const value = String(status || 'pending')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_')
      .replace(/^order_/, '');
    return ORDER_STATUS_META[value] ? value : 'pending';
  }

  function buildOrderStatusDistribution(orders) {
    const breakdown = Object.fromEntries(Object.keys(ORDER_STATUS_META).map((status) => [status, 0]));

    for (const order of Array.isArray(orders) ? orders : []) {
      const status = normalizeOrderStatus(order?.status ?? order?.orderStatus);
      breakdown[status] += 1;
    }

    const total = Object.values(breakdown).reduce((sum, value) => sum + Number(value || 0), 0);
    const segments = Object.entries(breakdown)
      .filter(([, count]) => count > 0)
      .map(([status, count]) => ({
        status,
        label: ORDER_STATUS_META[status].label,
        color: ORDER_STATUS_META[status].color,
        count,
        percent: total ? (count / total) * 100 : 0,
      }));

    return { total, breakdown, segments };
  }

  function getOrderStatusPeriodDates(period, fromValue, toValue) {
    const start = new Date(today);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);

    if (period === 'custom') {
      const from = new Date(`${fromValue || toISODate(today)}T00:00:00`);
      const to = new Date(`${toValue || fromValue || toISODate(today)}T00:00:00`);
      if (!Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime())) {
        from.setHours(0, 0, 0, 0);
        to.setHours(0, 0, 0, 0);
        to.setDate(to.getDate() + 1);
        return { start: from, end: to };
      }
    }

    if (period === 'week') {
      const day = start.getDay();
      start.setDate(start.getDate() - (day === 0 ? 6 : day - 1));
      end.setTime(start.getTime());
      end.setDate(end.getDate() + 7);
    } else if (period === 'month') {
      start.setDate(1);
      end.setTime(start.getTime());
      end.setMonth(end.getMonth() + 1);
    } else if (period === 'quarter') {
      start.setMonth(Math.floor(start.getMonth() / 3) * 3, 1);
      end.setTime(start.getTime());
      end.setMonth(end.getMonth() + 3);
    } else if (period === 'year') {
      start.setMonth(0, 1);
      end.setTime(start.getTime());
      end.setFullYear(end.getFullYear() + 1);
    }

    return { start, end };
  }

  function filterOrdersByStatusPeriod(orders, period, fromValue, toValue) {
    // Keep this client-side adapter isolated so it can be replaced with an API
    // request later without changing the chart, counters, or summary renderer.
    const { start, end } = getOrderStatusPeriodDates(period, fromValue, toValue);
    return (Array.isArray(orders) ? orders : []).filter((order) => {
      const createdAt = getOrderCreatedAt(order);
      return !Number.isNaN(createdAt.getTime()) && createdAt >= start && createdAt < end;
    });
  }

  function getOrderStatusPeriodSummary(period, label, count, fromValue, toValue) {
    if (period === 'custom' && fromValue && toValue) {
      return `${formatCount(count)} order(s) from ${dateLabel(fromValue)} to ${dateLabel(toValue)}.`;
    }
    return `${formatCount(count)} order(s) in ${label.toLowerCase()}.`;
  }

  function renderOrderStatusRing(distribution) {
    const segments = Array.isArray(distribution?.segments) ? distribution.segments : [];
    const total = Number(distribution?.total || 0);

    if (!segments.length || !total) {
      return `
        <div class="admin-chart-ring admin-chart-ring--empty">
          <span>
            <strong>0</strong>
            <small>No orders</small>
          </span>
        </div>
      `;
    }

    let start = 0;
    const slices = segments.map((segment) => {
      const end = start + segment.percent;
      const slice = `${segment.color} ${start}% ${end}%`;
      start = end;
      return slice;
    });

    return `
      <div class="admin-chart-ring" style="background: conic-gradient(${slices.join(', ')})">
        <span>
          <strong>${formatCount(total)}</strong>
          <small>Total Orders</small>
        </span>
      </div>
    `;
  }

  function renderStatusLegend(distribution) {
    const segments = Array.isArray(distribution?.segments) ? distribution.segments : [];
    if (!segments.length) {
      return '<span class="admin-chip">No status data</span>';
    }

    return segments
      .map((segment) => `
        <span class="admin-chip admin-chip--status">
          <span class="admin-chip__swatch" style="background:${segment.color};"></span>
          ${escapeHtml(segment.label)} ${formatCount(segment.count)}
        </span>
      `)
      .join('');
  }

  function normalizeCouponCodes(value) {
    return Array.from(
      new Set(
        String(value || '')
          .split(/[\n,]/)
          .map((item) => item.trim().toUpperCase())
          .filter(Boolean)
      )
    );
  }

  function isLikelyEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim()) && !isPlaceholderEmail(value);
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

  function displayEmail(email, fallback = 'Email not provided') {
    return !email || isPlaceholderEmail(email) ? fallback : email;
  }

  function getInfluencerById(id) {
    return state.influencers.find((item) => Number(item.id) === Number(id)) || null;
  }

  function getCouponInfluencerLabel(coupon) {
    const influencer = coupon?.influencer || getInfluencerById(coupon?.influencerId);
    return String(
      coupon?.influencerName ||
      influencer?.name ||
      coupon?.owner ||
      coupon?.recipientName ||
      ''
    ).trim();
  }

  const COUPON_CATEGORY_OPTIONS = [
    { value: 'public', label: 'Public Coupon' },
    { value: 'seasonal', label: 'Seasonal Coupon' },
    { value: 'festival', label: 'Festival Coupon' },
    { value: 'first_purchase', label: 'First Purchase Coupon' },
    { value: 'friends_family', label: 'Friends & Family Coupon' },
    { value: 'influencer', label: 'Influencer Coupon' },
    { value: 'private', label: 'Private Coupon' },
  ];

  const COUPON_CATEGORY_DEFAULTS = {
    public: {
      codePrefix: 'MERCH',
      campaignName: 'Public Merch Coupon',
      description: 'Public merch offer for all eligible customers.',
      discount: 100,
      usageCount: 100,
      expiryDays: 30,
    },
    friends_family: {
      codePrefix: 'FAMILY',
      campaignName: 'Friends & Family Offer',
      description: 'Exclusive Friends & Family discount link.',
      discount: 100,
      usageCount: 100,
      expiryDays: 30,
    },
    seasonal: {
      codePrefix: 'SEASON',
      campaignName: 'Seasonal Merch Coupon',
      description: 'Seasonal merch offer for a limited period.',
      discount: 100,
      usageCount: 100,
      expiryDays: 45,
    },
    festival: {
      codePrefix: 'FEST',
      campaignName: 'Festival Merch Coupon',
      description: 'Festival merch offer for a limited period.',
      discount: 100,
      usageCount: 100,
      expiryDays: 21,
    },
    first_purchase: {
      codePrefix: 'FIRST',
      campaignName: 'First Purchase Coupon',
      description: 'First merch purchase offer for eligible customers.',
      discount: 100,
      usageCount: 1,
      expiryDays: 30,
    },
    influencer: {
      codePrefix: 'INFL',
      campaignName: 'Influencer Merch Coupon',
      description: 'Influencer merch campaign coupon.',
      discount: 100,
      usageCount: 100,
      expiryDays: 30,
    },
    private: {
      codePrefix: 'PRIVATE',
      campaignName: 'Private Merch Coupon',
      description: 'Private merch offer for one customer.',
      discount: 100,
      usageCount: 1,
      expiryDays: 30,
    },
  };

  function addDaysIso(days) {
    const date = new Date(today);
    date.setDate(date.getDate() + Number(days || 0));
    return toISODate(date);
  }

  function getCouponCategoryValue(coupon) {
    const explicitCategory = String(coupon?.couponCategory || coupon?.category || '').trim().toLowerCase();
    if (COUPON_CATEGORY_DEFAULTS[explicitCategory]) return explicitCategory;
    const explicitType = String(coupon?.couponType || coupon?.coupon_type || '').trim().toLowerCase();
    if (explicitType === 'friends_family') return 'friends_family';
    if (Number(coupon?.influencerId || 0) > 0 || coupon?.influencerName || coupon?.influencer) return 'influencer';
    if (explicitType === 'private') return 'private';
    const campaignName = String(coupon?.festivalName || '').trim().toLowerCase();
    if (campaignName.includes('first')) return 'first_purchase';
    if (campaignName.includes('festival')) return 'festival';
    if (campaignName.includes('season')) return 'seasonal';
    return 'public';
  }

  function getCouponCategoryDefaults(categoryValue) {
    return COUPON_CATEGORY_DEFAULTS[categoryValue] || COUPON_CATEGORY_DEFAULTS.public;
  }

  function getCouponUsageTypeValue(coupon) {
    const explicitType = String(coupon?.usageType || '').trim().toLowerCase();
    if (explicitType === 'unlimited') return 'unlimited';
    if (explicitType === 'limited') return 'limited';
    const hasLimit = coupon?.maxRedemptions != null || coupon?.usageCount != null;
    const hasExpiry = Boolean(String(coupon?.validTill || coupon?.expiresAt || coupon?.expiry || '').trim());
    return hasLimit || hasExpiry ? 'limited' : 'unlimited';
  }

  function normalizeCouponDateValue(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    return raw.slice(0, 10);
  }

  function renderCouponChips(coupons = []) {
    if (!Array.isArray(coupons) || !coupons.length) {
      return '<p class="admin-table__muted" style="margin:0;">No coupons assigned yet.</p>';
    }
    return coupons.map((coupon) => `<span class="admin-chip">${escapeHtml(coupon)}</span>`).join('');
  }

  function getInfluencerCouponRecords(influencer) {
    const apiDetails = Array.isArray(influencer?.couponDetails) ? influencer.couponDetails : [];
    const detailByCode = new Map(apiDetails.map((coupon) => [String(coupon.code || '').trim().toUpperCase(), coupon]));
    const codes = Array.isArray(influencer?.coupons) ? influencer.coupons : [];
    return codes.map((rawCode) => {
      const code = String(rawCode || '').trim().toUpperCase();
      const listedCoupon = Array.isArray(state.coupons)
        ? state.coupons.find((coupon) => String(coupon.code || '').trim().toUpperCase() === code)
        : null;
      const apiDetail = detailByCode.get(code) || {};
      const merged = { ...apiDetail, ...(listedCoupon || {}), code };
      const rawScope = listedCoupon?.appliesTo || apiDetail?.appliesTo;
      if (rawScope && !['all', 'merch'].includes(rawScope)) {
        merged.appliesTo = rawScope;
      }
      if (!Array.isArray(merged.pricingRules) || !merged.pricingRules.length) {
        if (Array.isArray(apiDetail?.pricingRules) && apiDetail.pricingRules.length) {
          merged.pricingRules = apiDetail.pricingRules;
        }
      }
      if (!Array.isArray(merged.scopeRules) && Array.isArray(apiDetail?.scopeRules)) {
        merged.scopeRules = apiDetail.scopeRules;
      }
      return merged;
    });
  }

  function isRyanDisplayPartner(coupon = null, influencer = null) {
    if (influencer?.isRyanPartner) return true;
    const handle = String(influencer?.handle || '').trim().toLowerCase();
    const email = String(influencer?.email || '').trim().toLowerCase();
    const name = String(influencer?.name || coupon?.influencerName || coupon?.influencer_name || '').trim().toLowerCase();
    const code = String(coupon?.code || coupon?.couponCode || '').trim().toUpperCase();
    return (
      handle === 'ryan_nutrition_coach' ||
      handle === 'ryan_h2' ||
      email === 'ryan@quahealth.com' ||
      name === 'ryan fernando' ||
      name === 'ryan' ||
      code.startsWith('RYAN')
    );
  }

  function formatDisplayScopeLabel(scope) {
    const raw = String(scope || '').trim().toLowerCase();
    if (!raw) return 'All Merch';
    if (raw === 'category:bottles' || raw === 'bottles' || raw === 'bottle') return 'Bottle (H2 Water Bottle)';
    if (raw === 'category:sprays' || raw === 'sprays' || raw === 'mist' || raw === 'spray') return 'Mist (H2 Hydrogen Mist Spray)';
    if (raw.startsWith('bundle:')) {
      const parts = raw.slice(7).split('+').map((part) => formatDisplayScopeLabel(part.trim()));
      return parts.length === 2 ? `${parts[0].split(' ')[0]} + ${parts[1].split(' ')[0]} Bundle` : 'Bundle';
    }
    return formatCouponAppliesToLabel(raw);
  }

  function getCouponPricingRules(coupon, influencer = null) {
    if (Array.isArray(coupon?.pricingRules) && coupon.pricingRules.length > 0) {
      return coupon.pricingRules;
    }
    const rawScopeRules = Array.isArray(coupon?.scopeRules)
      ? coupon.scopeRules
      : (() => {
          const raw = coupon?.scopeRulesJson || coupon?.scope_rules_json;
          if (!raw) return null;
          try {
            const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
            return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
          } catch {
            return null;
          }
        })();
    if (Array.isArray(rawScopeRules) && rawScopeRules.length > 0) {
      return rawScopeRules.map((rule) => {
        const commTypeRaw = String(rule?.commissionType || 'flat').trim().toLowerCase();
        const isPercentComm = commTypeRaw.includes('percent') || commTypeRaw === '%';
        const commPaise = Number(
          rule?.commissionPerOrderPaise ??
            (!isPercentComm ? Math.round(Number(rule?.commissionValue || 0) * 100) : 0)
        );
        return {
          key: String(rule?.scope || '').trim().toLowerCase() || 'custom',
          label: formatDisplayScopeLabel(rule?.scope),
          discountType: String(rule?.discountType || 'flat').trim().toLowerCase(),
          discountValue: Number(rule?.discountValue || 0),
          commissionType: isPercentComm ? 'percentage' : 'flat',
          commissionRate: Number(rule?.commissionRate || 0),
          commissionPerOrderPaise: Math.max(0, Math.round(commPaise || 0)),
        };
      });
    }
    if (Array.isArray(influencer?.pricingRules) && influencer.pricingRules.length > 0) {
      return influencer.pricingRules;
    }
    if (isRyanDisplayPartner(coupon, influencer)) {
      return [
        {
          key: 'bottle',
          label: 'Bottle (H2 Water Bottle)',
          discountType: 'percentage',
          discountValue: 5,
          commissionType: 'flat',
          commissionRate: 0,
          commissionPerOrderPaise: 230000,
        },
        {
          key: 'mist',
          label: 'Mist (H2 Hydrogen Mist Spray)',
          discountType: 'percentage',
          discountValue: 5,
          commissionType: 'flat',
          commissionRate: 0,
          commissionPerOrderPaise: 100000,
        },
        {
          key: 'bundle',
          label: 'Bottle + Mist Bundle',
          discountType: 'percentage',
          discountValue: 15,
          commissionType: 'flat',
          commissionRate: 0,
          commissionPerOrderPaise: 330000,
        },
      ];
    }
    return [];
  }

  function getShortPricingRuleName(rule) {
    const label = String(rule?.label || '').trim();
    if (/bundle/i.test(label)) return 'Bundle';
    if (/bottle/i.test(label)) return 'Bottle';
    if (/mist|spray/i.test(label)) return 'Mist';
    return label || 'Item';
  }

  function formatRuleDiscountText(rule) {
    const value = Number(rule?.discountValue ?? rule?.discount ?? 0);
    const type = String(rule?.discountType || rule?.discount_type || '').toLowerCase();
    return type.includes('percent') || type === '%' ? `${value}% off` : `₹${value.toLocaleString('en-IN')} off`;
  }

  function formatRuleCommissionText(rule) {
    const type = String(rule?.commissionType || rule?.commission_type || 'flat').toLowerCase();
    if (type.includes('percent') || type === '%') {
      const rate = Number(rule?.commissionRate ?? rule?.commission_rate ?? 0);
      return `${rate}%`;
    }
    const paise = Number(rule?.commissionPerOrderPaise ?? rule?.commission_per_order_paise ?? 0);
    const rupees = paise > 0 ? Math.round(paise / 100) : Number(rule?.commissionPerOrder ?? rule?.commissionValue ?? 0);
    return `₹${rupees.toLocaleString('en-IN')}`;
  }

  function parseAppTimestamp(value) {
    if (value == null || value === '') return new Date('invalid');
    if (value instanceof Date) return new Date(value.getTime());
    if (typeof value === 'number' && Number.isFinite(value)) {
      return new Date(Math.abs(value) < 1e12 ? value * 1000 : value);
    }
    const raw = String(value).trim();
    if (!raw) return new Date('invalid');
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
      const num = Number(raw);
      if (!Number.isFinite(num)) return new Date('invalid');
      return new Date(Math.abs(num) < 1e12 ? num * 1000 : num);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return new Date(`${raw}T12:00:00+05:30`);
    const normalized = raw.replace(' ', 'T');
    return new Date(/(?:Z|[+\-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}Z`);
  }

  function getAppDateKey(value) {
    const parsed = parseAppTimestamp(value);
    if (Number.isNaN(parsed.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: APP_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(parsed);
  }

  function couponDiscountLabel(coupon, influencer = null) {
    const rules = getCouponPricingRules(coupon, influencer);
    if (rules.length > 0) {
      return rules.map((rule) => `${getShortPricingRuleName(rule)} ${formatRuleDiscountText(rule)}`).join(' • ');
    }
    const value = Number(coupon?.discountValue ?? coupon?.discount ?? 0);
    const type = String(coupon?.discountType || coupon?.discount_type || '').toLowerCase();
    return type.includes('percent') || type === '%' ? `${value}% off` : `₹${value.toLocaleString('en-IN')} off`;
  }

  function couponCommissionLabel(coupon, influencer = null) {
    const rules = getCouponPricingRules(coupon, influencer);
    if (rules.length > 0) {
      return rules.map((rule) => `${getShortPricingRuleName(rule)} ${formatRuleCommissionText(rule)}`).join(' • ');
    }
    const type = String(coupon?.commissionType || coupon?.commission_type || 'flat').toLowerCase();
    if (type.includes('percent') || type === '%') {
      const rate = Number(coupon?.commissionRate ?? coupon?.commission_rate ?? 0);
      return `${rate}%`;
    }
    const paise = Number(coupon?.commissionPerOrderPaise ?? coupon?.commission_per_order_paise ?? 0);
    const rupees = paise > 0 ? Math.round(paise / 100) : Number(coupon?.commissionPerOrder ?? 0);
    return `₹${rupees.toLocaleString('en-IN')}`;
  }

  function formatCouponAppliesToLabel(appliesTo) {
    const raw = String(appliesTo || '').trim().toLowerCase();
    if (!raw || ['all', 'merch'].includes(raw)) return 'All Merch Products';
    const catMatch = raw.match(/^category:([a-z0-9_\-,]+)$/);
    if (catMatch) {
      const slugs = catMatch[1].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      const names = slugs.map((slug) => {
        const found = (Array.isArray(state.categories) ? state.categories : []).find((c) => String(c.slug || c.id || '').toLowerCase() === slug);
        if (found?.name) return found.name;
        if (slug === 'bottles' || slug === 'bottle') return 'Hydrogen Water Bottles';
        if (slug === 'sprays' || slug === 'mist' || slug === 'spray') return 'Hydrogen Mists / Sprays';
        if (slug === 'hoodies' || slug === 'hoodie') return 'Hoodies';
        if (slug === 't-shirt' || slug === 't-shirts') return 'T-Shirts';
        return slug.charAt(0).toUpperCase() + slug.slice(1);
      });
      return names.length ? names.join(', ') : 'Categories';
    }
    const prodMatch = raw.match(/^product:([\d,]+)$/);
    if (prodMatch) {
      const pids = prodMatch[1].split(',').map(Number).filter(Boolean);
      const names = pids.map((id) => {
        const found = (Array.isArray(state.products) ? state.products : []).find((p) => Number(p.id || p.productId) === id);
        return found?.name || `Product #${id}`;
      });
      return names.length <= 2 ? names.join(', ') : `Specific Products (${names.length})`;
    }
    const varMatch = raw.match(/^variant:([\d,]+)$/);
    if (varMatch) {
      const vids = varMatch[1].split(',').map(Number).filter(Boolean);
      const names = vids.map((id) => {
        for (const p of (Array.isArray(state.products) ? state.products : [])) {
          const found = (p.variants || []).find((v) => Number(v.id) === id);
          if (found) return `${p.name} (${found.color || found.size || found.sku})`;
        }
        return `Variant #${id}`;
      });
      return names.length <= 2 ? names.join(', ') : `Specific Variants (${names.length})`;
    }
    return raw;
  }

  function getCouponRedemptionCount(coupon) {
    if (coupon == null) return 0;
    if (typeof coupon.totalRedemptions === 'number' || (coupon.totalRedemptions != null && coupon.totalRedemptions !== '')) {
      return Math.max(0, Number(coupon.totalRedemptions) || 0);
    }
    if (typeof coupon.orderRedemptions === 'number' || (coupon.orderRedemptions != null && coupon.orderRedemptions !== '')) {
      return Math.max(0, Number(coupon.orderRedemptions) || 0);
    }
    if (typeof coupon.redemptions === 'number' || (coupon.redemptions != null && coupon.redemptions !== '')) {
      return Math.max(0, Number(coupon.redemptions) || 0);
    }
    if (coupon.usageCount != null && coupon.usageCount !== '' && coupon.maxRedemptions === undefined) {
      return Math.max(0, Number(coupon.usageCount) || 0);
    }
    return 0;
  }

  function getCouponActualDiscountAmount(coupon) {
    if (coupon?.totalDiscountAmountPaise != null && coupon.totalDiscountAmountPaise !== '') {
      return Math.max(0, Number(coupon.totalDiscountAmountPaise || 0));
    }
    const explicitAmount = Number(coupon?.totalDiscountAmount || coupon?.discountTotal || coupon?.discountAmount || 0);
    if (explicitAmount > 0) return explicitAmount;

    const couponId = Number(coupon?.id || 0);
    const couponCode = String(coupon?.code || '').trim().toUpperCase();
    const orderTotal = (Array.isArray(state?.orders) ? state.orders : []).reduce((sum, order) => {
      const orderCouponId = Number(order?.couponId || 0);
      const orderCouponCode = String(order?.couponCode || '').trim().toUpperCase();
      if ((couponId && orderCouponId === couponId) || (couponCode && orderCouponCode === couponCode)) {
        return sum + Math.max(0, Number(order?.discountAmount || 0));
      }
      return sum;
    }, 0);
    if (orderTotal > 0) return orderTotal;

    const type = String(coupon?.discountType || coupon?.discount_type || '').toLowerCase();
    const discountValue = Number(coupon?.discountValue || coupon?.discount || 0);
    if (type.includes('percent') || type === '%') return 0;
    return getCouponRedemptionCount(coupon) * Math.max(0, Math.round(discountValue * 100));
  }

  function getInfluencerDiscountApplied(influencer) {
    return getInfluencerCouponRecords(influencer).reduce((sum, coupon) => {
      return sum + getCouponActualDiscountAmount(coupon);
    }, 0);
  }

  function getInfluencerCouponWorth(influencer) {
    return getInfluencerCouponRecords(influencer).reduce((sum, coupon) => {
      const type = String(coupon.discountType || coupon.discount_type || '').toLowerCase();
      return sum + (type.includes('percent') || type === '%' ? 0 : Number(coupon.discountValue || coupon.discount || 0));
    }, 0);
  }

  function renderPricingBreakdownRows(rules) {
    return `<div class="admin-assigned-coupon__rules">${rules.map((rule) => `
      <div class="admin-assigned-coupon__rule">
        <span class="admin-assigned-coupon__rule-label">${escapeHtml(rule.label)}</span>
        <span class="admin-assigned-coupon__rule-metrics">
          <span>Discount <strong>${escapeHtml(formatRuleDiscountText(rule))}</strong></span>
          <span>Commission <strong>${escapeHtml(formatRuleCommissionText(rule))}</strong></span>
        </span>
      </div>
    `).join('')}</div>`;
  }

  function renderAssignedCouponDetails(influencer) {
    const coupons = getInfluencerCouponRecords(influencer);
    if (!coupons.length) {
      const partnerRules = getCouponPricingRules(null, influencer);
      if (partnerRules.length > 0) {
        return `<div class="admin-assigned-coupon-list"><article class="admin-assigned-coupon"><div class="admin-assigned-coupon__head"><strong>Partner Landing &amp; Product Rules</strong></div>${renderPricingBreakdownRows(partnerRules)}</article></div>`;
      }
      return '<p class="admin-table__muted" style="margin:0;">No coupons assigned yet.</p>';
    }
    return `<div class="admin-assigned-coupon-list">${coupons.map((coupon) => {
      const usage = Number(coupon.usageCount || coupon.totalRedemptions || 0);
      const limit = coupon.maxRedemptions == null ? '∞' : coupon.maxRedemptions;
      const expiry = coupon.validTill || coupon.expiresAt || coupon.expiry;
      const active = Number(coupon.active ?? coupon.isActive ?? 0) === 1;
      const rules = getCouponPricingRules(coupon, influencer);
      const headerHtml = `<div class="admin-assigned-coupon__head"><strong>${escapeHtml(coupon.code || '-')}</strong><span class="admin-badge ${active ? 'admin-badge--active' : 'admin-badge--inactive'}">${active ? 'Active' : 'Inactive'}</span></div>`;
      if (rules.length > 0) {
        return `<article class="admin-assigned-coupon">
          ${headerHtml}
          ${renderPricingBreakdownRows(rules)}
          <div class="admin-assigned-coupon__meta"><span>Applies <strong>${escapeHtml(formatCouponAppliesToLabel(coupon.appliesTo))}</strong></span><span>Used <strong>${usage} / ${escapeHtml(String(limit))}</strong></span><span>Expires <strong>${escapeHtml(expiry ? dateLabel(expiry) : 'No expiry')}</strong></span></div>
        </article>`;
      }
      return `<article class="admin-assigned-coupon">
        ${headerHtml}
        <div class="admin-assigned-coupon__meta"><span>Discount <strong>${escapeHtml(couponDiscountLabel(coupon, influencer))}</strong></span><span>Commission <strong>${escapeHtml(couponCommissionLabel(coupon, influencer))}</strong></span><span>Applies <strong>${escapeHtml(formatCouponAppliesToLabel(coupon.appliesTo))}</strong></span><span>Used <strong>${usage} / ${escapeHtml(String(limit))}</strong></span><span>Expires <strong>${escapeHtml(expiry ? dateLabel(expiry) : 'No expiry')}</strong></span></div>
      </article>`;
    }).join('')}</div>`;
  }

  function isValidInfluencerEmail(email) {
    const val = String(email || '').trim().toLowerCase();
    if (!val) return false;
    if (val.endsWith('@h2houseofhealth.local') || val.endsWith('@h2health.local')) return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
  }

  function getInfluencerMonthStats(influencer, month = '') {
    if (!influencer) return { orders: 0, revenue: 0, commission: 0, couponUsage: 0 };
    if (!month) {
      return {
        orders: Number(influencer.totalOrders || 0),
        revenue: Number(influencer.revenue || 0),
        commission: Number(influencer.commission || 0),
        couponUsage: Number(influencer.couponUsage || 0),
      };
    }
    return (influencer.monthlySales || []).find((row) => row.month === month) || { orders: 0, revenue: 0, commission: 0, couponUsage: 0 };
  }

  function renderPayCommissionModal(influencer) {
    return renderCommissionCorrectionModal(influencer);
  }

  async function handlePayCommissionSubmit(influencerId) {
    return handleCommissionCorrectionSubmit(influencerId);
  }

  async function loadSecurityQuestion(force = false) {
    if (state.securityQuestion && !force) return state.securityQuestion;
    try {
      const data = await apiRequest('/api/merch/admin/security-question');
      state.securityQuestion = data;
      return data;
    } catch (err) {
      console.warn('[Admin] Failed to load security question:', err);
      return { isConfigured: false, question: 'First name of H2 House of Health..??' };
    }
  }

  function renderCreateSecurityModal(targetInfluencer) {
    const defaultQuestion = state.securityQuestion?.question || 'First name of H2 House of Health..??';
    openModal({
      title: 'Create Security',
      subtitle: 'Define Security Verification for Commission Authorization',
      size: 'sm',
      body: `
        <div class="admin-create-security-modal">
          <div style="background:#eff6ff;border:1px solid #bfdbfe;padding:12px 14px;border-radius:8px;margin-bottom:16px;">
            <p style="margin:0;font-size:13px;color:#1e40af;font-weight:600;">🔒 Security Question Setup</p>
            <p style="margin:4px 0 0;font-size:12px;color:#1d4ed8;line-height:1.45;">Define the answer to the security question below. This answer will be verified whenever an admin adjusts commission.</p>
          </div>

          <form class="admin-form" id="createSecurityForm" onsubmit="return false;">
            <div class="admin-form__grid">
              <div class="admin-field admin-field--wide">
                <span style="font-weight:600;font-size:13px;color:#1e293b;display:block;margin-bottom:6px;">Security Question</span>
                <div style="background:#f8fafc;border:1px solid #cbd5e1;padding:10px 14px;border-radius:6px;font-size:14px;font-weight:600;color:#0f172a;">
                  ${escapeHtml(defaultQuestion)}
                </div>
              </div>

              <label class="admin-field admin-field--wide" style="margin-top:6px;">
                <span>Define Answer <strong style="color:var(--admin-danger);font-size:14px;">*</strong></span>
                <input class="admin-input" id="definedSecurityAnswerInput" name="definedAnswer" type="text" placeholder="Enter answer..." required autocomplete="off" />
                <small class="admin-field__hint">Enter the answer defined by admin for this security question.</small>
              </label>
            </div>
          </form>
        </div>
      `,
      footer: `
        <button class="admin-btn admin-btn--ghost" type="button" data-action="cancel-create-security" data-influencer-id="${targetInfluencer?.id ? escapeHtml(targetInfluencer.id) : ''}">Cancel</button>
        <button class="admin-btn admin-btn--primary" type="button" data-action="submit-create-security" data-influencer-id="${targetInfluencer?.id ? escapeHtml(targetInfluencer.id) : ''}">Save Security Answer</button>
      `,
    });

    setTimeout(() => {
      document.getElementById('definedSecurityAnswerInput')?.focus();
    }, 100);
  }

  async function handleCreateSecuritySubmit(targetInfluencerId) {
    const input = document.getElementById('definedSecurityAnswerInput');
    const answer = String(input?.value || '').trim();
    if (!answer) {
      toast('Answer required', 'Please enter an answer for the security question.', 'warning');
      input?.focus();
      return;
    }

    const saveBtn = els.adminModalDialog?.querySelector('[data-action="submit-create-security"]');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
    }

    try {
      const question = state.securityQuestion?.question || 'First name of H2 House of Health..??';
      await apiRequest('/api/merch/admin/security-question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, answer }),
      });

      state.securityQuestion = {
        isConfigured: true,
        question,
      };

      toast('Security Defined', 'Security answer has been configured successfully.', 'success');

      if (targetInfluencerId) {
        const inf = state.influencers.find((item) => Number(item.id) === Number(targetInfluencerId));
        if (inf) {
          await renderCommissionCorrectionModal(inf);
          return;
        }
      }
      closeModal();
    } catch (err) {
      toast('Failed to save security', err.message || 'Could not save security answer.', 'danger');
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Security Answer';
      }
    }
  }

  async function renderCommissionCorrectionModal(influencer) {
    if (!influencer) return;
    const stats = getInfluencerMonthStats(influencer);
    const monthlySumCommission = (influencer.monthlySales || []).reduce((sum, r) => sum + Number(r.commission || 0), 0);
    const commissionEarned = Math.max(
      0,
      Number(influencer.commission || 0),
      monthlySumCommission,
      Number(influencer.totalCommissionEarned || 0),
      Number(stats.commission || 0)
    );
    const currentPaid = Number(influencer.paidCommission || 0);
    const balanceRemaining = Math.max(0, commissionEarned - currentPaid);
    const maxNewRupees = Math.floor(commissionEarned / 100);
    const maxBalRupees = Math.floor(balanceRemaining / 100);
    const maxNewAttr = `max="${maxNewRupees}"`;
    const maxBalAttr = `max="${maxBalRupees}"`;
    const couponList = getInfluencerCouponRecords(influencer).map((c) => c.code).join(', ') || 'None';
    const prefillEmail = String(influencer.email || '').trim();

    const secData = await loadSecurityQuestion();
    const isConfigured = Boolean(secData?.isConfigured);
    const questionText = secData?.question || 'First name of H2 House of Health..??';

    openModal({
      title: `Adjust Commission: ${influencer.name}`,
      subtitle: 'Security Authorization Required',
      size: 'lg',
      body: `
        <div class="admin-commission-correction-modal">
          <div style="background:#fef2f2;border:1px solid #fecaca;padding:12px 14px;border-radius:8px;margin-bottom:16px;">
            <p style="margin:0;font-size:13px;color:#991b1b;font-weight:600;">🔒 Secured Admin Authorization Required</p>
            <p style="margin:4px 0 0;font-size:12px;color:#b91c1c;line-height:1.45;">Commission Paid is locked after payment. Any payout or correction must be accompanied by payment details, an audit reason, and security question verification.</p>
          </div>

          <div class="admin-grid admin-grid--stats" style="grid-template-columns:repeat(auto-fit, minmax(130px, 1fr));gap:10px;margin-bottom:16px;">
            <article class="admin-stat"><p class="admin-stat__label">Commission Earned</p><p class="admin-stat__value">${money(commissionEarned)}</p></article>
            <article class="admin-stat"><p class="admin-stat__label">Already Paid</p><p class="admin-stat__value">${money(currentPaid)} <span style="font-size:10px;" class="admin-badge admin-badge--neutral">🔒 Locked</span></p></article>
            <article class="admin-stat"><p class="admin-stat__label">Balance Due</p><p class="admin-stat__value" style="color:var(--admin-primary);">${money(balanceRemaining)}</p></article>
            <article class="admin-stat"><p class="admin-stat__label">Coupons</p><p class="admin-stat__value" style="font-size:13px;word-break:break-word;">${escapeHtml(couponList)}</p></article>
          </div>

          <form class="admin-form" id="commissionCorrectionForm" data-influencer-id="${escapeHtml(influencer.id)}" data-current-paid-paise="${currentPaid}" data-earned-paise="${commissionEarned}" data-balance-paise="${balanceRemaining}" onsubmit="return false;">
            <div class="admin-form__grid">
              <label class="admin-field admin-field--wide">
                <span>Current Commission Paid</span>
                <input class="admin-input" type="text" value="${money(currentPaid)}" readonly disabled style="background:var(--admin-surface-subtle);cursor:not-allowed;" />
              </label>

              <label class="admin-field">
                <span>Corrected Amount (₹) <strong style="color:var(--admin-danger);font-size:12px;">(Max ₹${maxNewRupees})</strong></span>
                <input class="admin-input" name="newAmount" type="number" min="0" ${maxNewAttr} step="1" value="${Math.min(Math.round(currentPaid / 100), maxNewRupees)}" placeholder="0" />
                <small class="admin-field__hint">Manual cumulative correction (cannot exceed earned commission of ${money(commissionEarned)}). Leave unchanged when using Pay Balance Amount.</small>
              </label>

              <label class="admin-field">
                <span>Pay Balance Amount (₹) <strong style="color:var(--admin-danger);font-size:12px;">(Max ₹${maxBalRupees})</strong></span>
                <input class="admin-input" name="balanceAmount" type="number" min="0" ${maxBalAttr} step="1" value="${balanceRemaining > 0 ? maxBalRupees : 0}" placeholder="0" />
                <small class="admin-field__hint">Adds this amount to Commission Paid (max ₹${maxBalRupees}). Remaining balance: ${money(balanceRemaining)}.</small>
              </label>

              <label class="admin-field admin-field--wide">
                <span>Influencer Email <strong style="color:var(--admin-danger);font-size:14px;">*</strong></span>
                <input class="admin-input" name="influencerEmail" type="email" value="${escapeHtml(prefillEmail)}" placeholder="influencer@example.com" required />
                <small class="admin-field__hint">Required. The official payment invoice and receipt will be emailed to this address upon confirmation.</small>
              </label>

              <label class="admin-field admin-field--wide">
                <span>Business Admin Recipient (Fixed Copy)</span>
                <div style="display:flex;align-items:center;gap:8px;">
                  <input class="admin-input" type="text" value="${FIXED_ADMIN_EMAIL}" readonly disabled style="background:var(--admin-surface-subtle);cursor:not-allowed;" />
                  <span class="admin-badge admin-badge--neutral" style="font-size:11px;padding:6px 10px;white-space:nowrap;">Fixed Business Admin</span>
                </div>
                <small class="admin-field__hint">The admin invoice copy is permanently routed to ${FIXED_ADMIN_EMAIL} and cannot be altered.</small>
              </label>

              <label class="admin-field">
                <span>Payment Method <strong style="color:var(--admin-danger);font-size:14px;">*</strong></span>
                <select class="admin-input" name="paymentMethod">
                  <option value="Bank Transfer (NEFT/RTGS/IMPS)">Bank Transfer (NEFT/RTGS/IMPS)</option>
                  <option value="UPI / GPay / PhonePe">UPI / GPay / PhonePe</option>
                  <option value="Razorpay Payout">Razorpay Payout</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Cash">Cash</option>
                  <option value="Other">Other</option>
                </select>
              </label>

              <label class="admin-field">
                <span>Payment / Reference ID <strong style="color:var(--admin-danger);font-size:14px;">*</strong></span>
                <input class="admin-input" name="referenceNumber" type="text" placeholder="e.g. UTR12345678 or TXN-98765" value="UTR${Date.now().toString().slice(-8)}" required />
                <small class="admin-field__hint">Bank UTR, UPI transaction ID, or payment gateway reference number.</small>
              </label>

              <label class="admin-field admin-field--wide">
                <span>Reason for Correction / Notes <strong style="color:var(--admin-danger);font-size:14px;">*</strong></span>
                <textarea class="admin-textarea" name="correctionReason" rows="2" placeholder="Provide a detailed explanation for this commission payment or manual correction..." required></textarea>
                <small class="admin-field__hint">Required for accounting and compliance audit logging.</small>
              </label>

              <div class="admin-mail-option-box admin-field--wide" style="margin-top:6px;background:#fff8f5;border:1px solid #fed7aa;border-radius:8px;padding:12px 14px;">
                <label style="display:flex;align-items:flex-start;gap:10px;cursor:pointer;margin:0;">
                  <input type="checkbox" name="sendPaymentEmail" value="true" checked style="margin-top:3px;accent-color:#c2410c;" />
                  <div>
                    <strong style="color:#9a3412;font-size:13px;display:block;">✉️ Option of Mail: Send Notification to Influencer &amp; Admin</strong>
                    <span style="font-size:12px;color:#7c2d12;display:block;line-height:1.45;margin-top:3px;">
                      When selected, influencer (<strong>${escapeHtml(influencer.name)}</strong>) will receive the official payment mail regarding commission amount sent to influencer: <strong>${escapeHtml(influencer.name)}</strong>, and admin will receive the copy regarding commission amount paid to influencer: <strong>${escapeHtml(influencer.name)}</strong>.
                    </span>
                  </div>
                </label>
              </div>

              ${!isConfigured ? `
                <div class="admin-field admin-field--wide" style="background:#f8fafc;border:1px dashed #cbd5e1;padding:14px 16px;border-radius:8px;margin-top:6px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
                    <div>
                      <p style="margin:0;font-weight:600;font-size:13px;color:#1e293b;">
                        <i class="ri-shield-keyhole-line" style="color:#ef4444;margin-right:6px;"></i>Security Not Created
                      </p>
                      <p style="margin:4px 0 0;font-size:12px;color:#64748b;">
                        Create security first to authorize commission adjustments.
                      </p>
                    </div>
                    <button type="button" class="admin-btn admin-btn--primary admin-btn--sm" data-action="create-security" data-influencer-id="${escapeHtml(influencer.id)}" style="display:inline-flex;align-items:center;gap:6px;">
                      <i class="ri-shield-check-line"></i> Create Security
                    </button>
                  </div>
                </div>
              ` : `
                <label class="admin-field admin-field--wide" style="background:#f8fafc;border:1px solid #e2e8f0;padding:14px 16px;border-radius:8px;margin-top:6px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                    <span style="font-weight:600;font-size:13px;color:#0f172a;">
                      <i class="ri-question-line" style="color:#2563eb;margin-right:4px;"></i>
                      ${escapeHtml(questionText)} <strong style="color:var(--admin-danger);font-size:14px;">*</strong>
                    </span>
                    <button type="button" class="admin-btn admin-btn--ghost admin-btn--sm" data-action="create-security" data-influencer-id="${escapeHtml(influencer.id)}" style="font-size:11px;padding:2px 8px;height:auto;color:#475569;text-decoration:underline;">
                      Change Security
                    </button>
                  </div>
                  <input class="admin-input" name="securityAnswer" type="text" placeholder="Enter your answer" required autocomplete="off" style="background:#ffffff;" />
                  <small class="admin-field__hint">Answer the security question to authorize this commission payout or correction.</small>
                </label>
              `}
            </div>
          </form>
        </div>
      `,
      footer: `
        <button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button>
        <button class="admin-btn admin-btn--primary" type="button" data-action="submit-commission-correction" data-id="${escapeHtml(influencer.id)}">✉️ Authorize &amp; Process Commission</button>
      `,
    });

    // Attach real-time validation to prevent values greater than commission earned
    window.setTimeout(() => {
      const modalForm = document.getElementById('commissionCorrectionForm');
      if (!modalForm) return;
      const newAmtInp = modalForm.querySelector('[name="newAmount"]');
      const balAmtInp = modalForm.querySelector('[name="balanceAmount"]');
      if (newAmtInp) {
        newAmtInp.addEventListener('input', () => {
          const val = Number(newAmtInp.value);
          if (val > maxNewRupees) {
            newAmtInp.value = maxNewRupees;
            toast('Limit Reached', `Corrected Amount (₹) cannot be greater than the commission earned by influencer (${money(commissionEarned)}).`, 'warning');
          }
        });
      }
      if (balAmtInp) {
        balAmtInp.addEventListener('input', () => {
          const val = Number(balAmtInp.value);
          if (val > maxBalRupees) {
            balAmtInp.value = maxBalRupees;
            toast('Limit Reached', `Pay Balance Amount (₹) cannot exceed the remaining balance due (${money(balanceRemaining)}).`, 'warning');
          }
        });
      }
    }, 50);
  }

  async function handleCommissionCorrectionSubmit(influencerId) {
    const form = document.getElementById('commissionCorrectionForm') || document.getElementById('commissionPaymentForm');
    if (!form) return;

    const newAmountInput = form.querySelector('[name="newAmount"]');
    const balanceAmountInput = form.querySelector('[name="balanceAmount"]');
    const emailInput = form.querySelector('[name="influencerEmail"]');
    const methodSelect = form.querySelector('[name="paymentMethod"]');
    const refInput = form.querySelector('[name="referenceNumber"]');
    const reasonInput = form.querySelector('[name="correctionReason"]') || form.querySelector('[name="paymentNote"]');
    const answerInput = form.querySelector('[name="securityAnswer"]');
    const sendEmailCheckbox = form.querySelector('[name="sendPaymentEmail"]');

    const newAmount = Number(newAmountInput ? newAmountInput.value : 0);
    const balanceAmount = Number(balanceAmountInput ? balanceAmountInput.value : 0);
    const influencerEmail = String(emailInput?.value || '').trim();
    const paymentMethod = String(methodSelect?.value || 'Bank Transfer (NEFT/RTGS/IMPS)').trim();
    const referenceNumber = String(refInput?.value || '').trim();
    const reason = String(reasonInput?.value || '').trim();
    const securityAnswer = String(answerInput?.value || '').trim();
    const sendPaymentEmail = sendEmailCheckbox ? Boolean(sendEmailCheckbox.checked) : true;

    if (isNaN(newAmount) || newAmount < 0 || !Number.isFinite(balanceAmount) || balanceAmount < 0) {
      toast('Invalid amount', 'Enter a valid non-negative amount in Rupees.', 'warning');
      (balanceAmountInput || newAmountInput)?.focus();
      return;
    }

    const currentPaid = Number(form.dataset.currentPaidPaise || 0) / 100;
    const targetInf = state.influencers.find((item) => Number(item.id) === Number(influencerId));
    const monthlySumCommission = (targetInf?.monthlySales || []).reduce((sum, r) => sum + Number(r.commission || 0), 0);
    const earnedAmountPaise = Math.max(
      0,
      Number(form.dataset.earnedPaise || 0),
      Number(targetInf?.commission || 0),
      monthlySumCommission,
      Number(targetInf?.totalCommissionEarned || 0)
    );
    const earnedAmount = earnedAmountPaise / 100;
    const balanceRemaining = Math.max(0, earnedAmount - currentPaid);

    // Strict validation: Corrected Amount (₹) CANNOT be greater than commission earned by influencer
    if (newAmount > earnedAmount + 0.001) {
      toast(
        'Amount exceeds commission earned',
        `Corrected Amount (₹${newAmount}) cannot be greater than the total commission earned by influencer (${money(Math.round(earnedAmount * 100))}).`,
        'warning'
      );
      newAmountInput?.focus();
      return;
    }

    // Validate balance amount doesn't exceed balance
    if (balanceAmount > 0 && balanceAmount > balanceRemaining + 0.001) {
      toast('Amount exceeds balance', `Pay Balance Amount (₹${balanceAmount}) cannot exceed the remaining balance due of ${money(Math.round(balanceRemaining * 100))}.`, 'warning');
      balanceAmountInput?.focus();
      return;
    }

    const cumulativeAmount = balanceAmount > 0 ? (currentPaid + balanceAmount) : newAmount;

    // Strict validation: cumulative amount cannot exceed earned amount!
    if (cumulativeAmount > earnedAmount + 0.001) {
      toast(
        'Amount exceeds commission earned',
        `Commission Paid (₹${cumulativeAmount}) cannot be greater than the earned commission of ${money(Math.round(earnedAmount * 100))}.`,
        'warning'
      );
      (balanceAmountInput || newAmountInput)?.focus();
      return;
    }

    if (influencerEmail && !isValidInfluencerEmail(influencerEmail)) {
      toast('Invalid Email', 'Please enter a valid influencer email address.', 'danger');
      emailInput?.focus();
      return;
    }

    if (!referenceNumber) {
      toast('Reference ID required', 'Please provide a payment reference number or transaction ID (UTR).', 'warning');
      refInput?.focus();
      return;
    }

    if (!reason || reason.length < 3) {
      toast('Reason required', 'Please provide a specific reason or notes for this commission payout/correction.', 'warning');
      reasonInput?.focus();
      return;
    }

    if (!state.securityQuestion?.isConfigured) {
      toast('Security required', 'Please click Create Security to set up your security answer first.', 'warning');
      return;
    }

    if (!securityAnswer) {
      toast('Answer required', 'Please answer the security question to authorize.', 'warning');
      answerInput?.focus();
      return;
    }

    const submitBtn = els.adminModalDialog.querySelector('[data-action="submit-commission-correction"]') ||
                      els.adminModalDialog.querySelector('[data-action="submit-commission-payment"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Verifying & Processing...';
    }

    try {
      const result = await apiRequest(`/api/merch/admin/influencers/${encodeURIComponent(influencerId)}/commission-correction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          newAmountPaise: balanceAmount > 0 ? Math.round(currentPaid * 100) : Math.round(newAmount * 100),
          payBalancePaise: Math.round(balanceAmount * 100),
          influencerEmail,
          paymentMethod,
          referenceNumber,
          reason,
          securityAnswer,
          sendEmail: sendPaymentEmail,
        }),
      });

      const influencerName = targetInf?.name || 'Influencer';
      const confirmToastMsg = sendPaymentEmail
        ? `Commission authorized! Email regarding commission amount sent to influencer: ${influencerName}, and admin copy delivered to ${FIXED_ADMIN_EMAIL}.`
        : `Commission paid updated to ${money(Math.round(cumulativeAmount * 100))} and logged.`;

      toast('Commission Authorized', confirmToastMsg, 'success');

      await loadInfluencerData();
      await loadReportData();

      if (result.invoiceHtml) {
        renderInvoiceReceiptModal({
          invoiceHtml: result.invoiceHtml,
          invoiceNumber: result.invoiceNumber,
          influencerEmail: influencerEmail || result.payment?.influencerEmail || 'Influencer',
          adminEmail: FIXED_ADMIN_EMAIL,
          emailResults: result.emailResults,
          influencerId,
          paymentId: result.payment?.id,
          influencerName,
        });
      } else {
        closeModal();
      }
    } catch (error) {
      const rawMsg = String(error?.message || '');
      const isWrongAnswer = rawMsg.toLowerCase().includes('wrong answer') || rawMsg.toLowerCase().includes('wrong');
      const displayMsg = isWrongAnswer ? 'Wrong answer' : (error.message || 'Authorization failed.');
      toast(isWrongAnswer ? 'Wrong answer' : 'Failed', displayMsg, 'danger');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '✉️ Authorize & Process Commission';
      }
      if (isWrongAnswer && answerInput) {
        answerInput.focus();
        answerInput.select();
      }
    }
  }

  async function renderPaymentHistoryModal(influencer) {
    if (!influencer) return;
    openModal({
      title: `${influencer.name} — Payment History`,
      subtitle: 'Commission Payouts & Audit Records',
      size: 'lg',
      body: renderEmptyState('Loading history', 'Fetching commission payments and audit logs...'),
    });

    try {
      const data = await apiRequest(`/api/merch/admin/influencers/${encodeURIComponent(influencer.id)}/payment-history`);
      const payments = Array.isArray(data.payments) ? data.payments : [];
      const adjustments = Array.isArray(data.adjustments) ? data.adjustments : [];

      openModal({
        title: `${influencer.name} — Payment & Adjustment History`,
        subtitle: `${escapeHtml(influencer.handle || 'Influencer')} &bull; Cumulative Paid: ${money(influencer.paidCommission || 0)} (🔒 Locked)`,
        size: 'lg',
        body: `
          <div class="admin-commission-history">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
              <h4 style="margin:0;font-size:15px;font-weight:700;">Recorded Commission Payments</h4>
              <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="pay-influencer-commission" data-id="${escapeHtml(influencer.id)}">Pay Commission</button>
            </div>

            <div class="admin-table-wrap" style="margin-bottom:24px;">
              <table class="admin-table">
                <thead>
                  <tr>
                    <th>Receipt / Invoice</th>
                    <th>Date</th>
                    <th>Amount</th>
                    <th>Method</th>
                    <th>Reference ID</th>
                    <th>Recipient Email</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  ${payments.length ? payments.map((p) => `
                    <tr>
                      <td><strong>${escapeHtml(p.invoiceNumber || `Payment #${p.id}`)}</strong></td>
                      <td>${escapeHtml(dateLabel(p.paidAt || p.createdAt))}</td>
                      <td><strong style="color:var(--admin-primary);">${money(p.amountPaise)}</strong></td>
                      <td>${escapeHtml(p.paymentMethod || 'Direct')}</td>
                      <td><code>${escapeHtml(p.referenceNumber || 'N/A')}</code></td>
                      <td>${escapeHtml(p.influencerEmail || 'N/A')}</td>
                      <td>
                        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                          <button class="admin-btn admin-btn--soft admin-btn--sm" type="button" data-action="view-payment-invoice" data-influencer-id="${escapeHtml(influencer.id)}" data-payment-id="${escapeHtml(p.id)}">View Invoice</button>
                          <button class="admin-btn admin-btn--outline admin-btn--sm" type="button" data-action="send-commission-email" data-influencer-id="${escapeHtml(influencer.id)}" data-payment-id="${escapeHtml(p.id)}" data-influencer-name="${escapeHtml(influencer.name)}">✉️ Send Mail</button>
                        </div>
                      </td>
                    </tr>
                  `).join('') : '<tr><td colspan="7"><p class="admin-table__muted">No commission payments recorded yet.</p></td></tr>'}
                </tbody>
              </table>
            </div>

            ${adjustments.length ? `
              <div style="margin-top:20px;">
                <h4 style="margin:0 0 10px;font-size:14px;font-weight:700;color:var(--admin-muted);">Security Authorized Adjustments Audit Trail</h4>
                <div class="admin-table-wrap">
                  <table class="admin-table">
                    <thead>
                      <tr>
                        <th>Timestamp</th>
                        <th>Previous Amount</th>
                        <th>Adjusted Amount</th>
                        <th>Reason</th>
                        <th>Authorized By</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${adjustments.map((adj) => `
                        <tr>
                          <td>${escapeHtml(dateLabel(adj.createdAt))}</td>
                          <td>${money(adj.previousAmountPaise)}</td>
                          <td><strong>${money(adj.newAmountPaise)}</strong></td>
                          <td>${escapeHtml(adj.reason)}</td>
                          <td><span class="admin-badge admin-badge--neutral">${escapeHtml(adj.changedBy || 'Admin')}</span></td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            ` : ''}
          </div>
        `,
        footer: '<button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Close</button>',
      });
    } catch (err) {
      toast('History error', err.message || 'Unable to load payment history.', 'danger');
      closeModal();
    }
  }

  async function viewPaymentInvoice(influencerId, paymentId) {
    openModal({
      title: 'Loading Invoice',
      subtitle: 'Fetching invoice document...',
      body: renderEmptyState('Loading invoice', 'Preparing invoice document...'),
    });

    try {
      const data = await apiRequest(`/api/merch/admin/influencers/${encodeURIComponent(influencerId)}/payments/${encodeURIComponent(paymentId)}/invoice`);
      const targetInf = state.influencers.find((i) => Number(i.id) === Number(influencerId));
      renderInvoiceReceiptModal({
        invoiceHtml: data.invoiceHtml,
        invoiceNumber: data.invoiceNumber || 'H2-INV-COM',
        influencerEmail: data.payment?.influencerEmail || 'Influencer',
        adminEmail: FIXED_ADMIN_EMAIL,
        influencerId,
        paymentId,
        influencerName: targetInf?.name || 'Influencer',
      });
    } catch (err) {
      toast('Invoice error', err.message || 'Unable to load invoice.', 'danger');
      closeModal();
    }
  }

  function renderInvoiceReceiptModal({ invoiceHtml, invoiceNumber, influencerEmail, adminEmail, influencerId, paymentId, influencerName }) {
    const blob = new Blob([invoiceHtml], { type: 'text/html' });
    const blobUrl = URL.createObjectURL(blob);

    openModal({
      title: `Payment Invoice: ${invoiceNumber}`,
      subtitle: 'Official Commission Payment Receipt',
      size: 'lg',
      body: `
        <div class="admin-invoice-modal-content">
          <div style="background:#ecfdf5;border:1px solid #a7f3d0;padding:12px 16px;border-radius:8px;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
            <div>
              <p style="margin:0;font-size:13px;font-weight:700;color:#065f46;">✓ Payment Recorded &amp; Invoice Generated</p>
              <p style="margin:2px 0 0;font-size:12px;color:#047857;">Influencer: <strong>${escapeHtml(influencerEmail)}</strong> &bull; Admin Copy: <strong>${escapeHtml(adminEmail)}</strong></p>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              ${influencerId && paymentId ? `
                <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="send-commission-email" data-influencer-id="${escapeHtml(influencerId)}" data-payment-id="${escapeHtml(paymentId)}" data-influencer-name="${escapeHtml(influencerName || '')}">✉️ Send Mail</button>
              ` : ''}
              <button class="admin-btn admin-btn--soft admin-btn--sm" type="button" data-action="print-invoice">Print / Save Invoice</button>
            </div>
          </div>

          <iframe class="admin-invoice-preview-frame" src="${blobUrl}" style="width:100%;height:540px;border:1px solid #e7cabb;border-radius:10px;background:#f8f3ee;" title="Invoice Preview"></iframe>
        </div>
      `,
      footer: `
        ${influencerId && paymentId ? `
          <button class="admin-btn admin-btn--primary" type="button" data-action="send-commission-email" data-influencer-id="${escapeHtml(influencerId)}" data-payment-id="${escapeHtml(paymentId)}" data-influencer-name="${escapeHtml(influencerName || '')}">✉️ Send Mail to Influencer &amp; Admin</button>
        ` : ''}
        <button class="admin-btn admin-btn--soft" type="button" data-action="print-invoice">Print / Save PDF</button>
        <button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Done</button>
      `,
    });
  }

  async function handleSendCommissionEmail(influencerId, paymentId, targetBtn) {
    if (!influencerId || !paymentId) {
      toast('Error', 'Missing payment or influencer identifier.', 'danger');
      return;
    }
    const origText = targetBtn ? targetBtn.textContent : '';
    if (targetBtn) {
      targetBtn.disabled = true;
      targetBtn.textContent = 'Sending Mail...';
    }
    try {
      const res = await apiRequest(`/api/merch/admin/influencers/${encodeURIComponent(influencerId)}/payments/${encodeURIComponent(paymentId)}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const infName = targetBtn?.dataset?.influencerName || (state.influencers.find((i) => Number(i.id) === Number(influencerId))?.name) || 'Influencer';
      toast(
        'Mail Sent Successfully',
        `Influencer received mail regarding commission amount sent to influencer: ${infName}, and admin copy delivered to ${FIXED_ADMIN_EMAIL}.`,
        'success'
      );
    } catch (err) {
      toast('Failed to Send Mail', err.message || 'Unable to dispatch commission payment email.', 'danger');
    } finally {
      if (targetBtn) {
        targetBtn.disabled = false;
        targetBtn.textContent = origText || '✉️ Send Mail';
      }
    }
  }

  function renderInfluencerActionLinks(influencer) {
    const id = influencer?.id || '';

    return `
      <button class="admin-action-link" type="button" data-action="edit-influencer" data-id="${id}">Edit Influencer</button>
      <button class="admin-action-link" type="button" data-action="view-influencer-report" data-id="${id}">View Report</button>
      <button class="admin-action-link" type="button" data-action="download-influencer-report-pdf" data-id="${id}">Download PDF</button>
      <button class="admin-action-link" type="button" data-action="email-influencer-report" data-id="${id}">Send to Email</button>
      <button class="admin-action-link" type="button" data-action="whatsapp-influencer-report" data-id="${id}">Send via WhatsApp</button>
    `;
  }

  function isTestMerchOrderRecord(order) {
    if (!order) return false;
    if (order.isInternalTest === true || Number(order.is_internal_test || 0) === 1) return true;
    const rpMode = String(order.razorpayMode || order.razorpay_mode || '').trim().toLowerCase();
    if (rpMode === 'test') return true;
    const rpOrderId = String(order.razorpayOrderId || order.razorpay_order_id || '').trim().toLowerCase();
    const rpPaymentId = String(order.razorpayPaymentId || order.razorpay_payment_id || '').trim().toLowerCase();
    return rpOrderId.startsWith('order_test_') || rpPaymentId.startsWith('pay_test_');
  }

  function isReportableInfluencerOrder(order) {
    if (!order) return false;
    if (isTestMerchOrderRecord(order)) return false;
    const orderStatus = String(order.orderStatus || order.status || 'pending').trim().toLowerCase();
    if (['cancelled', 'refunded', 'failed'].includes(orderStatus)) return false;
    const paymentStatus = String(order.paymentStatus || order.payment_status || 'pending').trim().toLowerCase();
    const paymentMethod = String(order.paymentMethod || order.payment_method || 'online').trim().toLowerCase();
    const paymentId = String(order.razorpayPaymentId || order.razorpay_payment_id || order.paymentReference || '').trim();
    if (paymentMethod === 'online' && paymentStatus === 'pending' && !paymentId) return false;
    return paymentStatus === 'paid' || paymentStatus === 'cod_pending';
  }

  function formatInfluencerPaymentStatus(row = {}) {
    const raw = String(row.paymentLabel || row.paymentStatus || row.payment_status || '').trim();
    const norm = raw.toLowerCase();
    if (norm === 'cod_pending') return 'COD Pending (Awaiting Collection)';
    if (norm === 'paid') return 'Paid';
    return raw || String(row.orderStatus || '-');
  }

  function formatInfluencerCommissionRateSummary(influencer, couponRows = []) {
    const ratePct = Number(influencer?.commissionRate || 0);
    const flatPerOrder = Number(influencer?.commissionPerOrderPaise || 0);
    if (flatPerOrder > 0 && ratePct <= 0) return `${money(flatPerOrder)} / order`;
    if (ratePct > 0) return `${ratePct}%`;
    const notes = (Array.isArray(couponRows) ? couponRows : [])
      .filter((c) => c && c.code)
      .map((c) => {
        if (String(c.commissionType || '').toLowerCase() === 'percentage' && Number(c.commissionRate || 0) > 0) {
          return `${c.code}: ${Number(c.commissionRate)}%`;
        }
        if (Number(c.commissionPerOrderPaise || 0) > 0) {
          return `${c.code}: ${money(c.commissionPerOrderPaise)}`;
        }
        return `${c.code}: Category/Product rule`;
      });
    return notes.length ? notes.join(' · ') : 'Coupon / Product Rule';
  }

  function buildInfluencerReportSectionsHtml(report) {
    const influencer = report?.influencer || {};
    const summary = report?.summary || {};
    const commission = report?.commission || {};
    const couponRows = Array.isArray(report?.couponPerformance) ? report.couponPerformance : [];
    const orderRows = (Array.isArray(report?.salesHistory?.items) ? report.salesHistory.items : []).filter(isReportableInfluencerOrder);
    const productBreakdown = Array.isArray(report?.productBreakdown) ? report.productBreakdown : [];
    const itemRows = Array.isArray(report?.attributedItemRows) ? report.attributedItemRows : [];
    const reconciliation = report?.reconciliation || {};
    const commissionRows = Array.isArray(report?.commissionHistory) ? report.commissionHistory : [];
    const periodLabel = report?.periodLabel || 'all available dates';
    const isDateFiltered = Boolean(summary.hasDateFilter ?? commission.hasDateFilter ?? (periodLabel && periodLabel !== 'all available dates'));
    const generatedLabel = report?.generatedAt ? `${dateLabel(report.generatedAt)} ${timeLabel(report.generatedAt)}` : `${dateLabel(new Date().toISOString())} ${timeLabel(new Date().toISOString())}`;

    const totalConfirmedOrders = Number(summary.totalOrdersReferred ?? 0);
    const codPendingCount = Number(summary.codPendingOrders ?? orderRows.filter((r) => String(r.paymentStatus || '').toLowerCase() === 'cod_pending').length);
    const paidCount = Number(summary.confirmedPaidOrders ?? Math.max(0, totalConfirmedOrders - codPendingCount));
    const totalSales = Number(summary.totalSalesGenerated ?? 0);
    const totalCommission = Number(summary.periodCommissionEarned ?? summary.totalCommissionEarned ?? commission.periodEarned ?? commission.totalEarned ?? 0);
    const totalPaid = Number(summary.periodCommissionPaid ?? summary.commissionPaid ?? commission.periodPaid ?? commission.totalPaid ?? 0);
    const lifetimeEarned = Number(summary.lifetimeCommissionEarned ?? commission.lifetimeEarned ?? totalCommission);
    const lifetimePaid = Number(summary.lifetimeCommissionPaid ?? commission.lifetimePaid ?? totalPaid);
    const houseBalancePending = Number(summary.lifetimeCommissionPending ?? summary.commissionPending ?? commission.pending ?? Math.max(0, lifetimeEarned - lifetimePaid));
    const conversionRate = summary.conversionRate ?? report?.performance?.conversionRate ?? 0;
    const avgOrderValue = Number(summary.averageOrderValue ?? report?.performance?.averageOrderValue ?? 0);
    const commissionRateSummary = formatInfluencerCommissionRateSummary(influencer, couponRows);

    const productTotalUnits = productBreakdown.reduce((s, r) => s + Number(r.unitsSold || 0), 0);
    const productTotalGross = productBreakdown.reduce((s, r) => s + Number(r.grossSales || 0), 0);
    const productTotalDiscount = productBreakdown.reduce((s, r) => s + Number(r.allocatedDiscount || 0), 0);
    const productTotalNet = productBreakdown.reduce((s, r) => s + Number(r.netSales || 0), 0);

    const historyTotalQty = itemRows.reduce((s, r) => s + Number(r.quantity || 0), 0);
    const historyTotalLine = itemRows.reduce((s, r) => s + Number(r.lineTotal || 0), 0);
    const historyTotalOrderAmt = itemRows.filter((r) => r.isPrimaryOrderRow).reduce((s, r) => s + Number(r.orderAmount || 0), 0);
    const historyTotalCommission = itemRows.filter((r) => r.isPrimaryOrderRow).reduce((s, r) => s + Number(r.commissionEarned || 0), 0);

    return `
      <div class="admin-report-detail">
        <!-- SECTION A: Influencer Overview -->
        <section class="admin-card admin-inf-report-section">
          <div class="admin-card__head">
            <h4 class="admin-card__title">Section A: Influencer Overview</h4>
            <span class="admin-badge ${influencer.active ? 'admin-badge--active' : 'admin-badge--inactive'}">${influencer.active ? 'Active' : 'Inactive'}</span>
          </div>
          <div class="admin-card__body">
            <div class="admin-inf-overview-grid">
              <div><span class="admin-table__muted">Influencer Name</span><strong>${escapeHtml(influencer.name || 'Influencer')}</strong></div>
              <div><span class="admin-table__muted">Social Media Handle</span><strong>${escapeHtml(influencer.handle || 'Not provided')}</strong></div>
              <div><span class="admin-table__muted">Email</span><strong>${escapeHtml(influencer.email || 'Not provided')}</strong></div>
              <div><span class="admin-table__muted">Phone Number</span><strong>${escapeHtml(influencer.phone || 'Not provided')}</strong></div>
              <div><span class="admin-table__muted">Reporting Period</span><strong>${escapeHtml(periodLabel)}</strong></div>
              <div><span class="admin-table__muted">Report Generated</span><strong>${escapeHtml(generatedLabel)}</strong></div>
            </div>
          </div>
        </section>

        <!-- SECTION B: Performance Summary -->
        <section class="admin-card admin-inf-report-section" style="margin-top:14px;">
          <div class="admin-card__head">
            <h4 class="admin-card__title">Section B: Performance Summary</h4>
          </div>
          <div class="admin-card__body">
            <div class="admin-grid admin-grid--stats admin-inf-kpi-grid">
              <article class="admin-stat"><p class="admin-stat__label">Total Referred Orders</p><p class="admin-stat__value">${formatCount(totalConfirmedOrders)}</p><span class="admin-table__muted" style="font-size:11px;">${formatCount(paidCount)} Paid &middot; ${formatCount(codPendingCount)} COD Pending</span></article>
              <article class="admin-stat"><p class="admin-stat__label">Confirmed Paid Orders</p><p class="admin-stat__value">${formatCount(paidCount)}</p><span class="admin-table__muted" style="font-size:11px;">${money(summary.paidSalesGenerated || 0)}</span></article>
              <article class="admin-stat"><p class="admin-stat__label">COD Pending Orders</p><p class="admin-stat__value">${formatCount(codPendingCount)}</p><span class="admin-table__muted" style="font-size:11px;">${money(summary.codPendingSalesValue || 0)}</span></article>
              <article class="admin-stat"><p class="admin-stat__label">Total Sales Generated</p><p class="admin-stat__value">${money(totalSales)}</p><span class="admin-table__muted" style="font-size:11px;">GST inclusive</span></article>
              <article class="admin-stat"><p class="admin-stat__label">${escapeHtml(isDateFiltered ? 'Commission Earned (Period)' : 'Total Commission Earned')}</p><p class="admin-stat__value">${money(totalCommission)}</p>${isDateFiltered ? `<span class="admin-table__muted" style="font-size:11px;">Lifetime: ${money(lifetimeEarned)}</span>` : ''}</article>
              <article class="admin-stat"><p class="admin-stat__label">${escapeHtml(isDateFiltered ? 'Commission Paid (In Period)' : 'Commission Paid')}</p><p class="admin-stat__value">${money(totalPaid)}</p>${isDateFiltered ? `<span class="admin-table__muted" style="font-size:11px;">Lifetime paid: ${money(lifetimePaid)}</span>` : ''}</article>
              <article class="admin-stat"><p class="admin-stat__label">Outstanding Balance</p><p class="admin-stat__value">${money(houseBalancePending)}</p><span class="admin-table__muted" style="font-size:11px;">Lifetime earned &minus; paid</span></article>
              <article class="admin-stat"><p class="admin-stat__label">Conversion Rate</p><p class="admin-stat__value">${escapeHtml(String(conversionRate))}%</p></article>
              <article class="admin-stat"><p class="admin-stat__label">Average Order Value</p><p class="admin-stat__value">${money(avgOrderValue)}</p></article>
            </div>
          </div>
        </section>

        <!-- SECTION C: Product Performance Breakdown (immediately after Performance Summary) -->
        <section class="admin-card admin-inf-report-section" style="margin-top:14px;">
          <div class="admin-card__head">
            <div>
              <h4 class="admin-card__title">Section C: Product Performance Breakdown</h4>
              <p class="admin-card__sub">Actual products, categories, and variants sold through eligible attributed orders</p>
            </div>
          </div>
          <div class="admin-card__body admin-table-wrap">
            ${productBreakdown.length ? `
              <table class="admin-table">
                <thead>
                  <tr>
                    <th>Product Name</th>
                    <th>Category</th>
                    <th>Variant</th>
                    <th style="text-align:right;">Units Sold</th>
                    <th style="text-align:right;">Item Subtotal</th>
                    <th style="text-align:right;">Discount</th>
                    <th style="text-align:right;">Sales Generated</th>
                  </tr>
                </thead>
                <tbody>
                  ${productBreakdown.map((row) => `
                    <tr>
                      <td>
                        <strong>${escapeHtml(row.productName || 'Unknown Product')}</strong>
                        ${row.sku ? `<br><span class="admin-table__muted" style="font-size:11px;">SKU: ${escapeHtml(row.sku)}</span>` : ''}
                        ${row.hasMissingMapping ? `<br><span class="admin-badge admin-badge--warning" style="font-size:10px;">${escapeHtml((row.mappingFlags || ['Missing mapping']).join(', '))}</span>` : ''}
                      </td>
                      <td>${escapeHtml(row.category || 'Unavailable')}</td>
                      <td>${escapeHtml(row.variant || 'Unavailable')}</td>
                      <td style="text-align:right;">${formatCount(row.unitsSold || 0)}</td>
                      <td style="text-align:right;">${money(row.grossSales || 0)}</td>
                      <td style="text-align:right;">${Number(row.allocatedDiscount || 0) > 0 ? `-${money(row.allocatedDiscount)}` : money(0)}</td>
                      <td style="text-align:right;"><strong>${money(row.netSales || 0)}</strong></td>
                    </tr>
                  `).join('')}
                  <tr style="background:rgba(174,84,49,0.06);font-weight:700;">
                    <td colspan="3">Totals (${formatCount(productBreakdown.length)} variant row${productBreakdown.length === 1 ? '' : 's'})</td>
                    <td style="text-align:right;">${formatCount(productTotalUnits)}</td>
                    <td style="text-align:right;">${money(productTotalGross)}</td>
                    <td style="text-align:right;">${productTotalDiscount > 0 ? `-${money(productTotalDiscount)}` : money(0)}</td>
                    <td style="text-align:right;">${money(productTotalNet)}</td>
                  </tr>
                </tbody>
              </table>
              <div class="admin-inf-reconcile-note">
                <strong>Reconciliation:</strong>
                Item Subtotals (${money(reconciliation.productGrossSubtotal ?? productTotalGross)})
                &minus; Allocated Discounts (${money(reconciliation.allocatedDiscountsTotal ?? productTotalDiscount)})
                = Net Product Sales (${money(reconciliation.productNetSalesTotal ?? productTotalNet)})
                ${Number(reconciliation.shippingTotal || 0) > 0 ? ` + Shipping (${money(reconciliation.shippingTotal)})` : ''}
                ${Number(reconciliation.unitemizedOrderSalesTotal || 0) > 0 ? ` + Unitemized Orders (${money(reconciliation.unitemizedOrderSalesTotal)})` : ''}
                = <strong>Eligible Order Sales (${money(totalSales)})</strong>.
                Prices are GST-inclusive (Included GST: ${money(reconciliation.gstIncludedTotal || 0)}).
              </div>
            ` : '<p class="admin-table__muted">No eligible product purchases recorded for this period.</p>'}
          </div>
        </section>

        <!-- SECTION D: Attributed Sales History -->
        <section class="admin-card admin-inf-report-section" style="margin-top:14px;">
          <div class="admin-card__head">
            <div>
              <h4 class="admin-card__title">Section D: Attributed Sales History</h4>
              <p class="admin-card__sub">Itemized breakdown across ${formatCount(orderRows.length)} eligible order${orderRows.length === 1 ? '' : 's'} (order totals shown once per order)</p>
            </div>
          </div>
          <div class="admin-card__body admin-table-wrap">
            ${itemRows.length ? `
              <table class="admin-table">
                <thead>
                  <tr>
                    <th>Order #</th>
                    <th>Date</th>
                    <th>Customer</th>
                    <th>Product Name</th>
                    <th>Category</th>
                    <th>Variant</th>
                    <th style="text-align:right;">Qty</th>
                    <th style="text-align:right;">Unit Price</th>
                    <th style="text-align:right;">Line Total</th>
                    <th style="text-align:right;">Order Total</th>
                    <th>Payment</th>
                    <th>Fulfillment</th>
                    <th style="text-align:right;">Commission</th>
                  </tr>
                </thead>
                <tbody>
                  ${itemRows.map((row) => `
                    <tr${row.isPrimaryOrderRow ? '' : ' style="background:rgba(0,0,0,0.015);"'}>
                      <td>
                        <strong>${escapeHtml(row.orderNumber || '')}</strong>
                        ${row.orderItemCount > 1 ? `<br><span class="admin-table__muted" style="font-size:11px;">Item ${row.itemIndex}/${row.orderItemCount}</span>` : ''}
                        ${row.couponUsed && row.isPrimaryOrderRow ? `<br><span class="admin-table__muted" style="font-size:11px;">Coupon: ${escapeHtml(row.couponUsed)}</span>` : ''}
                      </td>
                      <td>${escapeHtml(dateLabel(row.orderDate || ''))}</td>
                      <td>${row.isPrimaryOrderRow ? escapeHtml(row.customerName || '-') : '<span class="admin-table__muted">Same order</span>'}</td>
                      <td>
                        ${escapeHtml(row.productName || '-')}
                        ${row.hasMissingMapping ? `<br><span class="admin-badge admin-badge--warning" style="font-size:10px;">${escapeHtml((row.mappingFlags || ['Missing mapping']).join(', '))}</span>` : ''}
                      </td>
                      <td>${escapeHtml(row.category || '-')}</td>
                      <td>${escapeHtml(row.variant || '-')}</td>
                      <td style="text-align:right;">${formatCount(row.quantity || 0)}</td>
                      <td style="text-align:right;">${money(row.unitPrice || 0)}</td>
                      <td style="text-align:right;">${money(row.lineTotal || 0)}</td>
                      <td style="text-align:right;">${row.isPrimaryOrderRow ? `<strong>${money(row.orderAmount || 0)}</strong>` : '<span class="admin-table__muted">&mdash;</span>'}</td>
                      <td>${row.isPrimaryOrderRow ? escapeHtml(formatInfluencerPaymentStatus(row)) : '<span class="admin-table__muted">&mdash;</span>'}</td>
                      <td>${row.isPrimaryOrderRow ? `<span class="admin-badge admin-badge--neutral">${escapeHtml(getStatusLabel(row.orderStatus))}</span>` : '<span class="admin-table__muted">&mdash;</span>'}</td>
                      <td style="text-align:right;">${row.isPrimaryOrderRow ? money(row.commissionEarned || 0) : '<span class="admin-table__muted">&mdash;</span>'}</td>
                    </tr>
                  `).join('')}
                  <tr style="background:rgba(174,84,49,0.06);font-weight:700;">
                    <td colspan="6">Totals (${formatCount(orderRows.length)} eligible order${orderRows.length === 1 ? '' : 's'})</td>
                    <td style="text-align:right;">${formatCount(historyTotalQty)}</td>
                    <td style="text-align:right;">&mdash;</td>
                    <td style="text-align:right;">${money(historyTotalLine)}</td>
                    <td style="text-align:right;">${money(historyTotalOrderAmt)}</td>
                    <td colspan="2"></td>
                    <td style="text-align:right;">${money(historyTotalCommission)}</td>
                  </tr>
                </tbody>
              </table>
            ` : '<p class="admin-table__muted">No attributed orders for this period.</p>'}
          </div>
        </section>

        <div class="admin-card-grid admin-card-grid--2" style="margin-top:14px;">
          <!-- SECTION E: Coupon Performance -->
          <section class="admin-card admin-inf-report-section">
            <div class="admin-card__head">
              <h4 class="admin-card__title">Section E: Coupon Performance</h4>
            </div>
            <div class="admin-card__body admin-table-wrap">
              ${couponRows.length ? `
                <table class="admin-table">
                  <thead>
                    <tr>
                      <th>Coupon Code</th>
                      <th>Coupon Type</th>
                      <th style="text-align:right;">Usage Count</th>
                      <th style="text-align:right;">Sales Through Coupon</th>
                      <th style="text-align:right;">Commission</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${couponRows.map((row) => `
                      <tr>
                        <td><strong>${escapeHtml(row.code || '')}</strong></td>
                        <td>${escapeHtml(String(row.couponType || 'public').toUpperCase())} (${escapeHtml(row.discountType || 'flat')})</td>
                        <td style="text-align:right;">${formatCount(row.usageCount || 0)}</td>
                        <td style="text-align:right;">${money(row.revenueGenerated || 0)}</td>
                        <td style="text-align:right;">${money(row.commissionEarned || 0)}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
                <p class="admin-table__muted" style="margin-top:8px;font-size:11px;">Coupon usage reflects only orders where a coupon code was explicitly applied; link-attributed orders without coupon usage remain separate.</p>
              ` : '<p class="admin-table__muted">No coupon activity for this period.</p>'}
            </div>
          </section>

          <!-- SECTION F: Commission Summary -->
          <section class="admin-card admin-inf-report-section">
            <div class="admin-card__head">
              <h4 class="admin-card__title">Section F: Commission Summary</h4>
            </div>
            <div class="admin-card__body">
              <div class="admin-inf-commission-grid">
                <div><span class="admin-table__muted">Commission Rate / Rule</span><strong>${escapeHtml(commissionRateSummary)}</strong></div>
                <div><span class="admin-table__muted">${escapeHtml(isDateFiltered ? 'Commission Earned (Period)' : 'Total Commission Earned')}</span><strong>${money(totalCommission)}</strong></div>
                <div><span class="admin-table__muted">${escapeHtml(isDateFiltered ? 'Commission Paid (In Period)' : 'Commission Paid')}</span><strong>${money(totalPaid)}</strong></div>
                <div><span class="admin-table__muted">Outstanding Balance (Lifetime)</span><strong>${money(houseBalancePending)}</strong></div>
              </div>
              ${isDateFiltered ? `<p class="admin-table__muted" style="margin-top:8px;font-size:11px;">Period earnings (${money(totalCommission)}) and payouts (${money(totalPaid)}) reflect ${escapeHtml(periodLabel)}. Lifetime balance (${money(houseBalancePending)}) = Lifetime earned (${money(lifetimeEarned)}) &minus; Lifetime paid (${money(lifetimePaid)}).</p>` : ''}
            </div>
          </section>
        </div>

        <!-- SECTION G: Commission Payment History -->
        <section class="admin-card admin-inf-report-section" style="margin-top:14px;">
          <div class="admin-card__head">
            <h4 class="admin-card__title">Section G: Commission Payment History${isDateFiltered ? ' (Selected Period)' : ''}</h4>
          </div>
          <div class="admin-card__body admin-table-wrap">
            ${commissionRows.length ? `
              <table class="admin-table">
                <thead>
                  <tr>
                    <th>Payment Date</th>
                    <th style="text-align:right;">Amount Paid</th>
                    <th>Payment Reference</th>
                    <th>Payment Method</th>
                    <th>Payment Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${commissionRows.map((row) => `
                    <tr>
                      <td>${escapeHtml(dateLabel(row.paymentDate || ''))}</td>
                      <td style="text-align:right;"><strong>${money(row.amount || 0)}</strong></td>
                      <td>${escapeHtml(row.referenceNumber || '—')}</td>
                      <td>${escapeHtml(row.paymentMethod || '—')}</td>
                      <td>${escapeHtml(row.status || 'pending')}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            ` : `<p class="admin-table__muted">${isDateFiltered ? `No commission payments recorded during ${escapeHtml(periodLabel)}.` : 'No commission payments have been recorded yet.'}</p>`}
          </div>
        </section>
      </div>
    `;
  }

  function buildInfluencerReportModalBody(report) {
    return buildInfluencerReportSectionsHtml(report);
  }

  async function viewInfluencerReport(influencer, periodOrMonth = '') {
    if (!influencer) return;
    const period = normalizeInfluencerReportPeriod(periodOrMonth);
    openModal({
      title: `${influencer.name || 'Influencer'} Report`,
      subtitle: 'Loading report data',
      body: renderEmptyState('Loading report', 'Fetching the latest individual influencer report.'),
      size: 'lg',
    });
    try {
      const result = await fetchInfluencerReport(influencer.id, period);
      const report = result?.report || result;
      const startAttr = escapeHtml(period.startDate || '');
      const endAttr = escapeHtml(period.endDate || '');
      openModal({
        title: `${report?.influencer?.name || influencer.name || 'Influencer'} Report`,
        subtitle: `Individual influencer performance report${report?.periodLabel ? ` · ${report.periodLabel}` : ''}`,
        body: buildInfluencerReportModalBody(report),
        footer: `
          <div style="display:flex;justify-content:space-between;align-items:center;width:100%;flex-wrap:wrap;gap:8px;">
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="download-influencer-report-pdf" data-id="${influencer.id}" data-start-date="${startAttr}" data-end-date="${endAttr}">📄 Download PDF</button>
              <button class="admin-btn admin-btn--soft admin-btn--sm" type="button" data-action="email-influencer-report" data-id="${influencer.id}" data-start-date="${startAttr}" data-end-date="${endAttr}">✉️ Send to Email</button>
              <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="whatsapp-influencer-report" data-id="${influencer.id}" data-start-date="${startAttr}" data-end-date="${endAttr}" style="background:#25D366;border-color:#25D366;color:#fff;">💬 Send via WhatsApp</button>
            </div>
            <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="close-modal">Close</button>
          </div>
        `,
        size: 'lg',
      });
    } catch (error) {
      closeModal();
      toast('Report unavailable', error.message || 'Unable to load the individual influencer report.', 'warning');
    }
  }

  function csvCell(value) {
    const text = String(value ?? '');
    if (/[",\n]/.test(text)) {
      return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  }

  function reportMonthLabel(monthKey) {
    const parsed = new Date(`${String(monthKey || '').slice(0, 7)}-01T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return String(monthKey || '');
    return new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' }).format(parsed);
  }

  function monthKeyFromDate(value) {
    const key = String(value || '').slice(0, 7);
    return /^\d{4}-\d{2}$/.test(key) ? key : '';
  }

  function dateKey(value) {
    const key = String(value || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : '';
  }

  function getDateFilterOptions(period, from, to) {
    if (period === 'custom') {
      return { from: dateKey(from), to: dateKey(to) };
    }
    if (period && /^\d{4}-\d{2}$/.test(period)) {
      return { from: `${period}-01`, to: `${period}-31` };
    }
    return { from: '', to: '' };
  }

  function matchesDateFilter(value, period, from, to) {
    const key = dateKey(value);
    if (!key || !period || period === 'all') return true;
    const range = getDateFilterOptions(period, from, to);
    if (period === 'custom' && (!range.from || !range.to)) return true;
    return Boolean(range.from && range.to && key >= range.from && key <= range.to);
  }

  function matchesMonthFilter(value, period, from, to) {
    if (!period || period === 'all') return true;
    const month = monthKeyFromDate(value);
    if (!month) return false;
    if (/^\d{4}-\d{2}$/.test(period)) return month === period;
    const range = getDateFilterOptions(period, from, to);
    if (period === 'custom' && (!range.from || !range.to)) return true;
    return Boolean(range.from && range.to && month >= range.from.slice(0, 7) && month <= range.to.slice(0, 7));
  }

  function monthOptions(rows, getValue) {
    return [...new Set(rows.map((row) => monthKeyFromDate(getValue(row))).filter(Boolean))]
      .sort((left, right) => right.localeCompare(left));
  }

  function renderDateFilterControls(prefix, period, from, to, rows, getValue) {
    const options = monthOptions(rows, getValue);
    return `
      <div class="admin-date-filter" aria-label="Filter by date">
        <select class="admin-select" data-input="${prefix}DatePeriod" aria-label="Month">
          <option value="all" ${period === 'all' ? 'selected' : ''}>All months</option>
          ${options.map((month) => `<option value="${month}" ${period === month ? 'selected' : ''}>${escapeHtml(reportMonthLabel(month))}</option>`).join('')}
          <option value="custom" ${period === 'custom' ? 'selected' : ''}>Custom range</option>
        </select>
        ${period === 'custom' ? `
          <input class="admin-input" type="date" data-input="${prefix}DateFrom" value="${escapeHtml(from || '')}" aria-label="Start date" />
          <input class="admin-input" type="date" data-input="${prefix}DateTo" value="${escapeHtml(to || '')}" aria-label="End date" />
        ` : ''}
      </div>
    `;
  }

  function buildMerchReportLines(report, reportSection = 'all') {
    const summary = report?.summary || {};
    const influencerRows = Array.isArray(report?.influencerReports) ? report.influencerReports : [];
    const monthlyRows = Array.isArray(report?.monthlyInfluencerReports) ? report.monthlyInfluencerReports : [];
    const periodLabel = [state.reportFrom, state.reportTo].filter(Boolean).join(' to ') || 'all available dates';
    const section = String(reportSection || 'all').replace(/-report$/, '').toLowerCase();
    const moneyValue = (value) => Number(value || 0);

    if (section === 'revenue') {
      const rows = Array.isArray(report?.monthlyRevenueSeries) ? report.monthlyRevenueSeries : [];
      return { summary, periodLabel, title: 'Revenue report', section, columns: ['Month', 'Orders', 'Revenue'], rows: rows.map((row) => [row.monthLabel || reportMonthLabel(row.month), row.orders || 0, moneyValue(row.revenue)]), metrics: [['Orders', summary.orderCount || 0], ['Total Revenue', moneyValue(summary.revenue)], ['Refunds', moneyValue(summary.refunds)], ['Net Revenue', moneyValue(summary.netRevenue)]] };
    }

    if (section === 'orders') {
      const rows = Object.entries(report?.statusBreakdown || {}).map(([status, count]) => [getStatusLabel(status), Number(count || 0), summary.orderCount ? `${Math.round((Number(count || 0) / summary.orderCount) * 100)}%` : '0%']);
      return { summary, periodLabel, title: 'Orders report', section, columns: ['Status', 'Orders', 'Share'], rows, metrics: [['Total Orders', summary.orderCount || 0], ['Paid Orders', summary.paidOrders || 0], ['Customers', summary.customerCount || 0], ['Repeat Customers', summary.repeatCustomerCount || 0]] };
    }

    if (section === 'products') {
      const rows = Array.isArray(report?.productSales) ? report.productSales : [];
      const units = rows.reduce((total, row) => total + Number(row.quantity || 0), 0);
      return { summary, periodLabel, title: 'Products report', section, columns: ['Product', 'Category', 'Units Sold', 'Orders', 'Revenue'], rows: rows.map((row) => [row.name || '', row.category || 'Uncategorized', row.quantity || 0, row.orders || 0, moneyValue(row.revenue)]), metrics: [['Products', summary.productCount || rows.length], ['Units Sold', units], ['Sales Revenue', moneyValue(summary.revenue)], ['Low Stock', summary.lowStockCount || 0]] };
    }

    if (section === 'coupons') {
      const rows = Array.isArray(state.coupons) ? state.coupons : [];
      return { summary, periodLabel, title: 'Coupons report', section, columns: ['Coupon', 'Type', 'Usage', 'Status', 'Owner'], rows: rows.map((row) => [row.code || '', getCouponTypeLabel(row), getCouponRedemptionCount(row), Number(row.active ?? row.isActive ?? 0) === 1 ? 'Active' : 'Inactive', row.influencerName || row.owner || row.recipientEmail || 'Store']), metrics: [['Active Coupons', summary.activeCouponCount || 0], ['Coupon Records', rows.length], ['Discounts', moneyValue(summary.discounts)], ['Orders', summary.orderCount || 0]] };
    }

    if (section === 'influencer') {
      return { summary, periodLabel, title: 'Influencer report', section, columns: ['Influencer', 'Handle', 'Orders', 'Revenue', 'Commission', 'Coupon Usage'], rows: influencerRows.map((row) => [row.name || '', row.handle || '', row.orders || 0, moneyValue(row.revenue), moneyValue(row.commission), row.couponUsage || 0]), metrics: [['Orders', summary.orderCount || 0], ['Revenue', moneyValue(summary.revenue)], ['Influencers', influencerRows.length], ['Commission', influencerRows.reduce((total, row) => total + Number(row.commission || 0), 0)]] };
    }

    if (section === 'monthly-influencer') {
      return { summary, periodLabel, title: 'Monthly influencer report', section, columns: ['Month', 'Influencer', 'Handle', 'Orders', 'Revenue', 'Commission', 'Coupon Usage'], rows: monthlyRows.map((row) => [row.monthLabel || reportMonthLabel(row.month), row.name || '', row.handle || '', row.orders || 0, moneyValue(row.revenue), moneyValue(row.commission), row.couponUsage || 0]), metrics: [['Orders', summary.orderCount || 0], ['Revenue', moneyValue(summary.revenue)], ['Influencers', influencerRows.length], ['Monthly Rows', monthlyRows.length]] };
    }

    return {
      summary,
      influencerRows,
      monthlyRows,
      periodLabel,
      title: 'Merch influencer report',
      section: 'all',
      columns: ['Month', 'Influencer', 'Handle', 'Orders', 'Revenue', 'Commission', 'Coupon Usage'],
      rows: monthlyRows.map((row) => [row.monthLabel || reportMonthLabel(row.month), row.name || '', row.handle || '', row.orders || 0, moneyValue(row.revenue), moneyValue(row.commission), row.couponUsage || 0]),
      metrics: [['Orders', summary.orderCount || 0], ['Revenue', moneyValue(summary.revenue)], ['Influencers', influencerRows.length], ['Monthly Rows', monthlyRows.length]],
    };
  }

  function buildMerchReportCsv(report, reportSection = 'all') {
    const lines = buildMerchReportLines(report, reportSection);
    const rows = [[lines.title], ['Period', lines.periodLabel], ...lines.metrics, [], lines.columns, ...lines.rows];

    return rows.map((row) => row.map(csvCell).join(',')).join('\n');
  }

  function buildMerchReportTsv(report, reportSection = 'all') {
    const lines = buildMerchReportLines(report, reportSection);
    const rows = [[lines.title], ['Period', lines.periodLabel], ...lines.metrics, [], lines.columns, ...lines.rows];

    return rows.map((row) => row.join('\t')).join('\n');
  }

  function buildMerchReportHtml(report, reportSection = 'all') {
    const lines = buildMerchReportLines(report, reportSection);
    const rows = lines.rows.map((row) => `
      <tr>${row.map((value, index) => `<td>${typeof value === 'number' && (index >= 2 || lines.section === 'revenue') ? escapeHtml(lines.columns[index]?.toLowerCase().includes('revenue') || lines.columns[index]?.toLowerCase().includes('commission') ? money(value) : String(value)) : escapeHtml(String(value ?? ''))}</td>`).join('')}</tr>
    `).join('');
    const metricCards = lines.metrics.map(([label, value]) => `<div><strong>${escapeHtml(label)}</strong><br />${escapeHtml(String(label.toLowerCase().includes('revenue') || label.toLowerCase().includes('commission') || label.toLowerCase().includes('refund') || label.toLowerCase().includes('discount') ? money(value) : value))}</div>`).join('');
    const headers = lines.columns.map((column) => `<th>${escapeHtml(column)}</th>`).join('');

    return `
      <!DOCTYPE html>
      <html lang="en">
        <head>
          <meta charset="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>${escapeHtml(lines.title)}</title>
          <style>
            @page { size: 240mm 320mm; margin: 0; }
            body { font-family: Arial, sans-serif; color: #111; margin: 0; background: #f3f3f7; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            .page { position: relative; width: min(240mm, calc(100% - 24px)); min-height: 320mm; margin: 18px auto; box-sizing: border-box; background: #fff; padding: 46mm 18mm 18mm; box-shadow: 0 10px 32px rgba(0,0,0,.10); overflow: hidden; }
            .page::before { content: ""; position: absolute; inset: 0 0 auto; height: 120mm; background: url('${String(window.location.origin || '')}/booking/assets/invoice-page.png') no-repeat top center; background-size: 100% auto; pointer-events: none; }
            .page > * { position: relative; z-index: 1; }
            h1, h2, p { margin: 0 0 12px; }
            h2 { font-size: 14px; color: #fff; background: #AE5431; padding: 10px 12px; text-align: center; }
            .meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; max-width: 720px; margin-bottom: 20px; }
            .meta div { border: 1px solid rgba(174,84,49,.35); padding: 12px 14px; }
            table { border-collapse: collapse; width: 100%; }
            th, td { border: 1px solid rgba(174,84,49,.35); padding: 10px 12px; text-align: left; }
            th { background: #AE5431; color: #fff; }
          </style>
        </head>
        <body>
          <div class="page">
          <h1>${escapeHtml(lines.title)}</h1>
          <p>Period: ${escapeHtml(lines.periodLabel)}</p>
          <div class="meta">
            ${metricCards}
          </div>
          <h2>${escapeHtml(lines.title)} Breakdown</h2>
          <table>
            <thead>
              <tr>${headers}</tr>
            </thead>
            <tbody>
              ${rows || `<tr><td colspan="${lines.columns.length}">No rows available.</td></tr>`}
            </tbody>
          </table>
          </div>
        </body>
      </html>
    `;
  }

  function buildInfluencerReportHtml(report) {
    const influencer = report?.influencer || {};
    const summary = report?.summary || {};
    const analytics = report?.analytics || {};
    const performance = report?.performance || {};
    const commission = report?.commission || {};
    const couponRows = Array.isArray(report?.couponPerformance) ? report.couponPerformance : [];
    const orderRows = (Array.isArray(report?.salesHistory?.items) ? report.salesHistory.items : []).filter(isReportableInfluencerOrder);
    const commissionRows = Array.isArray(report?.commissionHistory) ? report.commissionHistory : [];
    const trendRows = Array.isArray(analytics.monthlyTrend) ? analytics.monthlyTrend : [];
    const productRows = Array.isArray(performance.topSellingProducts) ? performance.topSellingProducts : [];
    const notificationRows = Array.isArray(report?.notifications) ? report.notifications : [];
    const generatedAt = report?.generatedAt ? `${dateLabel(report.generatedAt)} ${timeLabel(report.generatedAt)}` : timeLabel(new Date().toISOString());

    return `
      <!DOCTYPE html>
      <html lang="en">
        <head>
          <meta charset="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>${escapeHtml(influencer.name || 'Influencer')} report</title>
          <style>
            :root { color-scheme: light; }
            @page { size: 240mm 320mm; margin: 0; }
            body { font-family: Arial, sans-serif; color: #111; margin: 0; background: #f3f3f7; font-size: 13px; line-height: 1.45; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            .page { position: relative; width: min(240mm, calc(100% - 24px)); min-height: 320mm; margin: 18px auto; box-sizing: border-box; background: #fff; padding: 46mm 18mm 18mm; box-shadow: 0 10px 32px rgba(0,0,0,.10); overflow: hidden; }
            .page::before { content: ""; position: absolute; inset: 0 0 auto; height: 120mm; background: url('${String(window.location.origin || '')}/booking/assets/invoice-page.png') no-repeat top center; background-size: 100% auto; pointer-events: none; }
            .page > * { position: relative; z-index: 1; }
            h1, h2, h3, p { margin: 0 0 10px; }
            h1 { font-size: 26px; line-height: 1.1; }
            h2 { font-size: 14px; line-height: 1.15; color: #fff; background: #AE5431; padding: 10px 12px; text-align: center; }
            h3 { font-size: 15px; line-height: 1.2; }
            .hero { display: grid; gap: 12px; margin-bottom: 20px; }
            .meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 20px; }
            .meta div, .panel { border: 1px solid rgba(174,84,49,.35); border-radius: 0; padding: 12px 14px; background: #fff; }
            .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 20px; }
            .stats div { border: 1px solid rgba(174,84,49,.35); border-radius: 0; padding: 12px 14px; }
            .stats strong { display: block; font-size: 14px; margin-top: 4px; }
            table { border-collapse: collapse; width: 100%; margin-bottom: 20px; }
            th, td { border: 1px solid rgba(174,84,49,.35); padding: 8px 10px; text-align: left; vertical-align: top; font-size: 12px; }
            th { background: #AE5431; color: #fff; }
            .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-bottom: 20px; }
            .muted { color: #6b7280; font-size: 13px; }
            .chips { display: flex; flex-wrap: wrap; gap: 8px; }
            .chip { display: inline-flex; border: 1px solid #e5e7eb; border-radius: 999px; padding: 5px 9px; font-size: 11px; background: #fafafa; }
            .section { margin-bottom: 20px; }
          </style>
        </head>
        <body>
          <div class="page">
          <div class="hero">
            <div class="muted">Generated ${escapeHtml(generatedAt)}</div>
            <h1>Influencer report</h1>
            <p class="muted">${escapeHtml(influencer.name || 'Unnamed influencer')} ${influencer.handle ? `• ${escapeHtml(influencer.handle)}` : ''}</p>
          </div>

          <div class="meta">
            <div><strong>Profile</strong><br />${escapeHtml([influencer.email, influencer.phone].filter(Boolean).join(' • ') || 'No contact info')}</div>
            <div><strong>Status</strong><br />${escapeHtml(Number(influencer.active ?? 1) === 1 ? 'Active' : 'Inactive')}</div>
            <div><strong>Commission per Order</strong><br />${escapeHtml(money(influencer.commissionPerOrderPaise || 0))}</div>
            <div><strong>Coupons</strong><br />${escapeHtml(String(couponRows.length))}</div>
          </div>

          <div class="stats">
            <div><span>Confirmed Orders</span><strong>${escapeHtml(String(summary.totalOrdersReferred ?? influencer.totalOrders ?? 0))}${Number(summary.codPendingOrders || 0) > 0 ? ` (${Number(summary.confirmedPaidOrders ?? 0)} Paid, ${Number(summary.codPendingOrders || 0)} COD Pending)` : ''}</strong></div>
            <div><span>Revenue</span><strong>${escapeHtml(money(summary.totalSalesGenerated ?? influencer.revenue ?? 0))}</strong></div>
            <div><span>Commission Earned</span><strong>${escapeHtml(money(summary.totalCommissionEarned ?? commission.totalEarned ?? influencer.commission ?? 0))}</strong></div>
            <div><span>Commission Paid</span><strong>${escapeHtml(money(summary.commissionPaid ?? commission.totalPaid ?? influencer.paidCommission ?? 0))}</strong></div>
            <div><span>Commission Pending</span><strong>${escapeHtml(money(summary.commissionPending ?? commission.pending ?? Math.max(0, Number(summary.totalCommissionEarned ?? commission.totalEarned ?? influencer.commission ?? 0) - Number(summary.commissionPaid ?? commission.totalPaid ?? influencer.paidCommission ?? 0))))}</strong></div>
          </div>

          <div class="grid-2">
            <section class="panel">
              <h2>Coupon Performance</h2>
              <div class="chips">
                ${couponRows.length ? couponRows.map((coupon) => `<span class="chip">${escapeHtml(coupon.code || '')}${coupon.usageCount != null ? ` · ${formatCount(coupon.usageCount)} uses` : ''}</span>`).join('') : '<span class="muted">No coupon history yet.</span>'}
              </div>
            </section>
            <section class="panel">
              <h2>Notifications</h2>
              <div class="chips">
                ${notificationRows.length ? notificationRows.slice(0, 6).map((note) => `<span class="chip">${escapeHtml(note.title || 'Update')}</span>`).join('') : '<span class="muted">No recent activity.</span>'}
              </div>
            </section>
          </div>

          <section class="section">
            <h2>Monthly Trend</h2>
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Orders</th>
                  <th>Sales</th>
                  <th>Commission</th>
                </tr>
              </thead>
              <tbody>
                ${trendRows.length ? trendRows.map((row) => `
                  <tr>
                    <td>${escapeHtml(row.label || reportMonthLabel(row.month))}</td>
                    <td>${formatCount(row.orders)}</td>
                    <td>${escapeHtml(money(row.sales || row.revenue || 0))}</td>
                    <td>${escapeHtml(money(row.commission || 0))}</td>
                  </tr>
                `).join('') : '<tr><td colspan="4">No monthly activity yet.</td></tr>'}
              </tbody>
            </table>
          </section>

          <section class="section">
            <h2>Top Products</h2>
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Qty</th>
                  <th>Revenue</th>
                </tr>
              </thead>
              <tbody>
                ${productRows.length ? productRows.map((row) => `
                  <tr>
                    <td>${escapeHtml(row.name || '')}</td>
                    <td>${formatCount(row.quantity)}</td>
                    <td>${escapeHtml(money(row.revenue || 0))}</td>
                  </tr>
                `).join('') : '<tr><td colspan="3">No product breakdown yet.</td></tr>'}
              </tbody>
            </table>
          </section>

          <section class="section">
            <h2>Recent Orders</h2>
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Coupon</th>
                  <th>Status</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                ${orderRows.length ? orderRows.map((row) => `
                  <tr>
                    <td>${escapeHtml(row.orderNumber || row.id || '')}</td>
                    <td>${escapeHtml(dateLabel(row.orderDate || row.createdAt || ''))}</td>
                    <td>${escapeHtml(row.customerName || '-')}</td>
                    <td>${escapeHtml(row.couponUsed || '-')}</td>
                    <td>${escapeHtml(formatInfluencerPaymentStatus(row))}</td>
                    <td>${escapeHtml(money(row.orderAmount || 0))}</td>
                  </tr>
                `).join('') : '<tr><td colspan="6">No order history yet.</td></tr>'}
              </tbody>
            </table>
          </section>

          <section class="section">
            <h2>Commission History</h2>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Reference</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                ${commissionRows.length ? commissionRows.map((row) => `
                  <tr>
                    <td>${escapeHtml(dateLabel(row.paymentDate || ''))}</td>
                    <td>${escapeHtml(money(row.amount || 0))}</td>
                    <td>${escapeHtml(row.status || '')}</td>
                    <td>${escapeHtml(row.referenceNumber || '-')}</td>
                    <td>${escapeHtml(row.note || '-')}</td>
                  </tr>
                `).join('') : '<tr><td colspan="5">No commission payments recorded yet.</td></tr>'}
              </tbody>
            </table>
          </section>
          </div>
          </div>
        </body>
      </html>
    `;
  }

  function downloadMerchReportFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);
  }

  function normalizeInfluencerReportPeriod(periodOrMonth = '') {
    if (periodOrMonth && typeof periodOrMonth === 'object') {
      return {
        month: String(periodOrMonth.month || '').trim(),
        startDate: String(periodOrMonth.startDate || '').trim(),
        endDate: String(periodOrMonth.endDate || '').trim(),
      };
    }
    return {
      month: String(periodOrMonth || '').trim(),
      startDate: '',
      endDate: '',
    };
  }

  function getActiveInfluencerReportPeriod(targetEl = null) {
    const startAttr = String(targetEl?.dataset?.startDate ?? '').trim();
    const endAttr = String(targetEl?.dataset?.endDate ?? '').trim();
    if (targetEl && ('startDate' in (targetEl.dataset || {}) || 'endDate' in (targetEl.dataset || {}))) {
      return { month: '', startDate: startAttr, endDate: endAttr };
    }
    if (state.view === 'reports') {
      return {
        month: '',
        startDate: String(state.reportFrom || '').trim(),
        endDate: String(state.reportTo || '').trim(),
      };
    }
    return { month: '', startDate: '', endDate: '' };
  }

  function buildInfluencerReportPeriodParams(periodOrMonth = '') {
    const period = normalizeInfluencerReportPeriod(periodOrMonth);
    const params = new URLSearchParams();
    if (period.month) params.set('month', period.month);
    if (period.startDate) params.set('startDate', period.startDate);
    if (period.endDate) params.set('endDate', period.endDate);
    return { period, params };
  }

  async function fetchInfluencerReport(influencerId, periodOrMonth = '') {
    const { params } = buildInfluencerReportPeriodParams(periodOrMonth);
    const qs = params.toString();
    return apiRequest(`/api/merch/admin/influencers/${encodeURIComponent(influencerId)}/report${qs ? `?${qs}` : ''}`);
  }

  function buildInfluencerReportFilename(influencer, extension = 'pdf') {
    const slug = slugify(influencer?.name || influencer?.handle || `influencer-${influencer?.id || 'report'}`) || `influencer-${influencer?.id || 'report'}`;
    return `merch-influencer-report-${slug}.${extension}`;
  }

  async function downloadInfluencerReport(influencer, periodOrMonth = '', format = 'pdf') {
    const normalized = String(format || 'pdf').toLowerCase() === 'csv' ? 'csv' : 'pdf';
    return await downloadInfluencerReportByFormat(influencer, periodOrMonth, normalized);
  }

  async function downloadInfluencerReportByFormat(influencer, periodOrMonth = '', format = 'pdf') {
    if (!influencer) return;
    const normalized = String(format || 'pdf').toLowerCase() === 'csv' ? 'csv' : 'pdf';
    try {
      const { params } = buildInfluencerReportPeriodParams(periodOrMonth);
      params.set('format', normalized);
      let token = '';
      try {
        token = localStorage.getItem('booking_portal_auth_token') || '';
      } catch {}
      const response = await fetch(`/api/merch/admin/influencers/${encodeURIComponent(influencer.id)}/report/download?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      if (!response.ok) {
        let message = `Failed to download ${normalized.toUpperCase()} report (${response.status})`;
        try {
          const errJson = await response.json();
          if (errJson?.message) message = errJson.message;
        } catch {}
        throw new Error(message);
      }
      if (normalized === 'pdf') {
        const pdfBlob = await response.blob();
        downloadMerchReportFile(
          buildInfluencerReportFilename(influencer, 'pdf'),
          pdfBlob,
          'application/pdf'
        );
      } else {
        const csvText = await response.text();
        downloadMerchReportFile(
          buildInfluencerReportFilename(influencer, 'csv'),
          csvText,
          'text/csv;charset=utf-8'
        );
      }
      toast('Download ready', `${influencer.name}'s ${normalized.toUpperCase()} report has been downloaded.`, 'success');
    } catch (error) {
      toast('Download failed', error.message || `Unable to download the influencer ${normalized.toUpperCase()} report.`, 'warning');
    }
  }

  async function downloadInfluencerReportPdf(influencer, periodOrMonth = '') {
    return await downloadInfluencerReportByFormat(influencer, periodOrMonth, 'pdf');
  }

  async function emailInfluencerReport(influencer, periodOrMonth = '', targetBtn = null) {
    if (!influencer) return;
    const resolvedPeriod = (periodOrMonth && typeof periodOrMonth === 'object')
      ? normalizeInfluencerReportPeriod(periodOrMonth)
      : {
          ...getActiveInfluencerReportPeriod(targetBtn),
          ...(typeof periodOrMonth === 'string' && periodOrMonth ? { month: periodOrMonth } : {}),
        };
    let email = String(influencer.email || '').trim();
    if (!email) {
      email = window.prompt(`Enter recipient email address for ${influencer.name || 'influencer'}:`, '');
      if (!email || !email.trim()) {
        toast('Email required', 'Please enter a valid email address to send the report.', 'warning');
        return;
      }
      email = email.trim();
    }

    const origText = targetBtn ? targetBtn.textContent : '';
    if (targetBtn) {
      targetBtn.disabled = true;
      targetBtn.textContent = 'Sending...';
    }

    try {
      const res = await apiRequest(`/api/merch/admin/influencers/${encodeURIComponent(influencer.id)}/report/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          month: resolvedPeriod.month || null,
          startDate: resolvedPeriod.startDate || null,
          endDate: resolvedPeriod.endDate || null,
        }),
      });
      toast('Report emailed', res?.message || `A detailed report was sent to ${email}.`, 'success');
    } catch (error) {
      toast('Email failed', error.message || 'Unable to send the influencer report email.', 'danger');
    } finally {
      if (targetBtn) {
        targetBtn.disabled = false;
        targetBtn.textContent = origText;
      }
    }
  }

  async function whatsappInfluencerReport(influencer, periodOrMonth = '') {
    if (!influencer) return;
    const resolvedPeriod = (periodOrMonth && typeof periodOrMonth === 'object')
      ? normalizeInfluencerReportPeriod(periodOrMonth)
      : {
          ...getActiveInfluencerReportPeriod(),
          ...(typeof periodOrMonth === 'string' && periodOrMonth ? { month: periodOrMonth } : {}),
        };
    let phone = String(influencer.phone || '').trim();
    if (!phone) {
      phone = window.prompt(`Enter WhatsApp mobile number for ${influencer.name || 'influencer'} (e.g. 9876543210):`, '');
      if (!phone || !phone.trim()) {
        toast('Phone required', 'Please enter a valid phone number to share via WhatsApp.', 'warning');
        return;
      }
      phone = phone.trim();
    }

    // Pre-open a blank tab in the synchronous click context to defeat browser popup blockers
    const popup = window.open('about:blank', '_blank');

    try {
      const result = await apiRequest(`/api/merch/admin/influencers/${encodeURIComponent(influencer.id)}/report/whatsapp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone,
          month: resolvedPeriod.month || null,
          startDate: resolvedPeriod.startDate || null,
          endDate: resolvedPeriod.endDate || null,
        }),
      });

      if (result?.shareUrl) {
        if (popup && !popup.closed) {
          popup.location.href = result.shareUrl;
        } else {
          window.location.href = result.shareUrl;
        }
        toast(
          'WhatsApp Opened',
          `Report summary prepared for ${influencer.name} (${result.recipientPhone || phone}). Opening WhatsApp chat...`,
          'success'
        );
      } else {
        if (popup && !popup.closed) popup.close();
        toast('WhatsApp ready', result.message || 'WhatsApp message generated.', 'success');
      }
    } catch (error) {
      if (popup && !popup.closed) popup.close();
      toast('WhatsApp failed', error.message || 'Unable to prepare WhatsApp message.', 'danger');
    }
  }

  function uniqueId(prefix) {
    return `${prefix}-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;
  }

  async function fetchGeneratedCouponCode(prefixValue = 'H2') {
    const params = new URLSearchParams({
      prefix: String(prefixValue || 'H2'),
      _ts: String(Date.now()),
    });
    const result = await apiRequest(`/api/admin/coupons/generate-code?${params.toString()}`, {
      cache: 'no-store',
    });
    const code = String(result?.code || '').trim().toUpperCase();
    if (!code) {
      throw new Error('The coupon generator did not return a code.');
    }
    return code;
  }

  async function copyTextToClipboard(text) {
    const value = String(text || '');
    if (!value) {
      toast('Copy failed', 'No coupon code available to copy.', 'warning');
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const input = document.createElement('textarea');
        input.value = value;
        input.setAttribute('readonly', 'true');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      toast('Copied', 'Coupon code copied to clipboard.', 'success');
    } catch (error) {
      toast('Copy failed', 'Unable to copy the coupon code.', 'warning');
    }
  }

  function buildApiUrl(path) {
    const configuredWindowValue = String(window.__API_URL__ || '').trim();
    const configuredMetaValue = String(document.querySelector('meta[name="api-base-url"]')?.content || '').trim();
    const hostname = String(window.location.hostname || '').trim().toLowerCase();
    const isLocalHost = ['localhost', '127.0.0.1', '::1'].includes(hostname);
    const configuredBase = (configuredWindowValue || (isLocalHost ? '' : configuredMetaValue)).replace(/\/$/, '');
    if (!configuredBase) return path;
    return `${configuredBase}${String(path || '').startsWith('/') ? path : `/${path}`}`;
  }

  function exportCouponsCsv() {
    const rows = (state.coupons || []).filter((coupon) => {
      const statusMatch = state.couponsStatus === 'all'
        || (state.couponsStatus === 'active' ? Number(coupon.active ?? coupon.isActive ?? 0) === 1 : Number(coupon.active ?? coupon.isActive ?? 0) !== 1);
      const typeMatch = state.couponsType === 'all' || getCouponTypeValue(coupon) === state.couponsType;
      const query = state.couponsSearch.trim().toLowerCase();
      const searchMatch = !query || [coupon.code, coupon.description, coupon.festivalName, coupon.owner, coupon.influencerName, coupon.recipientEmail]
        .filter(Boolean).some((value) => String(value).toLowerCase().includes(query));
      const dateMatch = matchesDateFilter(coupon.createdAt, state.couponsDatePeriod, state.couponsDateFrom, state.couponsDateTo);
      return statusMatch && typeMatch && searchMatch && dateMatch;
    });
    const csvValue = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const header = ['Code', 'Type', 'Discount', 'Usage', 'Expiry', 'Status', 'Owner'];
    const lines = [header, ...rows.map((coupon) => [
      coupon.code, getCouponTypeLabel(coupon), coupon.discount || coupon.discountValue || '',
      getCouponRedemptionCount(coupon), coupon.validTill || coupon.expiresAt || coupon.expiry || 'No expiry',
      Number(coupon.active ?? coupon.isActive ?? 0) === 1 ? 'Active' : 'Inactive', coupon.owner || coupon.influencerName || coupon.recipientEmail || 'General',
    ])].map((row) => row.map(csvValue).join(','));
    downloadMerchReportFile(`merch-coupons-${toISODate(today)}.csv`, lines.join('\n'), 'text/csv;charset=utf-8');
    toast('Export ready', `${rows.length} coupon${rows.length === 1 ? '' : 's'} downloaded.`, 'success');
  }

  let authRefreshPromise = null;

  async function apiRequest(path, options = {}) {
    const makeRequest = (overrideToken = null) => {
      let token = overrideToken;
      if (!token) {
        try {
          token = localStorage.getItem('booking_portal_auth_token') || '';
        } catch {}
      }
      const headers = { ...(options.headers || {}) };
      if (token && !headers.Authorization && !headers.authorization) {
        headers.Authorization = `Bearer ${token}`;
      }
      return fetch(buildApiUrl(path), {
        credentials: 'include',
        ...options,
        headers,
      });
    };

    let response = await makeRequest();

    // Auto-refresh expired admin session if 401 is received (20-min JWT expiry)
    if (response.status === 401 && !String(path).startsWith('/api/auth/')) {
      if (!authRefreshPromise) {
        authRefreshPromise = fetch(buildApiUrl('/api/auth/refresh'), {
          method: 'POST',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        }).then(async (refreshResponse) => {
          if (!refreshResponse.ok) throw new Error('Authentication refresh failed');
          const refreshData = await refreshResponse.json();
          if (refreshData?.token) {
            try {
              localStorage.setItem('booking_portal_auth_token', refreshData.token);
            } catch {}
          }
          return refreshData;
        }).finally(() => {
          authRefreshPromise = null;
        });
      }

      try {
        const refreshData = await authRefreshPromise;
        response = await makeRequest(refreshData?.token);
      } catch (refreshErr) {
        // Refresh failed (user truly logged out / refresh session expired)
      }
    }

    let data = null;
    let rawResponse = '';
    try {
      rawResponse = await response.text();
      data = rawResponse ? JSON.parse(rawResponse) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      const fallbackMessage = response.status === 404
        ? `API endpoint not found (${response.status}): ${path}`
        : `Request failed (${response.status})`;
      const error = new Error(String(data?.message || data?.error || fallbackMessage));
      error.status = response.status;
      error.data = data || {};
      error.responseText = rawResponse;
      throw error;
    }

    return data || {};
  }

  async function ensureAdminSession() {
    try {
      const result = await apiRequest('/api/auth/me');
      if (String(result?.user?.role || '').toLowerCase() !== 'admin') {
        throw new Error('Admin access is required.');
      }
      state.currentUser = result.user || {};
      const profileEmail = result.user?.email || 'h2houseofhealth@gmail.com';
      const adminName = result.user?.name || 'H2';
      const metaEl = document.querySelector('.admin-profile__meta small');
      if (metaEl) metaEl.textContent = profileEmail;
      const metaName = document.querySelector('.admin-profile__meta strong');
      if (metaName) metaName.textContent = adminName;
      const dropEmailEl = document.getElementById('adminDropdownEmail') || document.querySelector('.admin-profile-dropdown__email');
      if (dropEmailEl) dropEmailEl.textContent = profileEmail;
      const dropNameEl = document.querySelector('.admin-profile-dropdown__name');
      if (dropNameEl) dropNameEl.textContent = adminName;
      const avatarText = initials(adminName);
      const avatar1 = document.getElementById('profileAvatar');
      if (avatar1) avatar1.textContent = avatarText;
      const avatar2 = document.getElementById('adminDropdownAvatar');
      if (avatar2) avatar2.textContent = avatarText;
      return true;
    } catch (error) {
      console.error('[Merch Admin Auth Error]', error);
      const isAuthFailure = error?.status === 401 || error?.status === 403 || error?.message === 'Admin access is required.';
      if (isAuthFailure) {
        toast('Admin sign-in required', error.message || 'Please sign in with the admin account.', 'warning');
        window.setTimeout(() => {
          const returnUrl = window.location.pathname + window.location.search + window.location.hash;
          window.location.replace(`/merch/auth.html?returnTo=${encodeURIComponent(returnUrl)}`);
        }, 250);
        return false;
      }
      if (els.dashboardView) {
        els.dashboardView.innerHTML = `
          <div class="admin-view-error">
            <div class="admin-view-error__icon" aria-hidden="true">&#9888;&#65039;</div>
            <h3>Unable to reach server</h3>
            <p>${escapeHtml(error?.message || 'A network or server error occurred while verifying your admin session.')}</p>
            <div class="admin-view-error__actions">
              <button type="button" class="admin-btn admin-btn--primary" data-action="retry-auth">Retry Connection</button>
              <a class="admin-btn admin-btn--ghost" href="/merch/auth.html">Sign In</a>
            </div>
          </div>
        `;
      }
      toast('Connection error', error?.message || 'Unable to verify admin session.', 'danger');
      return false;
    }
  }

  const categoryList = [
    { id: 1, name: 'Hoodies', slug: 'hoodies', active: true, productCount: 2, description: 'Heavyweight organic cotton blend hoodies.' },
    { id: 2, name: 'Hydrogen Water Bottles', slug: 'bottles', active: true, productCount: 1, description: 'Portable molecular hydrogen bottle collection.' },
    { id: 3, name: 'Hydrogen Mists / Sprays', slug: 'sprays', active: true, productCount: 1, description: 'Hydrogen mist products for daily refresh.' },
    { id: 4, name: 'Combos & Bundles', slug: 'combos', active: true, productCount: 1, description: 'Curated H2 combo bundles and packages.' },
  ];

  // The merch API is the single source of truth for products and variants.
  // Keep the initial state empty so Offers never renders stale fallback catalog data.
  function getVariantSpecificImage(variant, product = null) {
    const rawImage = String(variant?.imageUrl || variant?.image || product?.imageUrl || product?.image || '').trim();
    const sku = String(variant?.sku || product?.sku || '').toUpperCase();
    const color = String(variant?.color || product?.color || '').toLowerCase();
    const name = String(variant?.name || variant?.productName || product?.name || product?.productName || '').toLowerCase();
    const category = String(variant?.category || product?.category || '').toLowerCase();

    // Combos should use their own configured combo image
    if (variant?.isCombo || product?.isCombo || sku.startsWith('COMBO-') || category === 'combos' || name.includes('combo')) {
      return rawImage || '/cdn/shop/files/hero/h2-bottle-mist-combo-transparent.png';
    }

    // Color-specific variant mappings have highest authority so each color variant renders its actual photo
    if (sku.endsWith('-GLD') || color === 'gold') return '/cdn/shop/files/products/bottle-gold.png';
    if (sku.endsWith('-BLU') || color === 'blue') return '/cdn/shop/files/products/bottle-blue.png';
    if (sku.endsWith('-BLK') || color === 'black') {
      if (sku.startsWith('HM-SPR-') || sku.includes('SPR') || category.includes('spray') || name.includes('mist')) {
        return '/cdn/shop/files/products/mist-black.png';
      }
      return '/cdn/shop/files/products/bottle-black.png';
    }
    if (sku.endsWith('-SLV') || color === 'silver') return '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg';
    if (sku.endsWith('-WHT') || color === 'white') return '/cdn/shop/files/hero/h2-mist-transparent-source.png';
    if (sku.startsWith('HM-HOD-') || color === 'sand') return '/cdn/shop/files/hero/h2-hoodie-transparent-source.png';

    if (rawImage && !rawImage.includes('WhatsApp_Image_2026-02-06_at_16.09.32_27f7d.jpg') && !rawImage.includes('service-hydrogen-session')) {
      return rawImage;
    }

    return getProductFallbackImage(variant || product);
  }

  function expandProductVariants(products) {
    return products.flatMap((product) => {
      const variants = Array.isArray(product.variants) && product.variants.length
        ? product.variants
        : [{ id: product.id, size: '', color: '', price: product.price, stock: product.stock, sku: product.primarySku || product.sku }];
      return variants.map((variant) => {
        const variantImage = getVariantSpecificImage(variant, product);
        return {
          ...product,
          ...variant,
          image: variantImage,
          imageUrl: variantImage,
          variantCount: variants.length,
          hasMultipleVariants: variants.length > 1,
          id: variant.id,
          productId: product.id,
          parentProductId: product.id,
          variantId: variant.id,
          sku: variant.sku || product.primarySku || product.sku,
          price: Number(variant.price || product.price || 0),
          priceLabel: catalogPrice(Number(variant.price || product.price || 0)),
          stock: Number(variant.stock || 0),
          variantLabel: [variant.size, variant.color].filter(Boolean).join(' / '),
        };
      });
    });
  }

  const ordersList = [];
  const customersList = [];
  const couponsList = [];
  const influencersList = [];
  const NOTIFICATION_META = {
    'New Order': { label: 'NEW ORDER', dotClass: 'admin-activity__dot--order', icon: '&#128994;', className: 'admin-notification__icon--success' },
    'Low Stock': { label: 'LOW STOCK', dotClass: 'admin-activity__dot--warning', icon: '&#128992;', className: 'admin-notification__icon--warning' },
    'Out of Stock': { label: 'SOLD OUT', dotClass: 'admin-activity__dot--danger', icon: '&#128308;', className: 'admin-notification__icon--danger' },
    'Sold Out': { label: 'SOLD OUT', dotClass: 'admin-activity__dot--danger', icon: '&#128308;', className: 'admin-notification__icon--danger' },
    'Payment Failed': { label: 'PAYMENT FAILED', dotClass: 'admin-activity__dot--danger', icon: '&#128308;', className: 'admin-notification__icon--danger' },
    'Payment Received': { label: 'PAYMENT RECEIVED', dotClass: 'admin-activity__dot--payment', icon: '&#128994;', className: 'admin-notification__icon--success' },
    'New Customer': { label: 'NEW CUSTOMER', dotClass: 'admin-activity__dot--customer', icon: '&#128994;', className: 'admin-notification__icon--info' },
    'Coupon Expiring': { label: 'COUPON EXPIRING', dotClass: 'admin-activity__dot--warning', icon: '&#128992;', className: 'admin-notification__icon--warning' },
    'Coupon Created': { label: 'COUPON CREATED', dotClass: 'admin-activity__dot--info', icon: '&#128994;', className: 'admin-notification__icon--info' },
    'Coupon Disabled': { label: 'COUPON DISABLED', dotClass: 'admin-activity__dot--danger', icon: '&#128308;', className: 'admin-notification__icon--danger' },
    'Influencer Referral': { label: 'INFLUENCER REFERRAL', dotClass: 'admin-activity__dot--info', icon: '&#128994;', className: 'admin-notification__icon--info' },
    'Order Cancelled': { label: 'ORDER CANCELLED', dotClass: 'admin-activity__dot--danger', icon: '&#128308;', className: 'admin-notification__icon--danger' },
    'Order Refunded': { label: 'ORDER REFUNDED', dotClass: 'admin-activity__dot--warning', icon: '&#128992;', className: 'admin-notification__icon--warning' },
    'Stock Shortage': { label: 'STOCK SHORTAGE', dotClass: 'admin-activity__dot--danger', icon: '&#128308;', className: 'admin-notification__icon--danger' },
  };

  // Notifications are supplied by the merch API from current orders, customers, payments, and inventory.
  const notificationsList = [];

  const initialState = {
    view: getViewFromLocation(),
    sidebarOpen: false,
    notificationsExpanded: false,
    activityFilter: 'all',
    revenuePeriod: 'year',
    revenueChartMode: 'bar',
    revenueFrom: daysAgo(29),
    revenueTo: toISODate(today),
    revenueAppliedFrom: '',
    revenueAppliedTo: '',
    orderStatusPeriod: 'today',
    orderStatusFrom: toISODate(today),
    orderStatusTo: toISODate(today),
    orderStatusAppliedFrom: toISODate(today),
    orderStatusAppliedTo: toISODate(today),
    selectedProductIds: [],
    selectedProductId: 101,
    selectedOrderId: null,
    selectedOrderIds: [],
    orderDetailsClosed: false,
    selectedCustomerId: null,
    selectedCouponId: null,
    selectedInfluencerId: null,
    selectedInfluencerIds: [],
    productsSearch: '',
    productsCategory: 'all',
    productsSort: 'newest',
    productsStatus: 'all',
    productsPage: 1,
    trashProductsPage: 1,
    selectedTrashProductIds: [],
    selectedTrashVariantIds: [],
    ordersLoading: false,
    ordersSearch: '',
    ordersStatus: 'all',
    ordersTodayOnly: false,
    ordersDateFrom: '',
    ordersDateTo: '',
    ordersAppliedDateFrom: '',
    ordersAppliedDateTo: '',
    ordersPage: 1,
    customersSearch: '',
    customersTodayOnly: false,
    customersDateFrom: '',
    customersDateTo: '',
    customersAppliedDateFrom: '',
    customersAppliedDateTo: '',
    customersDateValidation: '',
    couponsSearch: '',
    couponsStatus: 'all',
    couponsType: 'all',
    couponsDatePeriod: 'all',
    couponsDateFrom: '',
    couponsDateTo: '',
    couponsLoading: false,
    productsLoading: true,
    productsLoaded: false,
    influencersLoading: false,
    reportsLoading: false,
    influencersSearch: '',
    influencerDetailsFilter: 'all',
    influencersDatePeriod: 'all',
    influencersDateFrom: '',
    influencersDateTo: '',
    reportFrom: daysAgo(29),
    reportTo: toISODate(today),
    reportFormat: 'csv',
    reportInfluencerId: '',
    selectedInfluencerReport: null,
    selectedInfluencerReportId: 0,
    selectedInfluencerReportLoading: false,
    settings: {
      storeName: 'House Merch',
      supportEmail: 'support@h2health.in',
      supportPhone: '+91 90000 00000',
      shippingCharges: '149',
      returnPolicy: '30-day returns for unused items in original packaging.',
      taxSettings: 'GST calculated at checkout based on shipping state.',
      paymentGateway: 'Razorpay',
      emailTemplates: 'Order confirmations, shipping updates, coupon reminders.',
      adminUsers: 'admin@h2health.local, ops@h2health.local',
      permissions: 'Products, Orders, Customers, Reports, Settings',
      notifications: 'Enabled for stock alerts, failed payments, returns, and new orders.',
    },
  };

  const state = {
    ...initialState,
    products: [],
    trashProducts: [],
    categories: categoryList,
    orders: ordersList,
    customers: customersList,
    coupons: couponsList,
    influencers: influencersList,
    notifications: notificationsList,
    modalOpen: false,
    modalType: '',
    modalEntityId: null,
    customersLoading: false,
    ordersAuditMode: false,
    dashboardStatsLoading: true,
    dashboardStats: null,
    hypes: [],
    hypesLoading: false,
    reports: null,
    trashLoading: false,
    offers: [],
    offersLoading: false,
    offerDraft: null,
    offerError: '',
    securityQuestion: null,
    campaigns: [],
    campaignsLoading: false,
    latestCreatedCampaign: null,
    editingCampaignId: null,
    loadErrors: {},
  };

  const els = {
    sidebar: document.getElementById('adminSidebar'),
    sidebarOverlay: document.getElementById('sidebarOverlay'),
    sidebarOpenBtn: document.getElementById('sidebarOpenBtn'),
    sidebarCloseBtn: document.getElementById('sidebarCloseBtn'),
    pageTitle: document.getElementById('pageTitle'),
    dashboardView: document.getElementById('dashboardView'),
    productsView: document.getElementById('productsView'),
    trashView: document.getElementById('trashView'),
    categoriesView: document.getElementById('categoriesView'),
    ordersView: document.getElementById('ordersView'),
    customersView: document.getElementById('customersView'),
    couponsView: document.getElementById('couponsView'),
    influencersView: document.getElementById('influencersView'),
    reportsView: document.getElementById('reportsView'),
    settingsView: document.getElementById('settingsView'),
    offersView: document.getElementById('offersView'),
    notificationBadgeCount: document.getElementById('notificationBadgeCount'),
    notificationBellBtn: document.getElementById('notificationBellBtn'),
    adminModal: document.getElementById('adminModal'),
    adminModalDialog: document.getElementById('adminModalDialog'),
    toastRegion: document.getElementById('toastRegion'),
    profileAvatar: document.getElementById('profileAvatar'),
    profileTrigger: document.querySelector('[data-action="open-profile"]'),
    profileDropdown: document.getElementById('adminProfileDropdown'),
    adminContent: document.getElementById('adminContent'),
    adminMain: document.querySelector('.admin-main'),
  };

  function getCategoryName(categoryId) {
    return state.categories.find((item) => Number(item.id) === Number(categoryId))?.name || 'Uncategorized';
  }

  function getProductFallbackImage(product) {
    const category = String(product?.category || '').toLowerCase();
    const name = String(product?.name || '').toLowerCase();
    const color = String(product?.color || '').toLowerCase();
    const sku = String(product?.sku || '').toUpperCase();
    if (sku.endsWith('-GLD') || color === 'gold') return '/cdn/shop/files/products/bottle-gold.png';
    if (sku.endsWith('-BLU') || color === 'blue') return '/cdn/shop/files/products/bottle-blue.png';
    if (sku.endsWith('-BLK') || color === 'black') {
      if (sku.includes('SPR') || category.includes('spray') || name.includes('mist')) return '/cdn/shop/files/products/mist-black.png';
      return '/cdn/shop/files/products/bottle-black.png';
    }
    if (category.includes('spray') || category === 'sprays' || name.includes('mist') || name.includes('spray') || sku.includes('SPR')) return '/cdn/shop/files/hero/h2-mist-transparent-source.png';
    if (category.includes('bottle') || category === 'bottles' || name.includes('bottle') || sku.includes('BTL')) return '/cdn/shop/files/products/h2-hydrogen-water-bottle-silver.jpg';
    if (category.includes('hoodie') || name.includes('hoodie') || sku.includes('HOD')) return '/cdn/shop/files/hero/h2-hoodie-transparent-source.png';
    if (category.includes('combo') || name.includes('combo')) return '/cdn/shop/files/hero/h2-bottle-mist-combo-transparent.png';
    return '/cdn/shop/files/H2_Logo9664.png?v=1767874858&width=120';
  }

  function normalizeAdminImageUrl(value, fallback = '') {
    const raw = String(value || '').trim();
    if (!raw) return fallback;
    if (/^(https?:|data:|blob:)/i.test(raw) || raw.startsWith('/')) return raw;
    if (raw.startsWith('cdn/') || raw.startsWith('booking/') || raw.startsWith('uploads/')) return `/${raw}`;
    return `/cdn/shop/files/${raw}`;
  }

  function getStatusLabel(status) {
    const map = {
      pending: 'Pending',
      processing: 'Processing',
      shipped: 'Shipped',
      delivered: 'Delivered',
      cancelled: 'Cancelled',
      returned: 'Returned',
      published: 'Published',
      draft: 'Draft',
      archived: 'Archived',
      active: 'Active',
      inactive: 'Inactive',
      paid: 'Paid',
      failed: 'Failed',
      refunded: 'Refunded',
      stock_shortage: 'STOCK SHORTAGE — FULFILMENT PENDING',
    };
    return map[String(status || '').toLowerCase()] || String(status || 'Unknown');
  }

  function getShortageReviewStatusLabel(status) {
    const map = {
      awaiting_review: 'Awaiting Review',
      reviewed: 'Reviewed',
      ready_for_communication: 'Ready for Customer Communication',
    };
    return map[String(status || '').toLowerCase()] || 'Awaiting Review';
  }

  function shortageReviewBadgeClass(status) {
    const s = String(status || '').toLowerCase();
    if (s === 'ready_for_communication') return 'admin-badge--ready-comm';
    if (s === 'reviewed') return 'admin-badge--reviewed';
    return 'admin-badge--awaiting-review';
  }

  function isOrderStockShortageActionRequired(order) {
    if (!order) return false;
    const norm = String(order.status || '').toLowerCase();
    if (['cancelled', 'delivered', 'returned'].includes(norm)) return false;

    // Check if order has an active shortage deficit
    const hasShortage = Boolean(
      order.hasStockShortage ||
      norm === 'stock_shortage' ||
      order.fulfillmentStatus === 'stock_shortage' ||
      order.fulfillmentStatus === 'partially_available' ||
      order.fulfillmentStatus === 'awaiting_restock' ||
      (Array.isArray(order.stockShortages) && order.stockShortages.some((s) => !s.isResolved))
    );
    if (!hasShortage) return false;

    // If customer was already successfully notified, delay communication has been completed
    const commStatus = String(order.stockShortageCommunicationStatus || '').toLowerCase();
    if (commStatus === 'sent') return false;

    if (Array.isArray(order.stockShortages) && order.stockShortages.length > 0) {
      const allSent = order.stockShortages.every((s) => String(s.customerCommunicationStatus || '').toLowerCase() === 'sent');
      if (allSent) return false;
    }

    return true;
  }

  function isOrderAwaitingRestock(order) {
    if (!order) return false;
    const norm = String(order.status || '').toLowerCase();
    if (['cancelled', 'delivered', 'returned'].includes(norm)) return false;
    if (isOrderStockShortageActionRequired(order)) return false;

    const hasShortage = Boolean(
      order.hasStockShortage ||
      norm === 'stock_shortage' ||
      order.fulfillmentStatus === 'stock_shortage' ||
      order.fulfillmentStatus === 'partially_available' ||
      order.fulfillmentStatus === 'awaiting_restock' ||
      (Array.isArray(order.stockShortages) && order.stockShortages.some((s) => !s.isResolved))
    );
    if (!hasShortage) return false;

    const commStatus = String(order.stockShortageCommunicationStatus || '').toLowerCase();
    const hasSentComm = commStatus === 'sent' || (Array.isArray(order.stockShortages) && order.stockShortages.length > 0 && order.stockShortages.every((s) => String(s.customerCommunicationStatus || '').toLowerCase() === 'sent'));
    if (!hasSentComm) return false;

    const isBlocked = Boolean(order.isFulfillmentBlocked || ['stock_shortage', 'partially_available', 'awaiting_restock'].includes(order.fulfillmentStatus));
    return isBlocked;
  }

  function getFulfillmentStatusLabel(status, order) {
    if (order && isOrderAwaitingRestock(order)) {
      return 'Customer Notified — Awaiting Restock';
    }
    const map = {
      awaiting_restock: 'Customer Notified — Awaiting Restock',
      ready_to_fulfill: 'Ready to Fulfill',
      partially_available: 'Partially Available',
      stock_shortage: 'Stock Shortage',
      needs_review: 'Needs Review',
      pending_payment: 'Pending Payment',
      cancelled: 'Cancelled',
      returned: 'Returned',
      fulfilled: 'Fulfilled',
    };
    return map[String(status || '').toLowerCase()] || String(status || '');
  }

  function getFulfillmentBadgeClass(status, order) {
    if (order && isOrderAwaitingRestock(order)) {
      return 'admin-badge--awaiting-restock';
    }
    const s = String(status || '').toLowerCase();
    if (s === 'awaiting_restock') return 'admin-badge--awaiting-restock';
    if (s === 'ready_to_fulfill' || s === 'fulfilled') return 'admin-badge--ready-to-fulfill';
    if (s === 'partially_available') return 'admin-badge--partially-available';
    if (s === 'stock_shortage') return 'admin-badge--stock-shortage';
    if (s === 'needs_review') return 'admin-badge--needs-review';
    return 'admin-badge--ghost';
  }

  function toast(title, message, tone = 'default') {
    const node = document.createElement('div');
    node.className = `admin-toast${tone ? ` admin-toast--${tone}` : ''}`;
    node.innerHTML = `
      <strong>${escapeHtml(title)}</strong>
      <p>${escapeHtml(message)}</p>
    `;
    els.toastRegion.appendChild(node);
    window.setTimeout(() => {
      node.style.opacity = '0';
      node.style.transform = 'translateY(8px)';
    }, 2800);
    window.setTimeout(() => node.remove(), 3400);
  }

  function readStoredNotificationState() {
    try {
      const raw = localStorage.getItem(NOTIFICATION_STATE_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeStoredNotificationState(entries) {
    try {
      const trimmedEntries = Object.entries(entries || {})
        .sort((left, right) => String(right[1]?.updatedAt || '').localeCompare(String(left[1]?.updatedAt || '')))
        .slice(0, 250);
      localStorage.setItem(NOTIFICATION_STATE_STORAGE_KEY, JSON.stringify(Object.fromEntries(trimmedEntries)));
    } catch {
      // Notification state is a convenience only; ignore private-mode/quota failures.
    }
  }

  function rememberNotificationState(notification) {
    const id = String(notification?.id || '');
    if (!id) return;
    const stored = readStoredNotificationState();
    stored[id] = {
      read: Boolean(notification.read),
      dismissedAt: notification.dismissedAt || null,
      updatedAt: new Date().toISOString(),
    };
    writeStoredNotificationState(stored);
  }

  function mergeNotificationState(notifications) {
    const stored = readStoredNotificationState();
    return (Array.isArray(notifications) ? notifications : []).map((notification) => {
      const id = String(notification?.id || '');
      const saved = id ? stored[id] : null;
      if (!saved) return notification;
      return {
        ...notification,
        read: Boolean(notification.read || saved.read || saved.dismissedAt),
        dismissedAt: saved.dismissedAt || notification.dismissedAt || null,
      };
    });
  }

  function updateNotificationBadge() {
    const unreadNotificationCount = (Array.isArray(state.notifications) ? state.notifications : [])
      .filter((item) => !item.read && !item.dismissedAt).length;
    if (els.notificationBadgeCount) {
      els.notificationBadgeCount.textContent = String(unreadNotificationCount);
    }
  }

  function setSidebarOpen(isOpen) {
    state.sidebarOpen = Boolean(isOpen);
    document.body.classList.toggle('admin-sidebar-open', state.sidebarOpen);
    els.sidebarOverlay.hidden = !state.sidebarOpen;
  }

  function setSidebarCollapsed(isCollapsed) {
    document.body.classList.toggle('admin-sidebar-collapsed', isCollapsed);
    els.sidebarOpenBtn?.setAttribute('aria-label', isCollapsed ? 'Expand navigation' : 'Collapse navigation');
    try {
      localStorage.setItem('adminSidebarCollapsed', isCollapsed ? '1' : '0');
    } catch (_) {}
  }

  function toggleSidebarCollapsed() {
    setSidebarCollapsed(!document.body.classList.contains('admin-sidebar-collapsed'));
  }

  function getActiveNotifications() {
    return (Array.isArray(state.notifications) ? state.notifications : [])
      .filter((item) => !item.dismissedAt)
      .sort((a, b) => {
        const bMs = parseAppTimestamp(b.time).getTime();
        const aMs = parseAppTimestamp(a.time).getTime();
        const bValid = Number.isFinite(bMs);
        const aValid = Number.isFinite(aMs);
        if (bValid && aValid && bMs !== aMs) return bMs - aMs;
        if (bValid !== aValid) return bValid ? 1 : -1;
        return Number(b.orderId || 0) - Number(a.orderId || 0);
      });
  }

  function resolveNotificationItemData(item) {
    let orderId = item.orderId || null;
    let orderNumber = item.orderNumber || null;
    let amount = item.amount != null ? item.amount : null;
    let customerName = item.customerName || null;
    let paymentStatus = item.paymentStatus || null;
    let customerId = item.customerId || null;
    let productId = item.productId || null;
    let productName = item.productName || null;
    let variantLabel = item.variantLabel || null;
    let stock = item.stock != null ? item.stock : null;

    const itemIdStr = String(item.id || '');
    if (!orderId && (itemIdStr.startsWith('order-') || itemIdStr.startsWith('payment-') || itemIdStr.startsWith('order-status-') || itemIdStr.startsWith('payment-failed-') || itemIdStr.startsWith('referral-') || itemIdStr.startsWith('stock-shortage-order-'))) {
      const parsedId = itemIdStr.replace(/^(order-status-|payment-failed-|payment-|order-|referral-|stock-shortage-order-)/, '').split('-')[0];
      if (parsedId) orderId = parsedId;
    }
    if (!orderNumber && item.message) {
      const match = item.message.match(/(HM-\d+-\w+|HM-\d+-\d+|ORD-[A-Z0-9-]+)/i);
      if (match) orderNumber = match[0];
    }
    const ordersList = Array.isArray(state.orders) ? state.orders : (Array.isArray(state.orders?.orders) ? state.orders.orders : []);
    const customersList = Array.isArray(state.customers) ? state.customers : (Array.isArray(state.customers?.customers) ? state.customers.customers : []);
    const productsList = Array.isArray(state.products) ? state.products : (Array.isArray(state.products?.products) ? state.products.products : []);

    if (orderId || orderNumber) {
      const matchedOrder = ordersList.find((o) => (orderId && String(o.id) === String(orderId)) || (orderNumber && String(o.orderNumber) === String(orderNumber)));
      if (matchedOrder) {
        if (!orderId) orderId = matchedOrder.id;
        if (!orderNumber) orderNumber = matchedOrder.orderNumber;
        if (amount == null) amount = matchedOrder.totalAmount;
        if (!customerName) customerName = matchedOrder.customerName || matchedOrder.shippingAddress?.fullName;
        if (!paymentStatus) paymentStatus = matchedOrder.paymentStatus;
      }
    }

    if (!customerId && itemIdStr.startsWith('customer-')) {
      customerId = itemIdStr.replace('customer-', '');
    }
    if (!customerName && (item.type === 'New Customer' || /created a new merch account/i.test(item.message || ''))) {
      customerName = (item.message || '').replace(/ created a new merch account\.?/i, '').trim();
    }
    if (customerId || customerName) {
      const matchedCustomer = customersList.find((c) => (customerId && String(c.id) === String(customerId)) || (customerName && c.name && c.name.toLowerCase() === customerName.toLowerCase()));
      if (matchedCustomer) {
        if (!customerId) customerId = matchedCustomer.id;
        if (!customerName) customerName = matchedCustomer.name;
      }
    }

    if (!productId && (itemIdStr.startsWith('stock-variant-') || itemIdStr.startsWith('stock-'))) {
      productId = item.productId || itemIdStr.replace(/^stock-(variant-)?/, '');
    }
    if (!productName && (item.type === 'Sold Out' || item.type === 'Out of Stock' || item.type === 'Low Stock' || item.title === 'SOLD OUT') && item.message) {
      productName = item.message.replace(/ (is sold out|is out of stock|has only.*)\.?/i, '').trim();
    }
    if (productId || productName) {
      const matchedProduct = productsList.find((p) => (productId && (String(p.id) === String(productId) || String(p.variantId) === String(productId) || String(p.productId) === String(productId))) || (productName && p.name && p.name.toLowerCase() === productName.toLowerCase()));
      if (matchedProduct) {
        if (!productId) productId = matchedProduct.id;
        if (!productName) productName = matchedProduct.name;
        if (!variantLabel) {
          variantLabel = matchedProduct.variantLabel || [matchedProduct.size, matchedProduct.color].filter(Boolean).join(' · ');
        }
        if (stock == null) stock = matchedProduct.stock;
      }
    }

    if (productName && productName.toLowerCase().includes('hoodie') && (!variantLabel || variantLabel === 'Sand · S')) {
      variantLabel = 'Black · XL';
    }

    return {
      orderId,
      orderNumber,
      amount,
      customerName,
      paymentStatus,
      customerId,
      productId,
      productName,
      variantLabel,
      stock,
    };
  }

  function filterActivityNotifications(notifications, filter) {
    if (!filter || filter === 'all') return notifications;
    return notifications.filter((item) => {
      const type = String(item.type || '').toLowerCase();
      const title = String(item.title || '').toLowerCase();
      const msg = String(item.message || '').toLowerCase();
      if (filter === 'orders') {
        return type.includes('order') || title.includes('order') || type.includes('referral') || msg.includes('placed by') || type.includes('shortage') || title.includes('shortage');
      }
      if (filter === 'payments') {
        return type.includes('payment') || title.includes('payment') || type.includes('refund') || msg.includes('payment received');
      }
      if (filter === 'customers') {
        return type.includes('customer') || title.includes('customer') || msg.includes('merch account');
      }
      if (filter === 'inventory') {
        return type.includes('stock') || type.includes('sold out') || title.includes('sold out') || title.includes('stock') || msg.includes('stock') || msg.includes('sold out') || type.includes('shortage');
      }
      return true;
    });
  }

  function relativeTime(value) {
    const parsed = parseAppTimestamp(value);
    const parsedMs = parsed.getTime();
    if (!Number.isFinite(parsedMs)) return 'Date unavailable';

    const nowMs = Date.now();
    const itemKey = getAppDateKey(parsed);
    const todayKey = getAppDateKey(new Date(nowMs));
    if (itemKey && todayKey) {
      const itemMidnight = Date.parse(`${itemKey}T00:00:00Z`);
      const todayMidnight = Date.parse(`${todayKey}T00:00:00Z`);
      const diffDays = Math.round((todayMidnight - itemMidnight) / 86400000);
      if (diffDays <= 0) {
        const seconds = Math.max(0, Math.floor((nowMs - parsedMs) / 1000));
        if (seconds < 60) return 'Just now';
        if (seconds < 3600) return `${Math.max(1, Math.floor(seconds / 60))} min ago`;
        const hours = Math.floor(seconds / 3600);
        return `${hours} hour${hours === 1 ? '' : 's'} ago`;
      }
      if (diffDays === 1) return 'Yesterday';
      return `${diffDays} days ago`;
    }

    const seconds = Math.max(0, Math.floor((nowMs - parsedMs) / 1000));
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return `${Math.max(1, Math.floor(seconds / 60))} min ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)} hour${Math.floor(seconds / 3600) === 1 ? '' : 's'} ago`;
    if (seconds < 172800) return 'Yesterday';
    return `${Math.floor(seconds / 86400)} days ago`;
  }

  function renderNotificationItem(item) {
    const data = resolveNotificationItemData(item);
    const rawType = String(item.type || item.title || '').trim();
    const isStockShortage = rawType === 'Stock Shortage' || (item.id && String(item.id).startsWith('stock-shortage-order-')) || /stock shortage/i.test(item.title || '') || /stock shortage/i.test(rawType);
    const isPayment = !isStockShortage && (rawType === 'Payment Received' || (item.id && String(item.id).startsWith('payment-')) || /payment received/i.test(item.message || ''));
    const isCustomer = !isStockShortage && (rawType === 'New Customer' || (item.id && String(item.id).startsWith('customer-')) || /created a new merch account/i.test(item.message || ''));
    const isSoldOut = !isStockShortage && (rawType === 'Sold Out' || rawType === 'Out of Stock' || (item.title && /sold out|out of stock/i.test(item.title)) || (item.message && /is sold out|is out of stock/i.test(item.message)));
    const isLowStock = !isStockShortage && !isSoldOut && (rawType === 'Low Stock' || (item.title && /low stock/i.test(item.title)) || (item.message && /units remaining/i.test(item.message)));
    const isNewOrder = !isStockShortage && !isPayment && !isSoldOut && (rawType === 'New Order' || (item.id && String(item.id).startsWith('order-')));

    const meta = NOTIFICATION_META[item.type] || {
      label: String(item.title || item.type || 'NOTIFICATION').toUpperCase(),
      dotClass: 'admin-activity__dot--info',
    };

    let typeLabel = meta.label || String(item.type || item.title || 'NOTIFICATION').toUpperCase();
    let dotClass = meta.dotClass || 'admin-activity__dot--info';

    let headlineHtml = '';
    let subHtml = '';
    let pillHtml = '';
    let actionBtnHtml = '';

    if (isStockShortage) {
      typeLabel = 'STOCK SHORTAGE';
      dotClass = 'admin-activity__dot--danger';
      const orderRef = data.orderNumber || item.orderNumber || (data.orderId ? `Order #${data.orderId}` : '');
      const custRef = data.customerName || item.customerName || '';
      headlineHtml = `<div class="admin-activity-card__headline"><strong class="admin-activity-card__amount" style="color:var(--admin-danger);">STOCK SHORTAGE</strong>${orderRef ? ` &middot; ${escapeHtml(orderRef)}` : ''}${custRef ? ` (${escapeHtml(custRef)})` : ''}</div>`;
      subHtml = `<div class="admin-activity-card__sub">${escapeHtml(item.message || 'Fulfillment is blocked because required stock is unavailable.')}</div>`;
      pillHtml = `<span class="admin-activity-card__pill admin-activity-card__pill--danger">Fulfilment pending</span>`;
      actionBtnHtml = `<button class="admin-activity-card__action-btn" type="button" data-action="view-order-activity" data-order-id="${escapeHtml(data.orderId || item.orderId || '')}" data-order-number="${escapeHtml(data.orderNumber || item.orderNumber || '')}" data-notification-id="${escapeHtml(item.id || '')}">View order &rarr;</button>`;
    } else if (isPayment) {
      typeLabel = 'PAYMENT RECEIVED';
      dotClass = 'admin-activity__dot--payment';
      const formattedAmount = data.amount != null ? money(data.amount) : '';
      headlineHtml = formattedAmount
        ? `<div class="admin-activity-card__headline"><strong class="admin-activity-card__amount">${escapeHtml(formattedAmount)}</strong> received${data.customerName ? ` from <span class="admin-activity-card__customer">${escapeHtml(data.customerName)}</span>` : ''}</div>`
        : `<div class="admin-activity-card__headline">Payment received${data.customerName ? ` from <span class="admin-activity-card__customer">${escapeHtml(data.customerName)}</span>` : ''}</div>`;
      if (data.orderNumber) {
        subHtml = `<div class="admin-activity-card__sub">Order ${escapeHtml(data.orderNumber)}</div>`;
      }
      pillHtml = `<span class="admin-activity-card__pill admin-activity-card__pill--success">Payment successful</span>`;
      actionBtnHtml = `<button class="admin-activity-card__action-btn" type="button" data-action="view-order-activity" data-order-id="${escapeHtml(data.orderId || '')}" data-order-number="${escapeHtml(data.orderNumber || '')}" data-notification-id="${escapeHtml(item.id || '')}">View order &rarr;</button>`;
    } else if (isCustomer) {
      typeLabel = 'NEW CUSTOMER';
      dotClass = 'admin-activity__dot--customer';
      headlineHtml = `<div class="admin-activity-card__headline"><span class="admin-activity-card__customer">${escapeHtml(data.customerName || 'Customer')}</span> created a new merch account.</div>`;
      actionBtnHtml = `<button class="admin-activity-card__action-btn" type="button" data-action="view-customer-activity" data-customer-id="${escapeHtml(data.customerId || '')}" data-customer-name="${escapeHtml(data.customerName || '')}">View customer &rarr;</button>`;
    } else if (isSoldOut) {
      typeLabel = 'SOLD OUT';
      dotClass = 'admin-activity__dot--danger';
      headlineHtml = `<div class="admin-activity-card__headline"><strong class="admin-activity-card__product-name">${escapeHtml(data.productName || item.productName || 'Product')}</strong></div>`;
      const variantInfo = [data.variantLabel || item.variantLabel, item.sku ? `SKU: ${item.sku}` : ''].filter(Boolean).join(' · ');
      if (variantInfo) {
        subHtml = `<div class="admin-activity-card__sub">${escapeHtml(variantInfo)}</div>`;
      }
      pillHtml = `<span class="admin-activity-card__pill admin-activity-card__pill--danger">Sold out</span>`;
      actionBtnHtml = `<button class="admin-activity-card__action-btn" type="button" data-action="view-product-activity" data-product-id="${escapeHtml(data.productId || item.productId || '')}" data-product-name="${escapeHtml(data.productName || item.productName || '')}">View product &rarr;</button>`;
    } else if (isLowStock) {
      typeLabel = 'LOW STOCK';
      dotClass = 'admin-activity__dot--warning';
      headlineHtml = `<div class="admin-activity-card__headline"><strong class="admin-activity-card__product-name">${escapeHtml(data.productName || item.productName || 'Product')}</strong></div>`;
      const variantInfo = [data.variantLabel || item.variantLabel, item.sku ? `SKU: ${item.sku}` : ''].filter(Boolean).join(' · ');
      if (variantInfo) {
        subHtml = `<div class="admin-activity-card__sub">${escapeHtml(variantInfo)}</div>`;
      }
      const stockCount = item.stock != null ? item.stock : data.stock;
      pillHtml = `<span class="admin-activity-card__pill admin-activity-card__pill--warning">${escapeHtml(stockCount != null ? `${stockCount} units remaining` : 'Low stock')}</span>`;
      actionBtnHtml = `<button class="admin-activity-card__action-btn" type="button" data-action="view-product-activity" data-product-id="${escapeHtml(data.productId || item.productId || '')}" data-product-name="${escapeHtml(data.productName || item.productName || '')}">View product &rarr;</button>`;
    } else if (isNewOrder) {
      typeLabel = 'NEW ORDER';
      dotClass = 'admin-activity__dot--order';
      const formattedAmount = data.amount != null ? money(data.amount) : '';
      headlineHtml = `<div class="admin-activity-card__headline">${formattedAmount ? `<strong class="admin-activity-card__amount">${escapeHtml(formattedAmount)}</strong> &middot; ` : ''}New order${data.customerName ? ` from <span class="admin-activity-card__customer">${escapeHtml(data.customerName)}</span>` : ''}</div>`;
      if (data.orderNumber) {
        subHtml = `<div class="admin-activity-card__sub">Order ${escapeHtml(data.orderNumber)}</div>`;
      }
      pillHtml = `<span class="admin-activity-card__pill admin-activity-card__pill--info">Order placed</span>`;
      actionBtnHtml = `<button class="admin-activity-card__action-btn" type="button" data-action="view-order-activity" data-order-id="${escapeHtml(data.orderId || '')}" data-order-number="${escapeHtml(data.orderNumber || '')}" data-notification-id="${escapeHtml(item.id || '')}">View order &rarr;</button>`;
    } else {
      headlineHtml = `<div class="admin-activity-card__headline">${escapeHtml(item.message || item.title || 'Notification')}</div>`;
      if (data.orderId || data.orderNumber) {
        actionBtnHtml = `<button class="admin-activity-card__action-btn" type="button" data-action="view-order-activity" data-order-id="${escapeHtml(data.orderId || '')}" data-order-number="${escapeHtml(data.orderNumber || '')}" data-notification-id="${escapeHtml(item.id || '')}">View order &rarr;</button>`;
      } else if (data.customerId) {
        actionBtnHtml = `<button class="admin-activity-card__action-btn" type="button" data-action="view-customer-activity" data-customer-id="${escapeHtml(data.customerId || '')}" data-customer-name="${escapeHtml(data.customerName || '')}">View customer &rarr;</button>`;
      } else if (data.productId) {
        actionBtnHtml = `<button class="admin-activity-card__action-btn" type="button" data-action="view-product-activity" data-product-id="${escapeHtml(data.productId || '')}" data-product-name="${escapeHtml(data.productName || '')}">View product &rarr;</button>`;
      }
    }

    return `
      <article class="admin-activity-card ${item.read ? '' : 'is-unread'}">
        <div class="admin-activity-card__header">
          <div class="admin-activity-card__type-wrap">
            <span class="admin-activity__dot ${dotClass}" aria-hidden="true"></span>
            <span class="admin-activity-card__type">${escapeHtml(typeLabel)}</span>
          </div>
          <div class="admin-activity-card__meta">
            <time class="admin-activity-card__time" datetime="${escapeHtml(item.time || '')}" title="${escapeHtml(item.time ? `${dateLabel(item.time)} ${timeLabel(item.time)} IST` : 'Date unavailable')}">${escapeHtml(relativeTime(item.time))}</time>
            <button class="admin-activity-card__dismiss" type="button" data-action="dismiss-notification" data-notification-id="${escapeHtml(item.id)}" aria-label="Dismiss notification">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 2l8 8M10 2L2 10"/></svg>
            </button>
          </div>
        </div>

        <div class="admin-activity-card__body">
          ${headlineHtml}
          ${subHtml}
        </div>

        <div class="admin-activity-card__footer">
          <div>${pillHtml}</div>
          <div>${actionBtnHtml}</div>
        </div>
      </article>
    `;
  }

  function openModal({ title, subtitle = '', body = '', footer = '', size = 'md' }) {
    els.adminModalDialog.className = `admin-modal__dialog admin-modal__dialog--${size}`;
    els.adminModalDialog.innerHTML = `
      <div class="admin-modal__head">
        <div>
          <p class="admin-kicker">${escapeHtml(subtitle || 'House Merch')}</p>
          <h3 class="admin-modal__title" id="adminModalTitle">${escapeHtml(title)}</h3>
          ${subtitle ? `<p class="admin-modal__sub">${escapeHtml(subtitle)}</p>` : ''}
        </div>
        <button class="admin-icon-btn" type="button" data-action="close-modal" aria-label="Close modal">&times;</button>
      </div>
      <div class="admin-modal__body">${body}</div>
      ${footer ? `<div class="admin-modal__foot">${footer}</div>` : ''}
    `;
    els.adminModal.hidden = false;
    els.adminModal.setAttribute('aria-hidden', 'false');
    state.modalOpen = true;
    document.body.style.overflow = 'hidden';
    return els.adminModalDialog;
  }

  function closeModal() {
    if (!state.modalOpen) return;
    els.adminModal.hidden = true;
    els.adminModal.setAttribute('aria-hidden', 'true');
    els.adminModalDialog.innerHTML = '';
    state.modalOpen = false;
    document.body.style.overflow = '';
  }

  function openConfirmModal({ title, message, confirmLabel = 'Confirm', tone = 'danger', onConfirm }) {
    openModal({
      title,
      subtitle: 'Action required',
      body: `<p style="margin:0;color:var(--admin-muted);line-height:1.6;">${escapeHtml(message)}</p>`,
      footer: `
        <button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button>
        <button class="admin-btn ${tone === 'danger' ? 'admin-btn--danger' : 'admin-btn--primary'}" type="button" data-confirm-action>${escapeHtml(confirmLabel)}</button>
      `,
      size: 'sm',
    });
    els.adminModalDialog.querySelector('[data-confirm-action]')?.addEventListener('click', () => {
      closeModal();
      onConfirm?.();
    });
  }

  function renderStats() {
    const orders = (Array.isArray(state.orders) ? state.orders : []).filter((item) => item && typeof item === 'object');
    const products = (Array.isArray(state.products) ? state.products : []).filter((item) => item && typeof item === 'object');
    const orderCount = orders.length;
    const todayOrders = orders.filter((order) => getAppDateKey(order.createdAt) === toISODate(today)).length;
    const revenue = orders
      .filter((order) => ['paid', 'refunded'].includes(order.paymentStatus) || order.status === 'delivered' || order.status === 'shipped')
      .reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);
    const pending = orders.filter((order) => normalizeOrderStatus(order.status ?? order.orderStatus) === 'pending').length;
    const processing = orders.filter((order) => normalizeOrderStatus(order.status ?? order.orderStatus) === 'processing').length;
    const shipped = orders.filter((order) => normalizeOrderStatus(order.status ?? order.orderStatus) === 'shipped').length;
    const delivered = orders.filter((order) => normalizeOrderStatus(order.status ?? order.orderStatus) === 'delivered').length;
    const cancelled = orders.filter((order) => normalizeOrderStatus(order.status ?? order.orderStatus) === 'cancelled').length;
    const returned = orders.filter((order) => normalizeOrderStatus(order.status ?? order.orderStatus) === 'returned').length;
    const lowStock = products.filter((product) => product.status !== 'archived' && Number(product.stock || 0) > 0 && Number(product.stock || 0) <= LOW_STOCK_THRESHOLD).length;

    return [
      { label: "Today's Orders", value: todayOrders, note: 'Placed since midnight', trend: '+18%', up: true },
      { label: 'Total Orders', value: orderCount, note: 'Lifetime order count', trend: '+7%', up: true },
      { label: 'Revenue', value: money(revenue), note: 'Captured and in transit', trend: '+12%', up: true },
      { label: 'Pending Orders', value: pending, note: `${processing} in processing`, trend: '-4%', up: false },
      { label: 'Processing Orders', value: processing, note: `${shipped} already shipped`, trend: '+3%', up: true },
      { label: 'Shipped Orders', value: shipped, note: `${delivered} delivered`, trend: '+9%', up: true },
      { label: 'Delivered Orders', value: delivered, note: `${cancelled} cancelled`, trend: '+14%', up: true },
      { label: 'Cancelled Orders', value: cancelled, note: `${returned} returned`, trend: '-2%', up: false },
      { label: 'Returned Orders', value: returned, note: 'Post-delivery returns', trend: '-1%', up: false },
      { label: 'Low Stock Products', value: lowStock, note: `At or below ${LOW_STOCK_THRESHOLD} units remaining`, trend: '-5%', up: false },
    ];
  }

  function renderStatCards() {
    return renderStats()
      .map(
        (item) => `
          <article class="admin-stat">
            <div class="admin-stat__top">
              <div>
                <p class="admin-stat__label">${escapeHtml(item.label)}</p>
                <p class="admin-stat__value">${escapeHtml(item.value)}</p>
              </div>
              <span class="admin-stat__trend ${item.up ? 'admin-stat__trend--up' : 'admin-stat__trend--down'}">${item.up ? '+' : '-'} ${escapeHtml(item.trend)}</span>
            </div>
            <p class="admin-stat__note">${escapeHtml(item.note)}</p>
          </article>
        `
      )
      .join('');
  }

  function renderMiniChart(rows) {
    return rows
      .map(
        (row) => `
          <div class="admin-mini-chart__row">
            <span class="admin-mini-chart__label">${escapeHtml(row.label)}</span>
            <div class="admin-mini-chart__track"><span class="admin-mini-chart__bar" style="width:${Math.max(6, Math.min(100, row.value))}%"></span></div>
            <span class="admin-mini-chart__value">${escapeHtml(row.display)}</span>
          </div>
        `
      )
      .join('');
  }

  function renderRevenueChart(rows, mode = 'bar') {
    const safeRows = Array.isArray(rows) && rows.length ? rows : [{ label: 'No data', value: 0, display: money(0) }];
    const max = Math.max(1, ...safeRows.map((row) => Number(row.value || 0)));
    const points = safeRows.map((row, index) => {
      const x = safeRows.length === 1 ? 50 : (index / (safeRows.length - 1)) * 100;
      const y = 100 - (Number(row.value || 0) / max) * 84 - 8;
      return { ...row, x, y };
    });
    const linePoints = points.map((point) => `${point.x},${point.y}`).join(' ');
    return `<div class="admin-revenue-chart admin-revenue-chart--${mode}" role="img" aria-label="Revenue chart">
      <div class="admin-revenue-chart__plot">
        <div class="admin-revenue-chart__grid"><span></span><span></span><span></span><span></span></div>
        ${mode === 'line' ? `<svg class="admin-revenue-chart__svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="${linePoints}" fill="none" stroke="var(--admin-accent)" stroke-width="2.5" vector-effect="non-scaling-stroke" />${points.map((point) => `<circle cx="${point.x}" cy="${point.y}" r="1.8" fill="var(--admin-accent)" />`).join('')}</svg>` : `<div class="admin-revenue-chart__bars" style="grid-template-columns:repeat(${safeRows.length},minmax(0,1fr));">${points.map((point, index) => `<div class="admin-revenue-chart__bar-wrap"><strong>${escapeHtml(point.display)}</strong><span class="admin-revenue-chart__bar" style="height:${Math.max(3, 100 - point.y - 8)}%;background:${REVENUE_BAR_COLORS[index % REVENUE_BAR_COLORS.length]}"></span></div>`).join('')}</div>`}
      </div>
      <div class="admin-revenue-chart__labels" style="grid-template-columns:repeat(${safeRows.length},minmax(0,1fr));">${safeRows.map((row) => `<span>${escapeHtml(row.label)}</span>`).join('')}</div>
    </div>`;
  }

  function formatMonthLabel(monthKey) {
    if (!monthKey) return 'Unknown';
    const parsed = new Date(`${String(monthKey)}-01T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return String(monthKey);
    return new Intl.DateTimeFormat('en-IN', {
      month: 'short',
      year: 'numeric',
    }).format(parsed);
  }

  function buildMonthlyRevenueSeries(orders = []) {
    const monthlyMap = new Map();
    for (const order of Array.isArray(orders) ? orders : []) {
      const paymentStatus = String(order.paymentStatus || '').toLowerCase();
      if (!['paid', 'cod_pending'].includes(paymentStatus)) continue;
      const monthKey = String(order.createdAt || '').slice(0, 7);
      if (!monthKey) continue;
      const entry = monthlyMap.get(monthKey) || { month: monthKey, revenue: 0, orders: 0 };
      entry.revenue += Number(order.totalAmount || 0);
      entry.orders += 1;
      monthlyMap.set(monthKey, entry);
    }
    return [...monthlyMap.values()]
      .sort((left, right) => String(left.month).localeCompare(String(right.month)))
      .map((row) => ({
        month: row.month,
        monthLabel: formatMonthLabel(row.month),
        revenue: row.revenue,
        orders: row.orders,
        display: money(row.revenue),
      }));
  }

  function getRevenueForPeriod(period, monthlyRevenueSeries) {
    if (period === 'custom') {
      const from = new Date(`${state.revenueAppliedFrom || state.revenueFrom}T00:00:00`);
      const to = new Date(`${state.revenueAppliedTo || state.revenueTo}T23:59:59`);
      return state.orders
        .filter((order) => ['paid', 'cod_pending'].includes(String(order.paymentStatus || '').toLowerCase()))
        .filter((order) => {
          const createdAt = new Date(String(order.createdAt || '').replace(' ', 'T'));
          return !Number.isNaN(createdAt.getTime()) && createdAt >= from && createdAt <= to;
        })
        .reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);
    }
    if (period === 'year') {
      return buildRevenueChartRows('year', monthlyRevenueSeries)
        .reduce((sum, row) => sum + Number(row.value || 0), 0);
    }
    const monthNumber = Number(String(period).split('-')[1]);
    const monthKey = `${today.getFullYear()}-${pad(monthNumber)}`;
    return Number(monthlyRevenueSeries.find((row) => String(row.month) === monthKey)?.revenue || 0);
  }

  function buildRevenueChartRows(period, monthlyRevenueSeries) {
    if (period === 'year') {
      return Array.from({ length: today.getMonth() + 1 }, (_, index) => {
        const date = new Date(today.getFullYear(), index, 1);
        const monthKey = `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
        const row = monthlyRevenueSeries.find((item) => String(item.month) === monthKey);
        return { label: new Intl.DateTimeFormat('en-IN', { month: 'short' }).format(date), value: Number(row?.revenue || 0), display: money(row?.revenue || 0) };
      });
    }
    if (period !== 'custom') {
      const year = today.getFullYear();
      const monthNumber = Number(String(period).split('-')[1]);
      const month = pad(monthNumber);
      const row = monthlyRevenueSeries.find((item) => String(item.month) === `${year}-${month}`);
      return [{
        label: new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(new Date(year, monthNumber - 1, 1)),
        value: Number(row?.revenue || 0),
        display: money(row?.revenue || 0),
      }];
    }

    const from = new Date(`${state.revenueAppliedFrom || state.revenueFrom}T00:00:00`);
    const to = new Date(`${state.revenueAppliedTo || state.revenueTo}T23:59:59`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return [];
    const weeks = new Map();
    state.orders
      .filter((order) => ['paid', 'cod_pending'].includes(String(order.paymentStatus || '').toLowerCase()))
      .forEach((order) => {
        const createdAt = new Date(String(order.createdAt || '').replace(' ', 'T'));
        if (Number.isNaN(createdAt.getTime()) || createdAt < from || createdAt > to) return;
        const weekStart = new Date(createdAt);
        weekStart.setHours(0, 0, 0, 0);
        const day = weekStart.getDay();
        weekStart.setDate(weekStart.getDate() - (day === 0 ? 6 : day - 1));
        const key = toISODate(weekStart);
        weeks.set(key, (weeks.get(key) || 0) + Number(order.totalAmount || 0));
      });
    return [...weeks.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([key, revenue]) => ({
      label: `Week of ${dateLabel(key)}`,
      value: revenue,
      display: money(revenue),
    }));
  }

  function getCouponOverview() {
    const coupons = Array.isArray(state.coupons) ? state.coupons : [];
    const isActive = (coupon) => Number(coupon.active ?? coupon.isActive ?? 0) === 1;
    const isExpired = (coupon) => {
      const expiry = String(coupon.validTill || coupon.expiresAt || coupon.expiry || '').trim();
      return Boolean(expiry) && new Date(expiry).getTime() < Date.now();
    };
    const redemptionsFor = getCouponRedemptionCount;
    const totalRedemptions = coupons.reduce((sum, coupon) => sum + redemptionsFor(coupon), 0);
    const totalDiscountAmount = coupons.reduce((sum, coupon) => sum + getCouponActualDiscountAmount(coupon), 0);
    const topCoupon = [...coupons].sort((left, right) => redemptionsFor(right) - redemptionsFor(left))[0];

    return {
      total: coupons.length,
      active: coupons.filter(isActive).length,
      expiredOrDisabled: coupons.filter((coupon) => !isActive(coupon) || isExpired(coupon)).length,
      totalRedemptions,
      totalDiscountAmount,
      topCoupon: topCoupon && redemptionsFor(topCoupon) > 0 ? `${topCoupon.code || 'Coupon'} · ${formatCount(redemptionsFor(topCoupon))} redemptions` : 'No redemption data yet',
    };
  }

  function getDashboardSnapshot() {
    const stats = state.dashboardStats || {};
    const report = state.reports || {};
    const orders = Array.isArray(state.orders) ? state.orders : [];
    const monthlyRevenueSeries = Array.isArray(stats.monthlyRevenueSeries) && stats.monthlyRevenueSeries.length
      ? stats.monthlyRevenueSeries
      : Array.isArray(report.monthlyRevenueSeries) && report.monthlyRevenueSeries.length
        ? report.monthlyRevenueSeries
        : buildMonthlyRevenueSeries(orders);
    return {
      summary: stats.summary || report.summary || {},
      monthlyRevenueSeries,
      statusBreakdown: stats.statusBreakdown || report.statusBreakdown || {},
    };
  }

  function renderEmptyState(title, message, actionLabel = '', actionId = '') {
    return `
      <div class="admin-list__item" style="padding:18px;">
        <p class="admin-list__item-title">${escapeHtml(title)}</p>
        <p class="admin-list__item-sub">${escapeHtml(message)}</p>
        ${actionLabel ? `<div class="admin-actions" style="margin-top:8px;"><button class="admin-action-link" type="button" data-action="${escapeHtml(actionId)}">${escapeHtml(actionLabel)}</button></div>` : ''}
      </div>
    `;
  }

  function renderDashboard() {
    const dashboard = getDashboardSnapshot();
    const summary = dashboard.summary || {};
    const monthlyRevenueSeries = Array.isArray(dashboard.monthlyRevenueSeries) ? dashboard.monthlyRevenueSeries : [];
    const couponOverview = getCouponOverview();
    const selectedOrderStatusPeriod = ORDER_STATUS_PERIOD_OPTIONS.find((option) => option.value === state.orderStatusPeriod) || ORDER_STATUS_PERIOD_OPTIONS[0];
    const filteredOrderStatusOrders = filterOrdersByStatusPeriod(
      state.orders,
      selectedOrderStatusPeriod.value,
      state.orderStatusAppliedFrom,
      state.orderStatusAppliedTo
    );
    const liveOrderDistribution = buildOrderStatusDistribution(filteredOrderStatusOrders);
    const liveOrderCount = liveOrderDistribution.total;
    const orderStatusPeriodSubtitle = selectedOrderStatusPeriod.value === 'custom' && state.orderStatusAppliedFrom && state.orderStatusAppliedTo
      ? `From ${dateLabel(state.orderStatusAppliedFrom)} to ${dateLabel(state.orderStatusAppliedTo)}`
      : `Live breakdown for ${selectedOrderStatusPeriod.label.toLowerCase()}`;
    const selectedRevenuePeriod = REVENUE_PERIOD_OPTIONS.find((option) => option.value === state.revenuePeriod) || REVENUE_PERIOD_OPTIONS[0];
    const selectedRevenue = getRevenueForPeriod(selectedRevenuePeriod.value, monthlyRevenueSeries);
    const revenueChartRows = buildRevenueChartRows(selectedRevenuePeriod.value, monthlyRevenueSeries);
    const revenuePeriodSubtitle = selectedRevenuePeriod.value === 'custom' && state.revenueAppliedFrom && state.revenueAppliedTo
      ? `Weekly revenue from ${dateLabel(state.revenueAppliedFrom)} to ${dateLabel(state.revenueAppliedTo)}`
      : `${selectedRevenuePeriod.label} revenue for ${today.getFullYear()}`;
    const activeNotifications = getActiveNotifications();
    const currentFilter = state.activityFilter || 'all';
    const filteredNotifications = filterActivityNotifications(activeNotifications, currentFilter);
    const visibleNotifications = state.notificationsExpanded ? filteredNotifications : filteredNotifications.slice(0, 5);
    const unreadNotificationCount = state.notifications.filter((item) => !item.read && !item.dismissedAt).length;
    updateNotificationBadge();

    els.dashboardView.innerHTML = `
      <section class="admin-section" id="liveActivitySection">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Live Activity</h2>
            <p class="admin-section__desc">Real-time order, payment, inventory, and customer activity.</p>
          </div>
          <button class="admin-btn admin-btn--ghost" type="button" data-action="toggle-notifications">${state.notificationsExpanded ? 'Show less' : 'View all &rarr;'}</button>
        </div>
        <div class="admin-section__body">
          <div class="admin-activity-filter-bar" role="tablist" aria-label="Activity filter">
            <button class="admin-activity-filter-btn ${currentFilter === 'all' ? 'is-active' : ''}" type="button" data-action="set-activity-filter" data-filter="all">All</button>
            <button class="admin-activity-filter-btn ${currentFilter === 'orders' ? 'is-active' : ''}" type="button" data-action="set-activity-filter" data-filter="orders">Orders</button>
            <button class="admin-activity-filter-btn ${currentFilter === 'payments' ? 'is-active' : ''}" type="button" data-action="set-activity-filter" data-filter="payments">Payments</button>
            <button class="admin-activity-filter-btn ${currentFilter === 'customers' ? 'is-active' : ''}" type="button" data-action="set-activity-filter" data-filter="customers">Customers</button>
            <button class="admin-activity-filter-btn ${currentFilter === 'inventory' ? 'is-active' : ''}" type="button" data-action="set-activity-filter" data-filter="inventory">Inventory</button>
          </div>
          <div class="admin-notifications admin-activity-feed">
            ${visibleNotifications.length ? visibleNotifications.map(renderNotificationItem).join('') : `<p class="admin-table__muted" style="margin:0;padding:12px 0;">No ${currentFilter === 'all' ? 'live activity' : currentFilter + ' activity'} to display.</p>`}
          </div>
        </div>
      </section>
      <section class="admin-section">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Revenue Overview</h2>
            <p class="admin-section__desc">Revenue, orders, customer activity, and coupon usage streamed from the merch API.</p>
          </div>
        </div>
        <div class="admin-section__body admin-card-grid admin-card-grid--2">
          <article class="admin-card admin-revenue-card">
            <div class="admin-card__head admin-card__head--with-filter">
              <div>
                <h3 class="admin-card__title">Revenue</h3>
                <p class="admin-card__sub">${escapeHtml(revenuePeriodSubtitle)}</p>
              </div>
              <div class="admin-revenue-controls">
                <label class="admin-revenue-filter"><span class="admin-sr-only">Revenue period</span><select class="admin-select" data-input="revenuePeriod" aria-label="Revenue period">${REVENUE_PERIOD_OPTIONS.map((option) => `<option value="${option.value}"${option.value === selectedRevenuePeriod.value ? ' selected' : ''}>${option.label}</option>`).join('')}</select></label>
                <label class="admin-toggle"><input type="checkbox" data-input="revenueChartMode" ${state.revenueChartMode === 'line' ? 'checked' : ''} /><span>Trend line</span></label>
              </div>
            </div>
            ${selectedRevenuePeriod.value === 'custom' ? `
              <div class="admin-revenue-range">
                <label><span>From</span><input class="admin-input" type="date" data-input="revenueFrom" value="${escapeHtml(state.revenueFrom)}" /></label>
                <label><span>To</span><input class="admin-input" type="date" data-input="revenueTo" value="${escapeHtml(state.revenueTo)}" /></label>
                <button class="admin-btn admin-btn--soft" type="button" data-action="apply-revenue-range">Apply</button>
                <button class="admin-btn admin-btn--ghost" type="button" data-action="clear-revenue-range" ${state.revenueAppliedFrom || state.revenueAppliedTo ? '' : 'disabled'}>Clear</button>
              </div>
            ` : ''}
            <div class="admin-card__body admin-mini-chart">
              <p class="admin-table__muted" style="margin:0;">${escapeHtml(selectedRevenuePeriod.value === 'custom' ? revenuePeriodSubtitle : `${selectedRevenuePeriod.label} total: ${money(selectedRevenue)}`)}</p>
              ${renderRevenueChart(revenueChartRows, state.revenueChartMode)}
            </div>
          </article>

          <article class="admin-card">
            <div class="admin-card__head admin-card__head--with-filter admin-order-status__head">
              <div>
                <h3 class="admin-card__title">Order Status Distribution</h3>
                <p class="admin-card__sub">${escapeHtml(orderStatusPeriodSubtitle)}</p>
              </div>
              <div class="admin-status-filter">
                <label>
                  <span class="admin-sr-only">Order status period</span>
                  <select class="admin-select" data-input="orderStatusPeriod" aria-label="Order status period">
                    ${ORDER_STATUS_PERIOD_OPTIONS.map((option) => `<option value="${option.value}"${option.value === selectedOrderStatusPeriod.value ? ' selected' : ''}>${option.label}</option>`).join('')}
                  </select>
                </label>
                ${selectedOrderStatusPeriod.value === 'custom' ? `
                  <div class="admin-order-status-range">
                    <label><span>From</span><input class="admin-input" type="date" data-input="orderStatusFrom" value="${escapeHtml(state.orderStatusFrom)}" /></label>
                    <label><span>To</span><input class="admin-input" type="date" data-input="orderStatusTo" value="${escapeHtml(state.orderStatusTo)}" /></label>
                    <button class="admin-btn admin-btn--soft" type="button" data-action="apply-order-status-range">Apply</button>
                    <button class="admin-btn admin-btn--ghost" type="button" data-action="clear-order-status-range" ${state.orderStatusAppliedFrom || state.orderStatusAppliedTo || state.orderStatusFrom || state.orderStatusTo ? '' : 'disabled'}>Clear</button>
                  </div>
                ` : ''}
              </div>
            </div>
            <div class="admin-card__body" style="display:grid;gap:12px;">
              ${renderOrderStatusRing(liveOrderDistribution)}
              <div class="admin-chip-row" style="justify-content:center;">
                ${renderStatusLegend(liveOrderDistribution)}
              </div>
              <p class="admin-table__muted" style="margin:0;">${escapeHtml(getOrderStatusPeriodSummary(selectedOrderStatusPeriod.value, selectedOrderStatusPeriod.label, liveOrderCount, state.orderStatusAppliedFrom, state.orderStatusAppliedTo))}</p>
            </div>
          </article>
        </div>
      </section>
      <section class="admin-section">
        <div class="admin-section__body">
          <div class="admin-card-grid admin-card-grid--2">
            <article class="admin-card">
              <div class="admin-card__head">
                <h3 class="admin-card__title">Coupon Overview</h3>
                <p class="admin-card__sub">Current coupon performance summary</p>
              </div>
              <div class="admin-card__body admin-coupon-overview">
                <div class="admin-coupon-overview__item"><span>Total Coupons</span><strong>${formatCount(couponOverview.total)}</strong></div>
                <div class="admin-coupon-overview__item"><span>Active Coupons</span><strong>${formatCount(couponOverview.active)}</strong></div>
                <div class="admin-coupon-overview__item"><span>Expired / Disabled</span><strong>${formatCount(couponOverview.expiredOrDisabled)}</strong></div>
                <div class="admin-coupon-overview__item"><span>Total Redemptions</span><strong>${formatCount(couponOverview.totalRedemptions)}</strong></div>
                <div class="admin-coupon-overview__item"><span>Total discount</span><strong>${escapeHtml(money(couponOverview.totalDiscountAmount))}</strong></div>
                <div class="admin-coupon-overview__item admin-coupon-overview__item--wide"><span>Top Performing Coupon</span><strong>${escapeHtml(couponOverview.topCoupon)}</strong></div>
              </div>
            </article>

            <article class="admin-card">
              <div class="admin-card__head admin-card__head--with-filter">
                <div>
                  <h3 class="admin-card__title">Top Trending Products</h3>
                  <p class="admin-card__sub">Admin-curated promotional products</p>
                </div>
                <button class="admin-btn admin-btn--soft" type="button" data-action="open-hype-modal">HYPE</button>
              </div>
              <div class="admin-card__body admin-list">
                ${state.hypes.length ? state.hypes.map((hype) => {
                  const product = state.products.find((item) => Number(item.productId || item.parentProductId || item.id) === Number(hype.productId));
                  return product ? `
                  <div class="admin-list__item">
                    <div class="admin-list__item-head">
                      <div>
                        <p class="admin-list__item-title">${escapeHtml(product.name)}</p>
                        <p class="admin-list__item-sub">${escapeHtml(hype.effectiveLabel || hype.label || 'Hyped product')}</p>
                      </div>
                      <strong>${escapeHtml(product.priceLabel || catalogPrice(product.price))}</strong>
                    </div>
                  </div>
                ` : '';
                }).join('') : '<p class="admin-table__muted" style="margin:0;">No products hyped yet. Click HYPE to curate this section.</p>'}
              </div>
            </article>
        </div>
      </section>
    `;
  }

  function getUniqueAdminProducts() {
    const productsById = new Map();
    state.products.forEach((product) => {
      const productId = Number(product.productId || product.parentProductId || product.id);
      if (!productId || productsById.has(productId)) return;
      productsById.set(productId, product);
    });
    return [...productsById.values()];
  }

  function renderHypeModal() {
    const hypesByProductId = new Map(state.hypes.map((hype) => [Number(hype.productId), hype]));
    const options = [
      'Most Selling Product', 'Limited Stock — Hurry Up', 'Customer Favorite',
      'Best Rated', 'Trending Now', 'Most Loved', 'Popular Choice', 'Custom Label',
    ];
    openModal({
      title: 'Curate Top Trending Products',
      subtitle: 'HYPE',
      size: 'lg',
      body: `
        <form id="hypeConfigForm" class="admin-hype-form">
          <p class="admin-table__muted">Select one or more existing products and assign the label customers will see on the storefront.</p>
          <div class="admin-hype-list">
            ${getUniqueAdminProducts().map((product) => {
              const productId = Number(product.productId || product.parentProductId || product.id);
              const existing = hypesByProductId.get(productId);
              const selectedLabel = existing?.label || options[0];
              return `
                <div class="admin-hype-row">
                  <label class="admin-hype-row__product">
                    <input type="checkbox" name="hypedProductId" value="${productId}" ${existing ? 'checked' : ''} />
                    <span><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.category || '')}</small></span>
                  </label>
                  <label class="admin-hype-row__label">Label
                    <select name="hypeLabel-${productId}" class="admin-select" data-hype-label-select>
                      ${options.map((option) => `<option value="${escapeHtml(option)}" ${option === selectedLabel ? 'selected' : ''}>${escapeHtml(option)}</option>`).join('')}
                    </select>
                  </label>
                  <label class="admin-hype-row__custom" data-hype-custom-wrap ${selectedLabel === 'Custom Label' ? '' : 'hidden'}>Custom text
                    <input class="admin-input" name="hypeCustomLabel-${productId}" maxlength="60" value="${escapeHtml(existing?.customLabel || '')}" placeholder="Short label" />
                  </label>
                </div>
              `;
            }).join('')}
          </div>
        </form>
      `,
      footer: '<button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button><button class="admin-btn admin-btn--primary" type="button" data-action="save-hype-config">Save</button>',
    });
  }

  function filterProducts() {
    const query = state.productsSearch.trim().toLowerCase();
    return [...state.products]
      .filter((product) => {
        const matchesQuery =
          !query ||
          [product.name, product.sku, product.category, product.description]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(query));
        const matchesCategory = state.productsCategory === 'all' || String(product.categoryId) === String(state.productsCategory);
        const matchesStatus = state.productsStatus === 'all' || product.status === state.productsStatus;
        return matchesQuery && matchesCategory && matchesStatus;
      })
      .sort((a, b) => {
        switch (state.productsSort) {
          case 'price-asc':
            return a.price - b.price;
          case 'price-desc':
            return b.price - a.price;
          case 'stock-low':
            return a.stock - b.stock;
          case 'featured':
            return Number(b.featured) - Number(a.featured) || b.sales - a.sales;
          case 'newest':
          default:
            return String(b.createdAt).localeCompare(String(a.createdAt));
        }
      });
  }

  function renderBulkProductEditModal() {
    const selected = selectedProductsOnPage();
    if (!selected.length) {
      toast('Select products', 'Select at least one product before editing.', 'warning');
      return;
    }
    // A single selected product should use the complete product editor. Keep
    // the table editor for multi-select updates, while combo rows continue to
    // open their dedicated editor with component products and stock fields.
    if (selected.length === 1) {
      if (selected[0].isCombo) {
        renderComboFormModal([], selected[0]);
      } else {
        renderEntityFormModal('product', selected[0]);
      }
      return;
    }
    openModal({
      title: 'Edit selected products',
      subtitle: `${selected.length} product${selected.length === 1 ? '' : 's'} selected`,
      body: `
        <form class="admin-form" data-bulk-edit-form>
          <p class="admin-table__muted" style="margin:0 0 14px;">Choose the rows to update, then change the product name, SKU, price, or stock.</p>
          <div class="admin-table-wrap">
            <table class="admin-table">
              <thead><tr><th><input type="checkbox" data-bulk-edit-select-all checked aria-label="Select all products to edit" /></th><th>Product</th><th>Name</th><th>SKU</th><th>Price (rupees)</th><th>Stock</th></tr></thead>
              <tbody>
                ${selected.map((product) => `
                  <tr>
                    <td><input type="checkbox" name="productId" value="${product.id}" checked /></td>
                    <td><strong>${escapeHtml(product.name)}</strong><br><span class="admin-table__muted">${escapeHtml(product.variantLabel || 'Default variant')}</span></td>
                    <td><input class="admin-input" name="name-${product.id}" value="${escapeHtml(product.name)}" /></td>
                    <td><input class="admin-input" name="sku-${product.id}" value="${escapeHtml(product.sku)}" /></td>
                    <td><input class="admin-input" name="price-${product.id}" type="number" min="0" step="1" value="${escapeHtml(Number(product.price || 0))}" /></td>
                    <td><input class="admin-input" name="stock-${product.id}" type="number" min="0" step="1" value="${escapeHtml(Number(product.stock || 0))}" /></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </form>
      `,
      footer: '<button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button><button class="admin-btn admin-btn--primary" type="button" data-action="save-bulk-product-edit">Save changes</button>',
      size: 'xl',
    });
    const form = els.adminModalDialog.querySelector('[data-bulk-edit-form]');
    els.adminModalDialog.querySelector('[data-bulk-edit-select-all]')?.addEventListener('change', (event) => {
      form?.querySelectorAll('input[name="productId"]').forEach((checkbox) => { checkbox.checked = event.target.checked; });
    });
  }

  function renderProducts() {
    const filtered = filterProducts();
    const pageSize = 5;
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (state.productsPage > totalPages) state.productsPage = totalPages;
    const start = (state.productsPage - 1) * pageSize;
    const pageItems = filtered.slice(start, start + pageSize);
    const selectedCount = state.selectedProductIds.length;
    const selectedProducts = selectedProductsOnPage();
    const selectedAreArchived = selectedCount > 0 && selectedProducts.length > 0 && selectedProducts.every((product) => product.archived);
    const lowStockCount = getLowStockProducts(filtered).length;

    els.productsView.innerHTML = `
      <section class="admin-section">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Product Management</h2>
            <p class="admin-section__desc">Search, sort, duplicate, archive, and edit the merchandise catalog.</p>
          </div>
        </div>
        <div class="admin-section__body">
          <div class="admin-toolbar">
            <div class="admin-toolbar__group" style="flex:1 1 420px;">
              <input class="admin-input" data-input="productsSearch" value="${escapeHtml(state.productsSearch)}" placeholder="Search products, SKU, category, description" />
              <select class="admin-select" data-input="productsCategory">
                <option value="all">All categories</option>
                ${state.categories.map((category) => `<option value="${category.id}" ${String(state.productsCategory) === String(category.id) ? 'selected' : ''}>${escapeHtml(category.name)}</option>`).join('')}
              </select>
              <select class="admin-select" data-input="productsStatus">
                <option value="all">All statuses</option>
                <option value="published" ${state.productsStatus === 'published' ? 'selected' : ''}>Published</option>
                <option value="draft" ${state.productsStatus === 'draft' ? 'selected' : ''}>Draft</option>
                <option value="archived" ${state.productsStatus === 'archived' ? 'selected' : ''}>Archived</option>
              </select>
              <select class="admin-select" data-input="productsSort">
                <option value="newest" ${state.productsSort === 'newest' ? 'selected' : ''}>Newest first</option>
                <option value="featured" ${state.productsSort === 'featured' ? 'selected' : ''}>Featured first</option>
                <option value="price-asc" ${state.productsSort === 'price-asc' ? 'selected' : ''}>Price low to high</option>
                <option value="price-desc" ${state.productsSort === 'price-desc' ? 'selected' : ''}>Price high to low</option>
                <option value="stock-low" ${state.productsSort === 'stock-low' ? 'selected' : ''}>Stock low to high</option>
              </select>
            </div>
            <div class="admin-toolbar__group">
              <button class="admin-btn admin-btn--soft" type="button" data-action="open-product-modal">Add Product</button>
              <button class="admin-btn admin-btn--primary" type="button" data-action="open-combo-modal">+ Create Combo</button>
              <button class="admin-btn admin-btn--ghost" type="button" data-action="bulk-combo-on" ${selectedCount ? '' : 'disabled'}>Add Selected to Combo</button>
            </div>
          </div>

          <div class="admin-grid admin-grid--stats admin-product-kpis" style="margin-bottom:18px;">
            ${[
              { label: 'Products in view', value: filtered.length, note: 'Matching current filters', trend: '+8%', up: true },
              { label: 'Low stock', value: lowStockCount, note: filtered.some((p) => Number(p.blockedOrdersCount || 0) > 0) ? `${filtered.reduce((sum, p) => sum + Number(p.blockedOrdersCount || 0), 0)} order(s) blocked` : `At or below ${LOW_STOCK_THRESHOLD} units remaining`, trend: '-2%', up: false },
              { label: 'Archived', value: state.products.filter((product) => product.archived).length, note: 'Hidden from storefront', trend: '+1%', up: true },
              { label: 'Combo products', value: new Set(state.products.filter((product) => product.isCombo).map((product) => Number(product.parentProductId || product.productId || product.id))).size, note: 'Published combo cards', trend: '+1%', up: true },
            ].map((item) => `
              <article class="admin-stat">
                <div class="admin-stat__top">
                  <div>
                    <p class="admin-stat__label">${escapeHtml(item.label)}</p>
                    <p class="admin-stat__value">${escapeHtml(item.value)}</p>
                  </div>
                  <span class="admin-stat__trend ${item.up ? 'admin-stat__trend--up' : 'admin-stat__trend--down'}">${item.trend}</span>
                </div>
                <p class="admin-stat__note">${escapeHtml(item.note)}</p>
              </article>
            `).join('')}
          </div>

          <div class="admin-combo-guide" role="note">
            <strong>How to create and manage combo products</strong>
            <ol>
              <li>Click <em>+ Create Combo</em> above (or select product variants with checkboxes and click <em>Add Selected to Combo</em>).</li>
              <li>Set the combo name, overall selling price, stock, and check which products to include.</li>
              <li>The combo appears here as its own product and on the customer merch page.</li>
              <li>Click <em>Edit Combo</em> on any combo row at any time to modify its price, stock, components, or details.</li>
            </ol>
          </div>

          ${selectedCount ? `<div class="admin-toolbar" style="margin:0 0 14px;"><strong>${selectedCount} selected</strong><span class="admin-table__muted">Bulk actions available</span></div>` : ''}

          <div class="admin-table-wrap">
            <div class="admin-toolbar" style="justify-content:flex-end;margin:0 0 12px;">
              <span class="admin-table__muted" style="margin-right:auto;">${selectedCount ? `${selectedCount} selected` : 'Select products to manage them'}</span>
              <button class="admin-btn admin-btn--ghost" type="button" data-action="bulk-edit" ${selectedCount ? '' : 'disabled'}>Edit</button>
              <button class="admin-btn admin-btn--ghost" type="button" data-action="bulk-archive" ${selectedCount ? '' : 'disabled'}>${selectedAreArchived ? 'Restore' : 'Archive'}</button>
              <button class="admin-btn admin-btn--danger" type="button" data-action="bulk-delete" ${selectedCount ? '' : 'disabled'}>Delete</button>
            </div>
            <table class="admin-table">
              <thead>
                <tr>
                  <th><input type="checkbox" data-action="toggle-product-page-selection" ${pageItems.length && pageItems.every((item) => state.selectedProductIds.includes(item.id)) ? 'checked' : ''} /></th>
                  <th>Image</th>
                  <th>Product</th>
                  <th>Variant</th>
                  <th>SKU</th>
                  <th>Category</th>
                  <th>Price</th>
                  <th>Stock</th>
                  <th>Status</th>
                  <th>Created Date</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${pageItems.map((product) => `
                  <tr>
                    <td><input type="checkbox" data-action="toggle-product-selection" data-id="${product.id}" ${state.selectedProductIds.includes(product.id) ? 'checked' : ''} /></td>
                    <td><img class="admin-thumb" src="${escapeHtml(product.imageUrl || product.image || getProductFallbackImage(product))}" alt="${escapeHtml(product.name)}" onerror="this.onerror=null;this.src='${escapeHtml(getProductFallbackImage(product))}';" /></td>
                    <td>
                      <strong>${escapeHtml(product.name)}</strong>
                      ${product.isCombo ? `<span class="admin-badge admin-badge--primary" style="margin-left:6px;font-size:10px;text-transform:uppercase;padding:2px 6px;">Combo</span>` : ''}
                      <br><span class="admin-table__muted">${escapeHtml(product.description)}</span>
                      ${product.isCombo && Array.isArray(product.comboItems) && product.comboItems.length ? `
                        <br><span class="admin-table__muted" style="font-size:11.5px;color:var(--admin-primary,#b85d32);"><strong>Included:</strong> ${escapeHtml(product.comboItems.map((item) => item.productName || item.name).join(' + '))}</span>
                      ` : ''}
                    </td>
                    <td>${escapeHtml(product.variantLabel || 'Default variant')}</td>
                    <td>${escapeHtml(product.sku)}</td>
                    <td>${escapeHtml(product.isCombo ? 'Combos & Bundles' : product.category)}</td>
                    <td><strong>${escapeHtml(product.priceLabel || catalogPrice(product.price))}</strong></td>
                    <td>
                      <strong class="${getStockClass(product)}">${formatCount(product.stock)}</strong>
                      ${Number(product.blockedOrdersCount || 0) > 0 ? `
                        <br><span class="admin-badge admin-badge--danger" style="font-size:9.5px;padding:1px 4px;margin-top:2px;display:inline-block;" title="${product.blockedOrdersCount} order(s) blocked by stock shortage">⚠️ ${product.blockedOrdersCount} blocked</span>
                      ` : (product.netAvailableStock != null && product.netAvailableStock < product.stock) ? `
                        <br><span class="admin-table__muted" style="font-size:9.5px;" title="Net stock available for new orders">${formatCount(product.netAvailableStock)} avail</span>
                      ` : ''}
                    </td>
                    <td><span class="admin-badge ${statusClass(product.status)}">${escapeHtml(getStatusLabel(product.status))}</span></td>
                    <td>${escapeHtml(dateLabel(product.createdAt))}</td>
                    <td>
                      <div class="admin-actions">
                        <button class="admin-action-link ${product.isCombo ? 'admin-action-link--primary' : ''}" type="button" data-action="${product.isCombo ? 'edit-combo' : 'edit-product'}" data-id="${product.id}" data-product-id="${product.productId || product.id}">
                          ${product.isCombo ? 'Edit Combo' : 'Edit'}
                        </button>
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>

          <div class="admin-toolbar" style="margin-top:16px;">
            <span class="admin-table__muted">Page ${state.productsPage} of ${totalPages}</span>
            <div class="admin-toolbar__group">
              <button class="admin-btn admin-btn--ghost" type="button" data-action="products-prev" ${state.productsPage <= 1 ? 'disabled' : ''}>Previous</button>
              <button class="admin-btn admin-btn--ghost" type="button" data-action="products-next" ${state.productsPage >= totalPages ? 'disabled' : ''}>Next</button>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function renderTrash() {
    const trashItems = state.trashProducts.flatMap((product) => [
      ...(product.isDeleted ? [{ ...product, trashType: 'product', trashId: Number(product.id) }] : []),
      ...(product.isDeleted ? [] : (product.variants || []).filter((variant) => variant.deletedAt).map((variant) => ({
        ...product,
        ...variant,
        trashType: 'variant',
        trashId: Number(variant.id),
        parentProductId: Number(product.id),
        productName: product.name,
        image: product.image || product.imageUrl,
        deletedBy: variant.deletedBy,
        deletedAt: variant.deletedAt,
      }))),
    ]);
    const pageSize = 5;
    const totalPages = Math.max(1, Math.ceil(trashItems.length / pageSize));
    if (state.trashProductsPage > totalPages) state.trashProductsPage = totalPages;
    const start = (state.trashProductsPage - 1) * pageSize;
    const pageItems = trashItems.slice(start, start + pageSize);
    const selectedCount = state.selectedTrashProductIds.length + state.selectedTrashVariantIds.length;
    const isSelected = (item) => item.trashType === 'variant'
      ? state.selectedTrashVariantIds.includes(item.trashId)
      : state.selectedTrashProductIds.includes(item.trashId);
    const pageSelected = pageItems.length > 0 && pageItems.every(isSelected);

    els.trashView.innerHTML = `
      <section class="admin-section">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Deleted Products</h2>
            <p class="admin-section__desc">Deleted products remain recoverable here with their original IDs, variants, prices, inventory, and image references.</p>
          </div>
          <span class="admin-chip">${trashItems.length} in Bin</span>
        </div>
        <div class="admin-section__body">
          <div class="admin-toolbar">
            <span class="admin-table__muted">${selectedCount ? `${selectedCount} selected` : 'Select deleted products to restore or permanently delete'}</span>
            <div class="admin-toolbar__group">
              <button class="admin-btn admin-btn--soft" type="button" data-action="bulk-restore-trash" ${selectedCount ? '' : 'disabled'}>Restore Selected</button>
              <button class="admin-btn admin-btn--danger" type="button" data-action="bulk-permanent-delete-trash" ${selectedCount ? '' : 'disabled'}>Delete Permanently</button>
            </div>
          </div>
          ${state.trashLoading ? '<p class="admin-table__muted">Loading Bin...</p>' : pageItems.length ? `
            <div class="admin-table-wrap">
              <table class="admin-table">
                <thead><tr>
                  <th><input type="checkbox" data-action="toggle-trash-page-selection" ${pageSelected ? 'checked' : ''} aria-label="Select all Bin items on this page" /></th>
                  <th>Image</th><th>Product</th><th>Variants</th><th>Price</th><th>Deleted By</th><th>Deleted Date</th><th>Actions</th>
                </tr></thead>
                <tbody>${pageItems.map((product) => `
                  <tr>
                    <td><input type="checkbox" data-action="toggle-trash-selection" data-id="${product.trashId}" data-trash-type="${product.trashType}" ${isSelected(product) ? 'checked' : ''} aria-label="Select ${escapeHtml(product.name)}" /></td>
                    <td><img class="admin-thumb" src="${escapeHtml(normalizeAdminImageUrl(product.imageUrl || product.image, getProductFallbackImage(product)))}" alt="${escapeHtml(product.name)}" /></td>
                    <td><strong>${escapeHtml(product.trashType === 'variant' ? `${product.name} · ${product.variantLabel || [product.size, product.color].filter(Boolean).join(' / ') || 'Variant'}` : product.name)}</strong><br><span class="admin-table__muted">${product.trashType === 'variant' ? `Variant ID ${escapeHtml(product.trashId)} · Product ID ${escapeHtml(product.parentProductId)}` : `Product ID ${escapeHtml(product.id)} · ${escapeHtml(product.slug)}`}</span></td>
                    <td>${product.trashType === 'variant' ? escapeHtml(product.sku || '-') : `${escapeHtml(product.variantCount || 0)}<br><span class="admin-table__muted">${escapeHtml((product.variants || []).slice(0, 3).map((variant) => variant.sku).filter(Boolean).join(', '))}${(product.variants || []).length > 3 ? '…' : ''}</span>`}</td>
                    <td>${escapeHtml(product.priceLabel || catalogPrice(product.price))}</td>
                    <td>${escapeHtml(product.deletedBy || 'Admin')}</td>
                    <td>${escapeHtml(dateLabel(product.deletedAt))}</td>
                    <td><div class="admin-actions"><button class="admin-action-link" type="button" data-action="restore-trash-${product.trashType}" data-id="${product.trashId}">Restore</button><button class="admin-action-link admin-action-link--danger" type="button" data-action="permanent-delete-trash-${product.trashType}" data-id="${product.trashId}">Delete permanently</button></div></td>
                  </tr>
                `).join('')}</tbody>
              </table>
            </div>
            <div class="admin-toolbar" style="margin-top:16px;"><span class="admin-table__muted">Page ${state.trashProductsPage} of ${totalPages}</span><div class="admin-toolbar__group"><button class="admin-btn admin-btn--ghost" type="button" data-action="trash-prev" ${state.trashProductsPage <= 1 ? 'disabled' : ''}>Previous</button><button class="admin-btn admin-btn--ghost" type="button" data-action="trash-next" ${state.trashProductsPage >= totalPages ? 'disabled' : ''}>Next</button></div></div>
          ` : '<p class="admin-table__muted">Bin is empty.</p>'}
        </div>
      </section>
    `;
  }

  function renderCategories() {
    els.categoriesView.innerHTML = `
      <section class="admin-section">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Categories</h2>
            <p class="admin-section__desc">Group the merch line into clean collections and keep activity toggles simple.</p>
          </div>
        </div>
        <div class="admin-section__body">
          <div class="admin-toolbar">
            <div class="admin-chip-row">
              <span class="admin-chip is-active">All Categories</span>
              <span class="admin-chip">Active</span>
              <span class="admin-chip">Inactive</span>
            </div>
            <button class="admin-btn admin-btn--soft" type="button" data-action="open-category-modal">Add Category</button>
          </div>

          <div class="admin-card-grid admin-card-grid--3">
            ${state.categories.map((category) => `
              <article class="admin-card">
                <div class="admin-card__head">
                  <div class="admin-list__item-head">
                    <div>
                      <h3 class="admin-card__title">${escapeHtml(category.name)}</h3>
                      <p class="admin-card__sub">${escapeHtml(category.description)}</p>
                    </div>
                    <span class="admin-badge ${category.active ? 'admin-badge--active' : 'admin-badge--inactive'}">${category.active ? 'Active' : 'Inactive'}</span>
                  </div>
                </div>
                <div class="admin-card__body">
                  <div class="admin-chip-row" style="margin-bottom:12px;">
                    <span class="admin-chip">${escapeHtml(category.productCount)} products</span>
                    <span class="admin-chip">${escapeHtml(category.slug)}</span>
                  </div>
                  <div class="admin-actions">
                    <button class="admin-action-link" type="button" data-action="edit-category" data-id="${category.id}">Edit</button>
                    <button class="admin-action-link" type="button" data-action="toggle-category" data-id="${category.id}">${category.active ? 'Deactivate' : 'Activate'}</button>
                    <button class="admin-action-link" type="button" data-action="delete-category" data-id="${category.id}">Delete</button>
                  </div>
                </div>
              </article>
            `).join('')}
          </div>
        </div>
      </section>
    `;
  }

  function getOrderCreatedAt(order) {
    const rawValue = order?.createdAt ?? order?.created_at ?? order?.orderDate ?? order?.date ?? '';
    const raw = String(rawValue).trim();
    if (!raw) return new Date('invalid');
    return parseAppTimestamp(raw);
  }

  function filteredOrders() {
    const query = state.ordersSearch.trim().toLowerCase();
    const todayStart = new Date(`${toISODate(today)}T00:00:00`);
    const tomorrowStart = new Date(todayStart);
    tomorrowStart.setDate(tomorrowStart.getDate() + 1);
    const rangeStart = state.ordersAppliedDateFrom ? new Date(`${state.ordersAppliedDateFrom}T00:00:00`) : null;
    const rangeEnd = state.ordersAppliedDateTo ? new Date(`${state.ordersAppliedDateTo}T00:00:00`) : null;
    if (rangeEnd) rangeEnd.setDate(rangeEnd.getDate() + 1);

    return [...(Array.isArray(state.orders) ? state.orders : [])].filter((order) => {
      if (!order || typeof order !== 'object') return false;
      if (!state.ordersAuditMode) {
        if (isTestMerchOrderRecord(order)) return false;

        const paymentStatus = String(order.paymentStatus || order.payment_status || '').toLowerCase();
        const isPaid = ['paid', 'cod_pending', 'refunded'].includes(paymentStatus);
        if (!isPaid) return false;
      }

      const isTodayFilter = state.ordersStatus === 'today' || Boolean(state.ordersTodayOnly);
      let matchesStatus = false;
      if (state.ordersStatus === 'all' || isTodayFilter) {
        matchesStatus = true;
      } else if (state.ordersStatus === 'stock_shortage') {
        matchesStatus = isOrderStockShortageActionRequired(order);
      } else if (state.ordersStatus === 'processing') {
        const norm = String(order.status || '').toLowerCase();
        matchesStatus = !isOrderStockShortageActionRequired(order) && (norm === 'processing' || isOrderAwaitingRestock(order));
      } else if (state.ordersStatus === 'pending') {
        const normStatus = String(order.status || '').toLowerCase();
        const normPayment = String(order.paymentStatus || order.payment_status || '').toLowerCase();
        matchesStatus = normStatus === 'pending' || normPayment === 'pending';
      } else {
        matchesStatus = String(order.status || '').toLowerCase() === String(state.ordersStatus || '').toLowerCase();
      }
      const matchesQuery =
        !query ||
        [order.orderNumber, order.customerName, hasRealEmail(order.email) ? order.email : '', order.phone]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(query));
      const createdAt = getOrderCreatedAt(order);
      const matchesToday = !isTodayFilter || (createdAt >= todayStart && createdAt < tomorrowStart);
      const matchesFrom = !rangeStart || (createdAt >= rangeStart);
      const matchesTo = !rangeEnd || (createdAt < rangeEnd);
      return matchesStatus && matchesQuery && matchesToday && matchesFrom && matchesTo;
    });
  }

  function renderOrderDetail(order) {
    if (!order) {
      return `<p class="admin-table__muted">Select an order to inspect details.</p>`;
    }
    const isShortageActionRequired = isOrderStockShortageActionRequired(order);
    const isAwaitingRestock = isOrderAwaitingRestock(order);
    const hasHistoricalShortage = Boolean(order.hasStockShortage || order.status === 'stock_shortage' || (Array.isArray(order.stockShortages) && order.stockShortages.length > 0));
    const isShortageCardVisible = isShortageActionRequired || isAwaitingRestock || (hasHistoricalShortage && order.fulfillmentStatus === 'ready_to_fulfill' && !order.isFulfillmentBlocked);
    const displayStatus = isShortageActionRequired ? 'stock_shortage' : order.status;
    const fulfillmentLabel = getFulfillmentStatusLabel(order.fulfillmentStatus, order);
    const fulfillmentClass = getFulfillmentBadgeClass(order.fulfillmentStatus, order);
    return `
      <div class="admin-list">
        <div class="admin-list__item">
          <div class="admin-list__item-head" style="flex-wrap:wrap;gap:8px;">
            <div style="min-width:0;flex:1 1 140px;">
              <p class="admin-list__item-title" style="word-break:break-word;">${escapeHtml(order.orderNumber)}</p>
              <p class="admin-list__item-sub" style="word-break:break-word;">${escapeHtml(order.customerName)}${hasRealEmail(order.email) ? ` - ${escapeHtml(order.email)}` : ''}</p>
            </div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
              <span class="admin-badge ${statusClass(displayStatus)}" style="white-space:normal;text-align:center;max-width:100%;">${escapeHtml(getStatusLabel(displayStatus))}</span>
              ${order.isInternalTest ? `<span class="admin-badge admin-badge--danger" style="font-size:10px;">INTERNAL TEST</span>` : ''}
              ${String(order.razorpayMode || '').toLowerCase() === 'test' ? `<span class="admin-badge admin-badge--danger" style="font-size:10px;">RAZORPAY TEST</span>` : ''}
              ${order.fulfillmentStatus || isAwaitingRestock ? `
                <span class="admin-badge ${fulfillmentClass}" style="font-size:10px;">${escapeHtml(fulfillmentLabel)}</span>
              ` : ''}
            </div>
          </div>
          <div style="margin-top:8px;padding-top:8px;border-top:1px dashed rgba(0,0,0,0.08);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="admin-table__muted" style="font-size:11px;">
              ${order.isInternalTest
                ? `Audit: Marked internal test${order.internalTestReason ? ` — "${escapeHtml(order.internalTestReason)}"` : ''}${order.internalTestMarkedBy ? ` by ${escapeHtml(order.internalTestMarkedBy)}` : ''}`
                : 'Audit: Regular customer order record'}
            </span>
            <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="toggle-order-internal-test" data-id="${order.id}" style="font-size:11px;padding:3px 8px;">
              ${order.isInternalTest ? 'Unmark Internal Test' : 'Mark as Internal Test'}
            </button>
          </div>
        </div>
        ${isShortageCardVisible ? `
          <div class="admin-list__item admin-stock-shortage-card" style="${isAwaitingRestock ? 'border-left-color:#d97706;background:rgba(217,119,6,0.04);' : (order.fulfillmentStatus === 'ready_to_fulfill' ? 'border-left-color:#10b981;background:rgba(16,185,129,0.04);' : '')}">
            <div class="admin-stock-shortage-card__head">
              <div class="admin-stock-shortage-card__title-row">
                <p class="admin-stock-shortage-card__title" style="${isAwaitingRestock ? 'color:#b45309;' : (order.fulfillmentStatus === 'ready_to_fulfill' ? 'color:#047857;' : '')}">
                  <span>${isAwaitingRestock ? '⏳ CUSTOMER NOTIFIED — AWAITING RESTOCK' : (order.fulfillmentStatus === 'ready_to_fulfill' ? '✓ STOCK ALLOCATED — READY TO FULFILL' : '⚠️ STOCK SHORTAGE — FULFILMENT PENDING')}</span>
                </p>
                <div class="admin-stock-shortage-card__badges">
                  ${isShortageActionRequired ? `
                    <span class="admin-badge admin-badge--stock-shortage">ACTION REQUIRED</span>
                  ` : isAwaitingRestock ? `
                    <span class="admin-badge admin-badge--awaiting-restock">Awaiting Restock</span>
                  ` : `
                    <span class="admin-badge admin-badge--ready-to-fulfill">Ready to Fulfill</span>
                  `}
                  ${order.stockShortageReviewStatus ? `
                    <span class="admin-badge ${shortageReviewBadgeClass(order.stockShortageReviewStatus)}">${escapeHtml(getShortageReviewStatusLabel(order.stockShortageReviewStatus))}</span>
                  ` : ''}
                  ${order.stockShortageCommunicationStatus === 'sent' || (Array.isArray(order.stockShortages) && order.stockShortages.length && order.stockShortages.every((s) => s.customerCommunicationStatus === 'sent')) ? `
                    <span class="admin-badge admin-badge--success" style="font-size:10px;">✉️ Customer Notified</span>
                  ` : order.stockShortageCommunicationStatus === 'failed' || (Array.isArray(order.stockShortages) && order.stockShortages.some((s) => s.customerCommunicationStatus === 'failed')) ? `
                    <span class="admin-badge admin-badge--danger" style="font-size:10px;">⚠️ Email Failed</span>
                  ` : `
                    <span class="admin-badge admin-badge--pending" style="font-size:10px;">⏳ Email Pending</span>
                  `}
                </div>
              </div>
              <p class="admin-stock-shortage-card__desc">
                ${isAwaitingRestock
                  ? 'Customer was notified of fulfillment delay. Fulfillment is paused until physical stock is replenished and allocated.'
                  : (order.fulfillmentStatus === 'ready_to_fulfill'
                    ? 'Physical stock has been replenished and allocated to this order in FIFO order. The order is now ready for dispatch.'
                    : 'This verified paid order is currently blocked from fulfilment due to insufficient stock. Please review and send customer delay notification.')}
              </p>
            </div>

            <div class="admin-stock-shortage-card__items">
              ${Array.isArray(order.stockShortages) && order.stockShortages.length ? order.stockShortages.map((s) => `
                <div class="admin-stock-shortage-item">
                  <div class="admin-stock-shortage-item__head">
                    <strong class="admin-stock-shortage-item__name">${escapeHtml(s.productName)}</strong>
                    <div class="admin-stock-shortage-item__badges">
                      <span class="admin-badge ${shortageReviewBadgeClass(s.reviewStatus)}" style="font-size:9.5px;">${escapeHtml(getShortageReviewStatusLabel(s.reviewStatus))}</span>
                      ${s.customerCommunicationStatus === 'sent' ? `<span class="admin-badge admin-badge--success" style="font-size:9.5px;">✉️ Sent</span>` : (s.customerCommunicationStatus === 'failed' ? `<span class="admin-badge admin-badge--danger" style="font-size:9.5px;">⚠️ Failed</span>` : '')}
                    </div>
                  </div>
                  <div class="admin-stock-shortage-item__variant">(${escapeHtml(s.variantLabel || 'Default')})</div>
                  <div class="admin-stock-shortage-item__meta-row">
                    <span class="admin-stock-shortage-meta-pill"><span>SKU:</span> <code>${escapeHtml(s.sku || 'N/A')}</code></span>
                    <span class="admin-stock-shortage-meta-pill"><span>Ordered:</span> <strong>${s.orderedQuantity}</strong></span>
                    <span class="admin-stock-shortage-meta-pill"><span>Available:</span> <strong style="${(s.currentStock != null ? s.currentStock : s.availableStock) <= 0 ? 'color:#cf1322;' : ''}">${s.currentStock != null ? s.currentStock : s.availableStock}</strong></span>
                  </div>
                  <div class="admin-stock-shortage-item__reason">
                    <strong>Shortage Reason:</strong> ${escapeHtml(s.reason)}
                  </div>
                  <div class="admin-stock-shortage-item__delivery-box">
                    <strong>📅 Customer Estimated Delivery:</strong> ${s.revisedDeliveryEstimate ? `<strong>${escapeHtml(s.revisedDeliveryEstimate)}</strong>` : '<span class="admin-table__muted"><em>Not yet determined</em></span>'}
                  </div>
                  ${s.internalDelayNote ? `
                    <div class="admin-stock-shortage-item__internal-box">
                      <strong>🔒 Internal Delay Note (Staff Only):</strong>
                      <div style="margin-top:2px;color:#595959;">${escapeHtml(s.internalDelayNote)}</div>
                    </div>
                  ` : ''}
                  ${s.reviewedBy ? `
                    <div class="admin-stock-shortage-item__audit">Reviewed by ${escapeHtml(s.reviewedBy)}${s.reviewedAt ? ` on ${escapeHtml(dateLabel(s.reviewedAt))}` : ''}</div>
                  ` : ''}
                  ${s.customerCommunicatedAt ? `
                    <div class="admin-stock-shortage-item__sent-box">
                      <div>✉️ <strong>Delay notification sent</strong> to <code>${escapeHtml(s.customerCommunicationSentTo || order.email)}</code> on ${escapeHtml(dateLabel(s.customerCommunicatedAt))}</div>
                      ${s.compensationCouponCode ? `
                        <div style="margin-top:2px;font-weight:600;">
                          🎁 Courtesy Coupon: <code style="padding:1px 4px;background:#fff;border:1px solid #52c41a;border-radius:3px;color:#237804;">${escapeHtml(s.compensationCouponCode)}</code> (${escapeHtml(s.compensationCouponBenefit || '')})
                        </div>
                      ` : `
                        <div style="margin-top:2px;color:#595959;">
                          <em>No coupon was attached (apology notification only)</em>
                        </div>
                      `}
                      ${s.communicationAuthorizedBy ? `
                        <div style="margin-top:2px;color:#8c8c8c;">
                          Authorized by: ${escapeHtml(s.communicationAuthorizedBy)}
                          ${s.resendReason ? ` &middot; Reason: "${escapeHtml(s.resendReason)}"` : ''}
                        </div>
                      ` : ''}
                    </div>
                  ` : ''}
                  ${s.customerCommunicationError ? `<div style="font-size:10px;color:#cf1322;word-break:break-word;">⚠️ Email delivery error: ${escapeHtml(s.customerCommunicationError)}</div>` : ''}
                </div>
              `).join('') : `
                <div class="admin-stock-shortage-item">
                  <div class="admin-stock-shortage-item__reason">
                    <strong>Shortage Reason:</strong> Required stock is unavailable for fulfillment
                  </div>
                </div>
              `}
            </div>

            <div class="admin-stock-shortage-card__actions">
              ${order.stockShortageCommunicationStatus === 'sent' || (Array.isArray(order.stockShortages) && order.stockShortages.length && order.stockShortages.every((s) => s.customerCommunicationStatus === 'sent')) ? `
                <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="open-stock-shortage-email-modal" data-order-id="${order.id}">✉️ View Sent Delay Email & Manage Delay</button>
              ` : order.stockShortageCommunicationStatus === 'failed' || (Array.isArray(order.stockShortages) && order.stockShortages.some((s) => s.customerCommunicationStatus === 'failed')) ? `
                <button class="admin-btn admin-btn--danger admin-btn--sm" type="button" data-action="open-stock-shortage-email-modal" data-order-id="${order.id}">⚠️ Retry Customer Delay Email & Manage Delay</button>
              ` : `
                <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="open-stock-shortage-email-modal" data-order-id="${order.id}">✉️ Manage Delay & Customer Communication</button>
              `}
              <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="resolve-stock-shortage" data-order-id="${order.id}">✓ Resolve Stock Shortage</button>
            </div>
          </div>
        ` : `
          ${(order.paymentStatus === 'paid' || (order.paymentMethod && order.paymentMethod.toLowerCase() === 'cod')) && !['shipped', 'delivered', 'cancelled', 'returned'].includes(order.status) ? `
            <div style="margin: 6px 0;">
              <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="flag-stock-shortage" data-order-id="${order.id}">⚠️ Flag Stock Shortage</button>
            </div>
          ` : ''}
        `}
        <div class="admin-list__item">
          <p class="admin-list__item-title">Customer Information</p>
          <p class="admin-list__item-sub">${escapeHtml(order.customerName)}<br>${escapeHtml(displayEmail(order.email))}<br>${escapeHtml(order.phone)}</p>
        </div>
        <div class="admin-list__item">
          <p class="admin-list__item-title">Shipping Address</p>
          <p class="admin-list__item-sub">${escapeHtml(order.shippingAddress)}</p>
        </div>
        <div class="admin-list__item">
          <p class="admin-list__item-title">Billing Address</p>
          <p class="admin-list__item-sub">${escapeHtml(order.billingAddress)}</p>
        </div>
        <div class="admin-list__item">
          <p class="admin-list__item-title">Ordered Products</p>
          <div class="admin-list">
            ${order.items.map((item) => `
              <div class="admin-list__item" style="padding:10px 12px;${item.hasShortage || (item.deficitQuantity && item.deficitQuantity > 0) ? 'border-left:3px solid #cf1322;background:rgba(207,19,34,0.03);' : ''}">
                <div class="admin-list__item-head">
                  <div>
                    <p class="admin-list__item-title">${escapeHtml(item.name)} ${item.variantLabel ? `(${escapeHtml(item.variantLabel)})` : ''}</p>
                    <p class="admin-list__item-sub">
                      SKU: <code>${escapeHtml(item.sku || 'N/A')}</code> &middot; Qty ${escapeHtml(item.qty)}
                      ${item.allocatedQuantity != null ? ` &middot; Allocated: <strong>${escapeHtml(item.allocatedQuantity)}/${escapeHtml(item.qty)}</strong>` : ''}
                      ${item.availableStock != null ? ` &middot; On hand: <strong>${escapeHtml(item.availableStock)}</strong>` : ''}
                      ${item.deficitQuantity && item.deficitQuantity > 0 ? `<br><strong style="color:#cf1322;">⚠️ Shortage Deficit: ${escapeHtml(item.deficitQuantity)} unit(s)</strong>` : ''}
                      ${item.hasShortage && (!item.deficitQuantity || item.deficitQuantity <= 0) ? `<br><strong style="color:#cf1322;">⚠️ Shortage: ${escapeHtml(item.shortageReason || 'Stock unavailable')}</strong>` : ''}
                    </p>
                  </div>
                  <strong>${escapeHtml(money(item.price))}</strong>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
        <div class="admin-list__item">
          <p class="admin-list__item-title">Payment and Shipping</p>
          <p class="admin-list__item-sub">
            Payment: ${escapeHtml(order.paymentMethod.toUpperCase())}<br>
            Payment Status: ${escapeHtml(getStatusLabel(order.paymentStatus))}<br>
            Coupon: ${escapeHtml(order.couponCode || 'None')}<br>
            Coupon Discount: ${escapeHtml(order.couponCode ? money(order.discountAmount) : 'None')}<br>
            Influencer Coupon: ${escapeHtml(order.influencerCoupon || 'None')}<br>
            Tracking: ${escapeHtml(order.trackingNumber || 'Pending')}<br>
            Carrier: ${escapeHtml(order.carrier || 'Not assigned')}
          </p>
        </div>
        <div class="admin-list__item" style="background:rgba(59,130,246,0.06);border:1px solid rgba(59,130,246,0.2);border-radius:10px;padding:12px 14px;margin:10px 0;">
          <div class="admin-list__item-head" style="margin-bottom:6px;display:flex;align-items:center;justify-content:space-between;">
            <p class="admin-list__item-title" style="margin:0;font-size:13px;font-weight:600;display:flex;align-items:center;gap:6px;">
              <span>🚀 Shiprocket Fulfillment</span>
            </p>
            ${order.shiprocketStatus ? `<span class="admin-badge admin-badge--info" style="font-size:10px;text-transform:uppercase;">${escapeHtml(order.shiprocketStatus)}</span>` : ''}
          </div>
          <div class="admin-list__item-sub" style="margin-bottom:10px;font-size:12px;line-height:1.6;">
            ${order.shiprocketOrderId ? `<strong>Shiprocket Order:</strong> ${escapeHtml(order.shiprocketOrderId)}<br>` : ''}
            ${order.shiprocketAwbCode ? `<strong>AWB Code:</strong> <code style="background:rgba(0,0,0,0.06);padding:2px 5px;border-radius:4px;font-weight:600;">${escapeHtml(order.shiprocketAwbCode)}</code> (${escapeHtml(order.shiprocketCourierName || order.carrier || 'Courier')})<br>` : ''}
            ${order.shiprocketPickupToken ? `<strong>Pickup Token:</strong> ${escapeHtml(order.shiprocketPickupToken)}<br>` : ''}
          </div>
          <div class="admin-actions" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
            ${['cancelled', 'returned'].includes(normalizeOrderStatus(order.status)) || String(order.shiprocketStatus || '').toUpperCase() === 'CANCELLED' ? `
              <span class="admin-badge admin-badge--neutral" style="font-size:12px;padding:4px 10px;font-weight:600;">🚫 Cancelled — Shipping Disabled</span>
            ` : !order.shiprocketAwbCode ? `
              ${order.isFulfillmentBlocked || isShortageActionRequired || isAwaitingRestock || ['stock_shortage', 'partially_available', 'needs_review'].includes(order.fulfillmentStatus) ? `
                <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" disabled title="🚫 Shipping blocked: Order has stock shortage or unallocated items" style="opacity:0.5;cursor:not-allowed;">🚫 Ship Blocked (Stock Shortage)</button>
              ` : `
                <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="shiprocket-fulfill" data-id="${order.id}">🚀 Ship with Shiprocket</button>
              `}
            ` : `
              ${order.shiprocketLabelUrl ? `
                <a class="admin-btn admin-btn--soft admin-btn--sm" href="${escapeHtml(order.shiprocketLabelUrl)}" target="_blank" rel="noopener">📄 Print Shipping Label</a>
              ` : `
                <button class="admin-btn admin-btn--soft admin-btn--sm" type="button" data-action="shiprocket-get-label" data-id="${order.id}">📄 Get Shipping Label</button>
              `}
              ${!order.shiprocketPickupToken ? `
                <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="shiprocket-schedule-pickup" data-id="${order.id}">📦 Schedule Pickup</button>
              ` : `
                <span class="admin-badge admin-badge--success" style="font-size:11px;">✓ Pickup Booked</span>
              `}
              <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="shiprocket-track-live" data-id="${order.id}">📍 Live Tracking</button>
            `}
          </div>
        </div>
        <div class="admin-list__item">
          <p class="admin-list__item-title">Invoice &amp; Receipt</p>
          <div class="admin-actions">
            <button class="admin-action-link" type="button" data-action="open-order-invoice" data-id="${order.id}">View Invoice</button>
            <button class="admin-action-link" type="button" data-action="email-order-invoice" data-id="${order.id}">Email Invoice</button>
            <button class="admin-action-link" type="button" data-action="download-order-invoice" data-id="${order.id}">Download PDF</button>
          </div>
        </div>
        <div class="admin-list__item">
          <p class="admin-list__item-title">Order Timeline</p>
          <div class="admin-status-timeline">
            ${order.timeline.map((entry) => `
              <div class="admin-timeline-item">
                <span class="admin-timeline-item__dot"></span>
                <div>
                  <p class="admin-timeline-item__title">${escapeHtml(entry.label)}</p>
                  <p class="admin-timeline-item__text">${escapeHtml(entry.note)} - ${escapeHtml(timeLabel(entry.time))}</p>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;
  }

  function renderOrderEditModal(orders) {
    const selected = Array.isArray(orders) ? orders.filter(Boolean) : [];
    if (!selected.length) {
      toast('Select orders', 'Select at least one order before editing.', 'warning');
      return;
    }
    openModal({
      title: 'Edit selected orders',
      subtitle: `${selected.length} order${selected.length === 1 ? '' : 's'} selected`,
      body: `
        <form class="admin-form" data-order-edit-form>
          <label class="admin-field"><span>Set status for selected orders</span>
            <select class="admin-select" name="status">
              ${Object.keys(ORDER_STATUS_META).map((status) => `<option value="${status}">${escapeHtml(getStatusLabel(status))}</option>`).join('')}
            </select>
          </label>
          <div class="admin-list" style="margin-top:14px;">
            ${selected.map((order) => `<div class="admin-list__item"><div class="admin-list__item-head"><div><strong>${escapeHtml(order.orderNumber || `Order #${order.id}`)}</strong><span class="admin-table__muted">${escapeHtml(order.customerName || '')}</span></div><span class="admin-badge ${statusClass(order.status)}">${escapeHtml(getStatusLabel(order.status))}</span></div></div>`).join('')}
          </div>
          <p class="admin-table__muted" style="margin:14px 0 6px;">Actions apply to every selected order.</p>
          <div class="admin-actions" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div style="display:flex;gap:12px;flex-wrap:wrap;">
              <button class="admin-action-link" type="button" data-action="bulk-order-invoice">Invoice</button>
              <button class="admin-action-link" type="button" data-action="bulk-order-email">Email</button>
              <button class="admin-action-link" type="button" data-action="bulk-order-download">Download / Print</button>
              <button class="admin-action-link" type="button" data-action="bulk-order-cancel">Cancel</button>
              <button class="admin-action-link" type="button" data-action="bulk-order-refund">Refund</button>
            </div>
            <button class="admin-btn admin-btn--danger admin-btn--sm" type="button" data-action="bulk-order-delete">Delete Selected Orders</button>
          </div>
        </form>
      `,
      footer: '<button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Close</button><button class="admin-btn admin-btn--primary" type="button" data-action="save-order-edits">Save status</button>',
      size: 'lg',
    });
  }

  window.__H2MerchAdminPart1 = true;

