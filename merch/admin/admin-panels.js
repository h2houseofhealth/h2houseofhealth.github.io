// Merch Admin Panels: Orders, Customers, Coupons, Influencers, Offers, Reports, Settings, Modals, Data Loaders
'use strict';
  function renderOrders() {
    if (state.ordersLoading) {
      els.ordersView.innerHTML = `
        <section class="admin-section">
          <div class="admin-section__head">
            <div>
              <h2 class="admin-section__title">Orders</h2>
              <p class="admin-section__desc">Loading live merch orders from the database...</p>
            </div>
          </div>
          <div class="admin-section__body">
            ${renderEmptyState('Loading orders', 'Pulling the latest merch checkout activity into the dashboard.')}
          </div>
        </section>
      `;
      return;
    }

    if (!state.orders.length) {
      els.ordersView.innerHTML = `
        <section class="admin-section">
          <div class="admin-section__head">
            <div>
              <h2 class="admin-section__title">Orders</h2>
              <p class="admin-section__desc">No live order data is connected yet.</p>
            </div>
            <div>
              <button class="admin-btn admin-btn--primary" type="button" data-action="open-create-order-modal">➕ Create Order</button>
            </div>
          </div>
          <div class="admin-section__body">
            ${renderEmptyState('No orders synced', 'Connect the orders API to display order queues, filters, and fulfillment actions.')}
          </div>
        </section>
      `;
      return;
    }

    const filtered = filteredOrders();
    const stockShortageCount = state.orders.filter(isOrderStockShortageActionRequired).length;
    const pageSize = 5;
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (state.ordersPage > totalPages) state.ordersPage = totalPages;
    const start = (state.ordersPage - 1) * pageSize;
    const pageItems = filtered.slice(start, start + pageSize);
    const selectedOrder = state.selectedOrderId == null
      ? null
      : filtered.find((order) => Number(order.id) === Number(state.selectedOrderId)) || null;
    const showOrderDetails = Boolean(selectedOrder && !state.orderDetailsClosed);

    els.ordersView.innerHTML = `
      <section class="admin-section">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Orders</h2>
            <p class="admin-section__desc">Track, filter, and advance the fulfillment pipeline with clean placeholder interactions.</p>
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
            <button class="admin-btn ${state.ordersAuditMode ? 'admin-btn--soft is-active' : 'admin-btn--ghost'}" type="button" data-action="toggle-orders-audit" title="Show internal test orders and unpaid/abandoned checkouts for admin audit">${state.ordersAuditMode ? '🔍 Audit View: Test & Unpaid Shown' : '🔍 Audit: Show Test & Unpaid'}</button>
            <button class="admin-btn admin-btn--primary" type="button" data-action="open-create-order-modal">➕ Create Order</button>
          </div>
        </div>
        <div class="admin-section__body">
          <div class="admin-toolbar">
            <div class="admin-toolbar__group" style="flex:1 1 420px;">
              <input class="admin-input" data-input="ordersSearch" value="${escapeHtml(state.ordersSearch)}" placeholder="Search by order ID, customer name, email, or phone" />
            </div>
            <div class="admin-orders-filter-row">
              <div class="admin-toolbar__group">
                <div class="admin-orders-date-range${state.ordersAppliedDateFrom || state.ordersAppliedDateTo ? ' is-active' : ''}" aria-label="Order date range">
                  <label class="admin-orders-date-field"><span>From</span><input class="admin-input" type="date" data-input="ordersDateFrom" value="${escapeHtml(state.ordersDateFrom)}" /></label>
                  <label class="admin-orders-date-field"><span>To</span><input class="admin-input" type="date" data-input="ordersDateTo" value="${escapeHtml(state.ordersDateTo)}" /></label>
                  <button class="admin-btn ${state.ordersAppliedDateFrom || state.ordersAppliedDateTo ? 'admin-btn--primary' : 'admin-btn--soft'}" type="button" data-action="apply-orders-date-range">Apply</button>
                  <button class="admin-btn admin-btn--ghost" type="button" data-action="clear-orders-date-range" ${state.ordersAppliedDateFrom || state.ordersAppliedDateTo || state.ordersDateFrom || state.ordersDateTo ? '' : 'disabled'}>Clear</button>
                </div>
              </div>
              <div class="admin-toolbar__group">
                <button class="admin-btn ${state.ordersStatus === 'all' ? 'admin-btn--primary is-active' : 'admin-btn--ghost'}" type="button" data-order-filter="all">All</button>
                <button class="admin-btn ${state.ordersStatus === 'today' ? 'admin-btn--primary is-active' : 'admin-btn--ghost'}" type="button" data-order-filter="today" data-action="toggle-orders-today">Today</button>
                <button class="admin-btn ${state.ordersStatus === 'pending' ? 'admin-btn--primary is-active' : 'admin-btn--ghost'}" type="button" data-order-filter="pending">Pending</button>
                <button class="admin-btn ${state.ordersStatus === 'processing' ? 'admin-btn--primary is-active' : 'admin-btn--ghost'}" type="button" data-order-filter="processing">Processing</button>
                <button class="admin-btn ${state.ordersStatus === 'stock_shortage' ? 'admin-btn--primary is-active' : 'admin-btn--ghost'}" type="button" data-order-filter="stock_shortage">Stock Shortage${stockShortageCount ? ` (${stockShortageCount})` : ''}</button>
                <button class="admin-btn ${state.ordersStatus === 'shipped' ? 'admin-btn--primary is-active' : 'admin-btn--ghost'}" type="button" data-order-filter="shipped">Shipped</button>
                <button class="admin-btn ${state.ordersStatus === 'delivered' ? 'admin-btn--primary is-active' : 'admin-btn--ghost'}" type="button" data-order-filter="delivered">Delivered</button>
                <button class="admin-btn ${state.ordersStatus === 'cancelled' ? 'admin-btn--primary is-active' : 'admin-btn--ghost'}" type="button" data-order-filter="cancelled">Cancelled</button>
                <button class="admin-btn ${state.ordersStatus === 'returned' ? 'admin-btn--primary is-active' : 'admin-btn--ghost'}" type="button" data-order-filter="returned">Returned</button>
              </div>
            </div>
          </div>

          <div class="admin-grid admin-grid--two" ${showOrderDetails ? '' : 'style="grid-template-columns:1fr;"'}>
            <section class="admin-card">
              <div class="admin-card__head admin-card__head--with-actions">
                <div><h3 class="admin-card__title">Order List</h3><p class="admin-card__sub">${filtered.length} order(s) match the current filters</p></div>
                <button class="admin-btn admin-btn--soft admin-edit-action admin-order-edit-action" type="button" data-action="edit-selected-orders" ${state.selectedOrderIds.length ? '' : 'disabled'}>Edit${state.selectedOrderIds.length ? ` (${state.selectedOrderIds.length})` : ''}</button>
              </div>
              <div class="admin-card__body admin-table-wrap">
                <table class="admin-table">
                  <thead>
                    <tr>
                      <th><input type="checkbox" data-action="toggle-orders-page-selection" ${pageItems.length && pageItems.every((item) => state.selectedOrderIds.includes(Number(item.id))) ? 'checked' : ''} aria-label="Select visible orders" /> Order ID</th>
                      <th>Customer</th>
                      <th>Discount</th>
                      <th>Payment</th>
                      <th>Total</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${pageItems.map((order) => {
                      const orderIsActionRequired = isOrderStockShortageActionRequired(order);
                      const orderIsAwaitingRestock = isOrderAwaitingRestock(order);
                      const orderDisplayStatus = orderIsActionRequired ? 'stock_shortage' : order.status;
                      const fulfillmentLabel = getFulfillmentStatusLabel(order.fulfillmentStatus, order);
                      const fulfillmentClass = getFulfillmentBadgeClass(order.fulfillmentStatus, order);
                      const canShip = !order.shiprocketAwbCode && !orderIsActionRequired && !orderIsAwaitingRestock && !order.isFulfillmentBlocked && order.fulfillmentStatus === 'ready_to_fulfill' && !['cancelled', 'delivered', 'returned'].includes(normalizeOrderStatus(order.status));
                      return `
                      <tr class="${Number(state.selectedOrderId) === Number(order.id) ? 'is-selected' : ''}" data-action="select-order" data-id="${order.id}" style="cursor:pointer;">
                        <td><input type="checkbox" data-action="toggle-order-selection" data-id="${order.id}" ${state.selectedOrderIds.includes(Number(order.id)) ? 'checked' : ''} aria-label="Select ${escapeHtml(order.orderNumber)}" /> <strong>${escapeHtml(order.orderNumber)}</strong><br><span class="admin-table__muted">${escapeHtml(dateLabel(order.createdAt))}</span></td>
                        <td>${escapeHtml(order.customerName)}<br><span class="admin-table__muted">${escapeHtml(displayEmail(order.email))}</span></td>
                        <td>${escapeHtml(order.couponCode ? money(order.discountAmount) : '—')}</td>
                        <td>${escapeHtml(order.paymentMethod.toUpperCase())}<br><span class="admin-table__muted">${escapeHtml(getStatusLabel(order.paymentStatus))}</span></td>
                        <td><strong>${escapeHtml(money(order.totalAmount))}</strong></td>
                        <td>
                          <span class="admin-badge ${statusClass(orderDisplayStatus)}">${escapeHtml(getStatusLabel(orderDisplayStatus))}</span>
                          ${(order.fulfillmentStatus || orderIsAwaitingRestock) && String(order.fulfillmentStatus).toLowerCase() !== 'cancelled' && String(order.fulfillmentStatus).toLowerCase() !== String(orderDisplayStatus).toLowerCase() ? `
                            <br><span class="admin-badge ${fulfillmentClass}" style="margin-top:3px;font-size:10px;">${escapeHtml(fulfillmentLabel)}</span>
                          ` : ''}
                          ${orderIsActionRequired ? `
                            <br><span class="admin-badge ${shortageReviewBadgeClass(order.stockShortageReviewStatus || order.stockShortages?.[0]?.reviewStatus)}" style="margin-top:3px;font-size:10px;">${escapeHtml(getShortageReviewStatusLabel(order.stockShortageReviewStatus || order.stockShortages?.[0]?.reviewStatus))}</span>
                          ` : ''}
                        </td>
                        <td>
                          <div style="display:flex;align-items:center;gap:8px;flex-wrap:nowrap;">
                            ${orderIsActionRequired || orderIsAwaitingRestock ? `
                              <button class="admin-btn admin-btn--soft admin-btn--sm" type="button" data-action="open-stock-shortage-email-modal" data-id="${order.id}" style="padding:3px 8px;font-size:11px;font-weight:600;white-space:nowrap;">${orderIsAwaitingRestock ? 'Delay Details' : 'Manage Delay'}</button>
                            ` : ''}
                            ${canShip ? `
                              <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="shiprocket-fulfill" data-id="${order.id}" style="padding:3px 8px;font-size:11px;font-weight:600;white-space:nowrap;">🚀 Ship</button>
                            ` : ''}
                            <button class="admin-action-link" type="button" data-action="track-admin-order" data-id="${order.id}" style="white-space:nowrap;">Track</button>
                          </div>
                        </td>
                      </tr>
                    `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
              <div class="admin-card__foot">
                <div class="admin-toolbar">
                  <span class="admin-table__muted">Page ${state.ordersPage} of ${totalPages}</span>
                  <div class="admin-toolbar__group">
                    <button class="admin-btn admin-btn--ghost" type="button" data-action="orders-prev" ${state.ordersPage <= 1 ? 'disabled' : ''}>Previous</button>
                    <button class="admin-btn admin-btn--ghost" type="button" data-action="orders-next" ${state.ordersPage >= totalPages ? 'disabled' : ''}>Next</button>
                  </div>
                </div>
              </div>
            </section>

            ${showOrderDetails ? `
              <section class="admin-side-panel">
                <article class="admin-card">
                  <div class="admin-card__head admin-card__head--with-close">
                    <div>
                      <h3 class="admin-card__title">Order Details</h3>
                      <p class="admin-card__sub">Customer, shipping, timeline, and payment info</p>
                    </div>
                    <button class="admin-card__close" type="button" data-action="close-order-details" aria-label="Close order details" title="Close order details">&times;</button>
                  </div>
                  <div class="admin-card__body">
                    ${renderOrderDetail(selectedOrder)}
                  </div>
                  <div class="admin-card__foot">
                    <div class="admin-footer-actions">
                      ${!['cancelled', 'returned'].includes(normalizeOrderStatus(selectedOrder?.status)) && String(selectedOrder?.shiprocketStatus || '').toUpperCase() !== 'CANCELLED' && !selectedOrder?.shiprocketAwbCode ? `
                        ${selectedOrder?.isFulfillmentBlocked || Boolean(selectedOrder?.hasStockShortage || selectedOrder?.status === 'stock_shortage') ? `
                          <button class="admin-btn admin-btn--primary" type="button" disabled title="🚫 Shipping blocked: Order has stock shortage" style="opacity:0.5;cursor:not-allowed;">🚫 Ship Blocked</button>
                        ` : `
                          <button class="admin-btn admin-btn--primary" type="button" data-action="shiprocket-fulfill" data-id="${selectedOrder?.id || ''}">🚀 Ship with Shiprocket</button>
                        `}
                      ` : ''}
                      <button class="admin-btn admin-btn--ghost" type="button" data-action="ship-order" data-id="${selectedOrder?.id || ''}" ${selectedOrder?.isFulfillmentBlocked ? 'disabled title="Stock unavailable"' : ''}>Ship</button>
                      <button class="admin-btn admin-btn--ghost" type="button" data-action="deliver-order" data-id="${selectedOrder?.id || ''}">Deliver</button>
                      <button class="admin-btn admin-btn--danger" type="button" data-action="cancel-order" data-id="${selectedOrder?.id || ''}" ${['delivered', 'returned', 'cancelled'].includes(normalizeOrderStatus(selectedOrder?.status)) ? 'disabled title="Delivered and returned orders cannot be cancelled"' : ''}>Cancel</button>
                      <button class="admin-btn admin-btn--soft" type="button" data-action="refund-order" data-id="${selectedOrder?.id || ''}" ${String(selectedOrder?.paymentStatus).toLowerCase() === 'refunded' ? 'disabled title="Order is already refunded"' : ''}>Refund</button>
                    </div>
                  </div>
                </article>
              </section>
            ` : ''}
          </div>
        </div>
      </section>
    `;
  }

  function renderCustomerDetail(customer) {
    if (!customer) {
      return `<p class="admin-table__muted">Select a customer to view profile details.</p>`;
    }
    const addressList = Array.isArray(customer.addresses) && customer.addresses.length
      ? customer.addresses.map((address) => `
          <div style="margin-bottom:0.75rem;">
            <strong>${escapeHtml(address.label || address.source || 'Address')}</strong><br>
            <span class="admin-table__muted">${escapeHtml(address.text)}</span>
          </div>
        `).join('')
      : '<p class="admin-table__muted" style="margin:0;">No saved addresses yet.</p>';
    const registrationDate = customer.registrationDate || customer.registeredAt || '';
    const lastOrderLabel = customer.lastOrder?.orderNumber
      ? `${customer.lastOrder.orderNumber}${customer.lastOrder.createdAt ? ` - ${dateLabel(customer.lastOrder.createdAt)}` : ''}`
      : customer.lastOrderLabel || 'No orders yet';
    return `
      <div class="admin-list">
        <div class="admin-list__item">
          <div class="admin-list__item-head">
            <div>
              <p class="admin-list__item-title">${escapeHtml(customer.name)}</p>
              <p class="admin-list__item-sub">${escapeHtml(displayEmail(customer.email))}</p>
            </div>
            <span class="admin-avatar">${escapeHtml(initials(customer.name))}</span>
          </div>
        </div>
        <div class="admin-list__item">
          <p class="admin-list__item-title">Merchandise Orders</p>
          <p class="admin-list__item-sub">${formatCount(customer.merchandiseOrders)} order(s)</p>
        </div>
        <div class="admin-list__item">
          <p class="admin-list__item-title">Last Order</p>
          <p class="admin-list__item-sub">${escapeHtml(lastOrderLabel)}${customer.lastOrder?.couponCode ? `<br>Coupon: ${escapeHtml(customer.lastOrder.couponCode)} · Discount: ${escapeHtml(money(customer.lastOrder.discountAmount))}` : ''}</p>
        </div>
        <div class="admin-list__item">
          <p class="admin-list__item-title">Coupons Redeemed</p>
          <p class="admin-list__item-sub">${customer.couponRedemptions?.length ? customer.couponRedemptions.map((entry) => `${escapeHtml(entry.couponCode)} (${escapeHtml(money(entry.discountAmount))})`).join('<br>') : 'None'}</p>
          ${customer.couponDiscountTotal ? `<p class="admin-list__item-sub">Total discount: ${escapeHtml(money(customer.couponDiscountTotal))}</p>` : ''}
        </div>
        <div class="admin-list__item">
          <p class="admin-list__item-title">Addresses</p>
          <div class="admin-list__item-sub">${addressList}</div>
        </div>
        <div class="admin-list__item">
          <p class="admin-list__item-title">Registration Date</p>
          <p class="admin-list__item-sub">${escapeHtml(dateLabel(registrationDate))}</p>
        </div>
      </div>
    `;
  }

  function getCustomerCreatedAt(customer) {
    const rawValue = customer?.registrationDate ?? customer?.registeredAt ?? customer?.createdAt ?? customer?.created_at ?? '';
    const raw = String(rawValue).trim();
    if (!raw) return new Date('invalid');
    return new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00` : raw.replace(' ', 'T'));
  }

  function getCustomersDateValidation(from, to) {
    const todayIso = getLocalDateInputMax();
    if ((from && from > todayIso) || (to && to > todayIso)) return 'Future dates are not allowed.';
    if (from && to && from > to) return 'From date cannot be later than To date.';
    return '';
  }

  function renderCustomers() {
    if (state.customersLoading && !state.customers.length) {
      els.customersView.innerHTML = `
        <section class="admin-section">
          <div class="admin-section__head">
            <div>
              <h2 class="admin-section__title">Customers</h2>
              <p class="admin-section__desc">Loading live merchandise customer data...</p>
            </div>
          </div>
          <div class="admin-section__body">
            ${renderEmptyState('Loading customers', 'Pulling live merch profiles, orders, and addresses from the store API.')}
          </div>
        </section>
      `;
      return;
    }

    if (!state.customers.length) {
      els.customersView.innerHTML = `
        <section class="admin-section">
          <div class="admin-section__head">
            <div>
              <h2 class="admin-section__title">Customers</h2>
              <p class="admin-section__desc">No live merch customer data is connected yet.</p>
            </div>
          </div>
          <div class="admin-section__body">
            ${renderEmptyState('No customer profiles', 'Connect the customer API to view profiles, orders, addresses, and loyalty details.')}
          </div>
        </section>
      `;
      return;
    }

    const customerDateMax = getLocalDateInputMax();
    const query = state.customersSearch.trim().toLowerCase();
    const todayStart = new Date(`${toISODate(today)}T00:00:00`);
    const tomorrowStart = new Date(todayStart);
    tomorrowStart.setDate(tomorrowStart.getDate() + 1);
    const rangeStart = state.customersAppliedDateFrom ? new Date(`${state.customersAppliedDateFrom}T00:00:00`) : null;
    const rangeEnd = state.customersAppliedDateTo ? new Date(`${state.customersAppliedDateTo}T00:00:00`) : null;
    if (rangeEnd) rangeEnd.setDate(rangeEnd.getDate() + 1);
    const filtered = state.customers.filter((customer) => {
      const custName = String(customer.name || customer.fullName || '').toLowerCase();
      if (custName === 'portal admin') return false;
      if (Number(customer.merchandiseOrders || 0) <= 0) return false;

      const matchesQuery = !query || [
        customer.name,
        hasRealEmail(customer.email) ? customer.email : '',
        customer.phone,
        customer.addressSummary,
        customer.lastOrderLabel,
        String(customer.merchandiseOrders || ''),
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
      const createdAt = getCustomerCreatedAt(customer);
      const matchesToday = !state.customersTodayOnly || (createdAt >= todayStart && createdAt < tomorrowStart);
      const matchesFrom = !rangeStart || (createdAt >= rangeStart);
      const matchesTo = !rangeEnd || (createdAt < rangeEnd);
      return !Number.isNaN(createdAt.getTime()) && matchesQuery && matchesToday && matchesFrom && matchesTo;
    });
    const selectedCustomer = state.selectedCustomerId == null
      ? null
      : filtered.find((customer) => String(customer.id) === String(state.selectedCustomerId)) || null;
    const showCustomerDetails = Boolean(selectedCustomer);

    els.customersView.innerHTML = `
      <section class="admin-section">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Customers</h2>
            <p class="admin-section__desc">Inspect purchasing behavior, profile history, and loyalty signals.</p>
          </div>
        </div>
        <div class="admin-section__body">
          <div class="admin-toolbar">
            <div class="admin-toolbar__group" style="flex:1 1 420px;">
              <input class="admin-input" data-input="customersSearch" value="${escapeHtml(state.customersSearch)}" placeholder="Search by name, email, phone, address, or last order" />
            </div>
            <div class="admin-orders-filter-row">
              <div class="admin-toolbar__group">
                <div class="admin-orders-date-range${state.customersAppliedDateFrom || state.customersAppliedDateTo ? ' is-active' : ''}">
                  <button class="admin-btn ${state.customersTodayOnly ? 'admin-btn--primary' : 'admin-btn--ghost'}" type="button" data-action="toggle-customers-today">Today</button>
                  <label class="admin-orders-date-field"><span>From</span><input class="admin-input" type="date" data-input="customersDateFrom" value="${escapeHtml(state.customersDateFrom)}" max="${customerDateMax}" /></label>
                  <label class="admin-orders-date-field"><span>To</span><input class="admin-input" type="date" data-input="customersDateTo" value="${escapeHtml(state.customersDateTo)}" max="${customerDateMax}" /></label>
                  <button class="admin-btn admin-btn--soft" type="button" data-action="apply-customers-date-range">Apply</button>
                  <button class="admin-btn admin-btn--ghost" type="button" data-action="clear-customers-date-range" ${state.customersAppliedDateFrom || state.customersAppliedDateTo || state.customersDateFrom || state.customersDateTo || state.customersDateValidation ? '' : 'disabled'}>Clear</button>
                  ${state.customersDateValidation ? `<p class="admin-table__muted" style="width:100%;margin:2px 0 0;color:var(--admin-danger);" role="alert">${escapeHtml(state.customersDateValidation)}</p>` : ''}
                </div>
              </div>
            </div>
          </div>

          <div class="admin-grid admin-grid--two" ${showCustomerDetails ? '' : 'style="grid-template-columns:minmax(0, 1fr);"'}>
            <section class="admin-card">
              <div class="admin-card__head">
                <h3 class="admin-card__title">Customer List</h3>
                <p class="admin-card__sub">${filtered.length} customer(s) matched</p>
              </div>
              <div class="admin-card__body admin-table-wrap customers-table-scroll">
                <table class="admin-table admin-customer-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Phone</th>
                      <th>Merchandise Orders</th>
                      <th>Coupon / Discount</th>
                      <th>Last Order</th>
                      <th>Addresses</th>
                      <th>Registration Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${filtered.map((customer) => `
                      <tr data-action="select-customer" data-id="${customer.id}" style="cursor:pointer;">
                        <td data-label="Name"><strong>${escapeHtml(customer.name)}</strong></td>
                        <td data-label="Email">${escapeHtml(displayEmail(customer.email))}</td>
                        <td data-label="Phone">${escapeHtml(customer.phone)}</td>
                        <td data-label="Merchandise orders">${escapeHtml(formatCount(customer.merchandiseOrders))}</td>
                        <td data-label="Coupon / discount">${customer.lastOrder?.couponCode ? `${escapeHtml(customer.lastOrder.couponCode)}<br><span class="admin-table__muted">${escapeHtml(money(customer.lastOrder.discountAmount))}</span>` : '—'}</td>
                        <td data-label="Last order">${escapeHtml(customer.lastOrder?.orderNumber ? `${customer.lastOrder.orderNumber}${customer.lastOrder.createdAt ? ` - ${dateLabel(customer.lastOrder.createdAt)}` : ''}` : customer.lastOrderLabel || 'No orders yet')}</td>
                        <td data-label="Addresses">${escapeHtml(customer.addressSummary || 'No saved addresses')}</td>
                        <td data-label="Registration date">${escapeHtml(dateLabel(customer.registrationDate || customer.registeredAt))}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </section>
            ${showCustomerDetails ? `
              <section class="admin-side-panel">
                <article class="admin-card">
                  <div class="admin-card__head">
                    <h3 class="admin-card__title">Customer Profile</h3>
                    <p class="admin-card__sub">Merchandise orders, addresses, and first interaction date</p>
                  </div>
                  <div class="admin-card__body">
                    ${renderCustomerDetail(selectedCustomer)}
                  </div>
                  <div class="admin-card__foot">
                    <div class="admin-footer-actions">
                      <button class="admin-btn admin-btn--ghost" type="button" data-action="message-customer" data-id="${selectedCustomer?.id || ''}">Message</button>
                      <button class="admin-btn admin-btn--soft" type="button" data-action="export-customer" data-id="${selectedCustomer?.id || ''}">Export Profile</button>
                    </div>
                  </div>
                </article>
              </section>
            ` : ''}
          </div>
        </div>
      </section>
    `;
    els.customersView.querySelectorAll('[data-input="customersDateFrom"], [data-input="customersDateTo"]').forEach((input) => {
      input.max = customerDateMax;
    });
  }

  function renderCoupons() {
    const items = Array.isArray(state.coupons) ? state.coupons : [];
    const query = state.couponsSearch.trim().toLowerCase();
    const filtered = items.filter((coupon) => {
      const matchesSearch = !query || [
        coupon.code, coupon.description, coupon.festivalName, coupon.owner,
        coupon.influencerName, coupon.influencerHandle, coupon.recipientEmail,
        coupon.recipientName, coupon.appliesTo, coupon.couponType, coupon.ownerType,
        coupon.discount, coupon.discountValue,
      ].filter(Boolean).some((value) => String(value).toLowerCase().includes(query));
      return matchesDateFilter(coupon.createdAt, state.couponsDatePeriod, state.couponsDateFrom, state.couponsDateTo) && matchesSearch;
    });

    const statusFiltered = filtered.filter((coupon) => state.couponsStatus === 'all'
      || (state.couponsStatus === 'active' ? Number(coupon.active ?? coupon.isActive ?? 0) === 1 : Number(coupon.active ?? coupon.isActive ?? 0) !== 1));
    const typeFiltered = statusFiltered.filter((coupon) => state.couponsType === 'all' || getCouponTypeValue(coupon) === state.couponsType);
    const filteredCoupons = typeFiltered;

    const totalCoupons = filteredCoupons.length;
    const activeCoupons = filteredCoupons.filter((coupon) => Number(coupon.active ?? coupon.isActive ?? 0) === 1).length;
    const expiredCoupons = filteredCoupons.filter((coupon) => {
      const expiry = String(coupon.validTill || coupon.expiresAt || coupon.expiry || '').trim();
      return Boolean(expiry) && new Date(expiry).getTime() < Date.now();
    }).length;
    const redeemedCoupons = filteredCoupons.reduce((sum, coupon) => sum + getCouponRedemptionCount(coupon), 0);
    const discountGiven = filteredCoupons.reduce((sum, coupon) => sum + getCouponActualDiscountAmount(coupon), 0);
    const activeInfluencerCoupons = filteredCoupons.filter((coupon) => getCouponTypeValue(coupon) === 'influencer' && Number(coupon.active ?? coupon.isActive ?? 0) === 1).length;

    const selectedCoupon = state.selectedCouponId == null
      ? null
      : filteredCoupons.find((coupon) => Number(coupon.id) === Number(state.selectedCouponId)) || null;
    const showCouponDetails = Boolean(selectedCoupon);

    const summaryCards = [
      { label: 'Total Coupons', value: totalCoupons, note: 'Shared coupon store' },
      { label: 'Active Coupons', value: activeCoupons, note: 'Currently usable' },
      { label: 'Expired Coupons', value: expiredCoupons, note: 'Needs review' },
      { label: 'Coupons Usage', value: redeemedCoupons, note: 'Lifetime redemptions' },
      { label: 'Discount Given', value: money(discountGiven), note: 'Actual total discount' },
      { label: 'Active Influencer Coupons', value: activeInfluencerCoupons, note: 'Assigned creator codes' },
    ];

    els.couponsView.innerHTML = `
      <section class="admin-section">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Coupons</h2>
            <p class="admin-section__desc">Shared coupon infrastructure for Merch and Bookings, surfaced in a merch-first dashboard.</p>
          </div>
          ${renderDateFilterControls('coupons', state.couponsDatePeriod, state.couponsDateFrom, state.couponsDateTo, items, (coupon) => coupon.createdAt)}
        </div>
        <div class="admin-section__body">
          <div class="admin-card-grid admin-card-grid--3 admin-coupon-stats" style="margin-bottom:16px;">
            ${summaryCards.map((card) => `
              <article class="admin-card admin-coupon-stat">
                <div class="admin-card__body">
                  <p class="admin-stat__label">${escapeHtml(card.label)}</p>
                  <p class="admin-stat__value">${escapeHtml(card.value)}</p>
                  <p class="admin-stat__note">${escapeHtml(card.note)}</p>
                </div>
              </article>
            `).join('')}
          </div>

          <div class="admin-toolbar">
            <div class="admin-toolbar__group" style="flex:1 1 420px;">
              <input class="admin-input" data-input="couponsSearch" value="${escapeHtml(state.couponsSearch)}" placeholder="Search by coupon code, campaign, influencer, or customer email" />
              <select class="admin-select" data-input="couponsStatus" aria-label="Coupon status">
                <option value="all" ${state.couponsStatus === 'all' ? 'selected' : ''}>All statuses</option>
                <option value="active" ${state.couponsStatus === 'active' ? 'selected' : ''}>Active</option>
                <option value="inactive" ${state.couponsStatus === 'inactive' ? 'selected' : ''}>Inactive</option>
              </select>
              <select class="admin-select" data-input="couponsType" aria-label="Coupon type">
                <option value="all" ${state.couponsType === 'all' ? 'selected' : ''}>All types</option>
                <option value="general" ${state.couponsType === 'general' ? 'selected' : ''}>General</option>
                <option value="first_purchase" ${state.couponsType === 'first_purchase' ? 'selected' : ''}>First Purchase</option>
                <option value="seasonal" ${state.couponsType === 'seasonal' ? 'selected' : ''}>Seasonal</option>
                <option value="festival" ${state.couponsType === 'festival' ? 'selected' : ''}>Festival</option>
                <option value="private" ${state.couponsType === 'private' ? 'selected' : ''}>Private</option>
                <option value="friends_family" ${state.couponsType === 'friends_family' ? 'selected' : ''}>Friends & Family</option>
                <option value="influencer" ${state.couponsType === 'influencer' ? 'selected' : ''}>Influencer</option>
              </select>
            </div>
            <button class="admin-btn admin-btn--ghost" type="button" data-action="export-coupons">Export CSV</button>
            <button class="admin-btn admin-btn--soft" type="button" data-action="open-coupon-modal">Create Coupon</button>
          </div>

          <div class="admin-grid admin-grid--two" style="margin-top:16px;${showCouponDetails ? '' : 'grid-template-columns:1fr;'}">
            <section class="admin-card">
              <div class="admin-card__head">
                <h3 class="admin-card__title">Coupon List</h3>
                <p class="admin-card__sub">${filteredCoupons.length} coupon(s) matched</p>
              </div>
              <div class="admin-card__body admin-table-wrap">
                ${state.couponsLoading ? `
                  <div class="admin-empty">${renderEmptyState('Loading coupons', 'Fetching the shared coupon list from the booking database.')}</div>
                ` : filteredCoupons.length ? `
                  <table class="admin-table">
                    <thead>
                      <tr>
                        <th>Coupon Code</th>
                        <th>Coupon Type</th>
                        <th>Discount</th>
                        <th>Usage</th>
                        <th>Expiry Date</th>
                        <th>Status</th>
                        <th>Owner</th>
                        <th>Created Date</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${filteredCoupons.map((coupon) => {
                        const typeValue = getCouponTypeValue(coupon);
                        const typeLabel = getCouponTypeLabel(coupon);
                        const ownerLabel =
                          typeValue === 'private'
                            ? `${coupon.recipientEmail || 'Private'}${coupon.trackingSlug ? ` · /c/${coupon.trackingSlug}` : ''}`
                            : typeValue === 'friends_family'
                              ? (coupon.trackingSlug ? `/c/${coupon.trackingSlug}` : `/c/${coupon.code}`)
                              : ['general', 'seasonal', 'festival', 'first_purchase'].includes(typeValue)
                                ? `${typeValue === 'first_purchase' ? 'First Purchase' : typeValue === 'seasonal' ? 'Seasonal' : typeValue === 'festival' ? 'Festival' : 'General'}${coupon.trackingSlug ? ` · /c/${coupon.trackingSlug}` : ''}`
                                : `${getCouponInfluencerLabel(coupon) || (typeValue === 'influencer' ? 'Influencer' : 'General')}${typeValue === 'influencer' && coupon.trackingSlug ? ` · /c/${coupon.trackingSlug}` : ''}`;
                        const expiryValue = coupon.validTill || coupon.expiresAt || coupon.expiry || '';
                        const statusValue = Number(coupon.active ?? coupon.isActive ?? 0) === 1 ? 'active' : 'inactive';
                        const usageCount = getCouponRedemptionCount(coupon);
                        const badgeClass = typeValue === 'friends_family'
                          ? 'admin-badge--family'
                          : (typeValue === 'influencer' ? 'admin-badge--influencer' : typeValue === 'private' ? 'admin-badge--private' : 'admin-badge--general');
                        return `
                          <tr data-action="select-coupon" data-id="${coupon.id}" style="cursor:pointer;">
                            <td><strong>${escapeHtml(coupon.code || '-')}</strong></td>
                            <td><span class="admin-badge ${badgeClass}">${escapeHtml(typeLabel)}</span></td>
                            <td>${escapeHtml(couponDiscountLabel(coupon))}</td>
                            <td>${escapeHtml(String(usageCount))}</td>
                            <td>${escapeHtml(expiryValue ? dateLabel(expiryValue) : 'No expiry')}</td>
                            <td><span class="admin-badge ${statusClass(statusValue)}">${escapeHtml(getStatusLabel(statusValue))}</span></td>
                            <td>${escapeHtml(ownerLabel)}</td>
                            <td>${escapeHtml(coupon.createdAt ? dateLabel(coupon.createdAt) : '—')}</td>
                            <td>
                              <div class="admin-actions">
                                <button class="admin-action-link" type="button" data-action="select-coupon" data-id="${coupon.id}">View</button>
                                <button class="admin-action-link" type="button" data-action="edit-coupon" data-id="${coupon.id}">Edit</button>
                              </div>
                            </td>
                          </tr>
                        `;
                      }).join('')}
                    </tbody>
                  </table>
                ` : renderEmptyState('No coupons found', 'Create a coupon or widen the search to see shared coupon data.')}
              </div>
            </section>

            ${showCouponDetails ? `
              <section class="admin-card">
              <div class="admin-card__head admin-card__head--with-close">
                <div>
                  <h3 class="admin-card__title">Coupon Details</h3>
                  <p class="admin-card__sub">Usage, expiry, and owner context</p>
                </div>
                <button class="admin-card__close" type="button" data-action="close-coupon-details" aria-label="Close coupon details">&times;</button>
              </div>
              <div class="admin-card__body">
                ${selectedCoupon ? `
                  <div class="admin-list">
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">${escapeHtml(selectedCoupon.code || '-')}</p>
                      <p class="admin-list__item-sub">
                        ${escapeHtml(getCouponTypeLabel(selectedCoupon))}<br>
                        ${escapeHtml(selectedCoupon.description || 'No description')}
                      </p>
                    </div>
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">Usage Statistics</p>
                      <p class="admin-list__item-sub">
                        Times used: ${escapeHtml(String(getCouponRedemptionCount(selectedCoupon)))}<br>
                        Remaining usage: ${escapeHtml(selectedCoupon.maxRedemptions == null ? 'Unlimited' : String(Math.max(0, Number(selectedCoupon.maxRedemptions || 0) - getCouponRedemptionCount(selectedCoupon))))}
                      </p>
                    </div>
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">Coupon Details</p>
                      <p class="admin-list__item-sub">
                        Discount: <strong>${escapeHtml(couponDiscountLabel(selectedCoupon))}</strong><br>
                        ${getCouponTypeValue(selectedCoupon) === 'influencer' ? `Commission: <strong>${escapeHtml(couponCommissionLabel(selectedCoupon))}</strong><br>` : ''}
                        Applies To: <strong>${escapeHtml(formatCouponAppliesToLabel(selectedCoupon.appliesTo))}</strong><br>
                        Expiry: ${escapeHtml(selectedCoupon.validTill || selectedCoupon.expiresAt || selectedCoupon.expiry ? dateLabel(selectedCoupon.validTill || selectedCoupon.expiresAt || selectedCoupon.expiry) : 'No expiry')}<br>
                        Created: ${escapeHtml(selectedCoupon.createdAt ? dateLabel(selectedCoupon.createdAt) : '—')}
                      </p>
                    </div>
                    ${(() => {
                      const selectedType = getCouponTypeValue(selectedCoupon);
                      const supportsTrackedLink = ['private', 'general', 'seasonal', 'festival', 'first_purchase', 'influencer'].includes(selectedType);
                      const hasTracking = selectedType === 'friends_family' || (supportsTrackedLink && Boolean(selectedCoupon.trackingSlug));
                      if (hasTracking) {
                        const fullUrl = `${window.location.origin}/c/${selectedCoupon.trackingSlug || selectedCoupon.code}`;
                        return `
                          <div class="admin-list__item" style="background:var(--admin-surface-subtle, #fcfaf8);border:1px solid var(--admin-border, #e5e0da);padding:12px;border-radius:8px;">
                            <p class="admin-list__item-title" style="margin-bottom:6px;">Shareable Tracking Link</p>
                            <p class="admin-list__item-sub" style="margin-bottom:8px;">
                              <span style="font-family:monospace;font-size:12px;word-break:break-all;color:var(--admin-primary,#c8652d);">${escapeHtml(fullUrl)}</span>
                            </p>
                            <div style="display:flex;gap:6px;flex-wrap:wrap;">
                              <button class="admin-btn admin-btn--soft admin-btn--sm" type="button" data-action="copy-coupon-link" data-url="${escapeHtml(fullUrl)}" data-type="${escapeHtml(selectedType)}">Copy Link</button>
                              <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="share-coupon-whatsapp" data-url="${escapeHtml(fullUrl)}" data-code="${escapeHtml(selectedCoupon.code)}" data-type="${escapeHtml(selectedType)}">WhatsApp</button>
                              <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="share-coupon-email" data-id="${escapeHtml(String(selectedCoupon.id))}" data-url="${escapeHtml(fullUrl)}" data-code="${escapeHtml(selectedCoupon.code)}" data-type="${escapeHtml(selectedType)}">Email</button>
                            </div>
                          </div>
                          <div class="admin-list__item">
                            <p class="admin-list__item-title">Link & Conversion Performance</p>
                            <p class="admin-list__item-sub">
                              Total link clicks: <strong>${escapeHtml(String(selectedCoupon.totalClicks || 0))}</strong><br>
                              Unique clicks: <strong>${escapeHtml(String(selectedCoupon.uniqueClicks || 0))}</strong><br>
                              Orders placed: <strong>${escapeHtml(String(selectedCoupon.ordersPlaced || 0))}</strong><br>
                              Paid / completed orders: <strong>${escapeHtml(String(selectedCoupon.paidOrders || 0))}</strong><br>
                              Cancelled orders: <strong>${escapeHtml(String(selectedCoupon.cancelledOrders || 0))}</strong><br>
                              Refunded orders: <strong>${escapeHtml(String(selectedCoupon.refundedOrders || 0))}</strong><br>
                              Conversion rate: <strong>${escapeHtml(selectedCoupon.conversionRate || '0.0%')}</strong><br>
                              Realized revenue: <strong>${escapeHtml(money(selectedCoupon.realizedRevenuePaise != null ? selectedCoupon.realizedRevenuePaise : Number(selectedCoupon.realizedRevenue || 0) * 100))}</strong><br>
                              Total discount granted: <strong>${escapeHtml(money(selectedCoupon.totalDiscountAmountPaise != null ? selectedCoupon.totalDiscountAmountPaise : Number(selectedCoupon.totalDiscountAmount || 0) * 100))}</strong>
                            </p>
                          </div>
                        `;
                      }
                      if (supportsTrackedLink) {
                        const emptyHint = selectedType === 'private'
                          ? 'No tracking link generated yet. Generate one to allow any recipient with the link to redeem once per customer and track clicks & conversions.'
                          : selectedType === 'influencer'
                            ? 'No tracking link generated yet. Generate one to share an influencer tracking link that auto-applies this coupon, credits influencer commissions, and tracks clicks & conversions.'
                            : 'No tracking link generated yet. Generate one to share a trackable link that auto-applies this coupon and tracks clicks & conversions.';
                        return `
                          <div class="admin-list__item" style="background:var(--admin-surface-subtle, #fcfaf8);border:1px solid var(--admin-border, #e5e0da);padding:12px;border-radius:8px;">
                            <p class="admin-list__item-title" style="margin-bottom:6px;">Shareable Tracking Link</p>
                            <p class="admin-list__item-sub" style="margin-bottom:10px;">${escapeHtml(emptyHint)}</p>
                            <button class="admin-btn admin-btn--soft admin-btn--sm" type="button" data-action="generate-coupon-tracking-link" data-id="${escapeHtml(String(selectedCoupon.id))}">Generate Tracking Link</button>
                          </div>
                        `;
                      }
                      return '';
                    })()}
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">Owner</p>
                      <p class="admin-list__item-sub">
                        ${escapeHtml(getCouponTypeValue(selectedCoupon) === 'private' ? (selectedCoupon.recipientEmail ? `${selectedCoupon.recipientEmail}${selectedCoupon.recipientName ? ` (${selectedCoupon.recipientName})` : ''}` : 'Private') : (getCouponTypeValue(selectedCoupon) === 'friends_family' ? 'Friends & Family Network' : (getCouponInfluencerLabel(selectedCoupon) || (getCouponTypeValue(selectedCoupon) === 'influencer' ? 'Influencer' : 'General'))))}
                      </p>
                    </div>
                    ${['general', 'seasonal', 'festival', 'first_purchase'].includes(getCouponTypeValue(selectedCoupon)) ? `
                      <div class="admin-list__item">
                        <p class="admin-list__item-title">Checkout Visibility</p>
                        <p class="admin-list__item-sub">${selectedCoupon.showAtCheckout ? 'Shown publicly at checkout' : 'Hidden from checkout list (link / manual code only)'}</p>
                      </div>
                    ` : ''}
                  </div>
                ` : '<p class="admin-table__muted">No coupon selected.</p>'}
              </div>
              <div class="admin-card__foot">
                <div class="admin-footer-actions">
                  <button class="admin-btn admin-btn--ghost" type="button" data-action="edit-coupon" data-id="${selectedCoupon?.id || ''}">Edit</button>
                  <button class="admin-btn admin-btn--soft" type="button" data-action="open-coupon-modal">Create New</button>
                </div>
              </div>
              </section>
            ` : ''}
          </div>
        </div>
      </section>
    `;
  }

  function renderInfluencerEditModal(influencers) {
    const selected = Array.isArray(influencers) ? influencers.filter(Boolean) : [];
    if (!selected.length) {
      toast('Select influencers', 'Select at least one influencer before editing.', 'warning');
      return;
    }
    const months = [...new Set(selected.flatMap((item) => (item.monthlySales || []).map((row) => row.month)).filter(Boolean))].sort().reverse();
    openModal({
      title: 'Edit selected influencers',
      subtitle: `${selected.length} influencer${selected.length === 1 ? '' : 's'} selected`,
      body: `
        <div class="admin-form">
          <label class="admin-field"><span>Report month</span><select class="admin-select" data-influencer-report-month><option value="">All months</option>${months.map((month) => `<option value="${escapeHtml(month)}">${escapeHtml(month)}</option>`).join('')}</select></label>
          <div class="admin-list" style="margin-top:14px;">${selected.map((item) => `<div class="admin-list__item"><strong>${escapeHtml(item.name || item.handle || `Influencer ${item.id}`)}</strong><span class="admin-table__muted">${escapeHtml(item.email || '')}</span></div>`).join('')}</div>
          <p class="admin-table__muted" style="margin:14px 0 6px;">Choose an action for every selected influencer.</p>
          <div class="admin-actions">
            <button class="admin-action-link" type="button" data-action="bulk-influencer-edit">Edit Influencer</button>
            <button class="admin-action-link" type="button" data-action="bulk-influencer-view-report">View Report</button>
            <button class="admin-action-link" type="button" data-action="bulk-influencer-download-report">Download Report</button>
            <button class="admin-action-link" type="button" data-action="bulk-influencer-email-report">Send to Email</button>
          </div>
        </div>
      `,
      footer: '<button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Close</button>',
      size: 'lg',
    });
  }

  function closeCampaignVariantDropdown() {
    const dropdown = document.querySelector('[data-campaign-variant-dropdown].is-open');
    if (!dropdown) return false;
    const menu = dropdown.querySelector('[data-campaign-variant-menu]');
    const toggle = dropdown.querySelector('[data-campaign-variant-toggle]');
    if (menu) menu.hidden = true;
    toggle?.setAttribute('aria-expanded', 'false');
    dropdown.classList.remove('is-open');
    return true;
  }

  function toggleCampaignVariantDropdown() {
    const dropdown = document.querySelector('[data-campaign-variant-dropdown]');
    if (!dropdown) return;
    const menu = dropdown.querySelector('[data-campaign-variant-menu]');
    const toggle = dropdown.querySelector('[data-campaign-variant-toggle]');
    const isOpen = dropdown.classList.contains('is-open');
    if (isOpen) {
      closeCampaignVariantDropdown();
    } else {
      closeCouponProductDropdown();
      dropdown.classList.add('is-open');
      if (menu) menu.hidden = false;
      toggle?.setAttribute('aria-expanded', 'true');
    }
  }

  function updateCampaignVariantsDropdownState() {
    const dropdown = document.getElementById('campaignVariantDropdown');
    if (!dropdown) return;
    const checkedBoxes = Array.from(dropdown.querySelectorAll('input[name="targetVariantIds"]:checked'));
    const allBoxes = Array.from(dropdown.querySelectorAll('input[name="targetVariantIds"]'));
    const trigger = dropdown.querySelector('[data-campaign-variant-toggle]');
    const countEl = dropdown.querySelector('#campaignVariantsCount');
    const numEl = dropdown.querySelector('#campaignSelectedVariantsNum');

    if (numEl) numEl.textContent = String(checkedBoxes.length);
    if (countEl) {
      countEl.innerHTML = `<span id="campaignSelectedVariantsNum">${checkedBoxes.length}</span> of ${allBoxes.length} selected`;
    }

    if (trigger) {
      if (!checkedBoxes.length) {
        trigger.textContent = 'Select variants...';
      } else if (checkedBoxes.length === 1) {
        trigger.textContent = checkedBoxes[0].dataset.name || '1 variant selected';
      } else if (allBoxes.length > 0 && checkedBoxes.length === allBoxes.length) {
        trigger.textContent = `All variants selected (${allBoxes.length})`;
      } else {
        const names = checkedBoxes.map((b) => b.dataset.name || '').filter(Boolean);
        const joined = names.join(', ');
        trigger.textContent = joined.length <= 28 ? joined : `${checkedBoxes.length} variants selected`;
      }
    }
  }

  function updateCampaignVariantsCount() {
    updateCampaignVariantsDropdownState();
  }

  function renderCampaignVariantDropdown(productId, selectedIds = []) {
    const product = (state.products || []).find((p) => Number(p.id) === Number(productId))
      || (state.products || []).find((p) => String(p.name || '').toLowerCase().includes('bottle') || Number(p.id) === 11);

    let variants = Array.isArray(product?.variants) && product.variants.length
      ? product.variants.filter((v) => Number(v.isActive ?? 1) === 1 && !v.deletedAt)
      : [];

    if (!variants.length && (Number(productId) === 11 || !productId)) {
      variants = [
        { id: 569, sku: 'HM-BTL-460-SLV', color: 'Silver', size: '460ml', price: 22990, stock: 85 },
        { id: 570, sku: 'HM-BTL-460-BLK', color: 'Black', size: '460ml', price: 22990, stock: 47 },
        { id: 571, sku: 'HM-BTL-460-GLD', color: 'Gold', size: '460ml', price: 22990, stock: 50 },
        { id: 572, sku: 'HM-BTL-460-BLU', color: 'Blue', size: '460ml', price: 22990, stock: 50 },
      ];
    }

    if (!variants.length) {
      return `
        <div class="admin-campaign-variant-dropdown" id="campaignVariantDropdown" data-campaign-variant-dropdown>
          <button class="admin-select admin-product-multiselect__trigger" type="button" id="campaignVariantDropdownTrigger" disabled style="opacity:0.6;cursor:not-allowed;">
            No variants available
          </button>
        </div>
      `;
    }

    const selectedSet = new Set(
      selectedIds && selectedIds.length
        ? selectedIds.map(Number)
        : [Number(variants[0].id)]
    );

    const selectedVariants = variants.filter((v) => selectedSet.has(Number(v.id)));
    let summaryText = 'Select variants...';
    if (selectedVariants.length === 1) {
      const v = selectedVariants[0];
      summaryText = [v.color, v.size].filter(Boolean).join(' ') || v.name || `Variant #${v.id}`;
    } else if (selectedVariants.length === variants.length) {
      summaryText = `All variants selected (${variants.length})`;
    } else if (selectedVariants.length > 1) {
      const names = selectedVariants.map((v) => [v.color, v.size].filter(Boolean).join(' ') || v.name || `#${v.id}`);
      const joined = names.join(', ');
      summaryText = joined.length <= 28 ? joined : `${selectedVariants.length} variants selected`;
    }

    return `
      <div class="admin-campaign-variant-dropdown" id="campaignVariantDropdown" data-campaign-variant-dropdown>
        <button
          class="admin-select admin-product-multiselect__trigger"
          type="button"
          id="campaignVariantDropdownTrigger"
          data-campaign-variant-toggle
          aria-expanded="false"
        >
          ${escapeHtml(summaryText)}
        </button>
        <div class="admin-campaign-variant-dropdown__menu" data-campaign-variant-menu hidden>
          <div class="admin-campaign-variant-dropdown__header">
            <span class="admin-campaign-variant-dropdown__count" id="campaignVariantsCount">
              <span id="campaignSelectedVariantsNum">${selectedVariants.length}</span> of ${variants.length} selected
            </span>
            <div class="admin-campaign-variant-dropdown__actions">
              <button type="button" class="admin-btn admin-btn--soft admin-btn--xs" data-action="campaign-select-all-variants">Select All</button>
              <button type="button" class="admin-btn admin-btn--ghost admin-btn--xs" data-action="campaign-clear-all-variants">Clear All</button>
            </div>
          </div>
          <div class="admin-campaign-variant-dropdown__options" id="campaignVariantCheckboxes">
            ${variants.map((v) => {
              const isChecked = selectedSet.has(Number(v.id));
              const variantTitle = [v.color, v.size].filter(Boolean).join(' ') || v.name || 'Default Variant';
              const priceDisplay = catalogPrice(v.price || 22990);
              return `
                <label class="admin-campaign-variant-option ${isChecked ? 'is-selected' : ''}" data-variant-id="${v.id}">
                  <input
                    type="checkbox"
                    name="targetVariantIds"
                    value="${v.id}"
                    data-name="${escapeHtml(variantTitle)}"
                    data-sku="${escapeHtml(v.sku || '')}"
                    data-color="${escapeHtml(v.color || '')}"
                    data-price="${v.price || 22990}"
                    ${isChecked ? 'checked' : ''}
                  />
                  <div class="admin-campaign-variant-option__info">
                    <span class="admin-campaign-variant-option__title">${escapeHtml(variantTitle)}</span>
                    ${v.sku ? `<span class="admin-campaign-variant-option__sku">${escapeHtml(v.sku)}</span>` : ''}
                  </div>
                  <span class="admin-campaign-variant-option__price">${escapeHtml(priceDisplay)}</span>
                </label>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;
  }

  function renderCampaignVariantCards(productId, selectedIds = []) {
    return renderCampaignVariantDropdown(productId, selectedIds);
  }

  function renderCampaignCreatorSection(selectedInfluencer) {
    const activeInfluencers = (state.influencers || []).filter((i) => i.active !== 0 && i.active !== false);
    const editingCampaign = state.editingCampaignId
      ? (state.campaigns || []).find((c) => Number(c.id) === Number(state.editingCampaignId))
      : null;
    const isEditing = Boolean(editingCampaign);

    const selectedInfId = isEditing
      ? Number(editingCampaign.influencerId)
      : (selectedInfluencer ? Number(selectedInfluencer.id) : (state.selectedInfluencerIdForCampaign || ''));
    const candidateCoupons = (state.coupons || []).filter((c) => {
      const portalMatch = !c.portal || c.portal === 'merch';
      return portalMatch;
    });

    const activeProducts = (state.products || []).filter((p) => Number(p.isActive ?? 1) === 1 && !p.deletedAt);
    const defaultProduct = activeProducts.find((p) => String(p.name || '').toLowerCase().includes('bottle') || Number(p.id) === 11) || activeProducts[0];
    const selectedProdId = isEditing
      ? Number(editingCampaign.targetProductId || 11)
      : (defaultProduct?.id || 11);
    const selectedCouponCode = isEditing ? String(editingCampaign.couponCode || '').trim() : '';
    const selectedSlug = isEditing ? String(editingCampaign.slug || '').trim() : '';
    const selectedVariantIds = isEditing ? (editingCampaign.targetVariantIds || [editingCampaign.targetVariantId]) : [];

    return `
      <div class="admin-campaign-creator">
        <div class="admin-campaign-creator__head">
          <h4 class="admin-campaign-creator__title">${isEditing ? `EDIT TRACKING LINK (/c/${escapeHtml(selectedSlug)})` : 'CREATE NEW TRACKING LINK'}</h4>
          <p class="admin-campaign-creator__desc">${isEditing ? 'Update the influencer, coupon, target product, or variants for this tracking link.' : 'Fill in the details below to generate an attributable Instagram Story tracking link (<code>/c/:slug</code>).'}</p>
        </div>
        
        <form id="campaignCreateForm" class="admin-campaign-form" data-form="campaign-create" onsubmit="return false;">
          <div class="admin-campaign-form__grid">
            <div class="admin-campaign-field">
              <div class="admin-step-label">
                <span class="admin-step-pill">Step 1</span>
                <label for="campaignInfluencerSelect">Influencer <span class="admin-required-star">*</span></label>
              </div>
              <select class="admin-select" name="influencerId" id="campaignInfluencerSelect" required style="width:100%;">
                <option value="">-- Select Influencer --</option>
                ${(state.influencers || []).map((inf) => `
                  <option value="${inf.id}" ${Number(inf.id) === Number(selectedInfId) ? 'selected' : ''}>
                    ${escapeHtml(inf.name || 'Unnamed')} (@${escapeHtml(inf.handle || 'no-handle')}) ${!inf.active ? '— [Inactive]' : ''}
                  </option>
                `).join('')}
              </select>
            </div>

            <div class="admin-campaign-field">
              <div class="admin-step-label">
                <span class="admin-step-pill">Step 2</span>
                <label for="campaignCouponSelect">Coupon <span class="admin-required-star">*</span></label>
              </div>
              <select class="admin-select" name="couponCode" id="campaignCouponSelect" required style="width:100%;">
                <option value="">-- Select Coupon --</option>
                ${candidateCoupons.map((c) => {
                  const isAssigned = selectedInfId && (Number(c.influencerId || c.influencer_id) === Number(selectedInfId));
                  const isAct = Number(c.is_active ?? c.active ?? 1) === 1;
                  const isSel = isEditing && String(c.code).toLowerCase() === selectedCouponCode.toLowerCase();
                  return `
                    <option value="${escapeHtml(c.code)}" data-influencer-id="${c.influencerId || c.influencer_id || ''}" data-discount="${escapeHtml(couponDiscountLabel(c))}" data-active="${isAct ? '1' : '0'}" ${isSel ? 'selected' : ''}>
                      ${escapeHtml(c.code)} (${escapeHtml(couponDiscountLabel(c))})${isAssigned ? ' ★ Assigned' : ''}${!isAct ? ' [Inactive]' : ''}
                    </option>
                  `;
                }).join('')}
              </select>
              <div id="campaignCouponFeedback" class="admin-field-hint" style="font-size:12px;color:var(--admin-muted);margin-top:2px;"></div>
            </div>

            <div class="admin-campaign-field">
              <div class="admin-step-label">
                <span class="admin-step-pill">Step 3</span>
                <label for="campaignTargetProductSelect">Target Product <span class="admin-required-star">*</span></label>
              </div>
              <select class="admin-select" name="targetProductId" id="campaignTargetProductSelect" required style="width:100%;">
                ${activeProducts.map((p) => `
                  <option value="${p.id}" ${Number(p.id) === Number(selectedProdId) ? 'selected' : ''}>
                    ${escapeHtml(p.name)}
                  </option>
                `).join('')}
              </select>
            </div>

            <div class="admin-campaign-field">
              <div class="admin-step-label">
                <span class="admin-step-pill">Step 4</span>
                <label for="campaignVariantDropdownTrigger">Product Variants <span class="admin-required-star">*</span></label>
              </div>
              <div id="campaignVariantDropdownContainer">
                ${renderCampaignVariantDropdown(selectedProdId, selectedVariantIds)}
              </div>
            </div>

            <div class="admin-campaign-field" style="grid-column: 1 / -1;">
              <div class="admin-step-label">
                <span class="admin-step-pill">Step 5</span>
                <label for="campaignSlugInput">Campaign Slug <span class="admin-required-star">*</span></label>
              </div>
              <input class="admin-input" name="slug" id="campaignSlugInput" value="${escapeHtml(selectedSlug)}" placeholder="e.g. RyanH2" pattern="^[A-Za-z0-9_-]{2,50}$" required style="width:100%;" />
              <div class="admin-campaign-preview">
                <span class="admin-campaign-preview__label">Live Link Preview:</span>
                <span id="campaignSlugLiveUrl" class="admin-campaign-preview__code">${window.location.origin}/c/<span>${escapeHtml(selectedSlug || '...')}</span></span>
              </div>
            </div>
          </div>

          <div style="margin-top:6px;display:flex;align-items:center;gap:12px;">
            <button class="admin-btn admin-btn--primary admin-campaign-submit-btn" type="submit" id="btnSubmitCampaign">
              ${isEditing ? 'UPDATE TRACKING LINK' : 'GENERATE TRACKING LINK'}
            </button>
            ${isEditing ? `
              <button class="admin-btn admin-btn--ghost admin-campaign-submit-btn" type="button" data-action="cancel-edit-campaign">
                CANCEL
              </button>
            ` : ''}
            <span id="campaignFormFeedback" style="font-size:13px;"></span>
          </div>
        </form>
      </div>
    `;
  }

  function renderCampaignSuccessCard() {
    const c = state.latestCreatedCampaign;
    if (!c) {
      return `
        <div id="campaignGeneratedSuccessBanner" class="admin-campaign-success-card" style="display:none;">
          <div class="admin-campaign-success-card__top">
            <div class="admin-campaign-success-card__header">
              <span class="admin-campaign-success-card__icon" aria-hidden="true">✓</span>
              <strong class="admin-campaign-success-card__title">Tracking link created</strong>
            </div>
            <button type="button" class="admin-campaign-success-card__close" data-action="dismiss-campaign-success" title="Dismiss" aria-label="Dismiss">✕</button>
          </div>
          <div class="admin-campaign-success-card__body">
            <div class="admin-campaign-success-card__meta">
              <span class="admin-campaign-success-card__name" id="campaignSuccessName"></span>
              <span class="admin-campaign-success-card__sub" id="campaignSuccessSub"></span>
            </div>
            <div class="admin-campaign-success-card__url-row">
              <div class="admin-campaign-success-card__url-box">
                <input class="admin-campaign-success-card__input" id="campaignGeneratedUrlDisplay" readonly value="" />
              </div>
              <button class="admin-btn admin-btn--primary admin-campaign-success-card__copy-btn" type="button" data-action="copy-generated-campaign-link">
                COPY LINK
              </button>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div id="campaignGeneratedSuccessBanner" class="admin-campaign-success-card">
        <div class="admin-campaign-success-card__top">
          <div class="admin-campaign-success-card__header">
            <span class="admin-campaign-success-card__icon" aria-hidden="true">✓</span>
            <strong class="admin-campaign-success-card__title">Tracking link created</strong>
          </div>
          <button type="button" class="admin-campaign-success-card__close" data-action="dismiss-campaign-success" title="Dismiss" aria-label="Dismiss">✕</button>
        </div>
        <div class="admin-campaign-success-card__body">
          <div class="admin-campaign-success-card__meta">
            <span class="admin-campaign-success-card__name" id="campaignSuccessName">${escapeHtml(c.name || `${c.slug} Instagram Story`)}</span>
            <span class="admin-campaign-success-card__sub" id="campaignSuccessSub">${escapeHtml(c.influencerName || '')} &bull; ${escapeHtml(c.couponCode || '')}</span>
          </div>
          <div class="admin-campaign-success-card__url-row">
            <div class="admin-campaign-success-card__url-box">
              <input class="admin-campaign-success-card__input" id="campaignGeneratedUrlDisplay" readonly value="${escapeHtml(c.fullUrl || '')}" />
            </div>
            <button class="admin-btn admin-btn--primary admin-campaign-success-card__copy-btn" type="button" data-action="copy-generated-campaign-link">
              COPY LINK
            </button>
          </div>
        </div>
      </div>
    `;
  }

  function renderCampaignsTable() {
    const list = Array.isArray(state.campaigns) ? state.campaigns : [];
    return `
      <div class="admin-campaigns-section">
        <div class="admin-campaigns-section__head">
          <div>
            <h4 class="admin-campaigns-section__title">EXISTING TRACKING CAMPAIGNS</h4>
            <p class="admin-campaigns-section__sub">Manage your active influencer links and view their performance.</p>
          </div>
          <span class="admin-badge admin-badge--neutral" style="font-size:12px;padding:4px 10px;font-weight:600;">
            ${list.length} Campaign${list.length === 1 ? '' : 's'}
          </span>
        </div>
        <div class="admin-table-wrap">
          <table class="admin-table admin-campaigns-table">
            <thead>
              <tr>
                <th style="min-width:180px;">Campaign Link</th>
                <th style="min-width:140px;">Influencer</th>
                <th style="min-width:110px;">Coupon</th>
                <th style="min-width:160px;">Target Bottle</th>
                <th style="min-width:90px;text-align:center;">Status</th>
                <th style="min-width:80px;text-align:right;">Clicks</th>
                <th style="min-width:80px;text-align:right;">Orders</th>
                <th style="min-width:110px;text-align:right;">Revenue</th>
                <th style="min-width:120px;text-align:center;">Conversion Rate</th>
                <th style="min-width:160px;text-align:center;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${list.length ? list.map((c) => {
                const fullUrl = `${window.location.origin}/c/${escapeHtml(c.slug)}`;
                const targetVariants = Array.isArray(c.targetVariants) && c.targetVariants.length
                  ? c.targetVariants
                  : (c.targetVariantColor
                      ? [{ id: c.targetVariantId, color: c.targetVariantColor, size: c.targetVariantSize, sku: c.targetVariantSku, price: c.targetVariantPrice }]
                      : [{ id: 569, color: 'Silver', size: '460ml', sku: 'HM-BTL-460-SLV', price: 2299000 }]);
                const primaryVariant = targetVariants[0] || {};
                const variantPrice = primaryVariant.price || c.targetVariantPrice || 2299000;
                const allCount = Number(c.allProductVariantsCount || 4);
                const isAllColours = allCount > 1 && targetVariants.length >= allCount;
                const fullVariantList = targetVariants.map((tv) => `${tv.color || ''}${tv.size ? ` (${tv.size})` : ''}`.trim()).filter(Boolean).join(', ');

                return `
                  <tr>
                    <td class="admin-campaign-cell-link">
                      <strong>${escapeHtml(c.name || `${c.slug} Campaign`)}</strong>
                      <a href="${fullUrl}" target="_blank" rel="noopener" title="Open ${fullUrl}">/c/${escapeHtml(c.slug)} ↗</a>
                    </td>
                    <td>
                      <strong style="color:var(--admin-text);">${escapeHtml(c.influencerName || 'Unknown')}</strong><br>
                      <span class="admin-table__muted" style="font-size:12px;">@${escapeHtml(c.influencerHandle || 'no-handle')}</span>
                    </td>
                    <td>
                      <span class="admin-badge admin-badge--neutral" style="font-family:var(--font-mono, monospace);font-weight:700;font-size:12px;letter-spacing:0.04em;">${escapeHtml(c.couponCode)}</span>
                    </td>
                    <td>
                      <strong style="font-size:13px;color:var(--admin-text);display:block;">${escapeHtml(c.targetProductName || 'H2 Water Bottle')}</strong>
                      <div style="margin-top:4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        ${isAllColours ? `
                          <span class="admin-badge admin-badge--active" style="font-size:11px;font-weight:700;letter-spacing:0.04em;background:rgba(46,125,50,0.12);color:#1b5e20;border:1px solid rgba(46,125,50,0.3);" title="${escapeHtml(fullVariantList)}">
                            ALL ${targetVariants.length} COLOURS
                          </span>
                        ` : (targetVariants.length === 1 ? `
                          <span class="admin-badge admin-badge--neutral" style="font-size:11px;font-weight:700;background:rgba(200,101,45,0.08);color:var(--admin-accent-dark,#9f3e1f);border:1px solid rgba(200,101,45,0.2);">
                            ${escapeHtml((primaryVariant.color || 'Variant') + (primaryVariant.size ? ` (${primaryVariant.size})` : '')).toUpperCase()}
                          </span>
                        ` : (targetVariants.length <= 2 ? targetVariants.map((tv) => `
                          <span class="admin-badge admin-badge--neutral" style="font-size:11px;font-weight:700;background:rgba(200,101,45,0.08);color:var(--admin-accent-dark,#9f3e1f);border:1px solid rgba(200,101,45,0.2);">
                            ${escapeHtml((tv.color || 'Variant') + (tv.size ? ` (${tv.size})` : '')).toUpperCase()}
                          </span>
                        `).join('') : `
                          <span class="admin-badge admin-badge--neutral" style="font-size:11px;font-weight:700;letter-spacing:0.04em;background:rgba(200,101,45,0.08);color:var(--admin-accent-dark,#9f3e1f);border:1px solid rgba(200,101,45,0.2);" title="${escapeHtml(fullVariantList)}">
                            ${targetVariants.length} COLOURS
                          </span>
                        `))}
                        <strong style="font-size:12px;color:var(--admin-text);">${money(variantPrice)}</strong>
                      </div>
                      ${targetVariants.length === 1 && primaryVariant.sku ? `<span class="admin-table__muted" style="font-size:11px;display:block;margin-top:3px;">SKU: ${escapeHtml(primaryVariant.sku)}</span>` : ''}
                      ${targetVariants.length > 1 ? `<span class="admin-table__muted" style="font-size:11px;display:block;margin-top:3px;" title="${escapeHtml(fullVariantList)}">${escapeHtml(fullVariantList)}</span>` : ''}
                    </td>
                    <td style="text-align:center;">
                      <span class="admin-badge ${c.isActive ? 'admin-badge--active' : 'admin-badge--inactive'}" style="font-size:11px;font-weight:700;">
                        ${c.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td style="text-align:right;"><strong style="font-size:13px;">${formatCount(c.clicks)}</strong></td>
                    <td style="text-align:right;"><strong style="font-size:13px;">${formatCount(c.orders)}</strong></td>
                    <td style="text-align:right;"><strong style="font-size:13px;color:var(--admin-text);">${money(c.revenue)}</strong></td>
                    <td style="text-align:center;">
                      <span class="admin-badge ${c.conversionRate > 0 ? 'admin-badge--active' : 'admin-badge--neutral'}" style="font-size:11px;font-weight:700;">
                        ${c.conversionRate}%
                      </span>
                    </td>
                    <td style="text-align:center;">
                      <div class="admin-campaign-cell-actions" style="display:inline-flex;gap:8px;align-items:center;justify-content:center;">
                        <button class="admin-btn admin-btn--soft admin-campaign-btn" type="button" data-action="copy-campaign-link" data-url="${fullUrl}" title="Copy tracking URL to clipboard">
                          COPY LINK
                        </button>
                        <button class="admin-btn admin-btn--soft admin-campaign-btn" type="button" data-action="edit-campaign" data-id="${c.id}" title="Edit this campaign">
                          Edit
                        </button>
                        <button class="admin-btn ${c.isActive ? 'admin-btn--ghost' : 'admin-btn--soft'} admin-campaign-btn" type="button" data-action="toggle-campaign-active" data-id="${c.id}" data-active="${c.isActive ? 'true' : 'false'}" title="${c.isActive ? 'Deactivate this tracking link' : 'Activate this tracking link'}">
                          ${c.isActive ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('') : `
                <tr>
                  <td colspan="10" style="text-align:center;padding:32px 16px;color:var(--admin-muted);">
                    <div style="display:flex;flex-direction:column;align-items:center;gap:6px;">
                      <span style="font-size:20px;">🔗</span>
                      <strong style="font-size:14px;color:var(--admin-text);">No tracking campaigns created yet</strong>
                      <span style="font-size:12px;">Select an influencer and coupon above to generate your first link.</span>
                    </div>
                  </td>
                </tr>
              `}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  async function handleCampaignCreateSubmit(form) {
    const isEditing = Boolean(state.editingCampaignId);
    const influencerId = Number(form.querySelector('[name="influencerId"]')?.value);
    const couponCode = String(form.querySelector('[name="couponCode"]')?.value || '').trim();
    const targetProductId = Number(form.querySelector('[name="targetProductId"]')?.value) || 11;
    
    const checkedVariantBoxes = Array.from(form.querySelectorAll('#campaignVariantCheckboxes input[name="targetVariantIds"]:checked'));
    if (!checkedVariantBoxes.length) {
      toast('Variant Required', 'Please select at least one product variant for this campaign.', 'warning');
      return;
    }

    const targetVariantIds = checkedVariantBoxes.map((cb) => Number(cb.value)).filter(Boolean);
    const primaryBox = checkedVariantBoxes[0];
    const targetVariantId = Number(primaryBox.value) || 569;
    const targetVariantSku = primaryBox.dataset.sku || '';
    const selectedVariantColor = primaryBox.dataset.color || '';
    const slug = String(form.querySelector('[name="slug"]')?.value || '').trim();

    if (!influencerId) {
      toast('Influencer Required', 'Please select an influencer for this campaign.', 'warning');
      return;
    }
    if (!couponCode) {
      toast('Coupon Required', 'Please select a valid coupon for this campaign.', 'warning');
      return;
    }

    // Coupon verification against state
    const couponMatch = (state.coupons || []).find((c) => String(c.code).toLowerCase() === couponCode.toLowerCase());
    if (couponMatch) {
      if (couponMatch.portal && couponMatch.portal !== 'merch') {
        toast('Invalid Coupon', `Coupon '${couponCode}' does not belong to the merch portal.`, 'danger');
        return;
      }
      if (Number(couponMatch.is_active ?? couponMatch.active ?? 1) !== 1) {
        toast('Inactive Coupon', `Coupon '${couponCode}' is currently inactive.`, 'danger');
        return;
      }
      const exp = couponMatch.valid_till || couponMatch.expires_at;
      if (exp && new Date(exp).getTime() < Date.now()) {
        toast('Expired Coupon', `Coupon '${couponCode}' has expired.`, 'danger');
        return;
      }
    }

    if (!slug || !/^[A-Za-z0-9_-]{2,50}$/.test(slug)) {
      toast('Invalid Slug', 'Slug must be 2 to 50 alphanumeric characters (letters, numbers, hyphens, underscores).', 'warning');
      return;
    }

    // Duplicate check
    const duplicate = (state.campaigns || []).find((c) => String(c.slug).toLowerCase() === slug.toLowerCase() && (!isEditing || Number(c.id) !== Number(state.editingCampaignId)));
    if (duplicate) {
      toast('Duplicate Slug', `Campaign slug '${slug}' already exists. Please choose a different slug.`, 'danger');
      return;
    }

    const submitBtn = form.querySelector('#btnSubmitCampaign');
    if (submitBtn) submitBtn.disabled = true;

    try {
      const endpoint = isEditing ? `/api/merch/admin/campaigns/${state.editingCampaignId}` : '/api/merch/admin/campaigns';
      const method = isEditing ? 'PUT' : 'POST';
      const res = await apiRequest(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignId: state.editingCampaignId || undefined,
          influencerId,
          couponCode,
          targetProductId,
          targetVariantId,
          targetVariantIds,
          targetVariantSku,
          slug,
          name: `${slug} Instagram Story`,
        }),
      });

      if (res?.campaign) {
        const fullUrl = `${window.location.origin}/c/${res.campaign.slug}`;
        const selectedInf = (state.influencers || []).find((i) => Number(i.id) === influencerId);
        const variantSummary = targetVariantIds.length > 1
          ? `${targetVariantIds.length} Variants (${checkedVariantBoxes.map((b) => b.dataset.color || 'Variant').join(', ')})`
          : (selectedVariantColor ? `${selectedVariantColor} (460ml)` : 'Default Variant');
        state.latestCreatedCampaign = {
          slug: res.campaign.slug,
          fullUrl,
          name: res.campaign.name || `${slug} Instagram Story`,
          influencerName: selectedInf?.name || 'Influencer',
          couponCode,
          variantName: variantSummary,
        };
        const wasEditing = isEditing;
        state.editingCampaignId = null;
        toast(wasEditing ? 'Campaign Updated' : 'Campaign Created', `Tracking link for /c/${slug} ${wasEditing ? 'updated' : 'generated'} successfully.`, 'success');
        await loadCampaignData();
        renderInfluencers();

        const banner = document.getElementById('campaignGeneratedSuccessBanner');
        const display = document.getElementById('campaignGeneratedUrlDisplay');
        const nameEl = document.getElementById('campaignSuccessName');
        const subEl = document.getElementById('campaignSuccessSub');
        if (banner) {
          if (display) display.value = fullUrl;
          if (nameEl) nameEl.textContent = state.latestCreatedCampaign.name;
          if (subEl) subEl.textContent = `${state.latestCreatedCampaign.variantName} • ${state.latestCreatedCampaign.influencerName} • ${state.latestCreatedCampaign.couponCode}`;
          banner.style.display = 'flex';
          banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    } catch (err) {
      toast(isEditing ? 'Campaign Update Failed' : 'Campaign Creation Failed', err.message || 'Unable to save tracking campaign.', 'danger');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  function renderInfluencers() {
    const query = state.influencersSearch.trim().toLowerCase();
    const selectedInfluencerFilter = String(state.influencerDetailsFilter || 'all');
    const month = '';
    const getMonthStats = (influencer) => getInfluencerMonthStats(influencer, month);
    const getPeriodStats = (influencer) => {
      const period = state.influencersDatePeriod;
      const lifetime = {
        orders: Number(influencer.totalOrders || 0),
        revenue: Number(influencer.revenue || 0),
        commission: Number(influencer.commission || 0),
        couponUsage: Number(influencer.couponUsage || 0),
      };
      if (!period || period === 'all' || (period === 'custom' && (!state.influencersDateFrom || !state.influencersDateTo))) return lifetime;
      const rows = period === 'custom'
        ? (influencer.dailySales || []).filter((row) => matchesDateFilter(row.day, period, state.influencersDateFrom, state.influencersDateTo))
        : (influencer.monthlySales || []).filter((row) => matchesMonthFilter(row.month, period, state.influencersDateFrom, state.influencersDateTo));
      return rows
        .reduce((total, row) => ({
          orders: total.orders + Number(row.orders || 0),
          revenue: total.revenue + Number(row.revenue || 0),
          commission: total.commission + Number(row.commission || 0),
          couponUsage: total.couponUsage + Number(row.couponUsage || 0),
        }), { orders: 0, revenue: 0, commission: 0, couponUsage: 0 });
    };
    const getAssignedCouponCount = (influencer) => Array.isArray(influencer?.coupons)
      ? influencer.coupons.length
      : Number(influencer?.assignedCouponCount || influencer?.couponCount || 0);
    const filtered = state.influencers.filter((influencer) => {
      const matchesDetails = selectedInfluencerFilter === 'all' || String(influencer.id) === selectedInfluencerFilter;
      const matchesSearch = !query || [influencer.name, influencer.handle, influencer.email, influencer.phone]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
      return matchesDetails && matchesSearch;
    });
    const selectedInfluencer = filtered.find((influencer) => String(influencer.id) === String(state.selectedInfluencerId)) || filtered[0] || null;
    if (selectedInfluencer) state.selectedInfluencerId = selectedInfluencer.id;

    const visibleInfluencers = filtered;
    const statsSource = filtered;
    const totalRevenue = statsSource.reduce((sum, influencer) => sum + getPeriodStats(influencer).revenue, 0);
    const totalOrders = statsSource.reduce((sum, influencer) => sum + getPeriodStats(influencer).orders, 0);
    const totalCoupons = statsSource.reduce((sum, influencer) => sum + getPeriodStats(influencer).couponUsage, 0);

    els.influencersView.innerHTML = `
      <section class="admin-section">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Influencer Management</h2>
            <p class="admin-section__desc">Add, edit, deactivate, and assign coupons to campaign partners from one workspace.</p>
          </div>
          ${renderDateFilterControls('influencers', state.influencersDatePeriod, state.influencersDateFrom, state.influencersDateTo, state.influencers.flatMap((influencer) => influencer.monthlySales || []), (row) => row.month)}
        </div>
        <div class="admin-section__body">
          <div class="admin-grid admin-grid--stats admin-influencer-kpis">
            <article class="admin-stat">
              <div class="admin-stat__top">
                <div>
                  <p class="admin-stat__label">Influencers</p>
                  <p class="admin-stat__value">${formatCount(visibleInfluencers.length)}</p>
                </div>
              </div>
              <p class="admin-stat__note">Active and inactive partners in the current view.</p>
            </article>
            <article class="admin-stat">
              <div class="admin-stat__top">
                <div>
                  <p class="admin-stat__label">Total Orders</p>
                  <p class="admin-stat__value">${formatCount(totalOrders)}</p>
                </div>
              </div>
              <p class="admin-stat__note">Orders attributed to influencer campaigns.</p>
            </article>
            <article class="admin-stat">
              <div class="admin-stat__top">
                <div>
                  <p class="admin-stat__label">Revenue Generated</p>
                  <p class="admin-stat__value">${money(totalRevenue)}</p>
                </div>
              </div>
              <p class="admin-stat__note">Gross merch revenue linked to partners.</p>
            </article>
            <article class="admin-stat">
              <div class="admin-stat__top">
                <div>
                  <p class="admin-stat__label">Coupon Usage</p>
                  <p class="admin-stat__value">${formatCount(totalCoupons)}</p>
                </div>
              </div>
              <p class="admin-stat__note">Redemptions tracked across assigned codes.</p>
            </article>
          </div>

          <div class="admin-toolbar">
            <div class="admin-toolbar__group admin-influencer-search" style="flex:0 1 330px;">
              <input class="admin-input" data-input="influencersSearch" value="${escapeHtml(state.influencersSearch)}" placeholder="Search by name, handle, email, or phone" />
            </div>
            <div class="admin-toolbar__group" style="flex:0 1 220px;">
              <select class="admin-select" data-input="influencerDetailsFilter" aria-label="Influencer Details">
                <option value="all" ${selectedInfluencerFilter === 'all' ? 'selected' : ''}>All Influencers</option>
                ${state.influencers.map((influencer) => `<option value="${escapeHtml(influencer.id)}" ${String(influencer.id) === selectedInfluencerFilter ? 'selected' : ''}>${escapeHtml(influencer.name || influencer.handle || `Influencer ${influencer.id}`)}</option>`).join('')}
              </select>
            </div>
            <div class="admin-toolbar__group admin-influencer-actions">
              <button class="admin-btn admin-btn--soft" type="button" data-action="open-influencer-modal">Add Influencer</button>
              <button class="admin-btn admin-btn--soft admin-edit-action" type="button" data-action="edit-selected-influencers" ${state.selectedInfluencerIds.length ? '' : 'disabled'}>Edit${state.selectedInfluencerIds.length ? ` (${state.selectedInfluencerIds.length})` : ''}</button>
            </div>
          </div>

          <div class="admin-table-wrap">
            <table class="admin-table admin-influencer-table">
              <thead><tr><th><input type="checkbox" data-action="toggle-influencers-page-selection" aria-label="Select visible influencers" /> Influencer</th><th>Contact</th><th>Status</th><th>Coupons</th><th>Orders</th><th>Revenue</th><th>Commission Earned</th><th>Commission Paid</th><th>Balance Commission</th><th>Action</th></tr></thead>
              <tbody>${visibleInfluencers.length ? visibleInfluencers.map((influencer) => { const stats = getMonthStats(influencer); const commissionBalance = Math.max(0, Number(stats.commission || 0) - Number(influencer.paidCommission || 0)); return `<tr data-action="select-influencer" data-id="${influencer.id}">
                <td><input type="checkbox" data-action="toggle-influencer-selection" data-id="${influencer.id}" ${state.selectedInfluencerIds.includes(Number(influencer.id)) ? 'checked' : ''} aria-label="Select ${escapeHtml(influencer.name || 'influencer')}" /> <button class="admin-action-link" type="button" data-action="select-influencer" data-id="${influencer.id}">${escapeHtml(influencer.name || 'Unnamed')}</button><br><span class="admin-table__muted">${escapeHtml(influencer.handle || '')}</span></td>
                <td>${escapeHtml(influencer.email || 'Not added yet')}<br><span class="admin-table__muted">${escapeHtml(influencer.phone || 'Not added yet')}</span></td>
                <td><span class="admin-badge ${influencer.active ? 'admin-badge--active' : 'admin-badge--inactive'}">${influencer.active ? 'Active' : 'Inactive'}</span></td>
                <td>${formatCount(getAssignedCouponCount(influencer))}<br><span class="admin-table__muted">${getInfluencerCouponRecords(influencer).map((coupon) => `${escapeHtml(coupon.code)} — ${escapeHtml(couponDiscountLabel(coupon, influencer))}`).join('<br>') || 'None'}</span></td>
                <td>${formatCount(stats.orders)}</td><td>${money(stats.revenue)}</td><td>${money(stats.commission)}</td><td>${money(influencer.paidCommission || 0)} <span class="admin-badge admin-badge--neutral" style="font-size:10px;padding:1px 4px;">🔒</span></td><td>${money(commissionBalance)}</td>
                <td><button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="pay-influencer-commission" data-id="${influencer.id}" style="font-size:11px;padding:3px 8px;white-space:nowrap;">Pay</button></td>
              </tr>`; }).join('') : `<tr><td colspan="10">${renderEmptyState('No influencers found', 'Try a different search term or add a new influencer to start managing campaigns.')}</td></tr>`}</tbody>
            </table>
          </div>

          <div class="admin-grid admin-grid--two" style="margin-top:18px;">
            <section class="admin-card" id="influencer-profile-panel" tabindex="-1">
              <div class="admin-card__head">
                <h3 class="admin-card__title">Influencer Profile</h3>
                <p class="admin-card__sub">Full partner profile and coupon summary</p>
              </div>
              <div class="admin-card__body">
                ${selectedInfluencer ? `
                  <div class="admin-list">
                    <div class="admin-list__item">
                      <div class="admin-list__item-head">
                        <div>
                          <p class="admin-list__item-title">${escapeHtml(selectedInfluencer.name)}</p>
                          <p class="admin-list__item-sub">${escapeHtml(selectedInfluencer.handle)}</p>
                        </div>
                        <span class="admin-avatar">${escapeHtml(initials(selectedInfluencer.name))}</span>
                      </div>
                    </div>
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">Name</p>
                      <p class="admin-list__item-sub">${escapeHtml(selectedInfluencer.name || 'Not added yet')}</p>
                    </div>
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">Social Handle</p>
                      <p class="admin-list__item-sub">${escapeHtml(selectedInfluencer.handle || 'Not added yet')}</p>
                    </div>
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">Email</p>
                      <p class="admin-list__item-sub">${escapeHtml(selectedInfluencer.email || 'Not added yet')}</p>
                    </div>
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">Phone</p>
                      <p class="admin-list__item-sub">${escapeHtml(selectedInfluencer.phone || 'Not added yet')}</p>
                    </div>
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">Assigned Coupons</p>
                      ${renderAssignedCouponDetails(selectedInfluencer)}
                    </div>
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">Total Orders</p>
                      <p class="admin-list__item-sub">${formatCount(getMonthStats(selectedInfluencer).orders)}</p>
                    </div>
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">Revenue Generated</p>
                      <p class="admin-list__item-sub">${money(getMonthStats(selectedInfluencer).revenue)}</p>
                    </div>
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">Coupon Usage</p>
                      <p class="admin-list__item-sub">${formatCount(selectedInfluencer.couponUsage)}</p>
                    </div>
                    <div class="admin-list__item">
                      <p class="admin-list__item-title">No. of Coupons Assigned in Influencer</p>
                      <p class="admin-list__item-sub">${formatCount(getAssignedCouponCount(selectedInfluencer))}</p>
                    </div>
                    <div class="admin-list__item" style="background:var(--admin-surface-subtle);padding:14px;border-radius:10px;border:1px solid var(--admin-border);margin-top:12px;">
                      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
                        <div>
                          <p class="admin-list__item-title" style="margin:0;font-weight:700;">Commission Status</p>
                          <p class="admin-list__item-sub" style="margin:3px 0 0;">
                            Earned: <strong>${money(getMonthStats(selectedInfluencer).commission)}</strong> &bull;
                            Paid: <strong>${money(selectedInfluencer.paidCommission || 0)}</strong> <span class="admin-badge admin-badge--neutral" style="font-size:10px;padding:1px 5px;">🔒 Locked</span> &bull;
                            Balance: <strong style="color:var(--admin-primary);">${money(Math.max(0, Number(getMonthStats(selectedInfluencer).commission || 0) - Number(selectedInfluencer.paidCommission || 0)))}</strong>
                          </p>
                        </div>
                        <div style="display:flex;gap:6px;">
                          <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="pay-influencer-commission" data-id="${selectedInfluencer.id}">Pay Commission</button>
                          <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="view-commission-history" data-id="${selectedInfluencer.id}">History</button>
                        </div>
                      </div>
                    </div>
                  </div>
                ` : '<p class="admin-table__muted">No influencer selected.</p>'}
              </div>
              <div class="admin-card__foot">
                <div class="admin-footer-actions">
                  ${selectedInfluencer ? renderInfluencerActionLinks(selectedInfluencer) : ''}
                </div>
              </div>
            </section>
            <section class="admin-card">
              <div class="admin-card__head">
                <h3 class="admin-card__title">Performance Snapshot</h3>
                <p class="admin-card__sub">Selected influencer activity at a glance</p>
              </div>
              <div class="admin-card__body">
                ${selectedInfluencer ? `
                  <div class="admin-mini-chart">
                    ${renderMiniChart([
                      { label: 'Orders', value: Math.min(100, Number(getMonthStats(selectedInfluencer).orders || 0)), display: formatCount(getMonthStats(selectedInfluencer).orders) },
                      { label: 'Revenue', value: Math.min(100, Math.round(Number(getMonthStats(selectedInfluencer).revenue || 0) / 100000)), display: money(getMonthStats(selectedInfluencer).revenue) },
                      { label: 'Commission', value: Math.min(100, Math.round(Number(getMonthStats(selectedInfluencer).commission || 0) / 10000)), display: money(getMonthStats(selectedInfluencer).commission) },
                      { label: 'Coupon Usage', value: Math.min(100, Number(selectedInfluencer.couponUsage || 0)), display: formatCount(selectedInfluencer.couponUsage) },
                      { label: 'Coupons Assigned', value: Math.min(100, getAssignedCouponCount(selectedInfluencer) * 20), display: formatCount(getAssignedCouponCount(selectedInfluencer)) },
                    ])}
                  </div>
                ` : '<p class="admin-table__muted" style="margin:0;">Select an influencer to inspect their performance snapshot.</p>'}
              </div>
            </section>
          </div>

          <section class="admin-card admin-campaigns-panel" style="margin-top:24px;" id="influencer-campaigns-panel">
            <div class="admin-card__head">
              <div>
                <h3 class="admin-card__title" style="font-size:18px;font-weight:700;color:var(--admin-text);letter-spacing:-0.01em;">INFLUENCER TRACKING CAMPAIGNS</h3>
                <p class="admin-card__sub" style="margin-top:4px;font-size:13px;color:var(--admin-muted);">Create and manage influencer tracking links for H2 House of Health merch.</p>
              </div>
            </div>
            <div class="admin-card__body admin-campaigns-panel__body">
              ${renderCampaignCreatorSection(selectedInfluencer)}
              ${renderCampaignSuccessCard()}
              ${renderCampaignsTable()}
            </div>
          </section>
        </div>
      </section>
    `;
  }

  // ─── Offers ───

  async function loadOffers() {
    state.offersLoading = true;
    try {
      const data = await apiRequest('/api/merch/admin/offers');
      state.offers = (Array.isArray(data?.offers) ? data.offers : []).filter((item) => item && typeof item === 'object');
      if (state.loadErrors) delete state.loadErrors.offers;
    } catch (err) {
      console.error('[Admin] loadOffers error:', err);
      state.offers = [];
      if (state.loadErrors) state.loadErrors.offers = err?.message || 'Unable to load offers.';
    }
    state.offersLoading = false;
    renderViewSafe('offers');
  }

  // Returns an array of unique product objects (one per product, not per variant).
  // state.products is expanded by expandProductVariants so each row is a variant;
  // we deduplicate on parentProductId and reconstruct the full variants array.
  function getUniqueOfferProducts() {
    // Do not offer the static fallback catalog while the DB-backed catalog is loading.
    if (!state.productsLoaded) return [];

    const seen = new Map(); // parentProductId → product object with variants[]
    for (const row of state.products) {
      const pid = Number(row.parentProductId ?? row.productId ?? row.id);
      if (!Number.isInteger(pid) || pid <= 0 || seen.has(pid)) continue;
      const variants = Array.isArray(row.variants)
        ? row.variants.filter((variant) => Number(variant.isActive ?? 1) === 1 && !variant.deletedAt)
        : [];
      if (!variants.length) continue;
      seen.set(pid, {
        id: pid,
        name: row.name,
        category: row.category,
        image: row.image,
        offerEligible: row.offerEligible !== false,
        variants,
      });
    }
    return Array.from(seen.values()).filter((product) => product.offerEligible);
  }

  function renderOffers() {
    if (!els.offersView) return;
    const draft = state.offerDraft;
    const uniqueProducts = getUniqueOfferProducts();
    const isFlat = draft?.discountType === 'flat';
    const checkedIds = draft ? Object.keys(draft.checkedProducts || {}).map(Number) : [];
    const selectedVariantCount = draft
      ? Object.values(draft.checkedProducts || {}).reduce((count, productDraft) => count + Object.keys(productDraft.variants || {}).length, 0)
      : 0;

    // Build per-product rows. Selecting a product reveals its variants; each
    // selected variant gets its own empty discount input and offer record.
    const productCheckboxRows = uniqueProducts.map((p) => {
      const isChecked = checkedIds.includes(p.id);
      const productDraft = draft?.checkedProducts?.[p.id] || { variants: {} };
      const variants = Array.isArray(p.variants) ? p.variants : [];
      const variantRows = variants.map((variant) => {
        const variantId = String(variant.id);
        const selected = Boolean(productDraft.variants?.[variantId]);
        const value = productDraft.variants?.[variantId]?.discountValue ?? '';
        const label = [variant.size, variant.color].filter(Boolean).join(' / ') || variant.sku || `Variant ${variant.id}`;
        return `
          <div class="admin-offer-variant-row">
            <label class="admin-offer-variant-row__check">
              <input type="checkbox" data-offer-variant-for="${escapeHtml(String(p.id))}" data-offer-variant-id="${escapeHtml(variantId)}" ${selected ? 'checked' : ''} />
              <span class="admin-offer-variant-row__name">${escapeHtml(label)}</span>
            </label>
            ${selected ? `
              <label class="admin-offer-variant-row__discount">
                <span>Discount: ${isFlat ? '\u20b9' : '%'}</span>
                <input type="number" min="0.01" max="${isFlat ? '' : '100'}" step="0.01"
                       placeholder="Enter value"
                       required
                       value="${escapeHtml(String(value))}"
                       data-offer-discount-for="${escapeHtml(String(p.id))}"
                       data-offer-discount-variant="${escapeHtml(variantId)}" />
              </label>` : ''}
          </div>
        `;
      }).join('');
      return `
        <div class="admin-offer-product-row ${isChecked ? 'admin-offer-product-row--checked' : ''}">
          <label class="admin-offer-product-row__check">
            <input type="checkbox" data-offer-product-id="${escapeHtml(String(p.id))}" ${isChecked ? 'checked' : ''} />
            <span class="admin-offer-product-row__name">${escapeHtml(p.name)}</span>
            <span class="admin-offer-product-row__cat">${escapeHtml(p.category || '')}</span>
          </label>
          ${isChecked ? `<div class="admin-offer-variant-list">
            <p class="admin-table__muted" style="margin:0 0 6px;font-size:12px;">Select variants and enter a discount for each.</p>
            ${variantRows || '<p class="admin-table__muted" style="margin:0;">No variants available.</p>'}
          </div>` : ''}
        </div>
      `;
    }).join('');

    const editProduct = draft?.id
      ? uniqueProducts.find((p) => p.id === draft.productId) || null
      : null;
    const editVariant = editProduct?.variants?.find((variant) => String(variant.id) === String(draft?.variantId)) || null;

    els.offersView.innerHTML = `
      <section class="admin-section">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Offers</h2>
            <p class="admin-section__desc">Create promotional offers shown on the storefront under “Shop Offers”. Only active offers are visible to customers.</p>
          </div>
          <div class="admin-section__actions">
            <button class="admin-btn admin-btn--primary" type="button" data-action="new-offer">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M7 1v12M1 7h12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
              New Offer
            </button>
          </div>
        </div>
        <div class="admin-section__body">
          ${draft ? `
            <div class="admin-offer-form" id="offerForm">
              <h3>
                ${draft.id ? 'Edit Offer' : 'New Offer'}
                ${!draft.id && checkedIds.length > 0
                  ? `<span style="font-size:12px;font-weight:400;color:var(--admin-muted);margin-left:8px;">${selectedVariantCount} variant${selectedVariantCount === 1 ? '' : 's'} selected</span>`
                  : ''}
              </h3>
              ${state.offerError
                ? `<p style="color:var(--admin-danger,#c0392b);font-size:13px;margin:8px 0 0;">${escapeHtml(state.offerError)}</p>`
                : ''}

              <div class="admin-form-grid" style="margin-top:16px;">
                <label class="admin-field">
                  <span>Offer Name <span aria-hidden="true" style="color:var(--admin-danger,#c0392b)">*</span></span>
                  <input type="text" data-offer-input="name"
                         value="${escapeHtml(draft.name || '')}"
                         placeholder="e.g. Welcome Discount" />
                </label>
                <label class="admin-field">
                  <span>Short Description</span>
                  <input type="text" data-offer-input="shortDescription"
                         value="${escapeHtml(draft.shortDescription || '')}"
                         placeholder="Shown on the offer card" />
                </label>
                <label class="admin-field admin-field--wide">
                  <span>Full Description</span>
                  <textarea data-offer-input="fullDescription" rows="3"
                            placeholder="Detail shown when customer expands the offer"
                  >${escapeHtml(draft.fullDescription || '')}</textarea>
                </label>
                <label class="admin-field admin-field--wide">
                  <span>Terms &amp; Conditions</span>
                  <textarea data-offer-input="terms" rows="2"
                            placeholder="e.g. Valid until 31 Dec 2026. One per customer."
                  >${escapeHtml(draft.terms || '')}</textarea>
                </label>
                <label class="admin-field">
                  <span>Discount Type</span>
                  <select data-offer-input="discountType">
                    <option value="percentage" ${!isFlat ? 'selected' : ''}>Percentage (%)</option>
                    <option value="flat" ${isFlat ? 'selected' : ''}>Flat Amount (&#x20b9;)</option>
                  </select>
                </label>
                <label class="admin-field">
                  <span>Status</span>
                  <select data-offer-input="isActive">
                    <option value="1" ${draft.isActive !== 0 && draft.isActive !== false ? 'selected' : ''}>Active — shown on storefront</option>
                    <option value="0" ${draft.isActive === 0 || draft.isActive === false ? 'selected' : ''}>Inactive — hidden</option>
                  </select>
                </label>
              </div>

              ${draft.id ? `
                <!-- Edit mode: one existing offer targets one variant. -->
                <div style="margin-top:18px;">
                  <p class="admin-table__muted" style="margin:0 0 8px;">Product, Variant &amp; Discount</p>
                  <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
                    <strong>${escapeHtml(editProduct?.name || 'No product')}</strong>
                    <span class="admin-table__muted">${escapeHtml(editVariant ? [editVariant.size, editVariant.color].filter(Boolean).join(' / ') || editVariant.sku : 'Selected variant')}</span>
                    <label style="display:flex;align-items:center;gap:6px;font-size:13px;">
                      <span>Discount: ${isFlat ? '\u20b9' : '%'}</span>
                      <input type="number" min="0.01" max="${isFlat ? '' : '100'}" step="0.01"
                             data-offer-input="discountValue"
                             required
                             value="${escapeHtml(draft.discountValue ? (isFlat ? (Number(draft.discountValue) / 100).toFixed(2) : String(draft.discountValue)) : '')}"
                             placeholder="Enter value"
                             style="width:110px;" />
                    </label>
                  </div>
                </div>
              ` : `
                <!-- Create mode: product checkboxes with per-variant discount inputs -->
                <div style="margin-top:18px;">
                  <p class="admin-table__muted" style="margin:0 0 10px;">
                    Select Products and Variants
                    <span style="font-size:12px;"> — tick each variant and enter its discount</span>
                  </p>
                  <div class="admin-offer-product-list">
                    ${productCheckboxRows || `<p class="admin-table__muted">${state.productsLoading ? 'Loading products…' : 'No products available.'}</p>`}
                  </div>
                </div>
              `}

              <div class="admin-toolbar" style="margin-top:20px;">
                <button class="admin-btn admin-btn--primary" type="button" data-action="save-offer">
                  ${draft.id ? 'Save Changes' : selectedVariantCount ? `Create ${selectedVariantCount} Offers` : 'Create Offer'}
                </button>
                <button class="admin-btn admin-btn--ghost" type="button" data-action="cancel-offer">Cancel</button>
              </div>
            </div>
          ` : ''}

          ${state.offersLoading
            ? '<p class="admin-table__muted" style="padding:12px 0;">Loading offers\u2026</p>'
            : state.offers.length === 0
              ? `<div class="admin-offers-empty">
                   <div class="admin-offers-empty__icon">◈</div>
                   <p>No offers yet.<br>Click <strong>New Offer</strong> to create your first promotional offer.</p>
                 </div>`
              : `
            <div class="admin-table-wrap">
              <table class="admin-table admin-table--offers">
                <colgroup>
                  <col class="col-offer">
                  <col class="col-product">
                  <col class="col-discount">
                  <col class="col-status">
                  <col class="col-actions">
                </colgroup>
                <thead><tr>
                  <th>Offer</th>
                  <th>Product / Variant</th>
                  <th>Discount</th>
                  <th>Status</th>
                  <th></th>
                </tr></thead>
                <tbody>
                  ${state.offers.map((offer) => `
                    <tr>
                      <td>
                        <span class="admin-offer-name">${escapeHtml(offer.name)}</span>
                        ${offer.shortDescription ? `<span class="admin-table__muted">${escapeHtml(offer.shortDescription)}</span>` : ''}
                      </td>
                      <td>${offer.productName
                        ? `<span class="admin-offer-product-name">${escapeHtml(offer.productName)}</span>${
                            offer.variantSku
                              ? `<span class="admin-offer-variant-tag">${escapeHtml([offer.variantSize, offer.variantColor].filter(Boolean).join(' / ') || offer.variantSku)}</span>`
                              : ''}`
                        : '<span class="admin-table__muted">\u2014</span>'}</td>
                      <td>${offer.discountType === 'percentage'
                        ? `${escapeHtml(String(offer.discountValue))}%`
                        : `\u20b9${escapeHtml((Number(offer.discountValue) / 100).toFixed(2))}`}
                      </td>
                      <td>
                        <span class="admin-badge ${offer.isActive ? 'admin-badge--active' : 'admin-badge--inactive'}">
                          ${offer.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td>
                        <div class="admin-table-actions">
                          <button class="admin-btn admin-btn--ghost" type="button"
                                  data-action="edit-offer" data-offer-id="${escapeHtml(String(offer.id))}">Edit</button>
                          <button class="admin-btn admin-btn--ghost admin-btn--danger" type="button"
                                  data-action="delete-offer" data-offer-id="${escapeHtml(String(offer.id))}">Delete</button>
                        </div>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </section>
    `;

    // ── Wire shared text/select inputs ──
    els.offersView.querySelectorAll('[data-offer-input]').forEach((input) => {
      input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', () => {
        if (!state.offerDraft) return;
        const key = input.dataset.offerInput;
        if (key === 'discountType') {
          state.offerDraft.discountType = input.value;
          // Values are unit-specific. Clear them when the type changes so a
          // percentage is never silently reused as rupees (or vice versa).
          state.offerDraft.discountValue = '';
          Object.values(state.offerDraft.checkedProducts || {}).forEach((productDraft) => {
            Object.values(productDraft.variants || {}).forEach((variantDraft) => {
              variantDraft.discountValue = '';
            });
          });
          renderOffers();
          return;
        }
        if (key === 'isActive') {
          state.offerDraft.isActive = Number(input.value);
          return;
        }
        if (key === 'discountValue') {
          // Edit mode single discount field.
          state.offerDraft.discountValue = input.value;
          return;
        }
        state.offerDraft[key] = input.value;
      });
    });

    // ── Wire product checkboxes ──
    els.offersView.querySelectorAll('[data-offer-product-id]').forEach((cb) => {
      cb.addEventListener('change', () => {
        if (!state.offerDraft) return;
        const pid = Number(cb.dataset.offerProductId);
        if (cb.checked) {
          state.offerDraft.checkedProducts = state.offerDraft.checkedProducts || {};
          state.offerDraft.checkedProducts[pid] = state.offerDraft.checkedProducts[pid] || { variants: {} };
        } else {
          delete (state.offerDraft.checkedProducts || {})[pid];
        }
        renderOffers();
      });
    });

    // ── Wire per-variant checkboxes ──
    els.offersView.querySelectorAll('[data-offer-variant-for]').forEach((cb) => {
      cb.addEventListener('change', () => {
        if (!state.offerDraft) return;
        const pid = String(cb.dataset.offerVariantFor);
        const variantId = String(cb.dataset.offerVariantId);
        const productDraft = state.offerDraft.checkedProducts?.[pid];
        if (!productDraft) return;
        productDraft.variants = productDraft.variants || {};
        if (cb.checked) {
          productDraft.variants[variantId] = productDraft.variants[variantId] || { discountValue: '' };
        } else {
          delete productDraft.variants[variantId];
        }
        renderOffers();
      });
    });

    // ── Wire per-variant discount inputs ──
    els.offersView.querySelectorAll('[data-offer-discount-for]').forEach((input) => {
      input.addEventListener('input', () => {
        if (!state.offerDraft) return;
        const pid = String(input.dataset.offerDiscountFor);
        const variantId = String(input.dataset.offerDiscountVariant);
        const variantDraft = state.offerDraft.checkedProducts?.[pid]?.variants?.[variantId];
        if (variantDraft) variantDraft.discountValue = input.value;
      });
    });

    // ── Wire action buttons ──
    els.offersView.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => handleOfferAction(btn.dataset.action, btn.dataset));
    });
  }

  async function handleOfferAction(action, dataset = {}) {
    if (action === 'new-offer') {
      state.offerDraft = {
        name: '', shortDescription: '', fullDescription: '', terms: '',
        checkedProducts: {},   // { [productId]: { variants: { [variantId]: { discountValue } } } }
        discountType: 'percentage',
        isActive: 1,
        // Legacy single-product fields kept for edit compatibility:
        productId: null, variantId: null, discountValue: '',
      };
      state.offerError = '';
      renderOffers();
      els.offersView.querySelector('#offerForm')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (action === 'cancel-offer') {
      state.offerDraft = null;
      state.offerError = '';
      renderOffers();
      return;
    }

    if (action === 'edit-offer') {
      const offer = state.offers.find((o) => String(o.id) === String(dataset.offerId));
      if (!offer) return;
      // Edit mode is single-product only. We use the legacy productId/discountValue fields.
      state.offerDraft = {
        id: offer.id,
        name: offer.name || '',
        shortDescription: offer.shortDescription || '',
        fullDescription: offer.fullDescription || '',
        terms: offer.terms || '',
        discountType: offer.discountType || 'percentage',
        discountValue: offer.discountType === 'flat'
          ? (Number(offer.discountValue || 0) / 100)
          : (offer.discountValue ?? ''),
        isActive: offer.isActive ? 1 : 0,
        productId: offer.productId ?? null,
        variantId: offer.variantId ?? null,
      };
      state.offerError = '';
      renderOffers();
      els.offersView.querySelector('#offerForm')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (action === 'save-offer') {
      const draft = state.offerDraft;
      if (!draft) return;
      if (!String(draft.name || '').trim()) {
        state.offerError = 'Offer name is required.';
        renderOffers();
        return;
      }

      const validateDiscount = (rawValue) => {
        const raw = String(rawValue ?? '').trim();
        const value = Number(raw);
        if (!raw || !Number.isFinite(value) || value <= 0) return false;
        return draft.discountType !== 'percentage' || value <= 100;
      };

      // ── Edit mode: single PATCH ──
      if (draft.id) {
        if (!draft.variantId) {
          state.offerError = 'This offer has no selected variant. It must be assigned to a variant before saving.';
          renderOffers();
          return;
        }
        if (!validateDiscount(draft.discountValue)) {
          state.offerError = draft.discountType === 'percentage'
            ? 'Enter a percentage greater than 0 and no more than 100.'
            : 'Enter a rupee discount greater than 0.';
          renderOffers();
          return;
        }
        const discountValuePaise = draft.discountType === 'flat'
          ? Math.round(Number(draft.discountValue) * 100)
          : Number(draft.discountValue);
        const payload = {
          name: String(draft.name).trim(),
          shortDescription: String(draft.shortDescription || '').trim(),
          fullDescription: String(draft.fullDescription || '').trim(),
          terms: String(draft.terms || '').trim(),
          productId: draft.productId || null,
          variantId: draft.variantId || null,
          discountType: draft.discountType,
          discountValue: discountValuePaise,
          isActive: draft.isActive ? 1 : 0,
        };
        try {
          await apiRequest(`/api/merch/admin/offers/${encodeURIComponent(draft.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          toast('Offer updated', `"${draft.name}" has been saved.`);
          state.offerDraft = null;
          state.offerError = '';
          await loadOffers();
        } catch (err) {
          state.offerError = err.message || 'Save failed.';
          renderOffers();
        }
        return;
      }

      // ── Create mode: one POST per selected variant ──
      const selectedVariants = [];
      for (const [pid, entry] of Object.entries(draft.checkedProducts || {})) {
        for (const [variantId, variantEntry] of Object.entries(entry.variants || {})) {
          selectedVariants.push({ productId: Number(pid), variantId: Number(variantId), entry: variantEntry });
        }
      }
      if (!selectedVariants.length) {
        state.offerError = 'Select at least one variant.';
        renderOffers();
        return;
      }

      const basePayload = {
        name: String(draft.name).trim(),
        shortDescription: String(draft.shortDescription || '').trim(),
        fullDescription: String(draft.fullDescription || '').trim(),
        terms: String(draft.terms || '').trim(),
        discountType: draft.discountType,
        isActive: draft.isActive ? 1 : 0,
      };

      let succeeded = 0;
      let failed = 0;
      const failMessages = [];

      for (const selectedVariant of selectedVariants) {
        const rawDiscount = String(selectedVariant.entry?.discountValue ?? '').trim();
        const numericDiscount = Number(rawDiscount);
        if (!rawDiscount || !Number.isFinite(numericDiscount) || numericDiscount <= 0 ||
            (draft.discountType === 'percentage' && numericDiscount > 100)) {
          state.offerError = draft.discountType === 'percentage'
            ? 'Enter a percentage greater than 0 and no more than 100 for every selected variant.'
            : 'Enter a rupee discount greater than 0 for every selected variant.';
          renderOffers();
          return;
        }
      }

      for (const selectedVariant of selectedVariants) {
        const numericDiscount = Number(selectedVariant.entry.discountValue);
        const discountValueFinal = draft.discountType === 'flat'
          ? Math.round(numericDiscount * 100) // rupees → paise
          : numericDiscount;                  // percentage: store as-is

        const payload = {
          ...basePayload,
          productId: selectedVariant.productId,
          variantId: selectedVariant.variantId,
          discountValue: discountValueFinal,
        };

        try {
          await apiRequest('/api/merch/admin/offers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          succeeded++;
        } catch (err) {
          failed++;
          failMessages.push(err.message || `Failed for variant ID ${selectedVariant.variantId}`);
        }
      }

      state.offerDraft = null;
      state.offerError = '';

      if (succeeded > 0 && failed === 0) {
        toast('Offers created', `${succeeded} offer${succeeded === 1 ? '' : 's'} created successfully.`);
      } else if (succeeded > 0 && failed > 0) {
        toast('Partial success', `${succeeded} created, ${failed} failed: ${failMessages.join('; ')}`, 'warning');
      } else {
        toast('Create failed', failMessages.join('; ') || 'All offers failed to create.', 'warning');
      }
      await loadOffers();
      return;
    }

    if (action === 'delete-offer') {
      if (!window.confirm('Delete this offer? This cannot be undone.')) return;
      try {
        await apiRequest(`/api/merch/admin/offers/${encodeURIComponent(dataset.offerId)}`, {
          method: 'DELETE',
        });
        toast('Offer deleted', 'The offer has been removed.');
        await loadOffers();
      } catch (err) {
        toast('Delete failed', err.message || 'Unable to delete offer.', 'warning');
      }
    }
  }


  function renderReports() {
    if (state.reportsLoading && !state.reports) {
      els.reportsView.innerHTML = `
        <section class="admin-section">
          <div class="admin-section__head">
            <div>
              <h2 class="admin-section__title">Reports</h2>
              <p class="admin-section__desc">Loading report data...</p>
            </div>
          </div>
          <div class="admin-section__body">
            ${renderEmptyState('Loading reports', 'Calculating merch orders, revenue, coupon usage, and commission.')}
          </div>
        </section>
      `;
      return;
    }

    if (!state.orders.length && !state.products.length && !state.reports) {
      els.reportsView.innerHTML = `
        <section class="admin-section">
          <div class="admin-section__head">
            <div>
              <h2 class="admin-section__title">Reports</h2>
              <p class="admin-section__desc">Reports are waiting on live data sources.</p>
            </div>
          </div>
          <div class="admin-section__body">
            ${renderEmptyState('No report data yet', 'Connect sales, order, and customer APIs before exporting CSV, Excel, or PDF reports.')}
          </div>
        </section>
      `;
      return;
    }

    const reportTiles = [
      { title: 'Revenue Report', meta: 'Payment capture and return impact', target: 'revenue-report' },
      { title: 'Orders Report', meta: 'Fulfillment stages and channel breakdown', target: 'orders-report' },
      { title: 'Products Report', meta: 'Product-wise units, orders, and sales revenue', target: 'products-report' },
      { title: 'Coupons Report', meta: 'Usage, expiry, and owner split', target: 'coupons-report' },
      { title: 'Influencer Report', meta: 'Campaign performance and revenue contribution', target: 'influencer-report' },
      { title: 'Monthly Influencer Report', meta: 'Month-wise sales and commission by influencer', target: 'monthly-influencer-report' },
    ];
    const summary = state.reports?.summary || {};
    const influencerReports = Array.isArray(state.reports?.influencerReports) ? state.reports.influencerReports : [];
    const monthlyInfluencerReports = Array.isArray(state.reports?.monthlyInfluencerReports) ? state.reports.monthlyInfluencerReports : [];
    const liveStatusDistribution = buildOrderStatusDistribution(state.orders);
    const statusBreakdown = state.reports?.statusBreakdown || liveStatusDistribution.breakdown;
    const reportOrderTotal = summary.orderCount ?? liveStatusDistribution.total ?? 0;
    const reportSegments = Object.entries(statusBreakdown)
      .filter(([, count]) => Number(count || 0) > 0)
      .map(([status, count]) => ({
        status,
        label: ORDER_STATUS_META[normalizeOrderStatus(status)]?.label || getStatusLabel(status),
        color: ORDER_STATUS_META[normalizeOrderStatus(status)]?.color || '#a65b43',
        count: Number(count || 0),
        percent: reportOrderTotal ? (Number(count || 0) / reportOrderTotal) * 100 : 0,
      }));
    const reportDistribution = {
      total: reportOrderTotal,
      segments: reportSegments,
    };
    const productSalesRows = Array.isArray(state.reports?.productSales)
      ? state.reports.productSales
      : (Array.isArray(state.reports?.topProducts) ? state.reports.topProducts : []);
    const couponReportRows = [...(Array.isArray(state.coupons) ? state.coupons : [])]
      .sort((left, right) => getCouponRedemptionCount(right) - getCouponRedemptionCount(left))
      .slice(0, 5);

    const allInfluencerList = (state.influencers && state.influencers.length)
      ? state.influencers
      : influencerReports;
    const selectedReportInfluencerId = Number(state.reportInfluencerId || 0);
    const selectedReportInfluencer = allInfluencerList.find((inf) => Number(inf.id) === selectedReportInfluencerId) || null;
    const selectedInfStats = selectedReportInfluencer
      ? (influencerReports.find((r) => Number(r.id) === Number(selectedReportInfluencer.id)) || selectedReportInfluencer)
      : null;
    const selectedInfOrders = selectedReportInfluencer
      ? (state.orders || []).filter((o) => Number(o.influencerId) === Number(selectedReportInfluencer.id) && isReportableInfluencerOrder(o))
      : [];
    const displayedMonthlyReports = selectedReportInfluencerId
      ? monthlyInfluencerReports.filter((r) => Number(r.influencerId || r.id) === selectedReportInfluencerId)
      : monthlyInfluencerReports;

    els.reportsView.innerHTML = `
      <section class="admin-section">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Reports</h2>
            <p class="admin-section__desc">Filter by date and export CSV, Excel, or PDF placeholder reports.</p>
          </div>
        </div>
        <div class="admin-section__body">
          <div class="admin-toolbar admin-influencer-toolbar">
            <div class="admin-toolbar__group">
              <input class="admin-input" type="date" data-input="reportFrom" value="${escapeHtml(state.reportFrom)}" />
              <input class="admin-input" type="date" data-input="reportTo" value="${escapeHtml(state.reportTo)}" />
              <select class="admin-select" data-input="reportFormat">
                <option value="csv" ${state.reportFormat === 'csv' ? 'selected' : ''}>CSV</option>
                <option value="excel" ${state.reportFormat === 'excel' ? 'selected' : ''}>Excel</option>
                <option value="pdf" ${state.reportFormat === 'pdf' ? 'selected' : ''}>Printable HTML</option>
              </select>
            </div>
            <div class="admin-toolbar__group">
              <button class="admin-btn admin-btn--ghost" type="button" data-action="export-report">Download Report</button>
              <button class="admin-btn admin-btn--soft" type="button" data-action="email-report">Send via Email</button>
            </div>
          </div>

          <div class="admin-report-grid">
            ${reportTiles.map((tile) => `
              <div class="admin-report-card admin-report-card--interactive">
                <h3 class="admin-report-card__title">${escapeHtml(tile.title)}</h3>
                <p class="admin-report-card__meta">${escapeHtml(tile.meta)}</p>
                <div class="admin-actions">
                  <button class="admin-action-link" type="button" data-action="open-report-section" data-target="${escapeHtml(tile.target)}">View report</button>
                  <button class="admin-action-link" type="button" data-action="download-report-section" data-target="${escapeHtml(tile.target)}">Download</button>
                </div>
              </div>
            `).join('')}
          </div>

          <div class="admin-card-grid admin-card-grid--2" style="margin-top:18px;">
            <section class="admin-card" id="revenue-report">
              <div class="admin-card__head">
                <h3 class="admin-card__title">Revenue Report</h3>
                <p class="admin-card__sub">Date-filtered merch summary</p>
              </div>
              <div class="admin-card__body admin-mini-chart">
                ${renderMiniChart([
                  { label: 'Orders', value: Math.min(100, Number(summary.orderCount || 0)), display: formatCount(summary.orderCount) },
                  { label: 'Revenue', value: Math.min(100, Math.round(Number(summary.revenue || 0) / 100000)), display: money(summary.revenue) },
                  { label: 'Coupon Usage', value: Math.min(100, Number(influencerReports.reduce((sum, row) => sum + Number(row.couponUsage || 0), 0))), display: formatCount(influencerReports.reduce((sum, row) => sum + Number(row.couponUsage || 0), 0)) },
                  { label: 'Commission', value: Math.min(100, Math.round(influencerReports.reduce((sum, row) => sum + Number(row.commission || 0), 0) / 10000)), display: money(influencerReports.reduce((sum, row) => sum + Number(row.commission || 0), 0)) },
                ])}
              </div>
            </section>

            <section class="admin-card" id="orders-report">
              <div class="admin-card__head">
                <h3 class="admin-card__title">Order Status Distribution</h3>
                <p class="admin-card__sub">Filtered by selected date range</p>
              </div>
              <div class="admin-card__body" style="display:grid;place-items:center;gap:14px;">
                ${renderOrderStatusRing(reportDistribution)}
                <div class="admin-chip-row">
                  ${renderStatusLegend(reportDistribution)}
                </div>
                <p class="admin-table__muted" style="margin:0;">${formatCount(reportOrderTotal)} order(s) in the selected range.</p>
              </div>
            </section>
          </div>

          <section class="admin-card" id="products-report" style="margin-top:18px;">
            <div class="admin-card__head">
              <h3 class="admin-card__title">Product Sales Report</h3>
              <p class="admin-card__sub">Product-wise sales for the selected date range</p>
            </div>
            <div class="admin-card__body admin-table-wrap">
              ${productSalesRows.length ? `
                <table class="admin-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>SKU</th>
                      <th>Category</th>
                      <th>Units Sold</th>
                      <th>Orders</th>
                      <th>Sales Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${productSalesRows.map((product) => `
                      <tr>
                        <td><strong>${escapeHtml(product.name)}</strong><br><span class="admin-table__muted">${escapeHtml(product.description || '')}</span></td>
                        <td>${escapeHtml(product.sku || '—')}</td>
                        <td>${escapeHtml(product.category || '—')}</td>
                        <td><strong>${formatCount(product.quantity || 0)}</strong></td>
                        <td>${formatCount(product.orders || 0)}</td>
                        <td><strong>${money(product.revenue || 0)}</strong></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              ` : renderEmptyState('No product sales yet', 'Product-wise sales will appear here when orders are recorded in the selected date range.')}
            </div>
          </section>

          <section class="admin-card" id="coupons-report" style="margin-top:18px;">
            <div class="admin-card__head">
              <h3 class="admin-card__title">Coupons Report</h3>
              <p class="admin-card__sub">Usage, expiry, and owner split</p>
            </div>
            <div class="admin-card__body admin-table-wrap">
              ${couponReportRows.length ? `
                <table class="admin-table">
                  <thead>
                    <tr>
                      <th>Coupon</th>
                      <th>Type</th>
                      <th>Usage</th>
                      <th>Status</th>
                      <th>Owner</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${couponReportRows.map((coupon) => `
                      <tr>
                        <td><strong>${escapeHtml(coupon.code || '')}</strong></td>
                        <td>${escapeHtml(getCouponTypeLabel(coupon))}</td>
                        <td>${formatCount(getCouponRedemptionCount(coupon))}</td>
                        <td><span class="admin-badge ${Number(coupon.active ?? coupon.isActive ?? 0) === 1 ? 'admin-badge--active' : 'admin-badge--inactive'}">${Number(coupon.active ?? coupon.isActive ?? 0) === 1 ? 'Active' : 'Inactive'}</span></td>
                        <td>${escapeHtml(coupon.influencerName || coupon.owner || 'Store')}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              ` : renderEmptyState('No coupons found', 'Coupon usage will appear here once live order data is recorded.')}
            </div>
          </section>

          <section class="admin-card" id="influencer-report" style="margin-top:18px;">
            <div class="admin-card__head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
              <div>
                <h3 class="admin-card__title">${selectedReportInfluencer ? `Individual Influencer Report: ${escapeHtml(selectedReportInfluencer.name)}` : 'Influencer Performance Reports'}</h3>
                <p class="admin-card__sub">${selectedReportInfluencer ? `${escapeHtml(selectedReportInfluencer.handle || 'Creator')} &bull; ${escapeHtml(selectedReportInfluencer.email || 'No email')} &bull; ${escapeHtml(selectedReportInfluencer.phone || 'No phone')}` : 'View individual creator analytics, download branded PDF reports, and send via Email/WhatsApp'}</p>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <label style="font-size:12px;font-weight:600;color:var(--admin-muted, #6b7280);">Select Influencer:</label>
                <select class="admin-select" data-input="reportInfluencerId" style="min-width:210px;">
                  <option value="">All Influencers (Overview)</option>
                  ${allInfluencerList.map((inf) => `<option value="${inf.id}" ${Number(inf.id) === selectedReportInfluencerId ? 'selected' : ''}>${escapeHtml(inf.name)} (${escapeHtml(inf.handle || '')})</option>`).join('')}
                </select>
                ${selectedReportInfluencer ? '<button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="reset-report-influencer">All Influencers</button>' : ''}
              </div>
            </div>

            ${selectedReportInfluencer && selectedInfStats ? `
              <div class="admin-card__body">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:18px;background:rgba(174,84,49,0.06);padding:12px 16px;border-radius:10px;border:1px solid rgba(174,84,49,0.18);">
                  <div>
                    <span style="font-size:13px;font-weight:700;color:var(--admin-primary, #ae5431);">Actions for ${escapeHtml(selectedReportInfluencer.name)}</span>
                  </div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="view-influencer-report" data-id="${selectedReportInfluencer.id}">👁️ View Full Report</button>
                    <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="download-influencer-report-pdf" data-id="${selectedReportInfluencer.id}">📄 Download PDF</button>
                    <button class="admin-btn admin-btn--soft admin-btn--sm" type="button" data-action="email-influencer-report" data-id="${selectedReportInfluencer.id}">✉️ Send via Email</button>
                    <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="whatsapp-influencer-report" data-id="${selectedReportInfluencer.id}" style="background:#25D366;border-color:#25D366;color:#fff;">💬 Send via WhatsApp</button>
                  </div>
                </div>

                ${state.selectedInfluencerReport && Number(state.selectedInfluencerReportId) === selectedReportInfluencerId
                  ? buildInfluencerReportSectionsHtml(state.selectedInfluencerReport)
                  : (state.selectedInfluencerReportLoading
                    ? renderEmptyState('Loading detailed report', 'Fetching product-level breakdown and attributed sales history...')
                    : `
                      <div class="admin-grid admin-grid--stats" style="margin-bottom:18px;">
                        <article class="admin-stat"><p class="admin-stat__label">Confirmed Orders</p><p class="admin-stat__value">${formatCount(selectedInfStats.orders ?? selectedInfStats.totalOrders ?? 0)}</p>${Number(selectedInfStats.codPendingOrders || 0) > 0 ? `<span class="admin-table__muted" style="font-size:11px;">${formatCount(selectedInfStats.paidOrders ?? 0)} Paid &middot; ${formatCount(selectedInfStats.codPendingOrders || 0)} COD Pending</span>` : ''}</article>
                        <article class="admin-stat"><p class="admin-stat__label">Sales Generated</p><p class="admin-stat__value">${money(selectedInfStats.revenue || 0)}</p></article>
                        <article class="admin-stat"><p class="admin-stat__label">${selectedInfStats.hasDateFilter ? 'Commission Earned (Period)' : 'Commission Earned'}</p><p class="admin-stat__value">${money(selectedInfStats.commission || 0)}</p></article>
                        <article class="admin-stat"><p class="admin-stat__label">${selectedInfStats.hasDateFilter ? 'Commission Paid (In Period)' : 'Commission Paid'}</p><p class="admin-stat__value">${money(selectedInfStats.paidCommission || 0)}</p></article>
                        <article class="admin-stat"><p class="admin-stat__label">Outstanding Balance (Lifetime)</p><p class="admin-stat__value">${money(selectedInfStats.pendingCommission ?? Math.max(0, Number(selectedInfStats.commission || 0) - Number(selectedInfStats.paidCommission || 0)))}</p></article>
                      </div>
                    `)}
              </div>
            ` : `
              <div class="admin-card__body admin-table-wrap">
                ${influencerReports.length ? `
                  <table class="admin-table">
                    <thead>
                      <tr>
                        <th>Influencer</th>
                        <th>Coupons</th>
                        <th>Orders</th>
                        <th>Revenue</th>
                        <th>Coupon Usage</th>
                        <th>Commission</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${influencerReports.map((row) => `
                        <tr>
                          <td><strong>${escapeHtml(row.name)}</strong><br><span class="admin-table__muted">${escapeHtml(row.handle || '')}</span></td>
                          <td><div class="admin-chip-row">${renderCouponChips(row.coupons)}</div></td>
                          <td>${formatCount(row.orders)}</td>
                          <td><strong>${money(row.revenue)}</strong></td>
                          <td>${formatCount(row.couponUsage)}</td>
                          <td>${money(row.commission)}<br><span class="admin-table__muted">${row.hasDateFilter ? 'Period earned' : 'Earned total'}</span></td>
                          <td style="white-space:nowrap;">
                            <div style="display:flex;gap:4px;flex-wrap:wrap;">
                              <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-action="view-influencer-report" data-id="${row.id}" style="padding:2px 8px;font-size:11px;" title="View individual report details">👁️ View</button>
                              <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="download-influencer-report-pdf" data-id="${row.id}" style="padding:2px 8px;font-size:11px;" title="Download branded PDF report">📄 PDF</button>
                              <button class="admin-btn admin-btn--soft admin-btn--sm" type="button" data-action="email-influencer-report" data-id="${row.id}" style="padding:2px 8px;font-size:11px;" title="Send report via Email">✉️ Email</button>
                              <button class="admin-btn admin-btn--primary admin-btn--sm" type="button" data-action="whatsapp-influencer-report" data-id="${row.id}" style="padding:2px 8px;font-size:11px;background:#25D366;border-color:#25D366;color:#fff;" title="Send report via WhatsApp">💬 WhatsApp</button>
                            </div>
                          </td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                ` : renderEmptyState('No influencer attribution yet', 'Assign coupons to influencers and capture merch orders to populate this report.')}
              </div>
            `}
          </section>

          <section class="admin-card" id="monthly-influencer-report" style="margin-top:18px;">
            <div class="admin-card__head">
              <h3 class="admin-card__title">Monthly Influencer Breakdown</h3>
              <p class="admin-card__sub">${selectedReportInfluencer ? `Month-wise breakdown for ${escapeHtml(selectedReportInfluencer.name)}` : 'Month-wise sales and commission by influencer'}</p>
            </div>
            <div class="admin-card__body admin-table-wrap">
              ${displayedMonthlyReports.length ? `
                <table class="admin-table">
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th>Influencer</th>
                      <th>Handle</th>
                      <th>Orders</th>
                      <th>Revenue</th>
                      <th>Commission</th>
                      <th>Coupon Usage</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${displayedMonthlyReports.map((row) => `
                      <tr>
                        <td><strong>${escapeHtml(row.monthLabel || row.month)}</strong></td>
                        <td>${escapeHtml(row.name || '')}</td>
                        <td class="admin-table__muted">${escapeHtml(row.handle || '—')}</td>
                        <td>${formatCount(row.orders)}</td>
                        <td><strong>${money(row.revenue)}</strong></td>
                        <td>${money(row.commission)}</td>
                        <td>${formatCount(row.couponUsage)}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              ` : renderEmptyState('No monthly influencer activity yet', 'Capture orders across multiple months to see the sales and commission trend here.')}
            </div>
          </section>
        </div>
      </section>
    `;
  }

  function renderSettings() {
    const s = state.settings;
    els.settingsView.innerHTML = `
      <section class="admin-section">
        <div class="admin-section__head">
          <div>
            <h2 class="admin-section__title">Settings</h2>
            <p class="admin-section__desc">Store setup, gateway configuration, email templates, and admin permissions.</p>
          </div>
        </div>
        <div class="admin-section__body">
          <form class="admin-form" data-form="settings">
            <div class="admin-card-grid admin-card-grid--2">
              <article class="admin-card">
                <div class="admin-card__head">
                  <h3 class="admin-card__title">Store Settings</h3>
                  <p class="admin-card__sub">Core storefront details</p>
                </div>
                <div class="admin-card__body admin-form">
                  <label class="admin-field"><span>Store Name</span><input class="admin-input" name="storeName" value="${escapeHtml(s.storeName)}" /></label>
                  <label class="admin-field"><span>Support Email</span><input class="admin-input" name="supportEmail" value="${escapeHtml(s.supportEmail)}" /></label>
                  <label class="admin-field"><span>Support Phone</span><input class="admin-input" name="supportPhone" value="${escapeHtml(s.supportPhone)}" /></label>
                  <label class="admin-field"><span>Shipping Charges</span><input class="admin-input" name="shippingCharges" value="${escapeHtml(s.shippingCharges)}" /></label>
                  <label class="admin-field"><span>Low Stock Threshold</span><input type="number" min="0" class="admin-input" name="lowStockThreshold" value="${escapeHtml(s.lowStockThreshold || '15')}" /></label>
                  <label class="admin-field admin-field--wide"><span>Return Policy</span><textarea class="admin-textarea" name="returnPolicy">${escapeHtml(s.returnPolicy)}</textarea></label>
                  <label class="admin-field admin-field--wide"><span>Tax Settings</span><textarea class="admin-textarea" name="taxSettings">${escapeHtml(s.taxSettings)}</textarea></label>
                </div>
              </article>

              <article class="admin-card">
                <div class="admin-card__head">
                  <h3 class="admin-card__title">Payments and Email</h3>
                  <p class="admin-card__sub">Gateway, notifications, and template text</p>
                </div>
                <div class="admin-card__body admin-form">
                  <label class="admin-field"><span>Payment Gateway</span><input class="admin-input" name="paymentGateway" value="${escapeHtml(s.paymentGateway)}" /></label>
                  <label class="admin-field admin-field--wide"><span>Email Templates</span><textarea class="admin-textarea" name="emailTemplates">${escapeHtml(s.emailTemplates)}</textarea></label>
                  <label class="admin-field admin-field--wide"><span>Admin Users</span><textarea class="admin-textarea" name="adminUsers">${escapeHtml(s.adminUsers)}</textarea></label>
                  <label class="admin-field admin-field--wide"><span>Permissions</span><textarea class="admin-textarea" name="permissions">${escapeHtml(s.permissions)}</textarea></label>
                  <label class="admin-field admin-field--wide"><span>Notifications</span><textarea class="admin-textarea" name="notifications">${escapeHtml(s.notifications)}</textarea></label>
                </div>
              </article>
            </div>

            <div class="admin-footer-actions">
              <button class="admin-btn admin-btn--ghost" type="reset">Reset</button>
              <button class="admin-btn admin-btn--primary" type="submit">Save Settings</button>
            </div>
          </form>
        </div>
      </section>
    `;
  }

  // ── Change Password (3-step: send OTP → verify OTP → set new password) ──
  function renderChangePasswordModal(step = 'email', ctx = {}) {
    const adminEmail = state.currentUser?.email || 'h2houseofhealth@gmail.com';

    const steps = {
      email: {
        kicker: 'Step 1 of 3',
        title: 'Change Password',
        body: `
          <p style="margin:0 0 18px;color:var(--admin-muted);font-size:13px;line-height:1.6;">
            A one-time verification code will be sent to your admin email address.
          </p>
          <div class="admin-form-grid">
            <label class="admin-field admin-field--wide">
              <span>Admin Email</span>
              <input type="email" id="cpEmailInput"
                     value="${escapeHtml(adminEmail)}"
                     placeholder="admin@h2health.local"
                     autocomplete="email" />
            </label>
          </div>
          <p id="cpError" style="margin:10px 0 0;color:var(--admin-danger);font-size:13px;display:none;"></p>
        `,
        footer: `
          <button class="admin-btn admin-btn--primary" type="button" id="cpNextBtn">Send OTP</button>
          <button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button>
        `,
      },
      otp: {
        kicker: 'Step 2 of 3',
        title: 'Enter Verification Code',
        body: `
          <p style="margin:0 0 18px;color:var(--admin-muted);font-size:13px;line-height:1.6;">
            We sent a 6-digit code to <strong>${escapeHtml(ctx.email || adminEmail)}</strong>.
            Enter it below to continue.
          </p>
          <div class="admin-form-grid">
            <label class="admin-field admin-field--wide">
              <span>Verification Code</span>
              <input type="text" id="cpOtpInput"
                     inputmode="numeric" maxlength="6"
                     placeholder="123456"
                     autocomplete="one-time-code"
                     style="letter-spacing:0.22em;font-size:18px;text-align:center;" />
            </label>
          </div>
          <p id="cpError" style="margin:10px 0 0;color:var(--admin-danger);font-size:13px;display:none;"></p>
        `,
        footer: `
          <button class="admin-btn admin-btn--primary" type="button" id="cpNextBtn">Verify Code</button>
          <button class="admin-btn admin-btn--ghost" type="button" id="cpBackBtn">Back</button>
        `,
      },
      password: {
        kicker: 'Step 3 of 3',
        title: 'Set New Password',
        body: `
          <p style="margin:0 0 18px;color:var(--admin-muted);font-size:13px;line-height:1.6;">
            Choose a strong new password for your admin account.
          </p>
          <div class="admin-form-grid">
            <label class="admin-field admin-field--wide">
              <span>New Password</span>
              <input type="password" id="cpPasswordInput"
                     placeholder="Minimum 8 characters"
                     autocomplete="new-password"
                     minlength="8" />
            </label>
            <label class="admin-field admin-field--wide">
              <span>Confirm New Password</span>
              <input type="password" id="cpConfirmInput"
                     placeholder="Repeat new password"
                     autocomplete="new-password"
                     minlength="8" />
            </label>
          </div>
          <p id="cpError" style="margin:10px 0 0;color:var(--admin-danger);font-size:13px;display:none;"></p>
        `,
        footer: `
          <button class="admin-btn admin-btn--primary" type="button" id="cpNextBtn">Change Password</button>
          <button class="admin-btn admin-btn--ghost" type="button" id="cpBackBtn">Back</button>
        `,
      },
    };

    const cfg = steps[step];
    openModal({
      title: cfg.title,
      subtitle: cfg.kicker,
      body: cfg.body,
      footer: cfg.footer,
      size: 'sm',
    });

    const dialog = els.adminModalDialog;
    const errorEl = dialog.querySelector('#cpError');

    function showError(msg) {
      if (!errorEl) return;
      errorEl.textContent = msg;
      errorEl.style.display = msg ? 'block' : 'none';
    }

    function setLoading(btn, loading) {
      if (!btn) return;
      btn.disabled = loading;
      btn.textContent = loading
        ? 'Please wait…'
        : (step === 'email' ? 'Send OTP' : step === 'otp' ? 'Verify Code' : 'Change Password');
    }

    // Back buttons
    dialog.querySelector('#cpBackBtn')?.addEventListener('click', () => {
      if (step === 'otp') renderChangePasswordModal('email', ctx);
      if (step === 'password') renderChangePasswordModal('otp', ctx);
    });

    // Primary action button
    const nextBtn = dialog.querySelector('#cpNextBtn');
    if (!nextBtn) return;

    nextBtn.addEventListener('click', async () => {
      showError('');

      if (step === 'email') {
        const emailInput = dialog.querySelector('#cpEmailInput');
        const email = (emailInput?.value || '').trim();
        if (!email) { showError('Please enter your email address.'); return; }
        setLoading(nextBtn, true);
        try {
          const result = await apiRequest('/api/auth/password/forgot', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email }),
          });
          toast('OTP Sent', result.message || 'Check your email for the verification code.', 'success');
          renderChangePasswordModal('otp', { ...ctx, email });
        } catch (err) {
          showError(err.message || 'Failed to send OTP. Please try again.');
          setLoading(nextBtn, false);
        }
        return;
      }

      if (step === 'otp') {
        const otp = (dialog.querySelector('#cpOtpInput')?.value || '').trim();
        if (!otp || otp.length < 4) { showError('Please enter the verification code.'); return; }
        setLoading(nextBtn, true);
        try {
          const result = await apiRequest('/api/auth/password/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: ctx.email, otp }),
          });
          toast('Code Verified', result.message || 'Now set your new password.', 'success');
          renderChangePasswordModal('password', { ...ctx, otp });
        } catch (err) {
          showError(err.message || 'Invalid or expired code. Please try again.');
          setLoading(nextBtn, false);
        }
        return;
      }

      if (step === 'password') {
        const newPass = dialog.querySelector('#cpPasswordInput')?.value || '';
        const confirmPass = dialog.querySelector('#cpConfirmInput')?.value || '';
        if (newPass.length < 8) { showError('Password must be at least 8 characters.'); return; }
        if (newPass !== confirmPass) { showError('Passwords do not match.'); return; }
        setLoading(nextBtn, true);
        try {
          const result = await apiRequest('/api/auth/password/reset', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: ctx.email, password: newPass }),
          });
          closeModal();
          toast('Password Changed', result.message || 'Your password has been updated successfully.', 'success');
        } catch (err) {
          showError(err.message || 'Failed to change password. Please try again.');
          setLoading(nextBtn, false);
        }
      }
    });

    // Auto-focus first input
    window.setTimeout(() => {
      dialog.querySelector('input')?.focus();
    }, 80);
  }

  function closeProfileDropdown() {
    if (!els.profileDropdown || els.profileDropdown.hidden) return false;
    els.profileDropdown.hidden = true;
    els.profileTrigger?.setAttribute('aria-expanded', 'false');
    return true;
  }

  function toggleProfileDropdown() {
    if (!els.profileDropdown) return;
    const willOpen = els.profileDropdown.hidden;
    els.profileDropdown.hidden = !willOpen;
    els.profileTrigger?.setAttribute('aria-expanded', String(willOpen));
  }

  function getCouponCategoryOptions(entity = null) {
    const selectedAppliesTo = String(entity?.appliesTo || '').trim().toLowerCase();
    const isAll = entity ? (!selectedAppliesTo || selectedAppliesTo === 'merch' || selectedAppliesTo === 'all') : false;
    const catMatch = selectedAppliesTo.match(/^category:([a-z0-9_\-,]+)$/);
    const selectedCategorySlugs = new Set();
    if (catMatch) {
      catMatch[1].split(',').forEach((s) => {
        const slug = s.trim().toLowerCase();
        if (slug) selectedCategorySlugs.add(slug);
      });
    } else if (selectedAppliesTo.startsWith('product:')) {
      const pids = selectedAppliesTo.replace('product:', '').split(',').map(Number).filter(Boolean);
      for (const p of (Array.isArray(state.products) ? state.products : [])) {
        const pid = Number(p.productId || p.id);
        if (pids.includes(pid)) {
          const cat = String(p.categorySlug || p.category || '').trim().toLowerCase();
          if (cat) selectedCategorySlugs.add(cat);
        }
      }
    }

    const normalizeCategorySlug = (raw) => {
      const val = String(raw || '').trim().toLowerCase();
      if (!val) return '';
      if (val === 'bottles' || val.includes('bottle')) return 'bottles';
      if (val === 'sprays' || val.includes('mist') || val.includes('spray')) return 'sprays';
      if (val === 'hoodies' || val === 'hoodie') return 'hoodies';
      if (val === 't-shirt' || val === 't-shirts' || val === 'tshirt') return 't-shirt';
      return slugify(val);
    };

    const getCategoryDisplayName = (slug, fallbackName) => {
      if (slug === 'bottles') return 'Hydrogen Water Bottles';
      if (slug === 'sprays') return 'Hydrogen Mists / Sprays';
      if (slug === 'hoodies') return 'Hoodies';
      if (slug === 't-shirt') return 'T-Shirts';
      if (fallbackName && String(fallbackName).trim()) return String(fallbackName).trim();
      return slug.split('-').map((w) => w ? w[0].toUpperCase() + w.slice(1) : '').join(' ');
    };

    const categoriesMap = new Map();
    const seenNames = new Set();

    const addCategory = (rawSlug, rawName) => {
      const canonicalSlug = normalizeCategorySlug(rawSlug || rawName);
      if (!canonicalSlug) return;
      const displayName = getCategoryDisplayName(canonicalSlug, rawName);
      const normName = displayName.toLowerCase();
      if (categoriesMap.has(canonicalSlug) || seenNames.has(normName)) return;

      seenNames.add(normName);
      categoriesMap.set(canonicalSlug, {
        slug: canonicalSlug,
        name: displayName,
        label: displayName,
      });
    };

    // Baseline categories guaranteed to exist in H2 Merch
    addCategory('bottles', 'Hydrogen Water Bottles');
    addCategory('sprays', 'Hydrogen Mists / Sprays');
    addCategory('hoodies', 'Hoodies');

    // 1. Authoritative: from state.categories
    for (const cat of (Array.isArray(state.categories) ? state.categories : [])) {
      addCategory(cat.slug || cat.id, cat.name);
    }

    // 2. Supplemental: check loaded products for any unlisted categories
    for (const prod of (Array.isArray(state.products) ? state.products : [])) {
      addCategory(prod.categorySlug || prod.category, prod.category);
    }

    // 3. Ensure any explicitly selected categories from the coupon are represented
    if (!isAll && selectedCategorySlugs.size > 0) {
      for (const slug of selectedCategorySlugs) {
        if (!categoriesMap.has(slug)) {
          addCategory(slug, getCategoryDisplayName(slug, ''));
        }
      }
    }

    const categories = [];
    for (const [slug, item] of categoriesMap.entries()) {
      const isSelected = !isAll && (
        selectedCategorySlugs.has(slug) ||
        (slug === 'bottles' && (selectedCategorySlugs.has('hydrogen water bottles') || selectedCategorySlugs.has('bottle') || selectedCategorySlugs.has('bottles'))) ||
        (slug === 'sprays' && (selectedCategorySlugs.has('hydrogen mists / sprays') || selectedCategorySlugs.has('mist') || selectedCategorySlugs.has('spray') || selectedCategorySlugs.has('sprays'))) ||
        (slug === 'hoodies' && (selectedCategorySlugs.has('hoodie') || selectedCategorySlugs.has('hoodies')))
      );
      categories.push({
        slug,
        name: item.name,
        label: item.name,
        selected: Boolean(isSelected),
      });
    }

    return {
      allSelected: isAll,
      categories,
    };
  }

  function couponProductsSummary(form) {
    const allSelected = form.querySelector('[data-coupon-product-all]')?.checked;
    const selected = [...form.querySelectorAll('[data-coupon-category-slug]:checked')];
    if (allSelected) return 'All Merch Products';
    if (!selected.length) return 'Select products / categories';
    if (selected.length === 1) return selected[0].dataset.couponCategoryName || '1 Category Selected';
    return `${selected.length} Categories Selected`;
  }

  function syncCouponProductSelection(checkbox) {
    const form = checkbox.closest('[data-entity-form="coupon"]');
    if (!form) return;
    const allCheckbox = form.querySelector('[data-coupon-product-all]');
    const categoryCheckboxes = [...form.querySelectorAll('[data-coupon-category-slug]')];
    if (checkbox === allCheckbox && allCheckbox.checked) {
      categoryCheckboxes.forEach((productCheckbox) => { productCheckbox.checked = false; });
    } else if (checkbox !== allCheckbox && categoryCheckboxes.some((productCheckbox) => productCheckbox.checked)) {
      if (allCheckbox) allCheckbox.checked = false;
    }
    const trigger = form.querySelector('[data-coupon-products-toggle]');
    if (trigger) {
      trigger.textContent = couponProductsSummary(form);
      if (allCheckbox?.checked || categoryCheckboxes.some((c) => c.checked)) {
        trigger.style.borderColor = '';
        const errEl = form.querySelector('[data-coupon-applies-error]');
        if (errEl) errEl.hidden = true;
      }
    }
  }

  function filterCouponProductOptions(input) {
    const dropdown = input.closest('[data-coupon-products-dropdown]');
    if (!dropdown) return;
    const query = String(input.value || '').trim().toLowerCase();
    dropdown.querySelectorAll('[data-coupon-product-option]').forEach((option) => {
      option.hidden = Boolean(query) && !String(option.dataset.couponProductSearch || '').includes(query);
    });
  }

  function closeCouponProductDropdown() {
    const dropdown = document.querySelector('[data-coupon-products-dropdown].is-open, [data-influencer-coupon-dropdown].is-open');
    if (!dropdown) return false;
    const menu = dropdown.querySelector('[data-coupon-products-menu], [data-influencer-coupon-menu]');
    const toggle = dropdown.querySelector('[data-coupon-products-toggle], [data-influencer-coupon-toggle]');
    if (menu) menu.hidden = true;
    toggle?.setAttribute('aria-expanded', 'false');
    dropdown.classList.remove('is-open');
    return true;
  }

  function renderComboFormModal(components = [], entity = null) {
    const selectedItems = entity?.comboItems?.length
      ? entity.comboItems.map((item) => {
          const source = state.products.find((product) => Number(product.variantId) === Number(item.variantId || item.id)) || item;
          const merged = { ...source, ...item };
          return {
            ...merged,
            imageUrl: getVariantSpecificImage(merged, source),
          };
        })
      : components.map((item) => {
          const source = state.products.find((product) => Number(product.variantId) === Number(item.variantId || item.id)) || item;
          const merged = { ...source, ...item };
          return {
            variantId: Number(item.variantId || item.id),
            productId: Number(item.productId || item.parentProductId || source.productId || source.parentProductId),
            productName: source.name || item.name,
            imageUrl: getVariantSpecificImage(merged, source),
            sku: merged.sku || item.sku,
            size: merged.size || item.size,
            color: merged.color || item.color,
            stock: item.stock ?? (entity ? 10 : 10),
          };
        });

    const selectedVariantIds = new Set(selectedItems.map((item) => Number(item.variantId || item.id)));
    const selectedStockMap = new Map(selectedItems.map((item) => [Number(item.variantId || item.id), item.stock]));

    const normalVariants = state.products.filter((product) => !product.isCombo && !product.archived && product.status === 'published');
    const allAvailableComponents = [];
    const seenVariantIds = new Set();

    selectedItems.forEach((item) => {
      const vId = Number(item.variantId || item.id);
      if (vId && !seenVariantIds.has(vId)) {
        seenVariantIds.add(vId);
        allAvailableComponents.push({ ...item, variantId: vId, isIncluded: true });
      }
    });

    normalVariants.forEach((variant) => {
      const vId = Number(variant.variantId || variant.id);
      if (vId && !seenVariantIds.has(vId)) {
        seenVariantIds.add(vId);
        allAvailableComponents.push({
          variantId: vId,
          productId: Number(variant.productId || variant.parentProductId || variant.id),
          productName: variant.name || variant.productName,
          imageUrl: getVariantSpecificImage(variant, variant),
          sku: variant.sku,
          size: variant.size,
          color: variant.color,
          stock: selectedStockMap.get(vId) ?? (entity?.stock ?? 10),
          isIncluded: selectedVariantIds.has(vId),
        });
      }
    });

    // Product rows are expanded from variants, so a combo row's `id` is its
    // variant id. Combo endpoints expect the parent product id instead.
    const comboProductId = entity?.productId || entity?.parentProductId || entity?.id || '';
    const comboVariant = entity?.variants?.[0] || entity || {};
    const comboStock = entity ? (comboVariant.stock ?? entity.stock ?? 10) : 10;
    const existingComboImage = entity?.image || entity?.imageUrl || (Array.isArray(entity?.images) ? entity.images[0] : '') || '';

    openModal({
      title: entity ? 'Edit Combo' : 'Create Combo',
      subtitle: 'Combo Products & Bundles',
      body: `
        <form class="admin-form" data-entity-form="combo" data-entity-id="${escapeHtml(comboProductId)}">
          <div class="admin-form__grid">
            <label class="admin-field">
              <span>Combo Name</span>
              <input class="admin-input" name="name" value="${escapeHtml(entity?.name || '')}" placeholder="e.g. H2 Bottle & Merch Combo" required />
            </label>
            <label class="admin-field">
              <span>Overall Combo Price (rupees)</span>
              <input class="admin-input" name="price" type="number" min="1" step="1" value="${escapeHtml(Number(entity?.price || comboVariant.price || 0))}" placeholder="e.g. 32990" required />
            </label>
            <label class="admin-field">
              <span>Overall Combo Stock</span>
              <input class="admin-input" name="stock" type="number" min="0" step="1" value="${escapeHtml(comboStock)}" placeholder="e.g. 20" required />
              <small class="admin-field__hint">Inventory units allocated for this combo package.</small>
            </label>
            <label class="admin-field">
              <span>Status</span>
              <select class="admin-select" name="status">
                <option value="published" ${entity?.status !== 'archived' ? 'selected' : ''}>Published</option>
                <option value="archived" ${entity?.status === 'archived' ? 'selected' : ''}>Archived</option>
              </select>
            </label>
            <label class="admin-field admin-field--wide">
              <span>Combo Image</span>
              ${existingComboImage ? `
                <div class="admin-current-images" style="margin-bottom:8px;">
                  <img src="${escapeHtml(normalizeAdminImageUrl(existingComboImage, getProductFallbackImage(entity)))}" alt="Current combo image" style="width:72px;height:72px;object-fit:cover;border-radius:8px;border:1px solid var(--admin-border);" onerror="this.onerror=null;this.src='${escapeHtml(getProductFallbackImage(entity))}';" />
                  <input type="hidden" name="currentImage" value="${escapeHtml(existingComboImage)}" />
                </div>
              ` : ''}
              <input class="admin-input" name="imageFile" type="file" accept="image/jpeg,image/png,image/webp" />
              <small class="admin-field__hint">Optional. Upload a JPG, PNG, or WEBP image${existingComboImage ? ' to replace the current image' : ''}.</small>
            </label>
            <label class="admin-field admin-field--wide">
              <span>Combo Details</span>
              <textarea class="admin-textarea" name="description" placeholder="Optional description for the combo">${escapeHtml(entity?.description || '')}</textarea>
            </label>
            <div class="admin-field admin-field--wide">
              <span>Included Products & Variants</span>
              <small class="admin-field__hint">Check at least two products to include in this combo. You can adjust component stock allocations below.</small>
              <div class="admin-combo-items" style="max-height:300px;overflow-y:auto;padding-right:4px;">
                ${allAvailableComponents.length ? allAvailableComponents.map((item) => {
                  const fallback = getProductFallbackImage(item);
                  const image = normalizeAdminImageUrl(item.imageUrl, fallback);
                  const itemStock = selectedStockMap.get(item.variantId) ?? item.stock ?? comboStock;
                  return `
                    <label class="admin-combo-item ${item.isIncluded ? 'is-selected' : ''}" style="cursor:pointer;display:flex;align-items:center;gap:12px;padding:10px;border:1px solid ${item.isIncluded ? 'var(--admin-primary, #c8652d)' : 'var(--admin-border)'};border-radius:10px;margin-bottom:6px;background:${item.isIncluded ? 'rgba(200, 101, 45, 0.04)' : '#fff'};">
                      <input type="checkbox" name="componentVariantId" value="${escapeHtml(item.variantId)}" ${item.isIncluded ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--admin-primary,#c8652d);cursor:pointer;" />
                      <img src="${escapeHtml(image)}" alt="${escapeHtml(item.productName || item.name || '')}" onerror="this.onerror=null;this.src='${escapeHtml(fallback)}';" style="width:42px;height:42px;object-fit:contain;padding:2px;border-radius:7px;background:#f5f1ed;" />
                      <span style="flex:1;">
                        <strong>${escapeHtml(item.productName || item.name)}</strong>
                        <small style="display:block;color:var(--admin-muted);">${escapeHtml([item.size, item.color].filter(Boolean).join(' / ') || item.sku || 'Default variant')} · SKU: ${escapeHtml(item.sku || '-')}</small>
                      </span>
                      <span style="font-size:12px;color:var(--admin-muted);text-align:right;">
                        Stock:<br>
                        <input class="admin-input" name="componentStock_${escapeHtml(item.variantId)}" type="number" min="0" value="${escapeHtml(itemStock)}" style="width:75px;padding:4px 8px;font-size:13px;display:inline-block;" aria-label="Component stock" />
                      </span>
                    </label>
                  `;
                }).join('') : '<p class="admin-table__muted">No active products available to add to combo.</p>'}
              </div>
            </div>
          </div>
        </form>
      `,
      footer: `<button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button><button class="admin-btn admin-btn--primary" type="submit" form="entityFormSubmit">Save Combo</button>`,
      size: 'lg',
    });
    const form = els.adminModalDialog.querySelector('[data-entity-form="combo"]');
    if (form) form.id = 'entityFormSubmit';
  }

  function renderEntityFormModal(type, entity = null) {
    const existingProductImages = type === 'product'
      ? [...new Set((Array.isArray(entity?.images) ? entity.images : [entity?.image]).filter(Boolean))]
      : [];
    const config = {
      product: {
        title: entity ? 'Edit Product' : 'Add Product',
        subtitle: 'Products',
        fields: `
          <label class="admin-field"><span>Product Name</span><input class="admin-input" name="name" value="${escapeHtml(entity?.name || '')}" required /></label>
          <label class="admin-field"><span>SKU</span><input class="admin-input" name="sku" value="${escapeHtml(entity?.sku || '')}" required /></label>
          <label class="admin-field"><span>Category</span>
            <select class="admin-select" name="categoryId">
              ${state.categories.map((category) => `<option value="${category.id}" ${String(entity?.categoryId ?? '') === String(category.id) ? 'selected' : ''}>${escapeHtml(category.name)}</option>`).join('')}
            </select>
          </label>
          <label class="admin-field"><span>New Category Name</span><input class="admin-input" name="newCategoryName" value="" placeholder="Optional future category" /><small class="admin-field__hint">Enter a name to add a new category to the dropdown and storefront.</small></label>
          <label class="admin-field"><span>Size / Ltrs / Metric</span><input class="admin-input" name="size" value="${escapeHtml(entity?.size || '')}" placeholder="e.g. 1L, M, 42" /><small class="admin-field__hint">Use litres/ml for liquids, clothing size, or any future product metric.</small></label>
          <label class="admin-field"><span>Color</span><input class="admin-input" name="color" value="${escapeHtml(entity?.color || '')}" placeholder="e.g. Black, Silver" /></label>
          <label class="admin-field"><span>Price (rupees)</span><input class="admin-input" name="price" type="number" min="0" step="1" value="${escapeHtml(entity?.price || 0)}" required /></label>
          <label class="admin-field"><span>Stock</span><input class="admin-input" name="stock" type="number" min="0" value="${escapeHtml(entity?.stock || 0)}" required /></label>
          <label class="admin-field"><span>Status</span>
            <select class="admin-select" name="status">
              ${['published', 'draft', 'archived'].map((status) => `<option value="${status}" ${String(entity?.status || 'published') === status ? 'selected' : ''}>${getStatusLabel(status)}</option>`).join('')}
            </select>
          </label>
          <label class="admin-field admin-field--wide"><span>Product Images</span>
            ${existingProductImages.length ? `<div class="admin-current-images">${existingProductImages.map((image) => `<img src="${escapeHtml(normalizeAdminImageUrl(image, getProductFallbackImage(entity)))}" alt="Current product image" onerror="this.onerror=null;this.src='${escapeHtml(getProductFallbackImage(entity))}';" /><input type="hidden" name="currentImage" value="${escapeHtml(image)}" />`).join('')}</div>` : ''}
            <input class="admin-input" name="imageFile" type="file" accept="image/jpeg,image/png,image/webp" multiple ${entity ? '' : 'required'} />
            <small class="admin-field__hint">${existingProductImages.length ? 'Current gallery shown above. ' : ''}Upload one or more JPG, PNG, or WEBP images${existingProductImages.length ? ' to replace the current gallery' : ''}. The first image is used on product cards.</small>
          </label>
          <label class="admin-field admin-field--wide"><span>Description</span><textarea class="admin-textarea" name="description">${escapeHtml(entity?.description || '')}</textarea></label>
          <label class="admin-field admin-field--wide"><span>Product specifications</span><textarea class="admin-textarea" name="specifications" rows="7" placeholder="One per line: Label: Value">${escapeHtml(formatProductSpecifications(entity?.specifications))}</textarea><small class="admin-field__hint">Add one specification per line in the format <code>Label: Value</code>. These appear under More details.</small></label>
          <label class="admin-check"><input type="checkbox" name="comboPurchase" ${entity?.comboPurchase ? 'checked' : ''} /><span>Available for combo purchase</span></label>
          <label class="admin-check"><input type="checkbox" name="archived" ${entity?.archived ? 'checked' : ''} /><span>Archived</span></label>
        `,
      },
      category: {
        title: entity ? 'Edit Category' : 'Add Category',
        subtitle: 'Categories',
        fields: `
          <label class="admin-field"><span>Category Name</span><input class="admin-input" name="name" value="${escapeHtml(entity?.name || '')}" required /></label>
          <label class="admin-field"><span>Slug</span><input class="admin-input" name="slug" value="${escapeHtml(entity?.slug || '')}" required /></label>
          <label class="admin-field"><span>Product Count</span><input class="admin-input" name="productCount" type="number" min="0" value="${escapeHtml(entity?.productCount || 0)}" /></label>
          <label class="admin-check"><input type="checkbox" name="active" ${entity?.active !== false ? 'checked' : ''} /><span>Active category</span></label>
          <label class="admin-field admin-field--wide"><span>Description</span><textarea class="admin-textarea" name="description">${escapeHtml(entity?.description || '')}</textarea></label>
        `,
      },
      coupon: {
        title: entity ? 'Edit Coupon' : 'Create Coupon',
        subtitle: 'Coupons',
        fields: `
          <label class="admin-field admin-field--wide"><span>Coupon Category</span>
            <select class="admin-select" name="couponCategory" data-coupon-category>
              ${COUPON_CATEGORY_OPTIONS.map((option) => `<option value="${option.value}" ${getCouponCategoryValue(entity) === option.value ? 'selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}
            </select>
          </label>
          <label class="admin-field"><span>Coupon Code</span>
            <span class="admin-input-action">
              <input class="admin-input" name="code" value="${escapeHtml(entity?.code || '')}" required />
              <button class="admin-btn admin-btn--soft" type="button" data-coupon-generate-code>Generate</button>
            </span>
          </label>
          <label class="admin-field"><span>Campaign Name</span><input class="admin-input" name="festivalName" value="${escapeHtml(entity?.festivalName || '')}" /></label>
          <label class="admin-field admin-field--wide"><span>Description</span><input class="admin-input" name="description" value="${escapeHtml(entity?.description || '')}" /></label>
          ${(() => {
            const rawDiscountType = String(entity?.discountType || (String(entity?.discount || '').includes('%') ? 'percentage' : 'flat')).toLowerCase();
            const isPercentDiscount = rawDiscountType.includes('percent') || rawDiscountType === '%';
            const rawCommType = String(entity?.commissionType || 'flat').toLowerCase();
            const isPercentComm = rawCommType.includes('percent') || rawCommType === '%';
            const discountVal = entity?.discountValue != null && entity?.discountValue !== ''
              ? Number(entity.discountValue)
              : (entity?.discount != null && entity?.discount !== '' ? String(entity.discount).replace(/[^0-9.]/g, '') : '');
            const commVal = isPercentComm
              ? (entity?.commissionRate ?? '')
              : (entity?.commissionPerOrderPaise ? Number(entity.commissionPerOrderPaise) / 100 : (entity?.commissionPerOrder ?? ''));
            return `
              <label class="admin-field" data-coupon-single-field data-coupon-discount-type-field><span>Discount Type</span>
                <select class="admin-select" name="discountType" data-coupon-discount-type>
                  <option value="flat" ${!isPercentDiscount ? 'selected' : ''}>Rupees (₹)</option>
                  <option value="percentage" ${isPercentDiscount ? 'selected' : ''}>Percentage (%)</option>
                </select>
              </label>
              <label class="admin-field" data-coupon-single-field data-coupon-discount-field><span data-coupon-discount-label>Discount ${isPercentDiscount ? '(%)' : '(₹)'}</span>
                <input class="admin-input" name="discount" data-coupon-discount-input type="number" min="1" ${isPercentDiscount ? 'max="100"' : ''} step="1" value="${escapeHtml(String(discountVal))}" placeholder="${isPercentDiscount ? 'e.g. 10' : 'e.g. 1000'}" required />
              </label>
              <label class="admin-field" data-coupon-single-field data-coupon-commission-type-field><span>Commission Type</span>
                <select class="admin-select" name="commissionType" data-coupon-commission-type>
                  <option value="flat" ${!isPercentComm ? 'selected' : ''}>Rupees (₹ per unit)</option>
                  <option value="percentage" ${isPercentComm ? 'selected' : ''}>Percentage (%)</option>
                </select>
              </label>
              <label class="admin-field" data-coupon-single-field data-coupon-commission-field><span data-coupon-commission-label>Commission per Order ${isPercentComm ? '(%)' : '(₹ per unit)'}</span>
                <input class="admin-input" name="commissionValue" data-coupon-commission type="number" min="0" ${isPercentComm ? 'max="100"' : ''} step="${isPercentComm ? '0.5' : '1'}" value="${escapeHtml(String(commVal))}" placeholder="${isPercentComm ? 'e.g. 10' : 'e.g. 100'}" />
                <small class="admin-field__hint" data-coupon-commission-hint></small>
              </label>
            `;
          })()}
          <div class="admin-field admin-field--wide" data-coupon-scope-rules-section>
            <div class="admin-scope-rules-header">
              <span class="admin-scope-rules-title">Product rules</span>
              <small class="admin-field__hint">If you add product rules, the single discount (and commission, for influencer coupons) fields are ignored.</small>
            </div>
            <div class="admin-scope-rules-container" data-scope-rules-container></div>
            <div style="margin-top: 8px;">
              <button type="button" class="admin-btn admin-btn--soft admin-btn--sm" data-action="add-scope-rule">+ Add product rule</button>
            </div>
          </div>
          <label class="admin-field" data-coupon-usage-type-field hidden><span>Usage Type</span>
            <select class="admin-select" name="usageType" data-coupon-usage-type>
              <option value="limited" ${getCouponUsageTypeValue(entity) === 'limited' ? 'selected' : ''}>Limited</option>
              <option value="unlimited" ${getCouponUsageTypeValue(entity) === 'unlimited' ? 'selected' : ''}>Unlimited</option>
            </select>
          </label>
          <label class="admin-field" data-coupon-usage-limit-field><span>Usage Limit</span><input class="admin-input" name="usageCount" type="number" min="1" value="${escapeHtml(entity?.maxRedemptions ?? entity?.usageCount ?? '')}" /></label>
          <label class="admin-field" data-coupon-expiry-field><span>Expiry Date</span><input class="admin-input" name="expiry" type="date" min="${escapeHtml(getAppTodayDateString())}" value="${escapeHtml(normalizeCouponDateValue(entity?.validTill || entity?.expiresAt || entity?.expiry))}" /></label>
          <label class="admin-field" data-coupon-influencer-field><span>Assigned Influencer</span>
            <select class="admin-select" name="influencerId">
              <option value="">Unassigned</option>
              ${state.influencers.map((influencer) => `<option value="${influencer.id}" ${Number(entity?.influencerId || 0) === Number(influencer.id) ? 'selected' : ''}>${escapeHtml(influencer.name)}${influencer.handle ? ` (${escapeHtml(influencer.handle)})` : ''}</option>`).join('')}
            </select>
          </label>
          <label class="admin-field" data-coupon-owner-field><span>Owner Email</span><input class="admin-input" name="recipientEmail" type="email" value="${escapeHtml(entity?.recipientEmail || '')}" placeholder="customer@example.com" /></label>
          <label class="admin-field" data-coupon-slug-field hidden>
            <span>Tracking Slug (optional)</span>
            <input class="admin-input" name="trackingSlug" value="${escapeHtml(entity?.trackingSlug || '')}" placeholder="e.g. family500 (auto-generated if empty)" />
            <small class="admin-field__hint">Shareable link will be: /c/&lt;slug&gt;</small>
          </label>
          ${(() => {
            const cat = getCouponCategoryValue(entity);
            const couponType = getCouponTypeValue(entity);
            const isFF = cat === 'friends_family';
            const supportsModalTracking = ['private', 'general', 'seasonal', 'festival', 'first_purchase', 'influencer'].includes(couponType);
            const isTrackedShareable = supportsModalTracking && Boolean(entity?.trackingSlug);
            if (entity && supportsModalTracking && !entity.trackingSlug) {
              const modalHint = couponType === 'private'
                ? 'Optional: generate a shareable link so recipients can redeem without matching Owner Email (once per customer).'
                : couponType === 'influencer'
                  ? 'Optional: generate a shareable influencer tracking link to auto-apply this coupon, attribute commissions, and track clicks & conversions.'
                  : 'Optional: generate a shareable tracking link to auto-apply this public coupon and track clicks & conversions.';
              return `
                <div class="admin-field admin-field--wide" data-coupon-private-generate-box style="background:var(--admin-surface-subtle, #fcfaf8);border:1px solid var(--admin-border, #e5e0da);padding:12px;border-radius:8px;">
                  <span style="font-weight:600;display:block;margin-bottom:4px;">Shareable Tracking Link</span>
                  <p class="admin-table__muted" style="margin:0 0 8px;">${escapeHtml(modalHint)}</p>
                  <button class="admin-btn admin-btn--soft admin-btn--sm" type="button" data-action="generate-coupon-tracking-link" data-id="${escapeHtml(String(entity.id))}" data-in-modal="1">Generate Tracking Link</button>
                </div>
              `;
            }
            if ((!isFF && !isTrackedShareable) || !entity) return '';
            const shareSlug = entity.trackingSlug || entity.code;
            const fullShareUrl = `${window.location.origin}/c/${encodeURIComponent(shareSlug)}`;
            const actionType = isFF ? 'friends_family' : couponType;
            return `
              <div class="admin-field admin-field--wide" style="background:var(--admin-surface-subtle, #fcfaf8);border:1px solid var(--admin-border, #e5e0da);padding:12px;border-radius:8px;">
                <span style="font-weight:600;display:block;margin-bottom:6px;">Shareable Tracking Link</span>
                <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;">
                  <input class="admin-input" type="text" readonly value="${escapeHtml(fullShareUrl)}" style="background:#fff;font-family:monospace;" />
                  <button class="admin-btn admin-btn--soft" type="button" data-action="copy-coupon-link" data-url="${escapeHtml(fullShareUrl)}" data-type="${escapeHtml(actionType)}">Copy Link</button>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button class="admin-btn admin-btn--ghost" type="button" data-action="share-coupon-whatsapp" data-url="${escapeHtml(fullShareUrl)}" data-code="${escapeHtml(entity.code)}" data-type="${escapeHtml(actionType)}">Share via WhatsApp</button>
                  <button class="admin-btn admin-btn--ghost" type="button" data-action="share-coupon-email" data-id="${escapeHtml(String(entity.id))}" data-url="${escapeHtml(fullShareUrl)}" data-code="${escapeHtml(entity.code)}" data-type="${escapeHtml(actionType)}">Share via Email</button>
                </div>
              </div>
            `;
          })()}
          ${(() => {
            const categoryOptions = getCouponCategoryOptions(entity);
            return `
              <div class="admin-field admin-field--wide admin-product-multiselect" data-coupon-products-dropdown>
                <span>Applies To</span>
                <button class="admin-product-multiselect__trigger" type="button" data-coupon-products-toggle aria-expanded="false">${escapeHtml(categoryOptions.allSelected ? 'All Merch Products' : categoryOptions.categories.filter((cat) => cat.selected).length === 0 ? 'Select products / categories' : categoryOptions.categories.filter((cat) => cat.selected).length === 1 ? categoryOptions.categories.find((cat) => cat.selected)?.label || '1 Category Selected' : `${categoryOptions.categories.filter((cat) => cat.selected).length} Categories Selected`)}</button>
                <div class="admin-product-multiselect__menu" data-coupon-products-menu hidden>
                  <input class="admin-input" type="search" data-input="couponProductSearch" placeholder="Search categories" aria-label="Search categories" />
                  <div class="admin-product-multiselect__options">
                    <label class="admin-product-multiselect__option" data-coupon-product-option data-coupon-product-search="all merch products">
                      <input type="checkbox" name="appliesToAll" value="merch" data-coupon-product-checkbox data-coupon-product-all ${categoryOptions.allSelected ? 'checked' : ''} />
                      <span>All Merch Products</span>
                    </label>
                    ${categoryOptions.categories.map((cat) => `
                      <label class="admin-product-multiselect__option" data-coupon-product-option data-coupon-product-search="${escapeHtml(cat.label).toLowerCase()}">
                        <input type="checkbox" name="appliesToCategory" value="${cat.slug}" data-coupon-product-checkbox data-coupon-category-slug="${cat.slug}" data-coupon-category-name="${escapeHtml(cat.label)}" ${cat.selected ? 'checked' : ''} />
                        <span>${escapeHtml(cat.label)}</span>
                      </label>
                    `).join('')}
                  </div>
                </div>
                <small data-coupon-applies-error style="display:block;color:#b91c1c;font-weight:600;margin-top:6px;" hidden>Please select at least one product/category for this coupon (or choose All Merch Products).</small>
              </div>
            `;
          })()}
          ${(() => {
            const isEntityActive = entity == null
              ? true
              : (entity.status != null ? entity.status === 'active' : Number(entity.active ?? entity.isActive ?? 0) === 1);
            return `<label class="admin-check"><input type="checkbox" name="status" ${isEntityActive ? 'checked' : ''} /><span>Active</span></label>`;
          })()}
          ${(() => {
            const isPublicShownAtCheckout = entity != null && (entity.showAtCheckout === true || Number(entity.showAtCheckout) === 1);
            return `<label class="admin-check" data-coupon-show-checkout-field><input type="checkbox" name="showAtCheckout" ${isPublicShownAtCheckout ? 'checked' : ''} /><span>Show publicly at checkout</span></label>`;
          })()}
        `,
      },
      influencer: {
        title: entity ? 'Edit Influencer' : 'Add Influencer',
        subtitle: 'Influencers',
        fields: `
          <label class="admin-field"><span>Name</span><input class="admin-input" name="name" value="${escapeHtml(entity?.name || '')}" required /></label>
          <label class="admin-field"><span>Social Handle</span><input class="admin-input" name="handle" value="${escapeHtml(entity?.handle || '')}" required /></label>
          <label class="admin-field">
            <span>Influencer Email <strong style="color:var(--admin-danger);font-size:14px;">*</strong></span>
            <input class="admin-input" name="email" type="email" value="${escapeHtml(entity?.email || '')}" placeholder="influencer@example.com" />
            <small class="admin-field__hint">Used to send commission payment receipts and invoices.</small>
          </label>
          <label class="admin-field"><span>Phone</span><input class="admin-input" name="phone" value="${escapeHtml(entity?.phone || '')}" /></label>
          <label class="admin-field">
            <span>Commission Paid (rupees) <span class="admin-badge admin-badge--neutral" style="font-size:11px;padding:2px 6px;">🔒 Locked</span></span>
            <div style="display:flex;gap:8px;align-items:center;">
              <input class="admin-input" type="text" value="${money(entity?.paidCommission || 0)}" readonly disabled style="background:var(--admin-surface-subtle);cursor:not-allowed;" />
              ${entity ? `<button class="admin-btn admin-btn--soft" type="button" data-action="correct-influencer-commission" data-id="${escapeHtml(entity.id)}" style="white-space:nowrap;">Adjust / Correct</button>` : ''}
            </div>
            <small class="admin-field__hint">Commission Paid is locked after payment. Adjustments require secured admin authorization and audit reason.</small>
          </label>
          <div class="admin-field admin-field--wide"><span>Assigned Coupons</span>${renderAssignedCouponDetails(entity)}<div class="admin-chip-row" style="margin-top:10px;">${entity ? `<button class="admin-btn admin-btn--soft" type="button" data-action="assign-coupon" data-id="${escapeHtml(entity.id)}">Edit assignments</button>` : ''}</div><small class="admin-field__hint">Manage discount and commission in the coupon settings.</small></div>
          <label class="admin-field admin-field--wide"><span>Notes</span><textarea class="admin-textarea" name="notes">${escapeHtml(entity?.notes || '')}</textarea></label>
          <label class="admin-check"><input type="checkbox" name="active" ${entity?.active !== false ? 'checked' : ''} /><span>Active influencer</span></label>
        `,
      },
    };

    const selected = config[type];
    if (!selected) return;

    const isEditingCoupon = type === 'coupon' && Boolean(entity);
    const couponIsInfluencer = isEditingCoupon && getCouponCategoryValue(entity) === 'influencer';
    const couponManagementActions = isEditingCoupon ? `
      <div class="admin-modal__management-actions">
        ${couponIsInfluencer ? '<button class="admin-btn admin-btn--ghost" type="button" data-action="assign-coupon-owner" data-id="' + escapeHtml(entity.id) + '">Assign Influencer</button>' : ''}
        <button class="admin-btn admin-btn--ghost" type="button" data-action="copy-coupon" data-id="${escapeHtml(entity.id)}">Copy Coupon</button>
        <button class="admin-btn admin-btn--ghost" type="button" data-action="toggle-coupon" data-id="${escapeHtml(entity.id)}">${Number(entity.active ?? entity.isActive ?? 0) === 1 ? 'Disable' : 'Enable'}</button>
        <button class="admin-btn admin-btn--danger" type="button" data-action="delete-coupon" data-id="${escapeHtml(entity.id)}">Delete</button>
      </div>
    ` : '';
    const isEditingInfluencer = type === 'influencer' && Boolean(entity);
    const influencerManagementActions = isEditingInfluencer ? `
      <div class="admin-modal__management-actions">
        <button class="admin-btn admin-btn--primary" type="button" data-action="pay-influencer-commission" data-id="${escapeHtml(entity.id)}">Pay Commission</button>
        <button class="admin-btn admin-btn--ghost" type="button" data-action="view-commission-history" data-id="${escapeHtml(entity.id)}">Payment History</button>
        <button class="admin-btn admin-btn--ghost" type="button" data-action="assign-coupon" data-id="${escapeHtml(entity.id)}">Assign Coupons</button>
        <button class="admin-btn ${entity.active ? 'admin-btn--danger' : 'admin-btn--ghost'}" type="button" data-action="toggle-influencer" data-id="${escapeHtml(entity.id)}">${entity.active ? 'Deactivate Influencer' : 'Activate Influencer'}</button>
      </div>
    ` : '';

    openModal({
      title: selected.title,
      subtitle: selected.subtitle,
      body: `
        <form class="admin-form" data-entity-form="${escapeHtml(type)}" data-entity-id="${escapeHtml(entity?.id || '')}" novalidate>
          <div class="admin-form__grid">
            ${selected.fields}
          </div>
        </form>
      `,
      footer: `
        ${couponManagementActions}
        ${influencerManagementActions}
        <button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button>
        <button class="admin-btn admin-btn--primary" type="submit" form="entityFormSubmit">Save</button>
      `,
      size: 'lg',
    });

    const form = els.adminModalDialog.querySelector(`[data-entity-form="${type}"]`);
    if (form) {
      form.id = 'entityFormSubmit';
      if (type === 'coupon') {
        initializeCouponCategoryForm(form, entity);
      }
    }
  }

  function getCouponScopeOptions() {
    const categoriesMap = new Map();
    for (const cat of (Array.isArray(state.categories) ? state.categories : [])) {
      const slug = String(cat.slug || cat.id || '').trim().toLowerCase();
      const name = cat.name || slug;
      if (slug && !categoriesMap.has(slug)) {
        categoriesMap.set(slug, { slug, name });
      }
    }
    for (const prod of (Array.isArray(state.products) ? state.products : [])) {
      const slug = String(prod.categorySlug || prod.category || '').trim().toLowerCase();
      const name = prod.category || slug;
      if (slug && !categoriesMap.has(slug)) {
        categoriesMap.set(slug, { slug, name });
      }
    }

    const categories = [];
    for (const [slug, item] of categoriesMap.entries()) {
      categories.push({
        value: `category:${slug}`,
        label: item.name,
        slug,
        name: item.name,
      });
    }

    const bundles = [];
    const catArray = [...categoriesMap.values()];
    const getShortCatName = (name) => {
      let s = String(name || '').trim();
      s = s.replace(/^Hydrogen\s+Water\s+/i, '');
      s = s.replace(/^Hydrogen\s+/i, '');
      return s || name;
    };

    for (let i = 0; i < catArray.length; i++) {
      for (let j = i + 1; j < catArray.length; j++) {
        const catA = catArray[i];
        const catB = catArray[j];
        const shortA = getShortCatName(catA.name);
        const shortB = getShortCatName(catB.name);
        bundles.push({
          value: `bundle:${catA.slug}+${catB.slug}`,
          label: `${shortA} + ${shortB}`,
          slugA: catA.slug,
          slugB: catB.slug,
        });
      }
    }

    return { categories, bundles };
  }

  function syncScopeRuleRowCommissionVisibility(row, showCommission) {
    if (!row) return;
    row.dataset.showCommission = showCommission ? '1' : '0';
    const scopeSelect = row.querySelector('[data-rule-scope]');
    const isCurBundle = String(scopeSelect?.value || '').trim().toLowerCase().startsWith('bundle:');
    const commCols = row.querySelectorAll('[data-rule-commission-col]');
    const bundleNote = row.querySelector('[data-rule-bundle-note]');
    commCols.forEach((col) => {
      col.style.display = (!showCommission || isCurBundle) ? 'none' : '';
    });
    if (bundleNote) {
      bundleNote.style.display = (showCommission && isCurBundle) ? '' : 'none';
    }
  }

  function createScopeRuleRowElement(rule = null, scopeOptions = null, onRowChange = null, showCommission = true) {
    if (!scopeOptions) scopeOptions = getCouponScopeOptions();
    const row = document.createElement('div');
    row.className = 'admin-scope-rule-row';
    row.setAttribute('data-scope-rule-row', '');

    const ruleScope = String(rule?.scope || '').trim();
    const isBundle = ruleScope.toLowerCase().startsWith('bundle:');
    const discountType = String(rule?.discountType || 'percentage').toLowerCase();
    const discountValue = rule?.discountValue != null ? String(rule.discountValue) : '';
    const commissionType = String(rule?.commissionType || 'flat').toLowerCase();
    const rawCommVal = rule?.commissionValue;
    const commissionValue = rawCommVal != null && rawCommVal !== ''
      ? (commissionType === 'percentage' ? String(rawCommVal) : String(Number(rawCommVal) / 100))
      : '';

    let selectedScope = ruleScope;
    if (isBundle && !scopeOptions.bundles.some((b) => b.value.toLowerCase() === selectedScope.toLowerCase())) {
      const parts = ruleScope.slice(7).split('+').map((s) => s.trim().toLowerCase());
      if (parts.length === 2) {
        const reversed = `bundle:${parts[1]}+${parts[0]}`;
        const match = scopeOptions.bundles.find((b) => b.value.toLowerCase() === reversed);
        if (match) selectedScope = match.value;
      }
    }

    let customScopeOption = '';
    const isCategory = scopeOptions.categories.some((c) => c.value.toLowerCase() === selectedScope.toLowerCase());
    const isKnownBundle = scopeOptions.bundles.some((b) => b.value.toLowerCase() === selectedScope.toLowerCase());

    if (ruleScope && !isCategory && !isKnownBundle) {
      let customLabel = ruleScope;
      if (ruleScope.toLowerCase().startsWith('product:')) {
        const pId = Number(ruleScope.slice(8).trim());
        const prod = (Array.isArray(state.products) ? state.products : []).find(
          (p) => Number(p.productId || p.parentProductId || p.id) === pId
        );
        customLabel = prod ? `Product: ${prod.name}` : `Product #${pId}`;
      } else if (ruleScope.toLowerCase().startsWith('variant:')) {
        const vId = Number(ruleScope.slice(8).trim());
        let foundLabel = '';
        for (const p of (Array.isArray(state.products) ? state.products : [])) {
          const v = (p.variants || []).find((item) => Number(item.id || item.variantId) === vId);
          if (v) {
            foundLabel = `Variant: ${p.name} (${v.title || v.name || v.size || v.color || `#${vId}`})`;
            break;
          }
        }
        customLabel = foundLabel || `Variant #${vId}`;
      }
      customScopeOption = `<option value="${escapeHtml(ruleScope)}" selected>${escapeHtml(customLabel)}</option>`;
    }

    row.innerHTML = `
      <div class="admin-scope-rule-col admin-scope-rule-col--scope">
        <label class="admin-scope-rule-label">Scope</label>
        <select class="admin-select" data-rule-scope>
          <option value="">Select scope...</option>
          ${customScopeOption}
          ${scopeOptions.categories.length ? `<optgroup label="Categories">
            ${scopeOptions.categories.map((c) => `<option value="${escapeHtml(c.value)}" ${selectedScope.toLowerCase() === c.value.toLowerCase() ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
          </optgroup>` : ''}
          ${scopeOptions.bundles.length ? `<optgroup label="Bundles">
            ${scopeOptions.bundles.map((b) => `<option value="${escapeHtml(b.value)}" ${selectedScope.toLowerCase() === b.value.toLowerCase() ? 'selected' : ''}>${escapeHtml(b.label)}</option>`).join('')}
          </optgroup>` : ''}
        </select>
      </div>
      <div class="admin-scope-rule-col admin-scope-rule-col--discount-type">
        <label class="admin-scope-rule-label">Discount Type</label>
        <select class="admin-select" data-rule-discount-type>
          <option value="percentage" ${discountType === 'percentage' ? 'selected' : ''}>%</option>
          <option value="flat" ${discountType === 'flat' ? 'selected' : ''}>₹</option>
        </select>
      </div>
      <div class="admin-scope-rule-col admin-scope-rule-col--discount-val">
        <label class="admin-scope-rule-label" data-rule-discount-label>Discount ${discountType === 'percentage' ? '(%)' : '(₹)'}</label>
        <input class="admin-input" type="number" min="0" ${discountType === 'percentage' ? 'max="100"' : ''} step="any" data-rule-discount-value placeholder="${discountType === 'percentage' ? '5' : '500'}" value="${escapeHtml(discountValue)}" />
      </div>
      <div class="admin-scope-rule-col admin-scope-rule-col--commission-type" data-rule-commission-col ${(!showCommission || isBundle) ? 'style="display:none;"' : ''}>
        <label class="admin-scope-rule-label">Commission Type</label>
        <select class="admin-select" data-rule-commission-type>
          <option value="flat" ${commissionType === 'flat' ? 'selected' : ''}>₹ per unit</option>
          <option value="percentage" ${commissionType === 'percentage' ? 'selected' : ''}>%</option>
        </select>
      </div>
      <div class="admin-scope-rule-col admin-scope-rule-col--commission-val" data-rule-commission-col ${(!showCommission || isBundle) ? 'style="display:none;"' : ''}>
        <label class="admin-scope-rule-label" data-rule-commission-label>${commissionType === 'percentage' ? 'Commission (%)' : 'Commission (₹/unit)'}</label>
        <input class="admin-input" type="number" min="0" ${commissionType === 'percentage' ? 'max="100"' : ''} step="any" data-rule-commission-value placeholder="${commissionType === 'percentage' ? '10' : '2300'}" value="${escapeHtml(commissionValue)}" />
      </div>
      <div class="admin-scope-rule-col admin-scope-rule-col--bundle-note" data-rule-bundle-note ${(showCommission && isBundle) ? '' : 'style="display:none;"'}>
        <span class="admin-table__muted">No commission for bundles</span>
      </div>
      <div class="admin-scope-rule-col admin-scope-rule-col--actions">
        <button type="button" class="admin-btn admin-btn--ghost admin-btn--danger" data-action="delete-scope-rule" title="Delete rule">Delete</button>
      </div>
    `;

    const scopeSelect = row.querySelector('[data-rule-scope]');
    const discTypeSelect = row.querySelector('[data-rule-discount-type]');
    const discInput = row.querySelector('[data-rule-discount-value]');
    const discLabel = row.querySelector('[data-rule-discount-label]');
    const commTypeSelect = row.querySelector('[data-rule-commission-type]');
    const commInput = row.querySelector('[data-rule-commission-value]');
    const commLabel = row.querySelector('[data-rule-commission-label]');
    const commCols = row.querySelectorAll('[data-rule-commission-col]');
    const bundleNote = row.querySelector('[data-rule-bundle-note]');
    const deleteBtn = row.querySelector('[data-action="delete-scope-rule"]');

    discTypeSelect?.addEventListener('change', () => {
      const isPct = discTypeSelect.value === 'percentage';
      if (discLabel) discLabel.textContent = `Discount ${isPct ? '(%)' : '(₹)'}`;
      if (discInput) {
        if (isPct) {
          discInput.setAttribute('max', '100');
          discInput.placeholder = '5';
          if (Number(discInput.value) > 100) discInput.value = '100';
        } else {
          discInput.removeAttribute('max');
          discInput.placeholder = '500';
        }
      }
    });

    commTypeSelect?.addEventListener('change', () => {
      const isPct = commTypeSelect.value === 'percentage';
      if (commLabel) commLabel.textContent = isPct ? 'Commission (%)' : 'Commission (₹/unit)';
      if (commInput) {
        if (isPct) {
          commInput.setAttribute('max', '100');
          commInput.placeholder = '10';
          if (Number(commInput.value) > 100) commInput.value = '100';
        } else {
          commInput.removeAttribute('max');
          commInput.placeholder = '2300';
        }
      }
    });

    row.dataset.showCommission = showCommission ? '1' : '0';
    scopeSelect?.addEventListener('change', () => {
      syncScopeRuleRowCommissionVisibility(row, row.dataset.showCommission !== '0');
      onRowChange?.();
    });

    deleteBtn?.addEventListener('click', () => {
      row.remove();
      onRowChange?.();
    });

    return row;
  }

  function initializeCouponCategoryForm(form, entity = null) {
    const categorySelect = form.querySelector('[name="couponCategory"]');
    const codeInput = form.querySelector('[name="code"]');
    const generateButton = form.querySelector('[data-coupon-generate-code]');
    const influencerField = form.querySelector('[data-coupon-influencer-field]');
    const ownerField = form.querySelector('[data-coupon-owner-field]');
    const slugField = form.querySelector('[data-coupon-slug-field]');
    const slugInput = form.querySelector('[name="trackingSlug"]');
    const usageTypeField = form.querySelector('[data-coupon-usage-type-field]');
    const usageTypeSelect = form.querySelector('[name="usageType"]');
    const usageLimitField = form.querySelector('[data-coupon-usage-limit-field]');
    const expiryField = form.querySelector('[data-coupon-expiry-field]');
    const influencerSelect = form.querySelector('[name="influencerId"]');
    const ownerEmailInput = form.querySelector('[name="recipientEmail"]');
    const activeInput = form.querySelector('[name="status"]');
    const productsDropdown = form.querySelector('[data-coupon-products-dropdown]');
    const productsToggle = form.querySelector('[data-coupon-products-toggle]');
    const productsMenu = form.querySelector('[data-coupon-products-menu]');
    const productsSearch = form.querySelector('[data-input="couponProductSearch"]');
    const discountTypeSelect = form.querySelector('[name="discountType"]');
    const discountInput = form.querySelector('[name="discount"]');
    const discountLabel = form.querySelector('[data-coupon-discount-label]');
    const commissionTypeSelect = form.querySelector('[name="commissionType"]');
    const commissionTypeField = form.querySelector('[data-coupon-commission-type-field]');
    const commissionInput = form.querySelector('[data-coupon-commission]');
    const commissionHint = form.querySelector('[data-coupon-commission-hint]');
    const commissionLabel = form.querySelector('[data-coupon-commission-label]');

    const scopeRulesSection = form.querySelector('[data-coupon-scope-rules-section]');
    const scopeRulesContainer = form.querySelector('[data-scope-rules-container]');
    const addScopeRuleBtn = form.querySelector('[data-action="add-scope-rule"]');

    const existingScopeRules = Array.isArray(entity?.scopeRules)
      ? entity.scopeRules
      : (() => {
          const raw = entity?.scopeRulesJson || entity?.scope_rules_json;
          if (!raw) return null;
          try {
            const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
            return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
          } catch {
            return null;
          }
        })();

    const syncSingleFieldsDimState = () => {
      if (!scopeRulesContainer) {
        form.querySelectorAll('[data-coupon-single-field]').forEach((f) => f.classList.remove('admin-field--dimmed'));
        return;
      }
      const rows = scopeRulesContainer.querySelectorAll('[data-scope-rule-row]');
      let hasActiveScope = false;
      rows.forEach((row) => {
        const val = String(row.querySelector('[data-rule-scope]')?.value || '').trim();
        if (val) hasActiveScope = true;
      });
      form.querySelectorAll('[data-coupon-single-field]').forEach((f) => {
        f.classList.toggle('admin-field--dimmed', hasActiveScope);
      });
    };

    let scopeRulesLoaded = false;
    const isCurrentInfluencerCategory = () => String(categorySelect?.value || '').trim().toLowerCase() === 'influencer';
    const populateScopeRules = () => {
      if (scopeRulesLoaded || !scopeRulesContainer) return;
      scopeRulesLoaded = true;
      scopeRulesContainer.innerHTML = '';
      const scopeOptions = getCouponScopeOptions();
      const showComm = isCurrentInfluencerCategory();
      if (existingScopeRules && existingScopeRules.length > 0) {
        existingScopeRules.forEach((rule) => {
          scopeRulesContainer.appendChild(createScopeRuleRowElement(rule, scopeOptions, syncSingleFieldsDimState, showComm));
        });
      } else {
        scopeRulesContainer.appendChild(createScopeRuleRowElement(null, scopeOptions, syncSingleFieldsDimState, showComm));
      }
      syncSingleFieldsDimState();
    };

    addScopeRuleBtn?.addEventListener('click', () => {
      const scopeOptions = getCouponScopeOptions();
      scopeRulesContainer?.appendChild(createScopeRuleRowElement(null, scopeOptions, syncSingleFieldsDimState, isCurrentInfluencerCategory()));
      syncSingleFieldsDimState();
    });

    const updateDiscountUI = () => {
      const type = String(discountTypeSelect?.value || 'flat').toLowerCase();
      const isPercent = type === 'percentage';
      if (discountLabel) discountLabel.textContent = `Discount ${isPercent ? '(%)' : '(₹)'}`;
      if (discountInput) {
        if (isPercent) {
          discountInput.setAttribute('max', '100');
          discountInput.placeholder = 'e.g. 10';
          if (Number(discountInput.value) > 100) discountInput.value = '100';
        } else {
          discountInput.removeAttribute('max');
          discountInput.placeholder = 'e.g. 1000';
        }
      }
    };

    const updateCommissionUI = () => {
      const type = String(commissionTypeSelect?.value || 'flat').toLowerCase();
      const isPercent = type === 'percentage';
      if (commissionLabel) commissionLabel.textContent = `Commission per Order ${isPercent ? '(%)' : '(₹ per unit)'}`;
      if (commissionInput) {
        if (isPercent) {
          commissionInput.setAttribute('max', '100');
          commissionInput.setAttribute('step', '0.5');
          commissionInput.placeholder = 'e.g. 10';
          if (Number(commissionInput.value) > 100) commissionInput.value = '100';
        } else {
          commissionInput.removeAttribute('max');
          commissionInput.setAttribute('step', '1');
          commissionInput.placeholder = 'e.g. 100';
        }
      }
    };

    discountTypeSelect?.addEventListener('change', updateDiscountUI);
    commissionTypeSelect?.addEventListener('change', updateCommissionUI);
    updateDiscountUI();
    updateCommissionUI();

    productsToggle?.addEventListener('click', () => {
      const isOpen = !productsMenu?.hidden;
      if (productsMenu) productsMenu.hidden = isOpen;
      productsToggle.setAttribute('aria-expanded', String(!isOpen));
      productsDropdown?.classList.toggle('is-open', !isOpen);
      if (!isOpen) productsSearch?.focus();
    });
    productsSearch?.addEventListener('input', () => filterCouponProductOptions(productsSearch));
    form.querySelectorAll('[data-coupon-product-checkbox]').forEach((checkbox) => {
      checkbox.addEventListener('change', () => syncCouponProductSelection(checkbox));
    });

    const generateCodeForCategory = async () => {
      if (!codeInput) return;
      const category = String(categorySelect?.value || 'public').trim().toLowerCase();
      if (category === 'influencer') return;
      const defaults = getCouponCategoryDefaults(category);
      const originalLabel = generateButton?.textContent || 'Generate';
      if (generateButton) {
        generateButton.disabled = true;
        generateButton.textContent = 'Generating...';
      }
      try {
        const code = await fetchGeneratedCouponCode(defaults.codePrefix);
        codeInput.value = code;
      } catch (error) {
        toast('Code unavailable', error.message || 'Unable to generate a coupon code.', 'danger');
      } finally {
        if (generateButton) {
          generateButton.disabled = false;
          generateButton.textContent = originalLabel;
        }
      }
    };

    const applyCategory = ({ overwriteDefaults = false, regenerateCode = false } = {}) => {
      const category = String(categorySelect?.value || 'public').trim().toLowerCase();
      const defaults = getCouponCategoryDefaults(category);
      const isInfluencer = category === 'influencer';
      const isPrivate = category === 'private';
      const isFriendsFamily = category === 'friends_family';
      const isCommissionBlackout = category !== 'influencer';

      if (commissionInput) {
        commissionInput.disabled = isCommissionBlackout;
        if (isCommissionBlackout) commissionInput.value = '0';
      }
      if (commissionTypeSelect) {
        commissionTypeSelect.disabled = isCommissionBlackout;
        if (isCommissionBlackout) commissionTypeSelect.value = 'flat';
      }
      if (commissionTypeField) commissionTypeField.hidden = isCommissionBlackout;
      if (commissionHint) commissionHint.textContent = isCommissionBlackout
        ? 'Commission applies only to influencer coupons.'
        : '';
      updateCommissionUI();

      if (influencerField) influencerField.hidden = !isInfluencer;
      if (ownerField) ownerField.hidden = !isPrivate;
      const isShareablePublicCategory = ['public', 'seasonal', 'festival', 'first_purchase'].includes(category);
      const showSlugField = isFriendsFamily || isShareablePublicCategory || isInfluencer || (isPrivate && Boolean(entity?.trackingSlug));
      if (slugField) slugField.hidden = !showSlugField;
      const formRoot = slugInput?.form || ownerEmailInput?.form || influencerSelect?.form;
      const showCheckoutField = formRoot?.querySelector('[data-coupon-show-checkout-field]');
      const showCheckoutInput = formRoot?.querySelector('[name="showAtCheckout"]');
      if (showCheckoutField) showCheckoutField.hidden = !isShareablePublicCategory;
      if (!isShareablePublicCategory && showCheckoutInput) showCheckoutInput.checked = false;
      if (usageTypeField) usageTypeField.hidden = !isInfluencer;
      if (generateButton) {
        generateButton.hidden = isInfluencer;
        generateButton.disabled = isInfluencer;
      }
      if (!isInfluencer && influencerSelect) influencerSelect.value = '';
      if (!isPrivate && ownerEmailInput) ownerEmailInput.value = '';
      if (!isFriendsFamily && !isShareablePublicCategory && !isInfluencer && !(isPrivate && Boolean(entity?.trackingSlug)) && slugInput && overwriteDefaults) slugInput.value = '';

      const defaultValues = {
        festivalName: defaults.campaignName,
        description: defaults.description,
        discount: defaults.discount,
        usageCount: defaults.usageCount,
        expiry: addDaysIso(defaults.expiryDays),
      };

      Object.entries(defaultValues).forEach(([name, value]) => {
        const input = form.querySelector(`[name="${name}"]`);
        if (!input) return;
        if (overwriteDefaults || !String(input.value || '').trim()) {
          input.value = value;
        }
      });

      const expiryInput = form.querySelector('[name="expiry"]');
      if (expiryInput) {
        expiryInput.min = getAppTodayDateString();
      }

      if (isInfluencer && usageTypeSelect && (overwriteDefaults || !usageTypeSelect.value)) {
        usageTypeSelect.value = 'limited';
      }
      const isUnlimitedInfluencer = isInfluencer && usageTypeSelect?.value === 'unlimited';
      if (usageLimitField) usageLimitField.hidden = isUnlimitedInfluencer;
      if (expiryField) expiryField.hidden = isUnlimitedInfluencer;
      if (isUnlimitedInfluencer) {
        const usageInput = form.querySelector('[name="usageCount"]');
        const expiryInput = form.querySelector('[name="expiry"]');
        if (usageInput) usageInput.value = '';
        if (expiryInput) expiryInput.value = '';
      }

      if (scopeRulesSection) {
        scopeRulesSection.hidden = false;
        populateScopeRules();
        scopeRulesContainer?.querySelectorAll('[data-scope-rule-row]').forEach((row) => {
          syncScopeRuleRowCommissionVisibility(row, isInfluencer);
        });
      }
      syncSingleFieldsDimState();

      if (activeInput && !entity) activeInput.checked = true;
      if (regenerateCode && !isInfluencer) generateCodeForCategory();
    };

    applyCategory({ overwriteDefaults: !entity, regenerateCode: !entity });
    categorySelect?.addEventListener('change', () => applyCategory({ overwriteDefaults: true, regenerateCode: true }));
    usageTypeSelect?.addEventListener('change', () => applyCategory({ overwriteDefaults: false }));
    generateButton?.addEventListener('click', () => generateCodeForCategory());
  }
  function renderInfluencerAssignmentModal(influencer) {
    if (!influencer) return;
    const assignedCoupons = normalizeCouponCodes(influencer.coupons || []);
    const availableCouponMap = new Map(
      (Array.isArray(state.coupons) ? state.coupons : [])
        .filter((coupon) => getCouponTypeValue(coupon) === 'influencer')
        .map((coupon) => [String(coupon.code || '').trim().toUpperCase(), coupon])
        .filter(([code]) => Boolean(code))
    );
    assignedCoupons.forEach((code) => {
      if (!availableCouponMap.has(code)) availableCouponMap.set(code, { code });
    });
    const availableCoupons = [...availableCouponMap.values()].sort((left, right) => String(left.code || '').localeCompare(String(right.code || '')));

    openModal({
      title: `Assign Coupons to ${influencer.name}`,
      subtitle: 'Influencers',
      body: `
        <form class="admin-form" data-form="influencer-coupons" data-influencer-id="${escapeHtml(influencer.id)}">
          <div class="admin-form__grid">
            <div class="admin-field admin-field--wide admin-product-multiselect" data-influencer-coupon-dropdown>
              <span>Assigned Coupons</span>
              <div class="admin-chip-row admin-influencer-coupon-chips" data-influencer-coupon-chips></div>
              <button class="admin-product-multiselect__trigger" type="button" data-influencer-coupon-toggle aria-expanded="false">Choose coupons</button>
              <div class="admin-product-multiselect__menu" data-influencer-coupon-menu hidden>
                <input class="admin-input" type="search" data-influencer-coupon-search placeholder="Search influencer coupons" aria-label="Search influencer coupons" />
                <div class="admin-product-multiselect__options">
                  ${availableCoupons.length ? availableCoupons.map((coupon) => {
                    const code = String(coupon.code || '').trim().toUpperCase();
                    return `
                      <label class="admin-product-multiselect__option" data-influencer-coupon-option data-influencer-coupon-search="${escapeHtml(`${code} ${coupon.description || ''}`).toLowerCase()}">
                        <input type="checkbox" name="couponCodes" value="${escapeHtml(code)}" data-influencer-coupon-checkbox ${assignedCoupons.includes(code) ? 'checked' : ''} />
                        <span>${escapeHtml(code)}</span>
                      </label>
                    `;
                  }).join('') : '<p class="admin-table__muted" style="margin:8px;">No influencer coupons available.</p>'}
                </div>
              </div>
            </div>
            <label class="admin-field admin-field--wide">
              <span>Campaign Notes</span>
              <textarea class="admin-textarea" name="notes" rows="2" placeholder="Optional campaign note">${escapeHtml(influencer.notes || '')}</textarea>
            </label>
          </div>
        </form>
      `,
      footer: `
        <button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button>
        <button class="admin-btn admin-btn--primary" type="submit" form="influencerCouponForm">Save Assignment</button>
      `,
      size: 'lg',
    });

    const form = els.adminModalDialog.querySelector('[data-form="influencer-coupons"]');
    if (form) {
      form.id = 'influencerCouponForm';
      const dropdown = form.querySelector('[data-influencer-coupon-dropdown]');
      const toggle = form.querySelector('[data-influencer-coupon-toggle]');
      const menu = form.querySelector('[data-influencer-coupon-menu]');
      const search = form.querySelector('[data-influencer-coupon-search]');
      const chips = form.querySelector('[data-influencer-coupon-chips]');
      const renderAssignedChips = () => {
        const selected = [...form.querySelectorAll('[data-influencer-coupon-checkbox]:checked')].map((checkbox) => checkbox.value);
        chips.innerHTML = selected.length
          ? selected.map((code) => `<button class="admin-chip admin-chip--removable" type="button" data-remove-influencer-coupon="${escapeHtml(code)}"><span>${escapeHtml(code)}</span><span aria-hidden="true">&times;</span></button>`).join('')
          : '<span class="admin-table__muted">No coupons assigned yet.</span>';
        toggle.textContent = selected.length ? `${selected.length} Coupon${selected.length === 1 ? '' : 's'} Selected` : 'Choose coupons';
      };
      const filterOptions = () => {
        const query = String(search.value || '').trim().toLowerCase();
        form.querySelectorAll('[data-influencer-coupon-option]').forEach((option) => {
          option.hidden = Boolean(query) && !String(option.dataset.influencerCouponSearch || '').includes(query);
        });
      };
      toggle.addEventListener('click', () => {
        const isOpen = !menu.hidden;
        menu.hidden = isOpen;
        toggle.setAttribute('aria-expanded', String(!isOpen));
        dropdown.classList.toggle('is-open', !isOpen);
        if (!isOpen) search.focus();
      });
      search.addEventListener('input', filterOptions);
      form.querySelectorAll('[data-influencer-coupon-checkbox]').forEach((checkbox) => checkbox.addEventListener('change', renderAssignedChips));
      form.addEventListener('click', (event) => {
        const removeButton = event.target.closest('[data-remove-influencer-coupon]');
        if (!removeButton) return;
        const checkbox = [...form.querySelectorAll('[data-influencer-coupon-checkbox]')].find((item) => item.value === removeButton.dataset.removeInfluencerCoupon);
        if (checkbox) checkbox.checked = false;
        renderAssignedChips();
      });
      renderAssignedChips();
    }
  }

  async function updateInfluencerCouponsFromForm(form) {
    const influencerId = Number(form.dataset.influencerId || 0);
    const influencer = getInfluencerById(influencerId);
    if (!influencer) {
      toast('Influencer not found', 'The selected influencer could not be updated.', 'warning');
      return;
    }

    const coupons = normalizeCouponCodes([...form.querySelectorAll('[data-influencer-coupon-checkbox]:checked')].map((checkbox) => checkbox.value));
    const notes = String(form.querySelector('[name="notes"]')?.value || '').trim();
    await apiRequest(`/api/merch/admin/influencers/${encodeURIComponent(influencerId)}/coupons`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ couponCodes: coupons, notes }),
    });

    toast('Coupons assigned', `${influencer.name} now has ${coupons.length} coupon${coupons.length === 1 ? '' : 's'} assigned.`, 'success');
    closeModal();
    await loadInfluencerData();
    await loadCouponData();
    await loadReportData();
  }

  function updateProductFromForm(form, existing = null) {
    const fd = new FormData(form);
    const currentImages = [...new Set(fd.getAll('currentImage').map((value) => String(value || '').trim()).filter(Boolean))];
    const preservedImages = currentImages.length
      ? currentImages
      : (Array.isArray(existing?.images) ? [...existing.images] : [existing?.image].filter(Boolean));
    const categoryIdValue = String(fd.get('categoryId') || '').trim();
    const categoryId = /^\d+$/.test(categoryIdValue) ? Number(categoryIdValue) : categoryIdValue;
    const category = state.categories.find((item) => String(item.id) === String(categoryId));
    const newCategoryName = String(fd.get('newCategoryName') || '').trim();
    const newCategorySlug = slugify(newCategoryName);
    const product = {
      id: existing?.id || Number(uniqueId('prod').replace(/\D/g, '').slice(0, 6)),
      name: String(fd.get('name') || '').trim(),
      sku: String(fd.get('sku') || '').trim(),
      categoryId,
      category: category?.name || 'Uncategorized',
      newCategoryName,
      newCategorySlug,
      size: String(fd.get('size') || '').trim(),
      color: String(fd.get('color') || '').trim(),
      price: Number(fd.get('price') || 0),
      priceLabel: catalogPrice(Number(fd.get('price') || 0)),
      stock: Number(fd.get('stock') || 0),
      status: String(fd.get('status') || 'draft'),
      createdAt: existing?.createdAt || toISODate(today),
      sales: Number(existing?.sales || 0),
      lowStockThreshold: Number(existing?.lowStockThreshold || 10),
      comboPurchase: fd.get('comboPurchase') === 'on',
      archived: fd.get('archived') === 'on' || String(fd.get('status')) === 'archived',
      productId: existing?.productId || existing?.parentProductId || existing?.id,
      parentProductId: existing?.parentProductId || existing?.productId || existing?.id,
      variantId: existing?.variantId || existing?.id,
      imageUrl: String(existing?.imageUrl || '').trim(),
      image: String(fd.get('image') || '').trim() || preservedImages[0] || '',
      images: preservedImages,
      description: String(fd.get('description') || '').trim(),
      specifications: parseProductSpecifications(fd.get('specifications')),
    };
    return product;
  }

  function parseProductSpecifications(value) {
    return String(value || '').split(/\r?\n/).reduce((result, line) => {
      const separator = line.indexOf(':');
      if (separator < 1) return result;
      const label = line.slice(0, separator).trim();
      const specificationValue = line.slice(separator + 1).trim();
      if (label && specificationValue) result[label] = specificationValue;
      return result;
    }, {});
  }

  function formatProductSpecifications(specifications) {
    if (!specifications || typeof specifications !== 'object') return '';
    return Object.entries(specifications).map(([label, value]) => `${label}: ${value}`).join('\n');
  }

  function updateCategoryFromForm(form, existing = null) {
    const fd = new FormData(form);
    return {
      id: existing?.id || Date.now(),
      name: String(fd.get('name') || '').trim(),
      slug: String(fd.get('slug') || slugify(fd.get('name'))),
      productCount: Number(fd.get('productCount') || 0),
      active: fd.get('active') === 'on',
      description: String(fd.get('description') || '').trim(),
    };
  }

  function updateCouponFromForm(form, existing = null) {
    const fd = new FormData(form);
    const couponCategory = String(fd.get('couponCategory') || 'public').trim().toLowerCase();
    const influencerId = Number(fd.get('influencerId') || 0);
    const recipientEmail = String(fd.get('recipientEmail') || '').trim().toLowerCase();
    const trackingSlug = String(fd.get('trackingSlug') || '').trim();
    const couponType = ['private', 'friends_family', 'influencer', 'seasonal', 'festival', 'first_purchase'].includes(couponCategory)
      ? couponCategory
      : 'public';
    const usageType = couponCategory === 'influencer'
      ? String(fd.get('usageType') || 'limited').trim().toLowerCase()
      : '';
    const isUnlimitedInfluencer = couponCategory === 'influencer' && usageType === 'unlimited';
    const influencer = getInfluencerById(influencerId);
    const usageCount = Number(fd.get('usageCount') || 0);

    const discountType = String(fd.get('discountType') || 'flat').trim().toLowerCase();
    const discountValue = Number(fd.get('discount') || 0);
    const commissionType = String(fd.get('commissionType') || 'flat').trim().toLowerCase();
    const rawCommVal = Number(fd.get('commissionValue') || 0);

    const commissionRate = couponCategory !== 'influencer' || commissionType !== 'percentage'
      ? 0
      : Math.min(100, Math.max(0, rawCommVal));

    const commissionPerOrderPaise = couponCategory !== 'influencer' || commissionType === 'percentage'
      ? 0
      : Math.max(0, Math.round(rawCommVal * 100));

    const appliesTo = fd.get('appliesToAll') === 'merch'
      ? 'merch'
      : (() => {
          const categorySlugs = [...new Set(fd.getAll('appliesToCategory').map((s) => String(s || '').trim().toLowerCase()).filter(Boolean))];
          return categorySlugs.length ? `category:${categorySlugs.join(',')}` : '';
        })();

    let scopeRules = null;
    {
      const rows = form.querySelectorAll('[data-scope-rule-row]');
      const parsedRules = [];
      rows.forEach((row) => {
        const scope = String(row.querySelector('[data-rule-scope]')?.value || '').trim();
        if (!scope) return;
        const rDiscType = String(row.querySelector('[data-rule-discount-type]')?.value || 'percentage').trim().toLowerCase();
        const rDiscVal = Number(row.querySelector('[data-rule-discount-value]')?.value || 0);

        const isBundle = scope.toLowerCase().startsWith('bundle:');
        let rCommType = 'flat';
        let rCommVal = 0;
        if (couponCategory === 'influencer' && !isBundle) {
          rCommType = String(row.querySelector('[data-rule-commission-type]')?.value || 'flat').trim().toLowerCase();
          const rawVal = Number(row.querySelector('[data-rule-commission-value]')?.value || 0);
          rCommVal = rCommType === 'percentage'
            ? Math.min(100, Math.max(0, rawVal))
            : Math.max(0, Math.round(rawVal * 100));
        }

        parsedRules.push({
          scope,
          discountType: rDiscType,
          discountValue: rDiscVal,
          commissionType: rCommType,
          commissionValue: rCommVal,
        });
      });

      if (parsedRules.length > 0) {
        scopeRules = parsedRules;
      } else if (existing?.scopeRules || existing?.scopeRulesJson || existing?.scope_rules_json) {
        scopeRules = [];
      }
    }

    return {
      id: existing?.id || Date.now(),
      code: String(fd.get('code') || '').trim().toUpperCase(),
      description: String(fd.get('description') || '').trim(),
      discountType,
      discountValue,
      discount: discountType === 'percentage' ? `${discountValue}%` : String(discountValue),
      commissionType,
      commissionRate,
      commissionPerOrderPaise,
      scopeRules,
      usageCount: isUnlimitedInfluencer ? null : Number.isFinite(usageCount) && usageCount > 0 ? usageCount : null,
      expiry: isUnlimitedInfluencer ? '' : String(fd.get('expiry') || '').trim(),
      usageType,
      status: fd.get('status') === 'on' ? 'active' : 'inactive',
      couponType,
      ownerType: couponCategory === 'influencer' ? 'influencer' : couponCategory === 'private' ? 'private' : 'general',
      appliesTo,
      owner: couponCategory === 'influencer' ? influencer?.name || 'Influencer' : couponCategory === 'private' ? recipientEmail : 'General',
      recipientName: couponCategory === 'influencer' ? influencer?.name || '' : '',
      recipientEmail: couponCategory === 'private' ? recipientEmail : '',
      influencerId: couponCategory === 'influencer' ? influencerId : 0,
      festivalName: String(fd.get('festivalName') || '').trim(),
      trackingSlug: ['friends_family', 'private', 'public', 'seasonal', 'festival', 'first_purchase', 'influencer'].includes(couponCategory)
        ? (trackingSlug || existing?.trackingSlug || null)
        : null,
      showAtCheckout: ['public', 'seasonal', 'festival', 'first_purchase'].includes(couponCategory)
        ? fd.get('showAtCheckout') === 'on'
        : false,
      couponCategory,
    };
  }
  function updateInfluencerFromForm(form, existing = null) {
    const fd = new FormData(form);
    return {
      id: existing?.id || Date.now(),
      name: String(fd.get('name') || '').trim(),
      handle: String(fd.get('handle') || '').trim(),
      email: String(fd.get('email') || '').trim(),
      phone: String(fd.get('phone') || '').trim(),
      notes: String(fd.get('notes') || '').trim(),
      commissionPerOrderPaise: Number(existing?.commissionPerOrderPaise || 0),
      paidCommission: existing ? Number(existing.paidCommission || 0) : 0,
      coupons: existing?.coupons || [],
      totalOrders: Number(existing?.totalOrders || 0),
      revenue: Number(existing?.revenue || 0),
      couponUsage: Number(existing?.couponUsage || 0),
      activeCampaigns: Number(existing?.activeCampaigns || 0),
      active: fd.get('active') === 'on',
    };
  }

  async function updateSettingsFromForm(form) {
    const fd = new FormData(form);
    const settings = {
      storeName: String(fd.get('storeName') || '').trim(),
      supportEmail: String(fd.get('supportEmail') || '').trim(),
      supportPhone: String(fd.get('supportPhone') || '').trim(),
      shippingCharges: String(fd.get('shippingCharges') || '').trim(),
      lowStockThreshold: String(fd.get('lowStockThreshold') || '15').trim(),
      returnPolicy: String(fd.get('returnPolicy') || '').trim(),
      taxSettings: String(fd.get('taxSettings') || '').trim(),
      paymentGateway: String(fd.get('paymentGateway') || '').trim(),
      emailTemplates: String(fd.get('emailTemplates') || '').trim(),
      adminUsers: String(fd.get('adminUsers') || '').trim(),
      permissions: String(fd.get('permissions') || '').trim(),
      notifications: String(fd.get('notifications') || '').trim(),
    };
    const submitButton = form.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    try {
      const result = await apiRequest('/api/merch/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings }),
      });
      state.settings = { ...state.settings, ...(result.settings || settings) };
      toast('Settings saved', 'Store settings have been saved successfully.', 'success');
      renderAll();
    } catch (error) {
      toast('Settings not saved', error.message || 'Unable to save store settings.', 'danger');
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  }

  async function loadSettingsData() {
    try {
      const result = await apiRequest('/api/merch/admin/settings');
      delete state.loadErrors.settings;
      if (result.settings && typeof result.settings === 'object') {
        state.settings = { ...state.settings, ...result.settings };
        renderViewSafe('settings');
      }
    } catch (error) {
      console.error('[Admin] loadSettingsData failed:', error);
      state.loadErrors.settings = error?.message || 'Unable to load store settings.';
      toast('Settings unavailable', state.loadErrors.settings, 'warning');
      renderViewSafe('settings');
    }
  }

  async function loadCouponData(options = {}) {
    const silent = Boolean(options?.silent);
    if (!silent) {
      state.couponsLoading = true;
      renderViewSafe('coupons');
    }
    try {
      const result = await apiRequest('/api/admin/coupons?portal=merch');
      state.coupons = (Array.isArray(result.coupons) ? result.coupons : []).filter((item) => item && typeof item === 'object');
      delete state.loadErrors.coupons;
    } catch (error) {
      console.error('[Admin] loadCouponData failed:', error);
      if (!silent) {
        state.coupons = [];
        state.loadErrors.coupons = error?.message || 'Unable to load coupons from the shared admin API.';
        toast('Coupons unavailable', state.loadErrors.coupons, 'warning');
      }
    } finally {
      state.couponsLoading = false;
      renderViewSafe('coupons');
      renderViewSafe('dashboard');
    }
  }

  async function loadDashboardStats(options = {}) {
    const silent = Boolean(options.silent);
    if (!silent) {
      state.dashboardStatsLoading = !state.dashboardStats;
      renderViewSafe('dashboard');
    }
    try {
      const result = await apiRequest('/api/merch/admin/stats');
      state.dashboardStats = result || null;
      state.notifications = mergeNotificationState(result?.notifications);
      delete state.loadErrors.dashboard;
      updateNotificationBadge();
    } catch (error) {
      console.error('[Admin] loadDashboardStats failed:', error);
      if (!silent) {
        state.dashboardStats = null;
        state.notifications = [];
        state.loadErrors.dashboard = error?.message || 'Unable to load dashboard statistics.';
        updateNotificationBadge();
      }
    } finally {
      state.dashboardStatsLoading = false;
      updateNotificationBadge();
      if (state.view === 'dashboard' || state.loadErrors.dashboard) renderViewSafe('dashboard');
      if (state.view === 'reports') renderViewSafe('reports');
    }
  }

  async function loadHypeData() {
    state.hypesLoading = true;
    try {
      const result = await apiRequest('/api/merch/admin/hype');
      state.hypes = (Array.isArray(result.hypes) ? result.hypes : []).filter((item) => item && typeof item === 'object');
    } catch (error) {
      console.error('[Admin] loadHypeData failed:', error);
      state.hypes = [];
      toast('Trending products unavailable', error?.message || 'Unable to load HYPE configuration.', 'warning');
    } finally {
      state.hypesLoading = false;
      renderViewSafe('dashboard');
    }
  }

  async function loadProductData() {
    state.productsLoading = true;
    state.productsLoaded = false;
    try {
      const result = await apiRequest('/api/merch/admin/products');
      const productRows = (Array.isArray(result) ? result : (Array.isArray(result?.products) ? result.products : []))
        .filter((product) => product && typeof product === 'object');
      const categoryIds = { hoodies: 1, bottles: 2, sprays: 3, combos: 4 };
      const unknownCategories = new Map();
      const products = productRows.map((product) => {
        const variants = Array.isArray(product.variants) ? product.variants : [];
        const firstVariant = variants[0] || {};
        const price = Number(firstVariant.price || product.basePrice || 0) / 100;
        const categorySlug = String(product.category || '').trim().toLowerCase();
        const categoryId = categoryIds[categorySlug] || `custom-${categorySlug}`;
        if (!categoryIds[categorySlug] && categorySlug && !unknownCategories.has(categorySlug)) {
          unknownCategories.set(categorySlug, {
            id: categoryId,
            name: categorySlug.split('-').map((word) => word ? word[0].toUpperCase() + word.slice(1) : '').join(' '),
            slug: categorySlug,
            active: true,
            productCount: 0,
            description: `Products in the ${categorySlug.replace(/-/g, ' ')} category.`,
          });
        }
        return {
          id: Number(product.id),
          name: product.name,
          slug: product.slug,
          primarySku: product.primarySku || firstVariant.sku || '',
          categoryId,
          categorySlug,
          category: state.categories.find((item) => String(item.id) === String(categoryId))?.name || unknownCategories.get(categorySlug)?.name || categorySlug,
          price,
          priceLabel: catalogPrice(price),
          stock: Number(product.stock || 0),
          status: product.status === 'published' ? 'published' : 'archived',
          archived: Boolean(product.archived),
          createdAt: product.createdAt || '',
          sales: Number(product.sales || 0),
          lowStockThreshold: Number(product.lowStockThreshold || LOW_STOCK_THRESHOLD),
          featured: Boolean(product.featured),
          comboPurchase: Boolean(product.comboPurchase),
          isCombo: Boolean(product.isCombo),
          comboItems: Array.isArray(product.comboItems) ? product.comboItems : [],
          image: product.imageUrl || product.image || (Array.isArray(product.images) ? product.images[0] : '') || '',
          images: (Array.isArray(product.images) ? product.images : (Array.isArray(product.imageUrls) ? product.imageUrls : [product.imageUrl || product.image])).filter(Boolean),
          description: product.description || '',
          specifications: product.specifications || {},
          variants: variants.map((variant) => ({
            ...variant,
            price: Number(variant.price || 0) / 100,
            stock: Number(variant.stock || 0),
            imageUrl: variant.imageUrl || variant.image || '',
            image: variant.imageUrl || variant.image || '',
            images: Array.isArray(variant.images) ? variant.images.filter(Boolean) : [],
          })),
        };
      });
      unknownCategories.forEach((category) => {
        if (!state.categories.some((item) => String(item.id) === String(category.id))) state.categories.push(category);
      });
      state.products = expandProductVariants(products);
      state.productsLoaded = true;
      delete state.loadErrors.products;
      renderAll();
    } catch (error) {
      console.error('[Admin] loadProductData failed:', error);
      state.products = [];
      state.productsLoaded = true;
      state.loadErrors.products = error?.message || 'Unable to load products from the merch API.';
      toast('Products unavailable', state.loadErrors.products, 'warning');
      renderViewSafe('products');
      renderViewSafe('offers');
    } finally {
      state.productsLoading = false;
    }
  }

  async function loadTrashData() {
    state.trashLoading = true;
    try {
      const result = await apiRequest('/api/merch/admin/products/trash');
      state.trashProducts = (Array.isArray(result) ? result : []).filter((item) => item && typeof item === 'object');
      delete state.loadErrors.trash;
      const validProductIds = new Set(state.trashProducts.filter((product) => product.isDeleted).map((product) => Number(product.id)));
      const validVariantIds = new Set(state.trashProducts.flatMap((product) => (product.variants || []).filter((variant) => variant.deletedAt).map((variant) => Number(variant.id))));
      state.selectedTrashProductIds = state.selectedTrashProductIds.filter((id) => validProductIds.has(Number(id)));
      state.selectedTrashVariantIds = state.selectedTrashVariantIds.filter((id) => validVariantIds.has(Number(id)));
      const totalPages = Math.max(1, Math.ceil((state.trashProducts.reduce((count, product) => count + (product.isDeleted ? 1 : 0) + (product.variants || []).filter((variant) => variant.deletedAt).length, 0)) / 5));
      state.trashProductsPage = Math.min(state.trashProductsPage, totalPages);
    } catch (error) {
      console.error('[Admin] loadTrashData failed:', error);
      state.trashProducts = [];
      state.loadErrors.trash = error?.message || 'Unable to load deleted products.';
      toast('Bin unavailable', state.loadErrors.trash, 'warning');
    } finally {
      state.trashLoading = false;
      renderViewSafe('trash');
    }
  }

  async function loadOrderData(options = {}) {
    const silent = Boolean(options.silent);
    if (!silent) {
      state.ordersLoading = true;
      renderViewSafe('orders');
    }
    try {
      const ordersQuery = state.ordersAuditMode ? '?includeTests=true&includeUnconfirmed=true' : '';
      const result = await apiRequest(`/api/merch/admin/orders${ordersQuery}`);
      const newOrders = (Array.isArray(result.orders) ? result.orders : []).filter((item) => item && typeof item === 'object');
      const changed = JSON.stringify(newOrders) !== JSON.stringify(state.orders);
      state.orders = newOrders;
      delete state.loadErrors.orders;
      if (!silent || changed) {
        if (state.view === 'orders') {
          const activeEl = document.activeElement;
          if (activeEl instanceof HTMLInputElement && els.ordersView && els.ordersView.contains(activeEl)) {
            preserveInputFocus(activeEl, () => renderViewSafe('orders'));
          } else {
            renderViewSafe('orders');
          }
        }
      }
    } catch (error) {
      console.error('[Admin] loadOrderData failed:', error);
      if (!silent) {
        state.orders = [];
        state.loadErrors.orders = error?.message || 'Unable to load merch orders from the admin API.';
        toast('Orders unavailable', state.loadErrors.orders, 'warning');
      }
    } finally {
      if (!silent) {
        state.ordersLoading = false;
        renderViewSafe('orders');
      }
      if (state.view === 'dashboard') renderViewSafe('dashboard');
      if (state.view === 'reports') renderViewSafe('reports');
    }
  }

  async function loadCustomerData() {
    state.customersLoading = true;
    renderViewSafe('customers');
    try {
      const result = await apiRequest('/api/merch/admin/customers');
      state.customers = (Array.isArray(result.customers) ? result.customers : []).filter((item) => item && typeof item === 'object');
      delete state.loadErrors.customers;
    } catch (error) {
      console.error('[Admin] loadCustomerData failed:', error);
      state.customers = [];
      state.loadErrors.customers = error?.message || 'Unable to load merch customer data from the admin API.';
      toast('Customers unavailable', state.loadErrors.customers, 'warning');
    } finally {
      state.customersLoading = false;
      renderViewSafe('customers');
    }
  }

  async function loadCampaignData() {
    state.campaignsLoading = true;
    try {
      const result = await apiRequest('/api/merch/admin/campaigns');
      state.campaigns = (Array.isArray(result.campaigns) ? result.campaigns : []).filter((item) => item && typeof item === 'object');
    } catch (error) {
      console.warn('[Admin] Failed to load campaigns:', error?.message || error);
      state.campaigns = [];
    } finally {
      state.campaignsLoading = false;
    }
  }

  async function loadInfluencerData() {
    state.influencersLoading = true;
    renderViewSafe('influencers');
    try {
      const promises = [
        apiRequest('/api/merch/admin/influencers'),
        loadCampaignData(),
      ];
      if (!state.productsLoaded) {
        promises.push(loadProductData());
      }
      const [infResult] = await Promise.all(promises);
      state.influencers = (Array.isArray(infResult?.influencers) ? infResult.influencers : []).filter((item) => item && typeof item === 'object');
      delete state.loadErrors.influencers;
      if (!state.selectedInfluencerId && state.influencers[0]) {
        state.selectedInfluencerId = state.influencers[0].id;
      }
    } catch (error) {
      console.error('[Admin] loadInfluencerData failed:', error);
      state.loadErrors.influencers = error?.message || 'Unable to load influencer data from the admin API.';
      toast('Influencers unavailable', state.loadErrors.influencers, 'warning');
    } finally {
      state.influencersLoading = false;
      renderViewSafe('influencers');
    }
  }

  async function loadSelectedInfluencerReport(influencerId) {
    const id = Number(influencerId || 0);
    if (!id) {
      state.selectedInfluencerReport = null;
      state.selectedInfluencerReportId = 0;
      state.selectedInfluencerReportLoading = false;
      renderViewSafe('reports');
      return;
    }
    state.selectedInfluencerReportLoading = true;
    state.selectedInfluencerReportId = id;
    renderViewSafe('reports');
    try {
      const result = await fetchInfluencerReport(id, {
        startDate: state.reportFrom || '',
        endDate: state.reportTo || '',
      });
      if (Number(state.reportInfluencerId || 0) === id) {
        state.selectedInfluencerReport = result?.report || result || null;
      }
    } catch (error) {
      console.error('[Admin] loadSelectedInfluencerReport failed:', error);
      if (Number(state.reportInfluencerId || 0) === id) {
        state.selectedInfluencerReport = null;
      }
    } finally {
      if (Number(state.reportInfluencerId || 0) === id) {
        state.selectedInfluencerReportLoading = false;
        renderViewSafe('reports');
      }
    }
  }

  async function loadReportData(options = {}) {
    const silent = Boolean(options.silent);
    if (!silent) {
      state.reportsLoading = true;
    }
    try {
      const params = new URLSearchParams();
      if (state.reportFrom) params.set('startDate', state.reportFrom);
      if (state.reportTo) params.set('endDate', state.reportTo);
      state.reports = await apiRequest(`/api/merch/admin/reports?${params.toString()}`);
      delete state.loadErrors.reports;
    } catch (error) {
      console.error('[Admin] loadReportData failed:', error);
      if (!silent) {
        state.reports = null;
        state.loadErrors.reports = error?.message || 'Unable to load merch reports from the admin API.';
        toast('Reports unavailable', state.loadErrors.reports, 'warning');
      }
    } finally {
      state.reportsLoading = false;
      if (state.view === 'reports' || state.loadErrors.reports) renderViewSafe('reports');
      if (state.view === 'dashboard') renderViewSafe('dashboard');
    }
  }

  window.__H2MerchAdminPart2 = true;

