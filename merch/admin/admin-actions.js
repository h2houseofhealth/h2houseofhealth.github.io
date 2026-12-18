// Merch Admin Actions & Runtime: safeRender, Navigation, Event Handlers, Form Submission, Init
'use strict';
  function downloadCurrentReport(reportSection = 'all') {
    if (!state.reports) {
      toast('Reports unavailable', 'Load the report data before downloading.', 'warning');
      return;
    }

    const format = String(state.reportFormat || 'csv').toLowerCase();
    const report = state.reports;
    const startLabel = String(state.reportFrom || 'start').replace(/[^0-9-]/g, '');
    const endLabel = String(state.reportTo || 'end').replace(/[^0-9-]/g, '');
    const sectionLabel = String(reportSection || 'all').replace(/[^a-z0-9-]/gi, '-').toLowerCase();
    const baseName = `merch-${sectionLabel}-report-${startLabel}-${endLabel}`;

    if (format === 'excel') {
      downloadMerchReportFile(`${baseName}.xls`, buildMerchReportTsv(report, reportSection), 'application/vnd.ms-excel;charset=utf-8');
      toast('Download ready', 'The Excel-friendly report has been downloaded.', 'success');
      return;
    }

    if (format === 'pdf') {
      downloadMerchReportFile(`${baseName}.html`, buildMerchReportHtml(report, reportSection), 'text/html;charset=utf-8');
      toast('Download ready', 'The invoice-style report has been downloaded. Open it and print to PDF if needed.', 'success');
      return;
    }

    downloadMerchReportFile(`${baseName}.csv`, buildMerchReportCsv(report, reportSection), 'text/csv;charset=utf-8');
    toast('Download ready', 'The CSV report has been downloaded.', 'success');
  }

  async function emailCurrentReport() {
    if (!state.reports) {
      toast('Reports unavailable', 'Load the report data before sending it by email.', 'warning');
      return;
    }

    try {
      await apiRequest('/api/merch/admin/reports/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startDate: state.reportFrom,
          endDate: state.reportTo,
          format: state.reportFormat || 'csv',
        }),
      });
      toast('Report emailed', 'The current merch influencer report has been emailed successfully.', 'success');
    } catch (error) {
      toast('Email failed', error.message || 'Unable to send the report email.', 'danger');
    }
  }

  function advanceOrderStatus(order, direction = 'next') {
    const flow = ['pending', 'processing', 'shipped', 'delivered'];
    const currentIndex = flow.indexOf(order.status);
    const nextIndex = Math.min(flow.length - 1, Math.max(0, currentIndex + (direction === 'next' ? 1 : 0)));
    const nextStatus = flow[nextIndex];
    if (order.status === 'cancelled' || order.status === 'returned') {
      toast('Order locked', 'Cancelled or returned orders cannot advance further.', 'warning');
      return;
    }
    if (nextStatus === order.status) {
      toast('No status change', 'This order is already at the final fulfillment step.', 'warning');
      return;
    }
    order.status = nextStatus;
    if (nextStatus === 'shipped' && !order.trackingNumber) {
      order.trackingNumber = `TRK-${Math.floor(10000 + Math.random() * 90000)}-HM`;
      order.carrier = order.carrier || 'Shiprocket';
    }
    order.timeline.unshift({
      label: getStatusLabel(nextStatus),
      note: 'Updated from admin dashboard placeholder action',
      time: `${toISODate(today)}T${pad(today.getHours())}:${pad(today.getMinutes())}:00`,
    });
    toast('Order updated', `${order.orderNumber} moved to ${getStatusLabel(nextStatus)}.`, 'success');
    renderAll();
  }

  function cancelOrder(order) {
    order.status = 'cancelled';
    if (String(order.paymentStatus || '').toLowerCase() === 'cod_pending') {
      order.paymentStatus = 'cancelled';
    }
    order.timeline.unshift({
      label: 'Cancelled',
      note: 'Admin cancelled this order from the dashboard',
      time: `${toISODate(today)}T${pad(today.getHours())}:${pad(today.getMinutes())}:00`,
    });
    toast('Order cancelled', `${order.orderNumber} has been marked cancelled.`, 'warning');
    renderAll();
  }

  function refundOrder(order) {
    order.paymentStatus = 'refunded';
    order.timeline.unshift({
      label: 'Refunded',
      note: 'Refund action recorded in the placeholder UI',
      time: `${toISODate(today)}T${pad(today.getHours())}:${pad(today.getMinutes())}:00`,
    });
    toast('Refund recorded', `${order.orderNumber} has been flagged for refund.`, 'success');
    renderAll();
  }

  function selectedProductsOnPage() {
    // Selection is stored by row/variant id. Read it from the full catalog so
    // sorting, filtering, or a page refresh cannot hide selected rows from
    // the combo/archive/delete actions.
    return state.products.filter((item) => state.selectedProductIds.includes(item.id));
  }

  function createLocalProductDuplicate(product) {
    const duplicateId = Date.now() + Math.floor(Math.random() * 1000);
    return {
      ...product,
      id: duplicateId,
      productId: duplicateId,
      parentProductId: duplicateId,
      variantId: duplicateId,
      sourceProductId: Number(product.parentProductId || product.productId || product.id),
      isLocalDuplicate: true,
      name: `${product.name} Copy`,
      slug: `${product.slug || product.name || 'product'}-copy-${duplicateId}`,
      sku: `${product.sku}-COPY-${duplicateId}`,
      createdAt: toISODate(today),
    };
  }

  async function deleteMerchProduct(productId) {
    await apiRequest(`/api/merch/admin/products/${encodeURIComponent(productId)}`, { method: 'DELETE' });
    return { deleted: false, trashed: true };
  }

  async function deleteMerchVariant(variantId) {
    await apiRequest('/api/merch/admin/variants/trash', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productIds: [Number(variantId)] }),
    });
    return { deleted: false, trashed: true };
  }

  async function restoreTrashProducts(productIds) {
    const ids = [...new Set((Array.isArray(productIds) ? productIds : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    if (!ids.length) {
      toast('Select deleted products', 'Choose at least one Bin item to restore.', 'warning');
      return;
    }
    try {
      await apiRequest('/api/merch/admin/products/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productIds: ids }),
      });
      state.selectedTrashProductIds = state.selectedTrashProductIds.filter((id) => !ids.includes(Number(id)));
      await loadProductData();
      await loadTrashData();
      toast('Products restored', `${ids.length} product${ids.length === 1 ? '' : 's'} restored with the original IDs and variants.`, 'success');
      renderAll();
    } catch (error) {
      toast('Restore failed', error.message || 'Unable to restore the selected products.', 'warning');
    }
  }

  async function restoreTrashVariants(variantIds) {
    const ids = [...new Set((Array.isArray(variantIds) ? variantIds : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    if (!ids.length) {
      toast('Select deleted variants', 'Choose at least one variant in Bin to restore.', 'warning');
      return;
    }
    try {
      await apiRequest('/api/merch/admin/variants/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productIds: ids }),
      });
      state.selectedTrashVariantIds = state.selectedTrashVariantIds.filter((id) => !ids.includes(Number(id)));
      await loadProductData();
      await loadTrashData();
      toast('Variants restored', `${ids.length} variant${ids.length === 1 ? '' : 's'} restored with the original IDs and inventory.`, 'success');
      renderAll();
    } catch (error) {
      toast('Restore failed', error.message || 'Unable to restore the selected variants.', 'warning');
    }
  }

  function openPermanentDeleteModal(productIds, variantIds = []) {
    const ids = [...new Set((Array.isArray(productIds) ? productIds : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    const variantIdList = [...new Set((Array.isArray(variantIds) ? variantIds : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    if (!ids.length && !variantIdList.length) {
      toast('Select deleted products', 'Choose at least one Bin item to permanently delete.', 'warning');
      return;
    }
    const names = ids.map((id) => state.trashProducts.find((product) => Number(product.id) === id)?.name).filter(Boolean);
    openModal({
      title: 'Permanently delete products',
      subtitle: 'Irreversible action',
      body: `<p style="margin:0 0 14px;color:var(--admin-danger);font-weight:700;line-height:1.6;">This permanently removes the selected Bin records and their non-order relationships. Existing order history is preserved. This cannot be undone.</p><p style="margin:0 0 14px;color:var(--admin-muted);line-height:1.6;">Selected: ${escapeHtml(names.join(', ') || `${ids.length} product${ids.length === 1 ? '' : 's'}`)}</p><label class="admin-field"><span>Type PERMANENTLY DELETE to continue</span><input class="admin-input" data-permanent-delete-confirm autocomplete="off" /></label><p class="admin-table__muted" data-permanent-delete-error hidden>Confirmation text does not match.</p>`,
      footer: '<button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button><button class="admin-btn admin-btn--danger" type="button" data-permanent-delete-submit>Delete permanently</button>',
      size: 'md',
    });
    const dialog = els.adminModalDialog;
    dialog.querySelector('[data-permanent-delete-submit]')?.addEventListener('click', async () => {
      const confirmation = String(dialog.querySelector('[data-permanent-delete-confirm]')?.value || '').trim();
      const error = dialog.querySelector('[data-permanent-delete-error]');
      if (confirmation !== 'PERMANENTLY DELETE') {
        if (error) error.hidden = false;
        return;
      }
      try {
        const requests = [];
        if (ids.length) requests.push(apiRequest('/api/merch/admin/products/permanent-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ productIds: ids, confirmation }),
        }));
        if (variantIdList.length) requests.push(apiRequest('/api/merch/admin/variants/permanent-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ productIds: variantIdList, confirmation }),
        }));
        await Promise.all(requests);
        closeModal();
        state.selectedTrashProductIds = state.selectedTrashProductIds.filter((id) => !ids.includes(Number(id)));
        state.selectedTrashVariantIds = state.selectedTrashVariantIds.filter((id) => !variantIdList.includes(Number(id)));
        await loadTrashData();
        const deletedCount = ids.length + variantIdList.length;
      toast('Bin items permanently deleted', `${deletedCount} item${deletedCount === 1 ? '' : 's'} permanently deleted.`, 'danger');
        renderAll();
      } catch (requestError) {
        toast('Permanent delete failed', requestError.message || 'Unable to permanently delete the selected products.', 'warning');
      }
    });
  }

  function getViewRegistry() {
    return [
      { id: 'dashboard', fn: renderDashboard, el: els.dashboardView, reload: () => { loadDashboardStats(); loadHypeData(); loadOrderData(); } },
      { id: 'products', fn: renderProducts, el: els.productsView, reload: () => loadProductData() },
      { id: 'trash', fn: renderTrash, el: els.trashView, reload: () => loadTrashData() },
      { id: 'offers', fn: renderOffers, el: els.offersView, reload: () => loadOffers() },
      { id: 'categories', fn: renderCategories, el: els.categoriesView, reload: () => loadProductData() },
      { id: 'orders', fn: renderOrders, el: els.ordersView, reload: () => loadOrderData() },
      { id: 'customers', fn: renderCustomers, el: els.customersView, reload: () => loadCustomerData() },
      { id: 'coupons', fn: renderCoupons, el: els.couponsView, reload: () => loadCouponData() },
      { id: 'influencers', fn: renderInfluencers, el: els.influencersView, reload: () => loadInfluencerData() },
      { id: 'reports', fn: renderReports, el: els.reportsView, reload: () => loadReportData() },
      { id: 'settings', fn: renderSettings, el: els.settingsView, reload: () => loadSettingsData() },
    ];
  }

  function renderViewErrorFallbackHtml(title, message, viewKey = '') {
    return `
      <div class="admin-view-error">
        <div class="admin-view-error__icon" aria-hidden="true">&#9888;&#65039;</div>
        <h3>${escapeHtml(title)}</h3>
        <p>A rendering error occurred while displaying this section. Navigation remains available below and in the sidebar.</p>
        <div class="admin-view-error__detail">${escapeHtml(message)}</div>
        <div class="admin-view-error__actions">
          ${viewKey ? `<button type="button" class="admin-btn admin-btn--primary" data-action="retry-view-load" data-view="${escapeHtml(viewKey)}">Retry Section</button>` : ''}
          <button type="button" class="admin-btn ${viewKey ? 'admin-btn--ghost' : 'admin-btn--primary'}" onclick="location.reload()">Reload Page</button>
          <button type="button" class="admin-btn admin-btn--ghost" onclick="localStorage.clear(); sessionStorage.clear(); location.reload();">Clear Cache &amp; Refresh</button>
        </div>
      </div>
    `;
  }

  function safeRender(viewKey, renderFn, containerEl) {
    if (!containerEl) return;
    try {
      renderFn();
      const apiErr = state.loadErrors?.[viewKey];
      if (apiErr) {
        const banner = document.createElement('div');
        banner.className = 'admin-api-banner';
        banner.innerHTML = `
          <div class="admin-api-banner__text">
            <strong>Live data request failed for ${escapeHtml(SECTION_TITLES[viewKey] || viewKey)}</strong>
            <span>${escapeHtml(apiErr)}</span>
          </div>
          <button type="button" class="admin-btn admin-btn--soft admin-btn--sm" data-action="retry-view-load" data-view="${escapeHtml(viewKey)}">Retry</button>
        `;
        containerEl.prepend(banner);
      }
    } catch (renderError) {
      console.error(`[Merch Admin Error] Error rendering view "${viewKey}":`, renderError);
      const viewTitle = SECTION_TITLES[viewKey] || viewKey;
      const errMsg = renderError?.message || String(renderError);
      containerEl.innerHTML = renderViewErrorFallbackHtml(`Unable to render ${viewTitle}`, errMsg, viewKey);
    }
  }

  function renderViewSafe(viewKey) {
    const entry = getViewRegistry().find((v) => v.id === viewKey);
    if (entry) {
      safeRender(entry.id, entry.fn, entry.el);
    }
  }

  function renderAll() {
    if (els.pageTitle) els.pageTitle.textContent = SECTION_TITLES[state.view] || 'Dashboard';
    if (els.profileAvatar) els.profileAvatar.textContent = initials(state.currentUser?.name || 'H2');

    document.querySelectorAll('.admin-nav__item').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.navView === state.view);
    });

    document.querySelectorAll('.admin-view').forEach((view) => {
      view.classList.toggle('is-active', view.dataset.view === state.view);
    });

    const viewList = getViewRegistry();

    // Priority 1: Render active view first so user sees their view immediately
    const activeView = viewList.find((v) => v.id === state.view);
    if (activeView) {
      safeRender(activeView.id, activeView.fn, activeView.el);
    }

    // Priority 2: Safely render all other views in isolation
    for (const v of viewList) {
      if (v.id !== state.view) {
        safeRender(v.id, v.fn, v.el);
      }
    }
  }

  async function updateOrderOnServer(order, payload) {
    const response = await apiRequest(`/api/merch/admin/orders/${encodeURIComponent(order.id)}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    await loadOrderData();
    await loadCustomerData();
    await loadReportData();
    return response;
  }

  async function refundOrderOnServer(order) {
    try {
      return await apiRequest(`/api/merch/admin/orders/${encodeURIComponent(order.id)}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
    } catch (error) {
      // Keep compatibility with deployments that expose refund through the
      // existing status endpoint rather than a dedicated refund route.
      if (![404, 405].includes(error?.status)) throw error;
      return updateOrderOnServer(order, { status: order.status || 'processing', payment_status: 'refunded' });
    }
  }

  async function fetchOrderInvoiceLink(orderId) {
    const id = Number(orderId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error('Order details are unavailable.');
    }
    return apiRequest(`/api/merch/orders/${encodeURIComponent(id)}/invoice-link`);
  }

  function openInvoiceDocument(url) {
    const targetUrl = buildApiUrl(url);
    const opened = window.open(targetUrl, '_blank');
    if (!opened) {
      toast('Invoice unavailable', 'The invoice could not open. Please allow popups and try again.', 'warning');
      return;
    }
    try {
      opened.opener = null;
    } catch {
      // Some browsers restrict access to the opened window; the invoice tab still opened.
    }
  }

  function getInvoiceFilename(headerValue, orderId) {
    const header = String(headerValue || '');
    const utfMatch = header.match(/filename\*=UTF-8''([^;]+)/i);
    if (utfMatch) {
      try {
        return decodeURIComponent(utfMatch[1]);
      } catch {}
    }
    const match = header.match(/filename="?([^";]+)"?/i);
    if (match?.[1]) return match[1];
    return 'H2_invoice.pdf';
  }

  async function openOrderInvoice(orderId) {
    try {
      const data = await fetchOrderInvoiceLink(orderId);
      if (!data.invoiceUrl) throw new Error('Invoice link missing.');
      openInvoiceDocument(data.invoiceUrl);
    } catch (error) {
      toast('Invoice unavailable', error.message || 'Unable to open the invoice.', 'warning');
    }
  }

  async function downloadOrderInvoice(orderId) {
    try {
      const data = await fetchOrderInvoiceLink(orderId);
      const downloadUrl = data.invoiceDownloadUrl || data.invoiceUrl;
      if (!downloadUrl) throw new Error('Invoice download link missing.');
      const response = await fetch(buildApiUrl(downloadUrl), { credentials: 'include' });
      if (!response.ok || !(response.headers.get('content-type') || '').includes('application/pdf')) {
        throw new Error('Unable to generate the invoice PDF.');
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = getInvoiceFilename(response.headers.get('content-disposition'), orderId);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(objectUrl);
    } catch (error) {
      toast('Download unavailable', error.message || 'Unable to download the invoice.', 'warning');
    }
  }

  async function emailOrderInvoice(orderId) {
    try {
      const id = Number(orderId);
      if (!Number.isInteger(id) || id <= 0) throw new Error('Order details are unavailable.');
      const result = await apiRequest(`/api/merch/orders/${encodeURIComponent(id)}/invoice-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      toast('Invoice emailed', `Sent to ${result.recipientEmail || 'the customer email on file'}.`, 'success');
    } catch (error) {
      toast('Email unavailable', error.message || 'Unable to email the invoice.', 'warning');
    }
  }



  function getAvailableMerchProducts() {
    const prods = [];
    const seen = new Set();
    const source = Array.isArray(state.products) ? state.products : [];
    for (const p of source) {
      const pid = Number(p.parentProductId ?? p.productId ?? p.id);
      if (!Number.isInteger(pid) || pid <= 0 || seen.has(pid)) continue;
      if (p.status === 'archived' || p.archived) continue;
      seen.add(pid);
      prods.push({
        id: pid,
        name: p.productName || p.name || `Product #${pid}`,
        category: p.category || 'General',
      });
    }
    return prods;
  }

  function renderCreateOrderModal() {
    let orderItems = [];
    let deliveryType = 'pickup';
    let paymentMethod = 'cash';
    let paymentStatus = 'paid';
    let orderStatus = 'delivered';
    let discountAmountInr = 0;
    let shippingChargeInr = 0;

    const availableVariants = [];
    const sourceProducts = Array.isArray(state.products) ? state.products : [];
    for (const p of sourceProducts) {
      if (p.status === 'archived' || p.archived) continue;
      const vId = Number(p.id);
      if (!vId) continue;
      const label = [p.size, p.color].filter(Boolean).join(' / ');
      const title = `${p.name || p.productName || 'Product'}${label ? ` (${label})` : ''} - [${p.sku || ''}] - ₹${Math.round(p.price || 0)} (Stock: ${p.stock ?? 0})`;
      availableVariants.push({
        id: vId,
        productId: Number(p.parentProductId ?? p.productId ?? p.id),
        name: p.name || p.productName || 'Product',
        label,
        sku: p.sku || '',
        priceInr: Math.round(p.price || 0),
        stock: Number(p.stock ?? 0),
        displayTitle: title,
      });
    }

    const customerOptions = (Array.isArray(state.customers) ? state.customers : []).map((c) => {
      const label = `${c.name || 'Customer'} (${c.phone || c.mobile || c.email || 'No contact'})`;
      return `<option value="${escapeHtml(c.id)}" data-name="${escapeHtml(c.name || '')}" data-phone="${escapeHtml(c.phone || c.mobile || '')}" data-email="${escapeHtml(c.email || '')}">${escapeHtml(label)}</option>`;
    }).join('');

    const variantOptions = availableVariants.map((v) => {
      return `<option value="${v.id}" data-price="${v.priceInr}" data-stock="${v.stock}" ${v.stock <= 0 ? 'disabled' : ''}>${escapeHtml(v.displayTitle)}</option>`;
    }).join('');

    const modalBodyHtml = `
      <form class="admin-form" id="adminCreateOrderForm" onsubmit="return false;">
        <div style="background:#fcf9f6;border:1px solid #ebd9cc;border-radius:10px;padding:14px;margin-bottom:12px;">
          <h4 style="margin:0 0 10px;font-size:14px;color:#b85d3b;font-weight:700;">1. Customer Information</h4>
          ${customerOptions ? `
            <div class="admin-field" style="margin-bottom:10px;">
              <label class="admin-field__label">Quick-Select Existing Customer</label>
              <select class="admin-select" id="adminOrderCustomerSelect">
                <option value="">-- Choose existing customer or enter details below --</option>
                ${customerOptions}
              </select>
            </div>
          ` : ''}
          <div class="admin-form__grid">
            <div class="admin-field">
              <label class="admin-field__label">Customer Name *</label>
              <input class="admin-input" type="text" id="adminOrderCustomerName" placeholder="e.g. Ramesh Kumar" required />
            </div>
            <div class="admin-field">
              <label class="admin-field__label">Phone Number *</label>
              <input class="admin-input" type="tel" id="adminOrderCustomerPhone" placeholder="e.g. 9876543210" required />
            </div>
          </div>
          <div class="admin-field" style="margin-top:10px;">
            <label class="admin-field__label">Email (Optional, for invoice & receipt)</label>
            <input class="admin-input" type="email" id="adminOrderCustomerEmail" placeholder="e.g. ramesh@example.com" />
          </div>
        </div>

        <div style="background:#fcf9f6;border:1px solid #ebd9cc;border-radius:10px;padding:14px;margin-bottom:12px;">
          <h4 style="margin:0 0 10px;font-size:14px;color:#b85d3b;font-weight:700;">2. Select Products</h4>
          <div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;">
            <div class="admin-field" style="flex:1 1 320px;">
              <label class="admin-field__label">Product / Variant *</label>
              <select class="admin-select" id="adminOrderVariantSelect">
                <option value="">-- Choose product to add to order --</option>
                ${variantOptions}
              </select>
            </div>
            <div class="admin-field" style="width:90px;">
              <label class="admin-field__label">Quantity</label>
              <input class="admin-input" type="number" id="adminOrderItemQty" min="1" value="1" />
            </div>
            <div class="admin-field" style="width:110px;">
              <label class="admin-field__label">Price (₹)</label>
              <input class="admin-input" type="number" id="adminOrderItemPrice" min="0" placeholder="₹" />
            </div>
            <button class="admin-btn admin-btn--primary" type="button" id="adminOrderAddItemBtn" style="height:42px;margin-bottom:1px;font-weight:700;">+ Add to Order</button>
          </div>

          <div id="adminOrderItemsTableWrapper" style="margin-top:14px;">
            <div style="text-align:center;padding:16px 12px;background:#fff;border:1px dashed #d9c4b5;border-radius:6px;color:#8c6d58;font-size:12.5px;">👇 Select a product above to add it to this order.</div>
          </div>
        </div>

        <div style="background:#fcf9f6;border:1px solid #ebd9cc;border-radius:10px;padding:14px;margin-bottom:12px;">
          <h4 style="margin:0 0 10px;font-size:14px;color:#b85d3b;font-weight:700;">3. Fulfillment & Delivery</h4>
          <div style="display:flex;gap:20px;margin-bottom:12px;flex-wrap:wrap;">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:600;">
              <input type="radio" name="adminOrderDeliveryType" value="pickup" checked />
              <span>In-Store Walk-in / Pickup (Clinic Handover)</span>
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:600;">
              <input type="radio" name="adminOrderDeliveryType" value="delivery" />
              <span>Courier Delivery</span>
            </label>
          </div>

          <div id="adminOrderShippingAddressFields" style="display:none;padding-top:10px;border-top:1px dashed #e2cfc2;">
            <div class="admin-field" style="margin-bottom:10px;">
              <label class="admin-field__label">Street Address / Door No.</label>
              <input class="admin-input" type="text" id="adminOrderAddressLine1" placeholder="Flat / House / Street" />
            </div>
            <div class="admin-form__grid">
              <div class="admin-field">
                <label class="admin-field__label">City</label>
                <input class="admin-input" type="text" id="adminOrderCity" placeholder="City" value="Hyderabad" />
              </div>
              <div class="admin-field">
                <label class="admin-field__label">State</label>
                <input class="admin-input" type="text" id="adminOrderState" placeholder="State" value="Telangana" />
              </div>
            </div>
            <div class="admin-field" style="margin-top:10px;">
              <label class="admin-field__label">Pincode</label>
              <input class="admin-input" type="text" id="adminOrderPincode" placeholder="e.g. 500033" />
            </div>
          </div>
        </div>

        <div style="background:#fcf9f6;border:1px solid #ebd9cc;border-radius:10px;padding:14px;margin-bottom:12px;">
          <h4 style="margin:0 0 10px;font-size:14px;color:#b85d3b;font-weight:700;">4. Payment & Order Status</h4>
          <div class="admin-form__grid">
            <div class="admin-field">
              <label class="admin-field__label">Payment Method *</label>
              <select class="admin-select" id="adminOrderPaymentMethod">
                <option value="cash" selected>💵 Cash (Paid in Cash)</option>
                <option value="upi">📱 UPI / QR Code (GPay/PhonePe)</option>
                <option value="card">💳 Card (POS Swipe)</option>
                <option value="bank_transfer">🏦 Bank Transfer / NEFT</option>
                <option value="cod">📦 Cash on Delivery (COD)</option>
              </select>
            </div>
            <div class="admin-field">
              <label class="admin-field__label">Payment Status</label>
              <select class="admin-select" id="adminOrderPaymentStatus">
                <option value="paid" selected>Paid</option>
                <option value="pending">Pending</option>
                <option value="cod_pending">COD Pending</option>
              </select>
            </div>
          </div>
          <div class="admin-form__grid" style="margin-top:10px;">
            <div class="admin-field">
              <label class="admin-field__label">Fulfillment Status</label>
              <select class="admin-select" id="adminOrderFulfillmentStatus">
                <option value="delivered" selected>Delivered (Handed Over)</option>
                <option value="processing">Processing (Preparing)</option>
                <option value="shipped">Shipped (With Courier)</option>
              </select>
            </div>
            <div class="admin-field">
              <label class="admin-field__label">Discount Amount (₹)</label>
              <input class="admin-input" type="number" id="adminOrderDiscount" min="0" value="0" />
            </div>
          </div>
          <div class="admin-form__grid" style="margin-top:10px;">
            <div class="admin-field">
              <label class="admin-field__label">Shipping Fee (₹)</label>
              <input class="admin-input" type="number" id="adminOrderShippingFee" min="0" value="0" />
            </div>
            <div class="admin-field">
              <label class="admin-field__label">Admin Notes</label>
              <input class="admin-input" type="text" id="adminOrderNotes" placeholder="Optional notes for clinic records" />
            </div>
          </div>
        </div>

        <div style="background:#f5eee6;border:1px solid #dfc9ba;border-radius:10px;padding:16px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="color:#63524b;">Subtotal:</span>
            <strong id="adminOrderSummarySubtotal">₹0</strong>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="color:#63524b;">Discount:</span>
            <strong id="adminOrderSummaryDiscount" style="color:#b85d3b;">- ₹0</strong>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="color:#63524b;">Shipping:</span>
            <strong id="adminOrderSummaryShipping">₹0</strong>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="color:#63524b;font-size:12px;">GST (18% included):</span>
            <span id="adminOrderSummaryGst" style="font-size:12px;color:#8a7469;">₹0</span>
          </div>
          <div style="border-top:1px solid #d4bcb0;padding-top:10px;margin-top:8px;display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:16px;font-weight:700;color:#2b201a;">Grand Total:</span>
            <span id="adminOrderSummaryGrandTotal" style="font-size:22px;font-weight:800;color:#b85d3b;">₹0</span>
          </div>
        </div>

        <div style="display:flex;gap:20px;margin-top:14px;flex-wrap:wrap;">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px;">
            <input type="checkbox" id="adminOrderSendEmail" checked />
            <span>Send confirmation email (if email entered)</span>
          </label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px;">
            <input type="checkbox" id="adminOrderSendWhatsApp" checked />
            <span>Send WhatsApp confirmation (if phone entered)</span>
          </label>
        </div>
      </form>
    `;

    openModal({
      title: 'Create Merch Order',
      subtitle: 'Admin Walk-in & Phone Order Creator',
      body: modalBodyHtml,
      footer: `
        <button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button>
        <button class="admin-btn admin-btn--primary" type="button" id="adminOrderSubmitBtn">✓ Create Order & Confirm Payment</button>
      `,
      size: 'lg',
    });

    const form = document.getElementById('adminCreateOrderForm');
    if (!form) return;

    const customerSelect = document.getElementById('adminOrderCustomerSelect');
    const nameInput = document.getElementById('adminOrderCustomerName');
    const phoneInput = document.getElementById('adminOrderCustomerPhone');
    const emailInput = document.getElementById('adminOrderCustomerEmail');
    const variantSelect = document.getElementById('adminOrderVariantSelect');
    const itemQtyInput = document.getElementById('adminOrderItemQty');
    const itemPriceInput = document.getElementById('adminOrderItemPrice');
    const addItemBtn = document.getElementById('adminOrderAddItemBtn');
    const itemsTableWrapper = document.getElementById('adminOrderItemsTableWrapper');
    const shippingAddressFields = document.getElementById('adminOrderShippingAddressFields');
    const paymentMethodSelect = document.getElementById('adminOrderPaymentMethod');
    const paymentStatusSelect = document.getElementById('adminOrderPaymentStatus');
    const fulfillmentStatusSelect = document.getElementById('adminOrderFulfillmentStatus');
    const discountInput = document.getElementById('adminOrderDiscount');
    const shippingFeeInput = document.getElementById('adminOrderShippingFee');
    const submitBtn = document.getElementById('adminOrderSubmitBtn');

    function updateCalculations() {
      const subtotal = orderItems.reduce((acc, item) => acc + (item.unitPriceInr * item.quantity), 0);
      const discount = Math.max(0, Number(discountInput?.value || 0));
      const shipping = Math.max(0, Number(shippingFeeInput?.value || 0));
      const discountedSubtotal = Math.max(0, subtotal - discount);
      const gstAmount = Math.max(0, discountedSubtotal - Math.round(discountedSubtotal / 1.18));
      const grandTotal = discountedSubtotal + shipping;

      const subtotalEl = document.getElementById('adminOrderSummarySubtotal');
      const discountEl = document.getElementById('adminOrderSummaryDiscount');
      const shippingEl = document.getElementById('adminOrderSummaryShipping');
      const gstEl = document.getElementById('adminOrderSummaryGst');
      const grandTotalEl = document.getElementById('adminOrderSummaryGrandTotal');

      if (subtotalEl) subtotalEl.textContent = `₹${subtotal.toLocaleString('en-IN')}`;
      if (discountEl) discountEl.textContent = `- ₹${discount.toLocaleString('en-IN')}`;
      if (shippingEl) shippingEl.textContent = `₹${shipping.toLocaleString('en-IN')}`;
      if (gstEl) gstEl.textContent = `₹${gstAmount.toLocaleString('en-IN')}`;
      if (grandTotalEl) grandTotalEl.textContent = `₹${grandTotal.toLocaleString('en-IN')}`;
    }

    function renderItemsTable() {
      if (!itemsTableWrapper) return;
      if (!orderItems.length) {
        itemsTableWrapper.innerHTML = '<p class="admin-table__muted" style="text-align:center;padding:12px 0;margin:0;">No items added yet. Select a product above.</p>';
        updateCalculations();
        return;
      }

      itemsTableWrapper.innerHTML = `
        <table class="admin-table" style="width:100%;font-size:13px;border-collapse:collapse;margin:0;">
          <thead>
            <tr style="border-bottom:1px solid #ebd9cc;">
              <th style="text-align:left;padding:8px 6px;">Product / Variant</th>
              <th style="text-align:left;padding:8px 6px;">SKU</th>
              <th style="text-align:center;width:120px;padding:8px 6px;">Qty</th>
              <th style="text-align:right;padding:8px 6px;">Price</th>
              <th style="text-align:right;padding:8px 6px;">Total</th>
              <th style="text-align:center;width:40px;padding:8px 6px;"></th>
            </tr>
          </thead>
          <tbody>
            ${orderItems.map((item, idx) => `
              <tr style="border-bottom:1px solid #f3ece6;">
                <td style="padding:8px 6px;">
                  <strong>${escapeHtml(item.productName)}</strong>
                  ${item.variantLabel ? `<br><small class="admin-table__muted">${escapeHtml(item.variantLabel)}</small>` : ''}
                </td>
                <td style="padding:8px 6px;font-family:monospace;font-size:12px;">${escapeHtml(item.sku)}</td>
                <td style="padding:8px 6px;text-align:center;">
                  <div style="display:inline-flex;align-items:center;gap:4px;">
                    <button type="button" class="admin-btn admin-btn--ghost admin-order-qty-dec" data-idx="${idx}" style="padding:2px 8px;font-size:14px;line-height:1;min-height:auto;">-</button>
                    <span style="min-width:24px;text-align:center;font-weight:700;">${item.quantity}</span>
                    <button type="button" class="admin-btn admin-btn--ghost admin-order-qty-inc" data-idx="${idx}" style="padding:2px 8px;font-size:14px;line-height:1;min-height:auto;">+</button>
                  </div>
                </td>
                <td style="padding:8px 6px;text-align:right;">₹${item.unitPriceInr.toLocaleString('en-IN')}</td>
                <td style="padding:8px 6px;text-align:right;font-weight:700;">₹${(item.unitPriceInr * item.quantity).toLocaleString('en-IN')}</td>
                <td style="padding:8px 6px;text-align:center;">
                  <button type="button" class="admin-action-link admin-order-item-remove" data-idx="${idx}" style="color:#d9534f;font-weight:700;font-size:16px;cursor:pointer;" title="Remove item">&times;</button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;

      itemsTableWrapper.querySelectorAll('.admin-order-qty-dec').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.idx);
          if (orderItems[idx]) {
            if (orderItems[idx].quantity > 1) {
              orderItems[idx].quantity--;
            } else {
              orderItems.splice(idx, 1);
            }
            renderItemsTable();
          }
        });
      });

      itemsTableWrapper.querySelectorAll('.admin-order-qty-inc').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.idx);
          if (orderItems[idx]) {
            if (orderItems[idx].quantity >= orderItems[idx].stock) {
              toast('Stock Limit', `Only ${orderItems[idx].stock} available in stock.`, 'warning');
              return;
            }
            orderItems[idx].quantity++;
            renderItemsTable();
          }
        });
      });

      itemsTableWrapper.querySelectorAll('.admin-order-item-remove').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.idx);
          if (orderItems[idx]) {
            orderItems.splice(idx, 1);
            renderItemsTable();
          }
        });
      });

      updateCalculations();
    }

    if (customerSelect) {
      customerSelect.addEventListener('change', () => {
        const selected = customerSelect.selectedOptions[0];
        if (selected && selected.value) {
          if (nameInput) nameInput.value = selected.dataset.name || '';
          if (phoneInput) phoneInput.value = selected.dataset.phone || '';
          if (emailInput) emailInput.value = selected.dataset.email || '';
        }
      });
    }

    function addCurrentItem(silent = false) {
      const vId = Number(variantSelect?.value);
      if (!vId) {
        if (!silent) toast('Select Product', 'Please choose a product and variant to add.', 'warning');
        return false;
      }
      const matched = availableVariants.find((v) => v.id === vId);
      if (!matched) {
        if (!silent) toast('Variant Not Found', 'Selected product variant was not found.', 'warning');
        return false;
      }

      const qty = Math.max(1, Math.floor(Number(itemQtyInput?.value || 1)));
      const price = (itemPriceInput && itemPriceInput.value !== '')
        ? Math.max(0, Math.round(Number(itemPriceInput.value)))
        : matched.priceInr;

      if (matched.stock < qty) {
        toast('Insufficient Stock', `Only ${matched.stock} units available in stock for ${matched.name}.`, 'warning');
        return false;
      }

      const existingIdx = orderItems.findIndex((i) => i.variantId === vId);
      if (existingIdx >= 0) {
        const newQty = orderItems[existingIdx].quantity + qty;
        if (newQty > matched.stock) {
          toast('Stock Limit Exceeded', `Cannot add ${qty} more. Total requested (${newQty}) exceeds stock (${matched.stock}).`, 'warning');
          return false;
        }
        orderItems[existingIdx].quantity = newQty;
        orderItems[existingIdx].unitPriceInr = price;
      } else {
        orderItems.push({
          variantId: matched.id,
          productName: matched.name,
          variantLabel: matched.label,
          sku: matched.sku,
          unitPriceInr: price,
          quantity: qty,
          stock: matched.stock,
        });
      }

      if (itemQtyInput) itemQtyInput.value = '1';
      renderItemsTable();
      if (!silent) toast('Item Added', `${matched.name} added to order table.`, 'success');
      return true;
    }

    if (variantSelect) {
      variantSelect.addEventListener('change', () => {
        const opt = variantSelect.selectedOptions[0];
        if (opt && opt.value) {
          const price = Number(opt.dataset.price || 0);
          if (itemPriceInput) itemPriceInput.value = price;
          // Automatically add to order items table so the user does not get blocked
          addCurrentItem(false);
          // Reset dropdown to allow choosing another product if desired
          variantSelect.value = '';
        }
      });
    }

    if (addItemBtn) {
      addItemBtn.addEventListener('click', () => {
        addCurrentItem(false);
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const cName = String(nameInput?.value || '').trim();
        const cPhone = String(phoneInput?.value || '').trim();
        const cEmail = String(emailInput?.value || '').trim();
        const deliveryType = document.querySelector('input[name="adminOrderDeliveryType"]:checked')?.value || 'pickup';
        const paymentMethod = paymentMethodSelect ? paymentMethodSelect.value : 'cash';

        if (!cName) {
          toast('Missing Name', 'Please enter customer name.', 'warning');
          nameInput?.focus();
          return;
        }
        if (!cPhone) {
          toast('Missing Phone', 'Please enter a valid customer phone number.', 'warning');
          phoneInput?.focus();
          return;
        }

        if (!orderItems.length) {
          if (variantSelect && variantSelect.value) {
            addCurrentItem(true);
          }
        }

        if (!orderItems.length) {
          toast('No Items Added', 'Please select a product from the dropdown above to add it to the order.', 'warning');
          variantSelect?.focus();
          return;
        }

        let shippingPayload = null;
        if (deliveryType === 'delivery') {
          const line1 = String(document.getElementById('adminOrderAddressLine1')?.value || '').trim();
          const city = String(document.getElementById('adminOrderCity')?.value || '').trim();
          const stateVal = String(document.getElementById('adminOrderState')?.value || '').trim();
          const pincode = String(document.getElementById('adminOrderPincode')?.value || '').trim();
          if (!line1) {
            toast('Missing Address', 'Please enter delivery street address.', 'warning');
            document.getElementById('adminOrderAddressLine1')?.focus();
            return;
          }
          shippingPayload = { line1, city, state: stateVal, pincode };
        }

        const pStatus = paymentStatusSelect ? paymentStatusSelect.value : (paymentMethod === 'cod' ? 'cod_pending' : 'paid');
        const oStatus = fulfillmentStatusSelect ? fulfillmentStatusSelect.value : (deliveryType === 'pickup' ? 'delivered' : 'processing');
        const discountVal = Math.max(0, Number(discountInput?.value || 0));
        const shippingVal = Math.max(0, Number(shippingFeeInput?.value || 0));
        const sendEmail = Boolean(document.getElementById('adminOrderSendEmail')?.checked);
        const sendWhatsApp = Boolean(document.getElementById('adminOrderSendWhatsApp')?.checked);

        submitBtn.disabled = true;
        const originalText = submitBtn.textContent;
        submitBtn.textContent = 'Creating Order...';

        try {
          const result = await apiRequest('/api/merch/admin/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              customerName: cName,
              customerPhone: cPhone,
              customerEmail: cEmail,
              deliveryType,
              shippingAddress: shippingPayload,
              paymentMethod,
              paymentStatus: pStatus,
              orderStatus: oStatus,
              discountAmountInr: discountVal,
              shippingChargeInr: shippingVal,
              sendConfirmationEmail: sendEmail,
              sendWhatsApp: sendWhatsApp,
              items: orderItems.map((item) => ({
                variantId: item.variantId,
                quantity: item.quantity,
                unitPriceInr: item.unitPriceInr,
              })),
            }),
          });

          toast('Order Created Successfully', result.message || `Order #${result.orderNumber} placed.`, 'success');
          closeModal();
          await loadOrderData();
          await loadProductData();
          await loadDashboardStats({ silent: true });
        } catch (err) {
          toast('Failed to Create Order', err.message || 'Server error creating order.', 'danger');
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
        }
      });
    }
  }

  async function openStockShortageEmailModal(order) {
    if (!order) return;
    openModal({
      title: `Customer Delay Notification — ${order.orderNumber || `Order #${order.id}`}`,
      subtitle: 'Fulfilment Delay Management',
      body: `
        <div style="text-align:center;padding:32px 16px;">
          <div class="admin-spinner" style="margin:0 auto 14px;width:32px;height:32px;border:3px solid rgba(184,93,59,0.2);border-top-color:#b85d3b;border-radius:50%;animation:spin 0.8s linear infinite;"></div>
          <p style="font-weight:600;margin:0 0 4px;">Loading email preview...</p>
          <p class="admin-table__muted" style="font-size:12px;margin:0;">Generating verified customer communication</p>
        </div>
      `,
      footer: '<button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button>',
      size: 'lg',
    });

    try {
      if (!state.productsLoaded || !state.products?.length) {
        await loadProductData().catch(() => {});
      }
      const availableProducts = getAvailableMerchProducts();

      const [preview, couponsData] = await Promise.all([
        apiRequest(`/api/merch/admin/orders/${encodeURIComponent(order.id)}/stock-shortage/email-preview`),
        apiRequest(`/api/merch/admin/orders/${encodeURIComponent(order.id)}/compensation-coupons`).catch(() => ({ eligibleCoupons: [], ineligibleCoupons: [] })),
      ]);
      const bodyEl = els.adminModalDialog.querySelector('.admin-modal__body');
      const footEl = els.adminModalDialog.querySelector('.admin-modal__foot');
      if (!bodyEl || !footEl) return;

      const subEl = els.adminModalDialog.querySelector('.admin-modal__sub');
      if (subEl) {
        subEl.textContent = 'Preview apology email, attach courtesy compensation, and confirm customer notification';
      }

      const requiresResendReason = Boolean(preview.requiresResendReason);
      const isAlreadySent = Boolean(preview.isAlreadySent);
      const isFailed = Boolean(preview.isFailed);
      const isActiveSending = Boolean(preview.isActiveSending);
      const isStaleSending = Boolean(preview.isStaleSending);
      const dispatchMode = preview.dispatchMode || (isAlreadySent ? 'resend_authorized' : 'first_time');
      const buttonLabel = preview.buttonLabel || (isAlreadySent ? 'Resend Delay Email' : (isFailed ? 'Retry Sending Email' : 'Send Customer Delay Email'));

      let eligibleCoupons = Array.isArray(couponsData?.eligibleCoupons) ? [...couponsData.eligibleCoupons] : [];
      const ineligibleCoupons = Array.isArray(couponsData?.ineligibleCoupons) ? couponsData.ineligibleCoupons : [];
      const customerEmail = String(preview.recipientEmail || order.customerEmail || order.email || '').trim().toLowerCase();

      const shortageItems = Array.isArray(preview.shortageItems) && preview.shortageItems.length
        ? preview.shortageItems
        : (Array.isArray(order.stockShortages) ? order.stockShortages.map((s) => ({
            id: s.id,
            productName: s.productName || s.product_name || 'Product',
            variantLabel: s.variantLabel || s.variant_label || 'Default',
            sku: s.sku || 'N/A',
            orderedQuantity: Number(s.orderedQuantity || s.ordered_quantity || 1),
            availableStock: Number(s.currentStock != null ? s.currentStock : (s.availableStock || 0)),
            missingQuantity: Math.max(0, Number(s.orderedQuantity || s.ordered_quantity || 1) - Number(s.currentStock != null ? s.currentStock : (s.availableStock || 0))),
            reason: s.reason || 'Required stock is unavailable',
            revisedDeliveryEstimate: s.revisedDeliveryEstimate || '',
            internalDelayNote: s.internalDelayNote || '',
          })) : []);

      bodyEl.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:14px;">
          <div style="background:#fff8f0;border:1px solid #f0d5c3;border-radius:8px;padding:12px 16px;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
              <span style="font-size:12px;font-weight:700;color:#5a2c1d;">
                ✉️ Customer Communication & Order Details
              </span>
              <span class="admin-badge ${isAlreadySent ? 'admin-badge--success' : (isFailed ? 'admin-badge--danger' : (isActiveSending ? 'admin-badge--warning' : 'admin-badge--ready-comm'))}">
                ${isAlreadySent ? 'Delivered' : (isFailed ? 'Delivery Failed' : (isActiveSending ? 'Send In Flight' : 'Ready to Send'))}
              </span>
            </div>
            <div style="font-size:12px;color:#595959;line-height:1.6;">
              <strong>Recipient:</strong> ${escapeHtml(preview.customerName)} &lt;<code>${escapeHtml(preview.recipientEmail)}</code>&gt;<br>
              <strong>Order:</strong> ${escapeHtml(preview.orderNumber)} &middot; <strong>Payment:</strong> ${escapeHtml(order.paymentStatus || 'paid').toUpperCase()}<br>
              ${isAlreadySent ? `<span style="color:#237804;"><strong>Sent At:</strong> ${escapeHtml(dateLabel(preview.communicatedAt) || 'Previously sent')} to ${escapeHtml(preview.communicationSentTo || preview.recipientEmail)}</span><br>` : ''}
              ${isFailed && preview.communicationError ? `<span style="color:#cf1322;"><strong>Last Error:</strong> ${escapeHtml(preview.communicationError)}</span><br>` : ''}
            </div>
          </div>

          <!-- Consolidated Stock Shortage Summary -->
          <div style="background:#fafafa;border:1px solid #e8e8e8;border-radius:8px;padding:12px 16px;">
            <div style="font-size:12px;font-weight:700;color:#262626;margin-bottom:8px;">
              📦 Affected Item(s) & Shortage Summary
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${shortageItems.length ? shortageItems.map((item) => `
                <div style="display:flex;justify-content:space-between;align-items:center;background:#fff;border:1px solid #eee;border-radius:6px;padding:8px 12px;font-size:11.5px;flex-wrap:wrap;gap:8px;">
                  <div>
                    <strong>${escapeHtml(item.productName)}</strong> (${escapeHtml(item.variantLabel || 'Default')})<br>
                    <span class="admin-table__muted">SKU:</span> <code>${escapeHtml(item.sku || 'N/A')}</code>
                    ${item.reason ? `<span style="margin-left:8px;color:#cf1322;"><strong>Reason:</strong> ${escapeHtml(item.reason)}</span>` : ''}
                  </div>
                  <div style="display:flex;gap:14px;align-items:center;font-size:11.5px;">
                    <span>Ordered: <strong>${item.orderedQuantity}</strong></span>
                    <span>Available Stock: <strong style="color:${item.availableStock > 0 ? '#237804' : '#8c8c8c'};">${item.availableStock}</strong></span>
                    <span style="color:#cf1322;font-weight:700;">Missing: ${item.missingQuantity}</span>
                  </div>
                </div>
              `).join('') : `
                <div style="font-size:11.5px;color:#8c8c8c;font-style:italic;">No specific shortage items listed.</div>
              `}
            </div>
          </div>

          <!-- Consolidated Delivery Management (Estimate & Internal Note) -->
          <div style="background:#fff8f0;border:1px solid #f0d5c3;border-radius:8px;padding:12px 16px;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
              <span style="font-size:12px;font-weight:700;color:#5a2c1d;">
                🗓️ Fulfillment Delay Management
              </span>
              <span class="admin-table__muted" style="font-size:10.5px;">Optional</span>
            </div>
            <div style="display:grid;grid-template-columns:1fr;gap:10px;">
              <label class="admin-field" style="margin:0;">
                <span style="font-size:11.5px;font-weight:600;">Revised Delivery Estimate (Optional / When Known)</span>
                <input class="admin-input" id="consolidatedDeliveryEstimateInput" type="text" value="${escapeHtml(preview.revisedDeliveryEstimate || '')}" placeholder="e.g. 2026-10-25 or Late October (leave blank if unknown)" style="margin-top:2px;font-size:12px;" />
                <small class="admin-table__muted" style="font-size:10px;margin-top:2px;">Leave blank if supplier timeline is pending or unknown. When provided, this date is included in the customer email preview and sent notification.</small>
              </label>

              <label class="admin-field" style="margin:0;">
                <span style="font-size:11.5px;font-weight:600;">Internal Delay Note (Warehouse / Supplier Explanation — Staff Only)</span>
                <textarea class="admin-textarea" id="consolidatedInternalDelayNote" rows="2" placeholder="Internal notes on restock progress, supplier updates, or tracking (staff only — never shared with customer)..." style="margin-top:2px;font-size:12px;">${escapeHtml(preview.internalDelayNote || '')}</textarea>
              </label>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;padding-top:8px;border-top:1px dashed #f0d5c3;">
              <span id="delayDetailsSavedIndicator" style="font-size:11px;color:#237804;font-weight:600;display:none;">✓ Delivery estimate and internal note saved</span>
              <button type="button" id="saveConsolidatedDelayDetailsBtn" class="admin-btn admin-btn--soft admin-btn--sm" style="margin-left:auto;font-size:11px;">
                💾 Save Delay Details (No Email Sent)
              </button>
            </div>
          </div>

          <!-- Phase 4: Admin-Controlled Courtesy Compensation -->
          <div style="background:#f6ffed;border:1px solid #b7eb8f;border-radius:8px;padding:12px 16px;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;flex-wrap:wrap;gap:8px;">
              <div style="display:flex;align-items:center;gap:8px;">
                <span style="font-size:12px;font-weight:700;color:#135200;">
                  🎁 Courtesy Compensation (Optional)
                </span>
                <span class="admin-badge admin-badge--success" style="font-size:10px;">Admin Controlled</span>
              </div>
              <button type="button" id="openCreateCompensationCouponBtn" class="admin-btn admin-btn--sm" style="background:#237804;color:#fff;border:none;font-size:11px;padding:3px 10px;border-radius:4px;cursor:pointer;font-weight:600;">
                + Create Compensation Coupon
              </button>
            </div>
            <p style="font-size:11px;color:#389e0d;margin:0 0 10px;line-height:1.4;">
              Select an existing eligible Private Coupon to attach as courtesy compensation, create a new one directly for this customer, or choose to send an apology update only.
            </p>

            <!-- Inline Create Coupon Form (Hidden by default) -->
            <div id="stockDelayCreateCouponForm" style="display:none;background:#ffffff;border:1px solid #b7eb8f;border-radius:6px;padding:14px;margin-bottom:12px;box-shadow:0 1px 4px rgba(0,0,0,0.05);">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;border-bottom:1px solid #f0f0f0;padding-bottom:6px;">
                <strong style="font-size:12px;color:#135200;">➕ Create Private Courtesy Coupon for Customer</strong>
                <span style="font-size:11px;color:#8c8c8c;">Private &middot; Backend Enforced</span>
              </div>

              <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(180px, 1fr));gap:10px;margin-bottom:10px;">
                <label class="admin-field" style="margin:0;">
                  <span style="font-size:11px;font-weight:600;">Coupon Code</span>
                  <div style="display:flex;gap:4px;margin-top:2px;">
                    <input class="admin-input" id="newCompensationCouponCode" type="text" placeholder="e.g. CARE-4BB077-A9F2" style="font-size:12px;text-transform:uppercase;font-weight:600;font-family:monospace;" />
                    <button type="button" id="regenerateCouponCodeBtn" class="admin-btn admin-btn--soft admin-btn--sm" title="Generate New Code" style="padding:2px 8px;font-size:11px;">↻</button>
                  </div>
                </label>

                <label class="admin-field" style="margin:0;">
                  <span style="font-size:11px;font-weight:600;">Discount Type</span>
                  <select class="admin-select" id="newCompensationCouponType" style="margin-top:2px;font-size:12px;">
                    <option value="percentage">Percentage (%) OFF</option>
                    <option value="flat">Fixed Amount (₹) OFF</option>
                  </select>
                </label>

                <label class="admin-field" style="margin:0;">
                  <span style="font-size:11px;font-weight:600;">Discount Value</span>
                  <input class="admin-input" id="newCompensationCouponValue" type="number" min="1" max="100" value="10" placeholder="10" style="margin-top:2px;font-size:12px;" />
                </label>

                <label class="admin-field" style="margin:0;">
                  <span style="font-size:11px;font-weight:600;">Expiration Date</span>
                  <input class="admin-input" id="newCompensationCouponExpiry" type="date" style="margin-top:2px;font-size:12px;" />
                </label>

                <label class="admin-field" style="margin:0;">
                  <span style="font-size:11px;font-weight:600;">Usage Limit</span>
                  <input class="admin-input" id="newCompensationCouponLimit" type="number" min="1" max="10" value="1" placeholder="1" style="margin-top:2px;font-size:12px;" />
                </label>

                <label class="admin-field" style="margin:0;">
                  <span style="font-size:11px;font-weight:600;">Eligibility Scope</span>
                  <select class="admin-select" id="newCompensationCouponScope" style="margin-top:2px;font-size:12px;">
                    <option value="merch">Entire Merch Store</option>
                    <option value="selected_products">Selected Products</option>
                  </select>
                </label>
              </div>

              <!-- Multi-select for Selected Products (hidden by default) -->
              <div id="compensationCouponProductsContainer" style="display:none;background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:10px 12px;margin-bottom:10px;">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                  <span style="font-size:11px;font-weight:700;color:#374151;">Eligible Products (select at least one):</span>
                  <div style="display:flex;gap:6px;">
                    <button type="button" id="selectAllCompensationProductsBtn" class="admin-btn admin-btn--soft admin-btn--sm" style="padding:1px 6px;font-size:10.5px;">Select All</button>
                    <button type="button" id="clearAllCompensationProductsBtn" class="admin-btn admin-btn--ghost admin-btn--sm" style="padding:1px 6px;font-size:10.5px;">Clear</button>
                  </div>
                </div>
                <div id="compensationProductCheckboxesList" style="display:grid;grid-template-columns:repeat(auto-fill, minmax(200px, 1fr));gap:6px;max-height:160px;overflow-y:auto;">
                  ${availableProducts.map((p) => `
                    <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#374151;cursor:pointer;background:#fff;border:1px solid #e5e7eb;border-radius:4px;padding:4px 8px;">
                      <input type="checkbox" class="compensation-product-cb" value="${p.id}" data-name="${escapeHtml(p.name)}" style="accent-color:#237804;" />
                      <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"><strong>${escapeHtml(p.name)}</strong></span>
                    </label>
                  `).join('')}
                </div>
                <div id="compensationCouponProductsError" style="display:none;color:#cf1322;font-size:11px;margin-top:6px;font-weight:600;">
                  ⚠️ Please select at least one product when restricting to Selected Products.
                </div>
              </div>

              <div id="compensationCouponScopeNotice" style="display:none;font-size:11px;color:#237804;background:#f6ffed;border:1px solid #b7eb8f;border-radius:4px;padding:6px 10px;margin-bottom:10px;"></div>

              <div style="background:#f6ffed;border:1px solid #d9f7be;border-radius:4px;padding:8px 10px;font-size:11px;color:#237804;margin-bottom:10px;">
                <strong>🔒 Customer Restriction:</strong> Exclusively assigned to <code>${escapeHtml(customerEmail || 'affected customer')}</code>. The checkout backend will securely reject redemption attempts by any other account.
              </div>

              <div id="newCompensationCouponSummaryBox" style="background:#fafafa;border:1px solid #eee;border-radius:4px;padding:8px 10px;font-size:11px;color:#555;margin-bottom:12px;">
                <!-- Dynamically populated summary -->
              </div>

              <div style="display:flex;gap:8px;justify-content:flex-end;">
                <button type="button" id="cancelCreateCouponBtn" class="admin-btn admin-btn--ghost admin-btn--sm" style="font-size:11px;">Cancel</button>
                <button type="button" id="submitCreateCouponBtn" class="admin-btn admin-btn--primary admin-btn--sm" style="font-size:11px;background:#237804;border-color:#237804;">Create Coupon</button>
              </div>
            </div>

            <label class="admin-field" style="margin-bottom:6px;">
              <span style="font-weight:600;font-size:12px;color:#262626;">Courtesy Coupon Selection</span>
              <select id="stockDelayCompensationCouponSelect" class="admin-select" style="width:100%;font-size:12px;background:#fff;">
                <option value="">No coupon — send email only</option>
                ${eligibleCoupons.map((c) => `
                  <option value="${c.id}">${escapeHtml(c.code)} &middot; ${escapeHtml(c.benefit)} &middot; Exp: ${escapeHtml(c.expiryLabel)} &middot; ${escapeHtml(c.remainingUsagesLabel || 'Available')}</option>
                `).join('')}
              </select>
            </label>

            <div id="stockDelayCouponDetailsCard" style="display:none;background:#fff;border:1px solid #d9f7be;border-radius:6px;padding:10px 12px;margin-top:8px;font-size:11px;color:#333;"></div>

            <div id="noEligibleCouponsNotice" style="${eligibleCoupons.length === 0 ? '' : 'display:none;'}margin-top:6px;font-size:11px;color:#8c8c8c;font-style:italic;">
              ℹ️ No eligible private coupons attached. Click "+ Create Compensation Coupon" above to create one, or send with apology details only.
            </div>

            ${ineligibleCoupons.length > 0 ? `
              <details style="margin-top:8px;font-size:11px;color:#8c8c8c;cursor:pointer;">
                <summary style="font-weight:600;color:#8c8c8c;">${ineligibleCoupons.length} private coupon(s) unavailable for this order (click to expand)</summary>
                <ul style="margin:4px 0 0 16px;padding:0;color:#595959;line-height:1.5;">
                  ${ineligibleCoupons.map((ic) => `<li><code>${escapeHtml(ic.code)}</code>: ${escapeHtml(ic.reason)}</li>`).join('')}
                </ul>
              </details>
            ` : ''}
          </div>

          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
              <label class="admin-field" style="margin:0;">
                <span style="font-weight:600;font-size:12px;">Apology Message (Editable)</span>
              </label>
              <button type="button" class="admin-btn admin-btn--ghost admin-btn--sm" id="resetApologyMessageBtn" style="font-size:11px;padding:1px 6px;">Reset to Default</button>
            </div>
            <textarea id="stockDelayApologyMessage" class="admin-input" rows="4" style="width:100%;font-size:12px;line-height:1.5;font-family:inherit;resize:vertical;" placeholder="Predefined apology message to customer...">${escapeHtml(preview.effectiveApologyMessage || preview.defaultApologyMessage || '')}</textarea>
            <div class="admin-table__muted" style="font-size:10.5px;margin-top:3px;">
              Edits update the live preview below and are included in the customer email.
            </div>
          </div>

          <div>
            <label class="admin-field" style="margin-bottom:6px;">
              <span style="font-weight:600;font-size:12px;">Subject Line</span>
            </label>
            <input class="admin-input" type="text" value="${escapeHtml(preview.subject)}" readonly style="background:#fafafa;font-weight:500;" />
          </div>

          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
              <label class="admin-field" style="margin:0;">
                <span style="font-weight:600;font-size:12px;">Customer Email Preview</span>
              </label>
              <div style="display:flex;gap:6px;align-items:center;">
                <span id="previewUpdatingSpinner" class="admin-table__muted" style="display:none;font-size:11px;">Updating preview…</span>
                <button type="button" class="admin-btn admin-btn--ghost admin-btn--sm" data-action="toggle-email-preview-mode" data-mode="html" style="font-size:11px;padding:2px 8px;">HTML View</button>
                <button type="button" class="admin-btn admin-btn--ghost admin-btn--sm" data-action="toggle-email-preview-mode" data-mode="text" style="font-size:11px;padding:2px 8px;">Plain Text</button>
              </div>
            </div>
            <div id="stockShortageEmailHtmlView" style="border:1px solid #e0e0e0;border-radius:6px;overflow:hidden;background:#fff;max-height:360px;overflow-y:auto;position:relative;">
              <iframe style="width:100%;height:340px;border:none;background:#fff;" title="Email HTML Preview"></iframe>
            </div>
            <div id="stockShortageEmailTextView" hidden style="border:1px solid #e0e0e0;border-radius:6px;padding:12px;background:#f9f9f9;font-family:monospace;font-size:12px;white-space:pre-wrap;max-height:360px;overflow-y:auto;color:#333;">${escapeHtml(preview.text)}</div>
          </div>

          <div style="background:#e6f7ff;border:1px solid #91d5ff;border-radius:6px;padding:10px 14px;font-size:11px;color:#0050b3;line-height:1.5;">
            🔒 <strong>Phase 4 Safety Guardrails:</strong><br>
            &bull; Internal delay notes and warehouse stock counts are strictly excluded from customer communication.<br>
            &bull; Courtesy compensation coupons are admin-selected and verified before dispatch.<br>
            &bull; Email dispatch does NOT consume coupon usage or modify order financial balances.
          </div>

          ${requiresResendReason ? `
            <div style="background:#fffbe6;border:1px solid #ffe58f;border-radius:6px;padding:10px 14px;">
              <label class="admin-field" style="margin:0;">
                <span style="font-weight:600;font-size:12px;color:#d46b08;">
                  ${dispatchMode === 'stale_recovery' ? 'Stale Dispatch Recovery Reason (Required)' : 'Resend Authorization Reason (Required)'}
                </span>
                <input class="admin-input" id="stockDelayResendReasonInput" type="text" placeholder="${dispatchMode === 'stale_recovery' ? 'e.g. Previous attempt timed out after server restart; customer confirmed non-receipt' : 'e.g. Customer requested copy to new email address'}" style="margin-top:4px;" />
                <small class="admin-table__muted" style="font-size:10px;margin-top:2px;">Document an administrative reason (at least 5 characters) for audit trail.</small>
              </label>
            </div>
          ` : ''}

          ${isActiveSending ? `
            <div style="background:#fff7e6;border:1px solid #ffd591;border-radius:6px;padding:10px 14px;color:#d46b08;font-size:12px;">
              ⏳ <strong>Send in Progress:</strong> A delay notification dispatch is currently in flight for this order. Please wait for provider response before initiating a new dispatch.
            </div>
          ` : ''}

          <label style="display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600;cursor:pointer;margin-top:2px;">
            <input type="checkbox" id="confirmSendDelayEmailCheck" style="width:16px;height:16px;accent-color:#b85d3b;" />
            <span>I have verified the recipient email, delivery timeline, and compensation details, and explicitly confirm sending this customer update.</span>
          </label>
        </div>
      `;

      footEl.innerHTML = `
        <button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button>
        <button class="admin-btn admin-btn--primary" type="button" data-action="confirm-send-stock-delay-email" data-order-id="${order.id}" data-requires-reason="${requiresResendReason ? 'true' : 'false'}" ${isActiveSending ? 'disabled title="Send currently in flight"' : 'disabled'}>
          ${escapeHtml(buttonLabel)}
        </button>
      `;

      // Set initial HTML iframe content directly via srcdoc property
      const htmlIframe = bodyEl.querySelector('#stockShortageEmailHtmlView iframe');
      const textEl = bodyEl.querySelector('#stockShortageEmailTextView');
      if (htmlIframe && preview.html) {
        htmlIframe.srcdoc = preview.html;
      }
      if (textEl && preview.text) {
        textEl.textContent = preview.text;
      }

      bodyEl.querySelectorAll('[data-action="toggle-email-preview-mode"]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const mode = btn.dataset.mode;
          const htmlEl = bodyEl.querySelector('#stockShortageEmailHtmlView');
          if (mode === 'html') {
            htmlEl.hidden = false;
            textEl.hidden = true;
          } else {
            htmlEl.hidden = true;
            textEl.hidden = false;
          }
        });
      });

      const couponSelect = bodyEl.querySelector('#stockDelayCompensationCouponSelect');
      const couponCard = bodyEl.querySelector('#stockDelayCouponDetailsCard');
      const apologyTextarea = bodyEl.querySelector('#stockDelayApologyMessage');
      const resetApologyBtn = bodyEl.querySelector('#resetApologyMessageBtn');
      const previewSpinner = bodyEl.querySelector('#previewUpdatingSpinner');
      const noEligibleNotice = bodyEl.querySelector('#noEligibleCouponsNotice');

      function renderCouponCard(coupon) {
        if (!couponCard) return;
        if (coupon) {
          couponCard.style.display = 'block';
          couponCard.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <span><strong>Selected Code:</strong> <code style="font-weight:700;color:#237804;font-size:12px;">${escapeHtml(coupon.code)}</code></span>
              <span class="admin-badge admin-badge--success">${escapeHtml(coupon.benefit)}</span>
            </div>
            <div style="color:#595959;line-height:1.5;">
              <strong>Scope:</strong> ${escapeHtml(coupon.scopeLabel || 'All Merch')} &middot;
              <strong>Valid Until:</strong> ${escapeHtml(coupon.expiryLabel || 'No Expiry')} &middot;
              <strong>Availability:</strong> ${escapeHtml(coupon.remainingUsagesLabel || '1 remaining')}
            </div>
          `;
        } else {
          couponCard.style.display = 'none';
          couponCard.innerHTML = '';
        }
      }

      async function refreshEmailPreview() {
        const selectedId = couponSelect?.value ? Number(couponSelect.value) : null;
        const chosen = eligibleCoupons.find((c) => c.id === selectedId);
        renderCouponCard(chosen);

        if (previewSpinner) previewSpinner.style.display = 'inline';
        try {
          const params = new URLSearchParams();
          if (selectedId) params.set('couponId', selectedId);
          const customMsg = apologyTextarea?.value?.trim();
          if (customMsg) params.set('customMessage', customMsg);

          const previewUrl = `/api/merch/admin/orders/${encodeURIComponent(order.id)}/stock-shortage/email-preview?${params.toString()}`;
          const updated = await apiRequest(previewUrl);
          if (htmlIframe && updated.html) htmlIframe.srcdoc = updated.html;
          if (textEl && updated.text) textEl.textContent = updated.text;
        } catch (err) {
          toast('Preview Update Error', err.message || 'Unable to update email preview.', 'warning');
        } finally {
          if (previewSpinner) previewSpinner.style.display = 'none';
        }
      }

      couponSelect?.addEventListener('change', refreshEmailPreview);

      let apologyDebounceTimer = null;
      apologyTextarea?.addEventListener('input', () => {
        clearTimeout(apologyDebounceTimer);
        apologyDebounceTimer = setTimeout(refreshEmailPreview, 400);
      });

      resetApologyBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        if (apologyTextarea && preview.defaultApologyMessage) {
          apologyTextarea.value = preview.defaultApologyMessage;
          refreshEmailPreview();
        }
      });

      // ─── Consolidated Delivery Details & Estimate Workflow ───
      const saveDelayBtn = bodyEl.querySelector('#saveConsolidatedDelayDetailsBtn');
      const deliveryEstimateInput = bodyEl.querySelector('#consolidatedDeliveryEstimateInput');
      const internalDelayNoteInput = bodyEl.querySelector('#consolidatedInternalDelayNote');
      const savedIndicator = bodyEl.querySelector('#delayDetailsSavedIndicator');

      async function saveDelayDetails(silent = false) {
        const revisedDeliveryEstimate = String(deliveryEstimateInput?.value || '').trim();
        const internalDelayNote = String(internalDelayNoteInput?.value || '').trim();
        if (saveDelayBtn) saveDelayBtn.disabled = true;
        try {
          await apiRequest(`/api/merch/admin/orders/${order.id}/stock-shortage/review`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ revisedDeliveryEstimate, internalDelayNote }),
          });
          if (!silent) {
            toast('Delay Details Saved', 'Revised delivery estimate and internal note updated.', 'success');
            if (savedIndicator) {
              savedIndicator.style.display = 'inline-block';
              setTimeout(() => { if (savedIndicator) savedIndicator.style.display = 'none'; }, 4000);
            }
          }
          await refreshEmailPreview();
          await loadOrderData();
          return true;
        } catch (err) {
          if (!silent) {
            toast('Failed to save details', err.message || 'Unable to save delivery estimate.', 'danger');
          }
          return false;
        } finally {
          if (saveDelayBtn) saveDelayBtn.disabled = false;
        }
      }

      saveDelayBtn?.addEventListener('click', () => saveDelayDetails(false));

      let estimateInputTimer = null;
      deliveryEstimateInput?.addEventListener('input', () => {
        clearTimeout(estimateInputTimer);
        estimateInputTimer = setTimeout(async () => {
          await saveDelayDetails(true);
        }, 700);
      });

      // ─── Inline Coupon Creation Workflow ───
      const openCreateBtn = bodyEl.querySelector('#openCreateCompensationCouponBtn');
      const createForm = bodyEl.querySelector('#stockDelayCreateCouponForm');
      const cancelCreateBtn = bodyEl.querySelector('#cancelCreateCouponBtn');
      const submitCreateBtn = bodyEl.querySelector('#submitCreateCouponBtn');
      const regenCodeBtn = bodyEl.querySelector('#regenerateCouponCodeBtn');
      const codeInput = bodyEl.querySelector('#newCompensationCouponCode');
      const typeSelect = bodyEl.querySelector('#newCompensationCouponType');
      const valInput = bodyEl.querySelector('#newCompensationCouponValue');
      const expiryInput = bodyEl.querySelector('#newCompensationCouponExpiry');
      const limitInput = bodyEl.querySelector('#newCompensationCouponLimit');
      const scopeSelect = bodyEl.querySelector('#newCompensationCouponScope');
      const summaryBox = bodyEl.querySelector('#newCompensationCouponSummaryBox');
      const productsContainer = bodyEl.querySelector('#compensationCouponProductsContainer');
      const selectAllProdsBtn = bodyEl.querySelector('#selectAllCompensationProductsBtn');
      const clearAllProdsBtn = bodyEl.querySelector('#clearAllCompensationProductsBtn');
      const prodsError = bodyEl.querySelector('#compensationCouponProductsError');
      const scopeNotice = bodyEl.querySelector('#compensationCouponScopeNotice');
      const productCheckboxes = Array.from(bodyEl.querySelectorAll('.compensation-product-cb'));

      function getSelectedProductDetails() {
        const selected = [];
        productCheckboxes.forEach((cb) => {
          if (cb.checked) {
            selected.push({ id: Number(cb.value), name: cb.dataset.name || `Product #${cb.value}` });
          }
        });
        return selected;
      }

      function generateCouponCode() {
        const cleanOrder = String(order.orderNumber || order.id || 'DELAY').replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase();
        const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
        return `CARE-${cleanOrder}-${rand}`;
      }

      function updateCreateCouponSummary() {
        if (!summaryBox) return;
        const cCode = (codeInput?.value || 'CODE').trim().toUpperCase();
        const cType = typeSelect?.value === 'flat' ? '₹' : '%';
        const cVal = Number(valInput?.value || 0);
        const benefitStr = typeSelect?.value === 'flat' ? `₹${cVal} OFF` : `${cVal}% OFF`;
        const cExpiry = expiryInput?.value || 'No date set';
        const cLimit = Number(limitInput?.value || 1);
        const isSelectedProducts = scopeSelect?.value === 'selected_products';
        let scopeSummaryText = 'Entire Merch Store';
        if (isSelectedProducts) {
          const selected = getSelectedProductDetails();
          if (selected.length === 0) {
            scopeSummaryText = '<span style="color:#cf1322;font-weight:600;">Selected Products (⚠️ None selected)</span>';
          } else {
            scopeSummaryText = `<strong>Selected Products:</strong> ${escapeHtml(selected.map((p) => p.name).join(', '))} (${selected.length} product${selected.length === 1 ? '' : 's'})`;
          }
        }
        summaryBox.innerHTML = `
          <strong>Preview:</strong> Private coupon <code>${escapeHtml(cCode)}</code> providing <strong>${escapeHtml(benefitStr)}</strong>, valid until <strong>${escapeHtml(cExpiry)}</strong> (${cLimit} redemption) for <code>${escapeHtml(customerEmail)}</code>.<br>
          <div style="margin-top:4px;font-size:11px;color:#555;"><strong>Eligibility Scope:</strong> ${scopeSummaryText}</div>
        `;
      }

      scopeSelect?.addEventListener('change', () => {
        if (scopeSelect.value === 'selected_products') {
          if (productsContainer) productsContainer.style.display = 'block';
          if (scopeNotice) scopeNotice.style.display = 'none';
        } else {
          if (productsContainer) productsContainer.style.display = 'none';
          if (prodsError) prodsError.style.display = 'none';
          // Discard and clear any existing product selection when switching back to Entire Merch Store
          let hadSelection = false;
          productCheckboxes.forEach((cb) => {
            if (cb.checked) hadSelection = true;
            cb.checked = false;
          });
          if (scopeNotice) {
            if (hadSelection) {
              scopeNotice.textContent = 'ℹ️ Previous product selection discarded. Scope reset to Entire Merch Store.';
              scopeNotice.style.display = 'block';
            } else {
              scopeNotice.style.display = 'none';
            }
          }
        }
        updateCreateCouponSummary();
      });

      selectAllProdsBtn?.addEventListener('click', () => {
        productCheckboxes.forEach((cb) => { cb.checked = true; });
        if (prodsError) prodsError.style.display = 'none';
        updateCreateCouponSummary();
      });

      clearAllProdsBtn?.addEventListener('click', () => {
        productCheckboxes.forEach((cb) => { cb.checked = false; });
        updateCreateCouponSummary();
      });

      productCheckboxes.forEach((cb) => {
        cb.addEventListener('change', () => {
          if (prodsError) prodsError.style.display = 'none';
          updateCreateCouponSummary();
        });
      });

      openCreateBtn?.addEventListener('click', () => {
        if (!createForm) return;
        const isHidden = createForm.style.display === 'none';
        if (isHidden) {
          createForm.style.display = 'block';
          if (codeInput) codeInput.value = generateCouponCode();
          if (typeSelect) typeSelect.value = 'percentage';
          if (valInput) {
            valInput.value = 10;
            valInput.max = 100;
          }
          if (limitInput) limitInput.value = 1;
          if (scopeSelect) scopeSelect.value = 'merch';
          if (productsContainer) productsContainer.style.display = 'none';
          if (prodsError) prodsError.style.display = 'none';
          if (scopeNotice) scopeNotice.style.display = 'none';
          productCheckboxes.forEach((cb) => { cb.checked = false; });
          if (expiryInput) {
            const d = new Date();
            d.setDate(d.getDate() + 30);
            expiryInput.value = d.toISOString().split('T')[0];
            expiryInput.min = new Date().toISOString().split('T')[0];
          }
          updateCreateCouponSummary();
          codeInput?.focus();
        } else {
          createForm.style.display = 'none';
        }
      });

      cancelCreateBtn?.addEventListener('click', () => {
        if (createForm) createForm.style.display = 'none';
      });

      regenCodeBtn?.addEventListener('click', () => {
        if (codeInput) {
          codeInput.value = generateCouponCode();
          updateCreateCouponSummary();
        }
      });

      typeSelect?.addEventListener('change', () => {
        if (valInput) {
          if (typeSelect.value === 'percentage') {
            valInput.max = 100;
            if (Number(valInput.value) > 100) valInput.value = 10;
          } else {
            valInput.removeAttribute('max');
            if (Number(valInput.value) <= 10) valInput.value = 200;
          }
        }
        updateCreateCouponSummary();
      });

      [codeInput, valInput, expiryInput, limitInput].forEach((el) => {
        el?.addEventListener('input', updateCreateCouponSummary);
        el?.addEventListener('change', updateCreateCouponSummary);
      });

      submitCreateBtn?.addEventListener('click', async () => {
        const code = (codeInput?.value || '').trim().toUpperCase();
        const discountType = typeSelect?.value || 'percentage';
        const discountValue = Number(valInput?.value || 0);
        const validTill = expiryInput?.value || '';
        const maxRedemptions = Number(limitInput?.value || 1);
        const appliesTo = scopeSelect?.value || 'merch';

        if (!code || code.length < 3) {
          toast('Invalid Code', 'Coupon code must be at least 3 characters.', 'warning');
          codeInput?.focus();
          return;
        }
        if (!Number.isFinite(discountValue) || discountValue <= 0) {
          toast('Invalid Value', 'Discount value must be greater than 0.', 'warning');
          valInput?.focus();
          return;
        }
        if (discountType === 'percentage' && discountValue > 100) {
          toast('Invalid Value', 'Percentage discount cannot exceed 100%.', 'warning');
          valInput?.focus();
          return;
        }
        if (validTill && validTill < new Date().toISOString().split('T')[0]) {
          toast('Invalid Expiration', 'Expiration date cannot be in the past.', 'warning');
          expiryInput?.focus();
          return;
        }

        let selectedProductIds = [];
        if (appliesTo === 'selected_products') {
          selectedProductIds = getSelectedProductDetails().map((p) => p.id);
          if (selectedProductIds.length === 0) {
            if (prodsError) prodsError.style.display = 'block';
            toast('Product Required', 'Please select at least one product when restricting to Selected Products.', 'warning');
            return;
          }
        }

        submitCreateBtn.disabled = true;
        const originalBtnText = submitCreateBtn.textContent;
        submitCreateBtn.textContent = 'Creating...';

        try {
          const res = await apiRequest(`/api/merch/admin/orders/${order.id}/compensation-coupons`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              code,
              discountType,
              discountValue,
              validTill,
              maxRedemptions,
              appliesTo: appliesTo === 'selected_products' ? 'selected_products' : 'merch',
              productIds: appliesTo === 'selected_products' ? selectedProductIds : undefined,
            }),
          });

          toast('Coupon Created', res.message || `Coupon ${code} created successfully.`, 'success');

          const newCoupon = res.coupon;
          eligibleCoupons.unshift(newCoupon);

          // Rebuild select options
          if (couponSelect) {
            couponSelect.innerHTML = `
              <option value="">No coupon — send email only</option>
              ${eligibleCoupons.map((c) => `
                <option value="${c.id}" ${c.id === newCoupon.id ? 'selected' : ''}>${escapeHtml(c.code)} &middot; ${escapeHtml(c.benefit)} &middot; Exp: ${escapeHtml(c.expiryLabel)} &middot; ${escapeHtml(c.remainingUsagesLabel || 'Available')}</option>
              `).join('')}
            `;
            couponSelect.value = String(newCoupon.id);
          }

          if (noEligibleNotice) noEligibleNotice.style.display = 'none';
          if (createForm) createForm.style.display = 'none';

          // Trigger preview refresh with the newly selected coupon
          await refreshEmailPreview();
        } catch (err) {
          toast('Coupon Creation Failed', err.message || 'Unable to create compensation coupon.', 'danger');
        } finally {
          submitCreateBtn.disabled = false;
          submitCreateBtn.textContent = originalBtnText;
        }
      });

      const confirmCheck = bodyEl.querySelector('#confirmSendDelayEmailCheck');
      const sendBtn = footEl.querySelector('[data-action="confirm-send-stock-delay-email"]');
      confirmCheck?.addEventListener('change', () => {
        if (sendBtn) sendBtn.disabled = !confirmCheck.checked;
      });

    } catch (err) {
      const bodyEl = els.adminModalDialog.querySelector('.admin-modal__body');
      if (bodyEl) {
        bodyEl.innerHTML = `
          <div style="text-align:center;padding:24px 16px;color:#cf1322;">
            <p style="font-weight:600;margin:0 0 6px;font-size:14px;">⚠️ Unable to Load Email Preview</p>
            <p class="admin-table__muted" style="font-size:12px;margin:0 0 16px;">${escapeHtml(err.message || 'Error fetching email preview.')}</p>
            <button type="button" class="admin-btn admin-btn--soft admin-btn--sm" id="retryLoadDelayEmailPreviewBtn">↻ Retry Loading Preview</button>
          </div>
        `;
        bodyEl.querySelector('#retryLoadDelayEmailPreviewBtn')?.addEventListener('click', () => {
          openStockShortageEmailModal(order);
        });
      }
    }
  }

  async function openShiprocketFulfillModal(order) {
    if (!order) return;
    if (['cancelled', 'returned'].includes(normalizeOrderStatus(order.status)) || String(order.shiprocketStatus || '').toUpperCase() === 'CANCELLED') {
      toast('Cannot Ship', `Order ${order.orderNumber || order.id} is cancelled and cannot be fulfilled.`, 'warning');
      return;
    }
    openModal({
      title: `Ship with Shiprocket — ${order.orderNumber || `Order #${order.id}`}`,
      subtitle: `Checking courier rates and serviceability...`,
      body: `
        <div style="text-align:center;padding:32px 16px;">
          <div class="admin-spinner" style="margin:0 auto 14px;width:32px;height:32px;border:3px solid rgba(59,130,246,0.2);border-top-color:#3b82f6;border-radius:50%;animation:spin 0.8s linear infinite;"></div>
          <p style="font-weight:600;margin:0 0 4px;">Connecting to Shiprocket API...</p>
          <p class="admin-table__muted" style="font-size:12px;margin:0;">Finding best courier rates for delivery to destination</p>
        </div>
      `,
      footer: '<button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button>',
      size: 'lg',
    });

    try {
      const res = await apiRequest(`/api/merch/admin/orders/${encodeURIComponent(order.id)}/shiprocket/couriers`);
      const couriers = res?.couriers || [];

      if (!couriers.length) {
        const bodyEl = els.adminModalDialog.querySelector('.admin-modal__body');
        if (bodyEl) {
          bodyEl.innerHTML = `
            <div style="text-align:center;padding:24px 16px;">
              <p style="color:#ef4444;font-weight:600;font-size:15px;margin-bottom:8px;">⚠️ No couriers currently available</p>
              <p class="admin-table__muted" style="margin:0 0 16px;">Destination Pincode: <strong>${escapeHtml(res?.deliveryPostcode || 'Unknown')}</strong></p>
              <p style="font-size:13px;color:#6b7280;line-height:1.5;">Please verify that the delivery pincode is valid and that you have added your Pickup Address in your Shiprocket account.</p>
            </div>
          `;
        }
        return;
      }

      const hasAutoSecured = couriers.some((c) => c.isInsured || (c.coverageCharges > 0));
      const subEl = els.adminModalDialog.querySelector('.admin-modal__sub');
      if (subEl) subEl.textContent = `Select a courier partner for delivery to ${escapeHtml(res.deliveryPostcode)}:`;

      const bodyEl = els.adminModalDialog.querySelector('.admin-modal__body');
      if (bodyEl) {
        bodyEl.innerHTML = `
          <form class="admin-form" data-shiprocket-fulfill-form style="display:block;">
            ${hasAutoSecured ? `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:#f0fdf4;border:1px solid #bbf7d0;padding:10px 14px;border-radius:10px;font-size:12px;color:#166534;margin-bottom:14px;">
                <div style="display:flex;align-items:center;gap:8px;">
                  <span style="font-size:15px;">🛡️</span>
                  <span><strong>Auto Secured Shipment:</strong> Live insurance coverage included in pricing.</span>
                </div>
                <span style="background:#dcfce7;color:#15803d;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;">Verified</span>
              </div>
            ` : ''}
            <div style="display:flex;flex-direction:column;gap:10px;max-height:480px;overflow-y:auto;padding:2px 6px 2px 2px;">
              ${couriers.map((c, idx) => `
                <label class="admin-courier-card" style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border:1.5px solid ${idx === 0 ? '#3b82f6' : 'rgba(0,0,0,0.12)'};border-radius:12px;background:${idx === 0 ? '#f0f7ff' : '#ffffff'};transition:all 0.15s ease;box-shadow:${idx === 0 ? '0 0 0 1px #3b82f6' : '0 1px 3px rgba(0,0,0,0.04)'};flex-shrink:0;box-sizing:border-box;min-height:70px;">
                  <div style="display:flex;align-items:center;gap:14px;min-width:0;">
                    <input type="radio" name="courier_company_id" value="${c.courierCompanyId}" ${idx === 0 ? 'checked' : ''} style="width:20px;height:20px;accent-color:#3b82f6;flex-shrink:0;margin:0;cursor:pointer;" />
                    <div style="min-width:0;">
                      <div style="font-weight:700;font-size:15px;line-height:1.3;color:#111827;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <span>${escapeHtml(c.courierName)}</span>
                        ${c.isRecommended ? '<span style="background:#ede9fe;color:#6d28d9;border:1px solid #ddd6fe;font-size:11px;padding:2px 8px;border-radius:6px;font-weight:700;">★ Recommended</span>' : ''}
                        ${idx === 0 && !c.isRecommended ? '<span style="background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;font-size:11px;padding:2px 8px;border-radius:6px;font-weight:700;">Lowest Price</span>' : ''}
                        ${c.coverageCharges > 0 ? '<span style="background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;font-size:11px;padding:2px 8px;border-radius:6px;font-weight:600;">🛡️ Insured</span>' : ''}
                      </div>
                      <div style="font-size:12px;color:#4b5563;margin-top:4px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                        <span>Est. Delivery: <strong style="color:#111827;">${escapeHtml(c.estimatedDeliveryDays || '2-4')} Days</strong> ${c.etd ? `(${escapeHtml(c.etd)})` : ''}</span>
                        <span style="color:#d1d5db;">•</span>
                        <span>Mode: <strong style="color:#111827;">${c.isSurface ? 'Surface' : 'Air'}</strong></span>
                        ${c.callBeforeDelivery === 'Available' ? '<span style="color:#d1d5db;">•</span><span style="color:#059669;font-weight:600;">📞 Call before delivery</span>' : ''}
                      </div>
                    </div>
                  </div>
                  <div style="text-align:right;min-width:115px;flex-shrink:0;padding-left:14px;">
                    <div style="font-size:18px;font-weight:800;color:#059669;line-height:1.2;">₹${Number(c.rate || 0).toFixed(2)}</div>
                    ${c.rating ? `<div style="font-size:12px;color:#d97706;font-weight:700;margin-top:3px;">★ ${escapeHtml(String(c.rating))}</div>` : ''}
                    ${c.coverageCharges > 0 ? `
                      <div style="font-size:10.5px;color:#6b7280;margin-top:2px;">
                        Freight ₹${Number(c.freightCharge || 0).toFixed(0)} + Ins. ₹${Number(c.coverageCharges).toFixed(0)}
                      </div>
                    ` : ''}
                  </div>
                </label>
              `).join('')}
            </div>
          </form>
        `;

        const formEl = bodyEl.querySelector('[data-shiprocket-fulfill-form]');
        formEl?.addEventListener('change', () => {
          formEl.querySelectorAll('.admin-courier-card').forEach((card) => {
            const radio = card.querySelector('input[type="radio"]');
            if (radio?.checked) {
              card.style.borderColor = '#3b82f6';
              card.style.background = '#f0f7ff';
              card.style.boxShadow = '0 0 0 1px #3b82f6';
            } else {
              card.style.borderColor = 'rgba(0,0,0,0.12)';
              card.style.background = '#ffffff';
              card.style.boxShadow = '0 1px 3px rgba(0,0,0,0.04)';
            }
          });
        });
      }

      const footEl = els.adminModalDialog.querySelector('.admin-modal__foot');
      if (footEl) {
        footEl.innerHTML = `
          <button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button>
          <button class="admin-btn admin-btn--primary" type="button" data-action="confirm-shiprocket-awb" data-id="${order.id}">🚀 Assign Courier &amp; Generate AWB</button>
        `;
      }
    } catch (err) {
      const bodyEl = els.adminModalDialog.querySelector('.admin-modal__body');
      if (bodyEl) {
        bodyEl.innerHTML = `
          <div style="padding:20px;color:#ef4444;background:rgba(239,68,68,0.06);border-radius:8px;">
            <p style="font-weight:700;margin:0 0 6px;">❌ Shiprocket Error:</p>
            <p style="margin:0 0 12px;font-size:13px;">${escapeHtml(err.message || 'Serviceability check failed')}</p>
            <p class="admin-table__muted" style="font-size:12px;margin:0;">Make sure you have added a Pickup Address in your Shiprocket console (Settings → Pickup Address).</p>
          </div>
        `;
      }
    }
  }

  async function confirmShiprocketAwb(orderId) {
    const form = els.adminModalDialog.querySelector('[data-shiprocket-fulfill-form]');
    const courierId = form?.elements?.courier_company_id?.value;

    const confirmBtn = els.adminModalDialog.querySelector('[data-action="confirm-shiprocket-awb"]');
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Generating AWB...';
    }

    try {
      const res = await apiRequest(`/api/merch/admin/orders/${encodeURIComponent(orderId)}/shiprocket/assign-awb`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courierId }),
      });

      closeModal();
      const awbCode = res.awbRes?.awbCode || res.order?.shiprocketAwbCode || 'Assigned';
      const courierName = res.awbRes?.courierName || res.order?.shiprocketCourierName || 'Courier';
      toast('Shipment Created!', `Dispatched via ${courierName} · AWB: ${awbCode}`, 'success');

      // Update local state order
      const targetIndex = state.orders.findIndex((o) => Number(o.id) === Number(orderId));
      if (targetIndex >= 0 && res.order) {
        state.orders[targetIndex] = res.order;
      }
      renderOrders();

      // Open shipping label in new tab if available
      if (res.labelUrl) {
        window.open(res.labelUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      toast('Shiprocket Error', err.message || 'Failed to assign courier and generate AWB', 'warning');
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = '🚀 Assign Courier & Generate AWB';
      }
    }
  }

  async function openShiprocketTrackModal(order) {
    if (!order) return;
    const awb = order.shiprocketAwbCode || order.trackingNumber;
    openModal({
      title: `Live Shipment Tracking — ${order.orderNumber || `Order #${order.id}`}`,
      subtitle: `AWB: ${escapeHtml(awb || 'Pending')} · Carrier: ${escapeHtml(order.shiprocketCourierName || order.carrier || 'Shiprocket')}`,
      body: `
        <div style="text-align:center;padding:32px 16px;">
          <div class="admin-spinner" style="margin:0 auto 14px;width:32px;height:32px;border:3px solid rgba(59,130,246,0.2);border-top-color:#3b82f6;border-radius:50%;animation:spin 0.8s linear infinite;"></div>
          <p style="font-weight:600;margin:0 0 4px;">Fetching live scans...</p>
          <p class="admin-table__muted" style="font-size:12px;margin:0;">Querying Shiprocket tracking network</p>
        </div>
      `,
      footer: '<button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Close</button>',
      size: 'md',
    });

    try {
      const res = await apiRequest(`/api/merch/admin/orders/${encodeURIComponent(order.id)}/shiprocket/track`);
      const track = res?.track || {};
      const activities = track.activities || [];

      const bodyEl = els.adminModalDialog.querySelector('.admin-modal__body');
      if (bodyEl) {
        bodyEl.innerHTML = `
          <div class="admin-list" style="margin-bottom:16px;">
            <div class="admin-list__item" style="display:flex;justify-content:space-between;align-items:center;background:rgba(59,130,246,0.06);padding:12px 14px;border-radius:8px;">
              <div>
                <p class="admin-list__item-title" style="margin:0 0 2px;font-size:11px;text-transform:uppercase;color:#6b7280;">Current Status</p>
                <p style="margin:0;font-size:16px;font-weight:700;color:#3b82f6;">${escapeHtml(track.currentStatus || 'In Transit')}</p>
              </div>
              ${track.edd ? `<div style="text-align:right;"><span class="admin-table__muted" style="font-size:11px;">Est. Delivery:</span><br><strong>${escapeHtml(track.edd)}</strong></div>` : ''}
            </div>
          </div>

          <h4 style="margin:16px 0 10px;font-size:12px;text-transform:uppercase;letter-spacing:0.5px;color:#6b7280;">Checkpoint Timeline</h4>
          ${activities.length ? `
            <div class="admin-status-timeline" style="max-height:280px;overflow-y:auto;padding-right:4px;">
              ${activities.map((act) => `
                <div class="admin-timeline-item">
                  <span class="admin-timeline-item__dot"></span>
                  <div>
                    <p class="admin-timeline-item__title" style="font-weight:600;">${escapeHtml(act.activity || act.srStatusLabel || act.status)}</p>
                    <p class="admin-timeline-item__text" style="font-size:12px;color:#6b7280;">${escapeHtml(act.location || '')} · ${escapeHtml(act.date || '')}</p>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : `
            <p class="admin-table__muted" style="text-align:center;padding:20px 0;margin:0;">No scan activities recorded yet. Parcel is awaiting courier pickup.</p>
          `}
        `;
      }
    } catch (err) {
      const bodyEl = els.adminModalDialog.querySelector('.admin-modal__body');
      if (bodyEl) {
        bodyEl.innerHTML = `
          <div style="padding:16px;color:#ef4444;background:rgba(239,68,68,0.06);border-radius:8px;">
            <strong>Tracking error:</strong>
            <p style="margin:6px 0 0;font-size:13px;">${escapeHtml(err.message || 'Unable to fetch tracking info')}</p>
          </div>
        `;
      }
    }
  }

  async function handleShiprocketSchedulePickup(order) {
    if (!order) return;
    try {
      const res = await apiRequest(`/api/merch/admin/orders/${encodeURIComponent(order.id)}/shiprocket/pickup`, {
        method: 'POST',
      });
      const token = res?.pickupRes?.pickupTokenNumber || 'Confirmed';
      toast('Pickup Requested!', `Courier pickup scheduled. Token: ${token}`, 'success');
      const target = state.orders.find((o) => Number(o.id) === Number(order.id));
      if (target) {
        target.shiprocketPickupToken = token;
        target.shiprocketStatus = 'PICKUP SCHEDULED';
      }
      renderOrders();
    } catch (err) {
      toast('Pickup Scheduling Failed', err.message || 'Unable to schedule pickup', 'warning');
    }
  }

  async function handleShiprocketGetLabel(order) {
    if (!order) return;
    try {
      const res = await apiRequest(`/api/merch/admin/orders/${encodeURIComponent(order.id)}/shiprocket/label`);
      if (res?.labelUrl) {
        window.open(res.labelUrl, '_blank', 'noopener,noreferrer');
      } else {
        toast('Label Not Ready', 'Shipping label is not yet generated by the courier.', 'warning');
      }
    } catch (err) {
      toast('Label Error', err.message || 'Unable to fetch shipping label', 'warning');
    }
  }

  async function handleAction(action, target) {
    const rawId = String(target?.dataset?.id || target?.closest?.('[data-id]')?.dataset?.id || '');
    const id = Number(rawId || 0);
    const product = state.products.find((item) =>
      Number(item.id) === id ||
      Number(item.variantId) === id ||
      Number(item.productId) === id ||
      Number(item.parentProductId) === id
    );
    const category = state.categories.find((item) => Number(item.id) === id);
    const order = state.orders.find((item) => Number(item.id) === id);
    const customer = state.customers.find((item) => String(item.id) === rawId);
    const coupon = state.coupons.find((item) => Number(item.id) === id);
    const influencer = state.influencers.find((item) => Number(item.id) === id);

    switch (action) {
      case 'copy-campaign-link': {
        const url = String(target?.dataset?.url || '');
        if (url) {
          copyTextToClipboard(url);
          toast('Copied', 'Campaign tracking link copied to clipboard.', 'success');
        }
        return;
      }
      case 'copy-generated-campaign-link': {
        const input = document.getElementById('campaignGeneratedUrlDisplay');
        const url = input?.value || state.latestCreatedCampaign?.fullUrl;
        if (url) {
          copyTextToClipboard(url);
          toast('Copied', 'Campaign tracking link copied to clipboard.', 'success');
        }
        return;
      }
      case 'campaign-select-all-variants': {
        const boxes = document.querySelectorAll('#campaignVariantCheckboxes input[name="targetVariantIds"]');
        boxes.forEach((box) => {
          box.checked = true;
          box.closest('.admin-campaign-variant-option')?.classList.add('is-selected');
        });
        updateCampaignVariantsDropdownState();
        return;
      }
      case 'campaign-clear-all-variants': {
        const boxes = document.querySelectorAll('#campaignVariantCheckboxes input[name="targetVariantIds"]');
        boxes.forEach((box) => {
          box.checked = false;
          box.closest('.admin-campaign-variant-option')?.classList.remove('is-selected');
        });
        updateCampaignVariantsDropdownState();
        return;
      }
      case 'dismiss-campaign-success': {
        state.latestCreatedCampaign = null;
        const banner = document.getElementById('campaignGeneratedSuccessBanner');
        if (banner) banner.style.display = 'none';
        return;
      }
      case 'toggle-campaign-active': {
        const campaignId = Number(target?.dataset?.id);
        const currentActive = target?.dataset?.active === 'true';
        if (!campaignId) return;
        try {
          await apiRequest(`/api/merch/admin/campaigns/${campaignId}/active`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ isActive: !currentActive }),
          });
          toast('Campaign Updated', `Campaign has been ${!currentActive ? 'activated' : 'deactivated'}.`, 'success');
          await loadCampaignData();
          renderInfluencers();
        } catch (err) {
          toast('Update Failed', err.message || 'Failed to toggle campaign status', 'danger');
        }
        return;
      }
      case 'edit-campaign': {
        const campaignId = Number(target?.dataset?.id);
        if (!campaignId) return;
        state.editingCampaignId = campaignId;
        renderInfluencers();
        const formEl = document.getElementById('campaignCreateForm');
        if (formEl) formEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      case 'cancel-edit-campaign': {
        state.editingCampaignId = null;
        renderInfluencers();
        return;
      }
      case 'flag-stock-shortage': {
        const orderId = Number(target?.dataset?.orderId || id);
        if (!orderId) return;
        const currentOrder = state.orders.find((o) => Number(o.id) === orderId) || order;
        const reason = window.prompt(`Enter stock shortage reason for order ${currentOrder?.orderNumber || orderId}:`, 'Required stock is unavailable for fulfillment');
        if (reason === null) return;
        try {
          const res = await apiRequest(`/api/merch/admin/orders/${orderId}/stock-shortage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: reason.trim() || 'Required stock is unavailable for fulfillment' }),
          });
          toast('Stock Shortage Flagged', `Order ${res.order?.orderNumber || orderId} is now flagged for stock shortage.`, 'warning');
          await loadOrderData();
          await loadDashboardStats({ silent: true });
          renderOrders();
        } catch (err) {
          toast('Failed to flag shortage', err.message || 'Unable to flag stock shortage.', 'danger');
        }
        return;
      }
      case 'resolve-stock-shortage': {
        const orderId = Number(target?.dataset?.orderId || id);
        if (!orderId) return;
        const currentOrder = state.orders.find((o) => Number(o.id) === orderId) || order;
        if (!window.confirm(`Resolve stock shortage for order ${currentOrder?.orderNumber || orderId}? This will return the order to normal processing.`)) return;
        try {
          const res = await apiRequest(`/api/merch/admin/orders/${orderId}/resolve-stock-shortage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          });
          toast('Stock Shortage Resolved', `Order ${res.order?.orderNumber || orderId} stock shortage has been resolved.`, 'success');
          await loadOrderData();
          await loadDashboardStats({ silent: true });
          renderOrders();
        } catch (err) {
          toast('Failed to resolve shortage', err.message || 'Unable to resolve stock shortage.', 'danger');
        }
        return;
      }
      case 'open-stock-shortage-review':
      case 'open-stock-shortage-email-modal': {
        const orderId = Number(target?.dataset?.orderId || id);
        if (!orderId) return;
        const currentOrder = state.orders.find((o) => Number(o.id) === orderId) || order;
        openStockShortageEmailModal(currentOrder);
        return;
      }
      case 'save-stock-shortage-review': {
        const orderId = Number(target?.dataset?.orderId || id);
        if (!orderId) return;
        const form = els.adminModalDialog.querySelector('[data-form="stock-shortage-review"]');
        const estimateEl = els.adminModalDialog.querySelector('#consolidatedDeliveryEstimateInput');
        const noteEl = els.adminModalDialog.querySelector('#consolidatedInternalDelayNote');
        const fd = form ? new FormData(form) : null;
        const revisedDeliveryEstimate = String(fd?.get('revisedDeliveryEstimate') || estimateEl?.value || '').trim();
        const internalDelayNote = String(fd?.get('internalDelayNote') || noteEl?.value || '').trim();

        target.disabled = true;
        try {
          const res = await apiRequest(`/api/merch/admin/orders/${orderId}/stock-shortage/review`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ revisedDeliveryEstimate, internalDelayNote }),
          });
          toast('Delay Details Saved', `Order ${res.order?.orderNumber || orderId} shortage details updated.`, 'success');
          await loadOrderData();
          await loadDashboardStats({ silent: true });
          renderOrders();
          closeModal();
        } catch (err) {
          toast('Failed to save details', err.message || 'Unable to update shortage details.', 'danger');
          target.disabled = false;
        }
        return;
      }
      case 'open-stock-shortage-email-modal': {
        const orderId = Number(target?.dataset?.orderId || id);
        if (!orderId) return;
        const currentOrder = state.orders.find((o) => Number(o.id) === orderId) || order;
        await openStockShortageEmailModal(currentOrder);
        return;
      }
      case 'confirm-send-stock-delay-email': {
        const orderId = Number(target?.dataset?.orderId || id);
        if (!orderId) return;
        const requiresReason = target?.dataset?.requiresReason === 'true';
        let resendReason = '';
        if (requiresReason) {
          const reasonEl = els.adminModalDialog.querySelector('#stockDelayResendReasonInput');
          resendReason = String(reasonEl?.value || '').trim();
          if (resendReason.length < 5) {
            toast('Resend Reason Required', 'Please enter a valid administrative reason (at least 5 characters) for resending.', 'warning');
            reasonEl?.focus();
            return;
          }
        }

        const couponSelect = els.adminModalDialog.querySelector('#stockDelayCompensationCouponSelect');
        const couponId = couponSelect && couponSelect.value ? Number(couponSelect.value) : null;
        const customMessageEl = els.adminModalDialog.querySelector('#stockDelayApologyMessage');
        const customMessage = customMessageEl ? String(customMessageEl.value || '').trim() : '';
        const estimateEl = els.adminModalDialog.querySelector('#consolidatedDeliveryEstimateInput');
        const noteEl = els.adminModalDialog.querySelector('#consolidatedInternalDelayNote');
        const revisedDeliveryEstimate = estimateEl ? String(estimateEl.value || '').trim() : undefined;
        const internalDelayNote = noteEl ? String(noteEl.value || '').trim() : undefined;

        target.disabled = true;
        const originalText = target.textContent;
        target.textContent = 'Sending...';

        try {
          const res = await apiRequest(`/api/merch/admin/orders/${orderId}/stock-shortage/send-email`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              couponId: couponId || null,
              confirmResend: requiresReason,
              resendReason: requiresReason ? resendReason : undefined,
              customMessage: customMessage || undefined,
              revisedDeliveryEstimate,
              internalDelayNote,
            }),
          });
          toast('Delay Email Sent', res.message || `Customer email delivered to ${res.sentTo}.`, 'success');
          closeModal();
          await loadOrderData();
          await loadDashboardStats({ silent: true });
          renderOrders();
        } catch (err) {
          toast('Email Delivery Failed', err.message || 'Unable to deliver delay notification.', 'danger');
          target.disabled = false;
          target.textContent = originalText;
        }
        return;
      }
      case 'shiprocket-fulfill':
        if (order) await openShiprocketFulfillModal(order);
        return;
      case 'confirm-shiprocket-awb':
        await confirmShiprocketAwb(id || target?.dataset?.id);
        return;
      case 'shiprocket-track-live':
        if (order) await openShiprocketTrackModal(order);
        return;
      case 'shiprocket-schedule-pickup':
        if (order) await handleShiprocketSchedulePickup(order);
        return;
      case 'shiprocket-get-label':
        if (order) await handleShiprocketGetLabel(order);
        return;
      case 'view-live-activity': {
        const scrollToLiveActivity = () => {
          const section = document.getElementById('liveActivitySection');
          if (section) {
            const rect = section.getBoundingClientRect();
            const currentScrollY = window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0;
            const targetY = rect.top + currentScrollY - 96;

            window.scrollTo({
              top: Math.max(0, targetY),
              behavior: 'smooth'
            });

            try {
              section.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } catch (_) {}

            section.classList.remove('admin-section--highlight');
            void section.offsetWidth;
            section.classList.add('admin-section--highlight');
            setTimeout(() => {
              section.classList.remove('admin-section--highlight');
            }, 1800);
          } else {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            if (els.adminMain) els.adminMain.scrollTo({ top: 0, behavior: 'smooth' });
          }
        };

        if (state.view === 'dashboard') {
          scrollToLiveActivity();
        } else {
          handleNav('dashboard', true);
          setTimeout(scrollToLiveActivity, 80);
        }
        return;
      }
      case 'toggle-notifications':
        state.notificationsExpanded = !state.notificationsExpanded;
        renderDashboard();
        return;
      case 'set-activity-filter':
        state.activityFilter = target?.dataset?.filter || 'all';
        renderDashboard();
        return;
      case 'view-order-activity': {
        const orderId = target?.dataset?.orderId || target?.dataset?.id;
        const orderNumber = target?.dataset?.orderNumber;
        const notificationId = target?.dataset?.notificationId;
        if (notificationId) {
          const notification = (state.notifications || []).find((item) => String(item.id) === String(notificationId));
          if (notification && !notification.read) {
            notification.read = true;
            rememberNotificationState(notification);
            updateNotificationBadge();
          }
        }
        let foundOrder = null;
        if (orderId) {
          foundOrder = (state.orders || []).find((o) => String(o.id) === String(orderId));
        }
        if (!foundOrder && orderNumber) {
          foundOrder = (state.orders || []).find((o) => String(o.orderNumber) === String(orderNumber));
        }
        state.ordersStatus = 'all';
        state.ordersTodayOnly = false;
        state.ordersAppliedDateFrom = '';
        state.ordersAppliedDateTo = '';
        state.ordersDateFrom = '';
        state.ordersDateTo = '';
        if (foundOrder) {
          state.selectedOrderId = foundOrder.id;
          state.ordersSearch = foundOrder.orderNumber;
          state.ordersPage = 1;
        } else if (orderNumber) {
          state.ordersSearch = orderNumber;
          state.ordersPage = 1;
        }
        handleNav('orders');
        return;
      }
      case 'view-customer-activity': {
        const customerId = target?.dataset?.customerId || target?.dataset?.id;
        const customerName = target?.dataset?.customerName;
        let foundCustomer = null;
        if (customerId) {
          foundCustomer = (state.customers || []).find((c) => String(c.id) === String(customerId));
        }
        if (!foundCustomer && customerName) {
          foundCustomer = (state.customers || []).find((c) => c.name && c.name.toLowerCase() === customerName.toLowerCase());
        }
        state.customersTodayOnly = false;
        state.customersAppliedDateFrom = '';
        state.customersAppliedDateTo = '';
        state.customersDateFrom = '';
        state.customersDateTo = '';
        if (foundCustomer) {
          state.selectedCustomerId = foundCustomer.id;
          state.customersSearch = foundCustomer.name || '';
        } else if (customerId) {
          state.selectedCustomerId = customerId;
        } else if (customerName) {
          state.customersSearch = customerName;
        }
        handleNav('customers');
        return;
      }
      case 'view-product-activity': {
        const productId = target?.dataset?.productId || target?.dataset?.id;
        const productName = target?.dataset?.productName;
        let foundProduct = null;
        if (productId) {
          foundProduct = (state.products || []).find((p) => String(p.id) === String(productId) || String(p.variantId) === String(productId) || String(p.productId) === String(productId));
        }
        if (!foundProduct && productName) {
          foundProduct = (state.products || []).find((p) => p.name && p.name.toLowerCase().includes(productName.toLowerCase()));
        }
        state.productsCategory = 'all';
        state.productsStatus = 'all';
        state.productsPage = 1;
        if (foundProduct) {
          state.selectedProductIds = [foundProduct.id];
          state.productsSearch = foundProduct.name;
        } else if (productName) {
          state.productsSearch = productName;
        }
        handleNav('products');
        return;
      }
      case 'dismiss-notification': {
        const notificationId = String(target?.dataset?.notificationId || '');
        const notification = state.notifications.find((item) => String(item.id) === notificationId);
        if (!notification) return;
        notification.read = true;
        notification.dismissedAt = new Date().toISOString();
        rememberNotificationState(notification);
        updateNotificationBadge();
        renderDashboard();
        return;
      }
      case 'apply-order-status-range': {
        const from = String(state.orderStatusFrom || '').trim();
        const to = String(state.orderStatusTo || '').trim();
        if (!from || !to || from > to) {
          toast('Invalid date range', 'Choose a valid From and To date before applying the filter.', 'warning');
          return;
        }
        state.orderStatusAppliedFrom = from;
        state.orderStatusAppliedTo = to;
        renderDashboard();
        return;
      }
      case 'clear-order-status-range':
        state.orderStatusPeriod = 'today';
        state.orderStatusFrom = '';
        state.orderStatusTo = '';
        state.orderStatusAppliedFrom = '';
        state.orderStatusAppliedTo = '';
        renderDashboard();
        return;
      case 'apply-revenue-range': {
        const from = String(state.revenueFrom || '').trim();
        const to = String(state.revenueTo || '').trim();
        if (!from || !to || from > to) {
          toast('Invalid date range', 'Choose a valid From and To date before applying the filter.', 'warning');
          return;
        }
        state.revenueAppliedFrom = from;
        state.revenueAppliedTo = to;
        renderDashboard();
        return;
      }
      case 'clear-revenue-range':
        state.revenueFrom = daysAgo(29);
        state.revenueTo = toISODate(today);
        state.revenueAppliedFrom = '';
        state.revenueAppliedTo = '';
        state.revenuePeriod = `month-${pad(today.getMonth() + 1)}`;
        renderDashboard();
        return;
      case 'open-profile':
        toggleProfileDropdown();
        return;
      case 'open-hype-modal':
        renderHypeModal();
        return;
      case 'save-hype-config': {
        const form = document.getElementById('hypeConfigForm');
        if (!form) return;
        const hypes = [...form.querySelectorAll('input[name="hypedProductId"]:checked')].map((checkbox) => {
          const productId = Number(checkbox.value);
          const label = String(form.elements[`hypeLabel-${productId}`]?.value || '').trim();
          return {
            productId,
            label,
            customLabel: String(form.elements[`hypeCustomLabel-${productId}`]?.value || '').trim(),
          };
        });
        const invalidCustom = hypes.some((item) => item.label === 'Custom Label' && !item.customLabel);
        if (invalidCustom) {
          toast('Custom label required', 'Add short text for every product using Custom Label.', 'warning');
          return;
        }
        try {
          const result = await apiRequest('/api/merch/admin/hype', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hypes }),
          });
          state.hypes = Array.isArray(result.hypes) ? result.hypes : [];
          closeModal();
          renderDashboard();
          toast('HYPE saved', `${hypes.length} product${hypes.length === 1 ? '' : 's'} will appear in Top Trending Products.`, 'success');
        } catch (error) {
          toast('HYPE not saved', error.message || 'Unable to save the trending product configuration.', 'danger');
        }
        return;
      }
      case 'close-modal': {
        const returnOrderId = state.returnToEmailModalOrderId;
        state.returnToEmailModalOrderId = null;
        if (returnOrderId) {
          const returnOrder = state.orders.find((o) => Number(o.id) === returnOrderId) || { id: returnOrderId };
          await openStockShortageEmailModal(returnOrder);
          return;
        }
        closeModal();
        return;
      }
      case 'logout':
  closeModal();

  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include'
    });
  } catch (err) {
    console.error(err);
  }

  try {
    localStorage.removeItem('booking_portal_auth_token');
  } catch {}

  toast('Logged out', 'Redirecting to login...', 'success');

  window.setTimeout(() => {
    window.location.replace('/merch/auth.html');
  }, 500);

  return;
      case 'change-password':
        closeProfileDropdown();
        renderChangePasswordModal();
        return;
      case 'open-create-order-modal':
        renderCreateOrderModal();
        return;
      case 'open-product-modal':
        renderEntityFormModal('product');
        return;
      case 'open-combo-modal':
        renderComboFormModal();
        return;
      case 'edit-combo': {
        const comboId = Number(product?.productId || product?.parentProductId || product?.id || target?.dataset?.productId || id);
        try {
          const freshData = await apiRequest(`/api/merch/admin/combos/${encodeURIComponent(comboId)}`);
          const rawCombo = freshData?.combo || freshData || null;
          const comboRecord = rawCombo
            ? {
                ...rawCombo,
                price: Number(rawCombo.variants?.[0]?.price ?? rawCombo.price ?? rawCombo.basePrice ?? 0) / 100,
                basePrice: Number(rawCombo.basePrice ?? rawCombo.price ?? 0) / 100,
                variants: Array.isArray(rawCombo.variants)
                  ? rawCombo.variants.map((variant) => ({
                      ...variant,
                      price: Number(variant.price || 0) / 100,
                    }))
                  : rawCombo.variants,
              }
            : product;
          renderComboFormModal([], comboRecord);
        } catch (err) {
          console.warn('Falling back to local combo record:', err.message);
          renderComboFormModal([], product);
        }
        return;
      }
      case 'edit-product':
        renderEntityFormModal('product', product);
        return;
      case 'bulk-edit':
        renderBulkProductEditModal();
        return;
      case 'save-bulk-product-edit': {
        const form = els.adminModalDialog.querySelector('[data-bulk-edit-form]');
        const selectedIds = [...(form?.querySelectorAll('input[name="productId"]:checked') || [])].map((input) => Number(input.value));
        const selected = state.products.filter((item) => selectedIds.includes(Number(item.id)));
        if (!selected.length) {
          toast('Select products', 'Choose at least one product to update.', 'warning');
          return;
        }
        const updates = selected.map((item) => ({
          id: Number(item.parentProductId || item.productId || item.id),
          variantId: Number(item.variantId || item.id),
          name: String(form.elements[`name-${item.id}`]?.value || '').trim(),
          sku: String(form.elements[`sku-${item.id}`]?.value || '').trim(),
          price: Math.max(0, Number(form.elements[`price-${item.id}`]?.value || 0)),
          stock: Math.max(0, Math.floor(Number(form.elements[`stock-${item.id}`]?.value || 0))),
        }));
        if (updates.some((item) => !item.name || !item.sku || !Number.isFinite(item.price))) {
          toast('Missing details', 'Each selected product needs a name, SKU, and valid price.', 'warning');
          return;
        }
        try {
          await Promise.all(updates.map((item) => apiRequest(`/api/merch/admin/products/${encodeURIComponent(item.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item),
          })));
          closeModal();
          state.selectedProductIds = [];
          await loadProductData();
          toast('Products updated', `${updates.length} selected product${updates.length === 1 ? '' : 's'} were saved.`, 'success');
          renderAll();
        } catch (error) {
          toast('Update failed', error.message || 'Unable to update the selected products.', 'danger');
        }
        return;
      }
      case 'duplicate-product':
        if (product) {
          const duplicate = createLocalProductDuplicate(product);
          state.products.unshift(duplicate);
          state.selectedProductIds = [];
          toast('Product duplicated', `${product.name} was copied to the catalog.`, 'success');
          renderAll();
        }
        return;
      case 'archive-product':
        if (product) {
          product.archived = !product.archived;
          product.status = product.archived ? 'archived' : 'published';
          toast('Product updated', `${product.name} is now ${product.archived ? 'archived' : 'active'}.`, 'warning');
          renderAll();
        }
        return;
      case 'delete-product':
        if (product) {
          if (product.isLocalDuplicate) {
            state.products = state.products.filter((item) => Number(item.id) !== Number(product.id));
            state.selectedProductIds = state.selectedProductIds.filter((itemId) => Number(itemId) !== Number(product.id));
            toast('Duplicate removed', `${product.name} was removed.`, 'success');
            renderProducts();
            return;
          }
          const productId = Number(product.parentProductId || product.productId || product.id);
          const variantId = Number(product.variantId || product.id);
          const deleteProduct = Boolean(product.isCombo) || !product.hasMultipleVariants || Number(product.variantCount || 0) <= 1;
          openConfirmModal({
            title: deleteProduct ? 'Delete product' : 'Delete variant',
            message: deleteProduct
              ? `Remove ${product.name} from the customer storefront? Existing order history will be preserved.`
              : `Remove only the ${product.variantLabel || [product.size, product.color].filter(Boolean).join(' / ') || 'selected'} variant of ${product.name}? Other variants will remain active.`,
            confirmLabel: 'Delete',
            onConfirm: async () => {
              try {
                const result = deleteProduct ? await deleteMerchProduct(productId) : await deleteMerchVariant(variantId);
                state.selectedProductIds = state.selectedProductIds.filter((itemId) => itemId !== id);
                await loadProductData();
                await loadTrashData();
        toast(result.trashed ? (deleteProduct ? 'Product moved to Bin' : 'Variant moved to Bin') : 'Product deleted', `${product.name} remains recoverable in Bin.`, 'warning');
                renderAll();
              } catch (error) {
                toast('Delete failed', error.message || 'Unable to remove the product.', 'warning');
              }
            },
          });
        }
        return;
      case 'bulk-duplicate':
        selectedProductsOnPage().forEach((item) => {
          state.products.unshift(createLocalProductDuplicate(item));
        });
        state.selectedProductIds = [];
        toast('Bulk duplicate complete', 'Selected products were copied.', 'success');
        renderAll();
        return;
      case 'bulk-archive':
        try {
          const selected = selectedProductsOnPage();
          const restore = selected.length > 0 && selected.every((item) => item.archived);
          const ids = [...new Set(selected.map((item) => Number(item.parentProductId || item.productId || item.id)).filter((itemId) => Number.isInteger(itemId) && itemId > 0))];
          await Promise.all(ids.map((productId) => apiRequest(`/api/merch/admin/products/${encodeURIComponent(productId)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: restore ? 'published' : 'archived' }),
          })));
          state.selectedProductIds = [];
          await loadProductData();
          toast(restore ? 'Products restored' : 'Products archived', `${ids.length} selected product${ids.length === 1 ? '' : 's'} were ${restore ? 'restored' : 'archived'}.`, restore ? 'success' : 'warning');
          renderAll();
        } catch (error) {
          toast('Archive failed', error.message || 'Unable to archive the selected products.', 'warning');
        }
        return;
      case 'bulk-combo-on':
        {
        const selected = selectedProductsOnPage();
        const distinctProducts = new Set(selected.map((item) => Number(item.parentProductId || item.productId || item.id)));
        if (selected.length < 2 || distinctProducts.size < 2) {
          toast('Select products', 'Select at least two product variants to create a combo.', 'warning');
          return;
        }
        if (selected.some((item) => item.isCombo || item.archived || item.status !== 'published')) {
          toast('Invalid combo selection', 'Select at least two active, published normal product variants.', 'warning');
          return;
        }
        renderComboFormModal(selected);
        return;
        }
      case 'bulk-combo-off': {
        const selected = selectedProductsOnPage();
        const comboIds = [...new Set(selected
          .filter((item) => item.isCombo)
          .map((item) => Number(item.parentProductId || item.productId || item.id))
          .filter((productId) => Number.isInteger(productId) && productId > 0))];
        const variantIds = [...new Set(selected
          .filter((item) => !item.isCombo)
          .map((item) => Number(item.variantId || item.id))
          .filter((variantId) => Number.isInteger(variantId) && variantId > 0))];
        if (!comboIds.length && !variantIds.length) {
          toast('Select products', 'Select a combo product or a normal product variant to remove.', 'warning');
          return;
        }
        try {
          await Promise.all(comboIds.map((productId) => apiRequest(`/api/merch/admin/products/${encodeURIComponent(productId)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'archived' }),
          })));
          const result = variantIds.length
            ? await apiRequest('/api/merch/admin/combos/remove-components', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ variantIds }),
            })
            : { removed: 0 };
          state.selectedProductIds = [];
          await loadProductData();
          const removedCount = Number(result.removed || 0);
          const message = [
            comboIds.length ? `${comboIds.length} combo${comboIds.length === 1 ? '' : 's'} unpublished` : '',
            variantIds.length ? `${removedCount} component${removedCount === 1 ? '' : 's'} removed` : '',
          ].filter(Boolean).join('; ');
          toast('Removed from combo', message + '.', 'success');
          renderAll();
        } catch (error) {
          toast('Combo update failed', error.message || 'Unable to update combo availability.', 'warning');
        }
        return;
      }
      case 'bulk-delete':
        {
        const selectedAtConfirmation = selectedProductsOnPage();
        const nonDuplicateItems = selectedAtConfirmation.filter((item) => !item.isLocalDuplicate);
        const selectedParentIdsAtConfirmation = [...new Set(nonDuplicateItems
          .filter((item) => item.isCombo || !item.hasMultipleVariants || Number(item.variantCount || 0) <= 1)
          .map((item) => Number(item.parentProductId || item.productId || item.id))
          .filter((itemId) => Number.isInteger(itemId) && itemId > 0))];
        const selectedVariantIdsAtConfirmation = [...new Set(nonDuplicateItems
          .filter((item) => !selectedParentIdsAtConfirmation.includes(Number(item.parentProductId || item.productId || item.id)))
          .map((item) => Number(item.variantId || item.id))
          .filter((itemId) => Number.isInteger(itemId) && itemId > 0))];
        openConfirmModal({
          title: 'Delete selected products',
          message: `Move ${selectedParentIdsAtConfirmation.length + selectedVariantIdsAtConfirmation.length} selected item${selectedParentIdsAtConfirmation.length + selectedVariantIdsAtConfirmation.length === 1 ? '' : 's'} to Bin? Only the selected variant rows will be affected; other variants remain active.`,
          confirmLabel: 'Delete',
          onConfirm: async () => {
            const selected = selectedAtConfirmation;
            const localDuplicateIds = new Set(selected.filter((item) => item.isLocalDuplicate).map((item) => Number(item.id)));
            const ids = selectedParentIdsAtConfirmation;
            try {
              const results = [];
              if (ids.length) results.push(await apiRequest('/api/merch/admin/products/trash', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ productIds: ids }),
                }));
              if (selectedVariantIdsAtConfirmation.length) results.push(await apiRequest('/api/merch/admin/variants/trash', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ productIds: selectedVariantIdsAtConfirmation }),
              }));
              if (localDuplicateIds.size) {
                state.products = state.products.filter((item) => !localDuplicateIds.has(Number(item.id)));
              }
              state.selectedProductIds = [];
              if (ids.length || selectedVariantIdsAtConfirmation.length) {
                await loadProductData();
                await loadTrashData();
              }
              const trashedCount = results.reduce((count, result) => count + Number(result?.trashedCount || 0), 0);
              const removedCount = localDuplicateIds.size;
              const summary = [
                trashedCount ? `${trashedCount} moved to Bin` : '',
                removedCount ? `${removedCount} duplicate${removedCount === 1 ? '' : 's'} removed` : '',
              ].filter(Boolean).join('; ');
              toast('Products moved to Bin', `${summary || 'Selected products moved to Bin'}.`, 'warning');
              renderAll();
            } catch (error) {
              toast('Bulk delete failed', error.message || 'Unable to remove the selected products.', 'warning');
            }
          },
        });
        return;
        }
      case 'restore-trash-product':
        await restoreTrashProducts([id]);
        return;
      case 'restore-trash-variant':
        await restoreTrashVariants([id]);
        return;
      case 'bulk-restore-trash':
        if (state.selectedTrashProductIds.length) await restoreTrashProducts(state.selectedTrashProductIds);
        if (state.selectedTrashVariantIds.length) await restoreTrashVariants(state.selectedTrashVariantIds);
        return;
      case 'permanent-delete-trash-product':
        openPermanentDeleteModal([id]);
        return;
      case 'permanent-delete-trash-variant':
        openPermanentDeleteModal([], [id]);
        return;
      case 'bulk-permanent-delete-trash':
        openPermanentDeleteModal(state.selectedTrashProductIds, state.selectedTrashVariantIds);
        return;
      case 'toggle-trash-selection':
        if (target.dataset.trashType === 'variant') {
          if (target.checked) {
            if (!state.selectedTrashVariantIds.includes(id)) state.selectedTrashVariantIds.push(id);
          } else {
            state.selectedTrashVariantIds = state.selectedTrashVariantIds.filter((itemId) => itemId !== id);
          }
        } else {
          if (target.checked) {
            if (!state.selectedTrashProductIds.includes(id)) state.selectedTrashProductIds.push(id);
          } else {
            state.selectedTrashProductIds = state.selectedTrashProductIds.filter((itemId) => itemId !== id);
          }
        }
        renderTrash();
        return;
      case 'toggle-trash-page-selection': {
        const visible = state.trashProducts.flatMap((product) => [
          ...(product.isDeleted ? [{ trashType: 'product', trashId: Number(product.id) }] : []),
          ...(product.isDeleted ? [] : (product.variants || []).filter((variant) => variant.deletedAt).map((variant) => ({ trashType: 'variant', trashId: Number(variant.id) }))),
        ]).slice((state.trashProductsPage - 1) * 5, (state.trashProductsPage - 1) * 5 + 5);
        const isSelected = (item) => item.trashType === 'variant'
          ? state.selectedTrashVariantIds.includes(item.trashId)
          : state.selectedTrashProductIds.includes(item.trashId);
        const allSelected = visible.length > 0 && visible.every(isSelected);
        if (allSelected) {
          const productIds = new Set(visible.filter((item) => item.trashType === 'product').map((item) => item.trashId));
          const variantIds = new Set(visible.filter((item) => item.trashType === 'variant').map((item) => item.trashId));
          state.selectedTrashProductIds = state.selectedTrashProductIds.filter((id) => !productIds.has(id));
          state.selectedTrashVariantIds = state.selectedTrashVariantIds.filter((id) => !variantIds.has(id));
        } else {
          visible.forEach((item) => {
            const selectedIds = item.trashType === 'variant' ? state.selectedTrashVariantIds : state.selectedTrashProductIds;
            if (!selectedIds.includes(item.trashId)) selectedIds.push(item.trashId);
          });
        }
        renderTrash();
        return;
      }
      case 'trash-prev':
        state.trashProductsPage = Math.max(1, state.trashProductsPage - 1);
        renderTrash();
        return;
      case 'trash-next':
        state.trashProductsPage += 1;
        renderTrash();
        return;
      case 'toggle-product-selection':
        if (target.checked) {
          if (!state.selectedProductIds.includes(id)) state.selectedProductIds.push(id);
        } else {
          state.selectedProductIds = state.selectedProductIds.filter((itemId) => itemId !== id);
        }
        renderProducts();
        return;
      case 'toggle-product-page-selection': {
        const visible = filterProducts().slice((state.productsPage - 1) * 5, (state.productsPage - 1) * 5 + 5);
        const allSelected = visible.every((item) => state.selectedProductIds.includes(item.id));
        if (allSelected) {
          state.selectedProductIds = state.selectedProductIds.filter((itemId) => !visible.some((item) => item.id === itemId));
        } else {
          visible.forEach((item) => {
            if (!state.selectedProductIds.includes(item.id)) state.selectedProductIds.push(item.id);
          });
        }
        renderProducts();
        return;
      }
      case 'products-prev':
        state.productsPage = Math.max(1, state.productsPage - 1);
        renderProducts();
        return;
      case 'products-next':
        state.productsPage += 1;
        renderProducts();
        return;
      case 'open-category-modal':
        renderEntityFormModal('category');
        return;
      case 'edit-category':
        renderEntityFormModal('category', category);
        return;
      case 'toggle-category':
        if (category) {
          category.active = !category.active;
          toast('Category updated', `${category.name} is now ${category.active ? 'active' : 'inactive'}.`, 'success');
          renderAll();
        }
        return;
      case 'delete-category':
        if (category) {
          openConfirmModal({
            title: 'Delete category',
            message: `Delete ${category.name}?`,
            confirmLabel: 'Delete',
            onConfirm: () => {
              state.categories = state.categories.filter((item) => Number(item.id) !== id);
              toast('Category deleted', `${category.name} removed from the list.`, 'danger');
              renderAll();
            },
          });
        }
        return;
      case 'select-order':
        if (order) {
          if (Number(state.selectedOrderId) === Number(order.id)) {
            state.orderDetailsClosed = !state.orderDetailsClosed;
          } else {
            state.selectedOrderId = order.id;
            state.orderDetailsClosed = false;
          }
          renderOrders();
        }
        return;
      case 'close-order-details':
        state.orderDetailsClosed = true;
        renderOrders();
        return;
      case 'toggle-order-selection':
        if (target.checked) {
          if (!state.selectedOrderIds.includes(id)) state.selectedOrderIds.push(id);
          state.selectedOrderId = id;
          state.orderDetailsClosed = false;
        } else {
          state.selectedOrderIds = state.selectedOrderIds.filter((orderId) => orderId !== id);
          if (Number(state.selectedOrderId) === id) {
            state.selectedOrderId = state.selectedOrderIds.length === 1 ? state.selectedOrderIds[0] : null;
          }
        }
        renderOrders();
        return;
      case 'toggle-orders-page-selection': {
        const visible = filteredOrders().slice((state.ordersPage - 1) * 5, (state.ordersPage - 1) * 5 + 5);
        const allSelected = visible.length && visible.every((item) => state.selectedOrderIds.includes(Number(item.id)));
        if (allSelected) state.selectedOrderIds = state.selectedOrderIds.filter((orderId) => !visible.some((item) => Number(item.id) === orderId));
        else visible.forEach((item) => { if (!state.selectedOrderIds.includes(Number(item.id))) state.selectedOrderIds.push(Number(item.id)); });
        renderOrders();
        return;
      }
      case 'edit-selected-orders':
        renderOrderEditModal(state.orders.filter((item) => state.selectedOrderIds.includes(Number(item.id))));
        return;
      case 'track-admin-order':
        if (order) window.open(`/merch/wellness-products/?adminTracking=1#track-order/${encodeURIComponent(order.id)}`, '_blank', 'noopener,noreferrer');
        return;
      case 'save-order-edits': {
        const form = els.adminModalDialog.querySelector('[data-order-edit-form]');
        const nextStatus = normalizeOrderStatus(form?.elements?.status?.value);
        const selectedOrders = state.orders.filter((item) => state.selectedOrderIds.includes(Number(item.id)));
        try {
          for (const selectedOrder of selectedOrders) {
            const payload = { status: nextStatus };
            if (nextStatus === 'shipped' && !selectedOrder.trackingNumber) {
              payload.tracking_number = `TRK-${Math.floor(10000 + Math.random() * 90000)}-HM`;
              payload.carrier_name = selectedOrder.carrier || 'Shiprocket';
            }
            await updateOrderOnServer(selectedOrder, payload);
          }
          closeModal();
          toast('Orders updated', `${selectedOrders.length} selected order${selectedOrders.length === 1 ? '' : 's'} updated.`, 'success');
        } catch (error) {
          toast('Order update failed', error.message || 'Unable to update the selected orders.', 'warning');
        }
        return;
      }
      case 'bulk-order-invoice':
      case 'bulk-order-email':
      case 'bulk-order-download':
      case 'bulk-order-cancel':
      case 'bulk-order-refund': {
        const selectedOrders = state.orders.filter((item) => state.selectedOrderIds.includes(Number(item.id)));
        if (action === 'bulk-order-refund') {
          openConfirmModal({
            title: 'Approve refunds',
            message: `Approve and record refunds for ${selectedOrders.length} selected order${selectedOrders.length === 1 ? '' : 's'}?`,
            confirmLabel: 'Approve refunds',
            onConfirm: async () => {
              try {
                for (const selectedOrder of selectedOrders) await refundOrderOnServer(selectedOrder);
                await loadOrderData();
                toast('Refunds approved', `${selectedOrders.length} refund${selectedOrders.length === 1 ? '' : 's'} recorded.`, 'success');
              } catch (error) {
                toast('Refund failed', error.message || 'Unable to record the selected refunds.', 'warning');
              }
            },
          });
          return;
        }
        for (const selectedOrder of selectedOrders) {
          if (action === 'bulk-order-invoice') await openOrderInvoice(selectedOrder.id);
          if (action === 'bulk-order-email') await emailOrderInvoice(selectedOrder.id);
          if (action === 'bulk-order-download') await downloadOrderInvoice(selectedOrder.id);
          if (action === 'bulk-order-cancel') await updateOrderOnServer(selectedOrder, { status: 'cancelled' });
        }
        if (['bulk-order-cancel', 'bulk-order-refund'].includes(action)) await loadOrderData();
        return;
      }
      case 'bulk-order-delete': {
        const selectedOrders = state.orders.filter((item) => state.selectedOrderIds.includes(Number(item.id)));
        if (!selectedOrders.length) {
          toast('Select orders', 'Select at least one order to delete.', 'warning');
          return;
        }
        const orderListSummary = selectedOrders
          .map((o) => `${o.orderNumber || `Order #${o.id}`} (${o.customerName || 'Guest'} · ${String(o.paymentStatus || '').toUpperCase()} / ${String(o.status || '').toUpperCase()})`)
          .join(', ');
        openConfirmModal({
          title: `Delete ${selectedOrders.length} Selected Order${selectedOrders.length === 1 ? '' : 's'}?`,
          message: `Selected orders: ${orderListSummary}. Only cancelled, unpaid online checkouts with no Razorpay payment will be permanently deleted. Paid, refunded, or COD orders will be blocked.`,
          confirmLabel: 'Continue to Final Confirmation',
          tone: 'danger',
          onConfirm: () => {
            openConfirmModal({
              title: 'Final Confirmation — Permanent Deletion',
              message: `This will permanently delete eligible orders from: ${selectedOrders.map((o) => o.orderNumber || `Order #${o.id}`).join(', ')}. This action cannot be undone.`,
              confirmLabel: 'Permanently Delete Orders',
              tone: 'danger',
              onConfirm: async () => {
                try {
                  const result = await apiRequest('/api/merch/admin/orders', {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ orderIds: selectedOrders.map((o) => Number(o.id)) }),
                  });
                  const deletedIds = Array.isArray(result?.deletedIds) ? result.deletedIds.map(Number) : [];
                  const deletedNumbers = Array.isArray(result?.deletedOrderNumbers) ? result.deletedOrderNumbers : [];
                  const rejected = Array.isArray(result?.rejected) ? result.rejected : [];
                  state.selectedOrderIds = state.selectedOrderIds.filter((id) => !deletedIds.includes(Number(id)));
                  await loadOrderData();
                  if (deletedNumbers.length && rejected.length) {
                    toast(
                      'Partial deletion complete',
                      `Deleted ${deletedNumbers.join(', ')}. Skipped ${rejected.length} ineligible order(s): ${rejected.map((r) => `${r.orderNumber || r.id} (${r.reason})`).join('; ')}`,
                      'warning'
                    );
                  } else if (deletedNumbers.length) {
                    toast('Orders deleted', `Permanently deleted: ${deletedNumbers.join(', ')}.`, 'success');
                  } else {
                    toast('No orders deleted', 'No eligible orders were deleted.', 'warning');
                  }
                } catch (error) {
                  toast('Deletion blocked', error.message || 'Selected orders could not be deleted.', 'warning');
                }
              },
            });
          },
        });
        return;
      }
      case 'toggle-customers-today':
        state.customersTodayOnly = !state.customersTodayOnly;
        if (state.customersTodayOnly) {
          state.customersDateFrom = '';
          state.customersDateTo = '';
          state.customersAppliedDateFrom = '';
          state.customersAppliedDateTo = '';
          state.customersDateValidation = '';
        }
        renderCustomers();
        return;
      case 'apply-customers-date-range': {
        const from = String(state.customersDateFrom || '').trim();
        const to = String(state.customersDateTo || '').trim();
        const validationMessage = getCustomersDateValidation(from, to);
        if (validationMessage) {
          const customerDateMax = getLocalDateInputMax();
          if (from > customerDateMax) state.customersDateFrom = '';
          if (to > customerDateMax) state.customersDateTo = '';
          state.customersDateValidation = validationMessage;
          renderCustomers();
          return;
        }
        if (!from || !to) {
          toast('Date range incomplete', 'Choose both a From and To date before applying the customer filter.', 'warning');
          return;
        }
        state.customersDateValidation = '';
        state.customersTodayOnly = false;
        state.customersAppliedDateFrom = from;
        state.customersAppliedDateTo = to;
        renderCustomers();
        return;
      }
      case 'clear-customers-date-range':
        state.customersTodayOnly = false;
        state.customersDateFrom = '';
        state.customersDateTo = '';
        state.customersAppliedDateFrom = '';
        state.customersAppliedDateTo = '';
        state.customersDateValidation = '';
        renderCustomers();
        return;
      case 'toggle-orders-today':
        state.ordersStatus = 'today';
        state.ordersTodayOnly = true;
        state.ordersDateFrom = '';
        state.ordersDateTo = '';
        state.ordersAppliedDateFrom = '';
        state.ordersAppliedDateTo = '';
        state.ordersPage = 1;
        renderOrders();
        return;
      case 'apply-orders-date-range': {
        const from = String(state.ordersDateFrom || '').trim();
        const to = String(state.ordersDateTo || '').trim();
        if (!from || !to) {
          toast('Date range incomplete', 'Choose both a From and To date before applying the filter.', 'warning');
          return;
        }
        if (from && to && from > to) {
          toast('Invalid date range', 'The From date must be on or before the To date.', 'warning');
          return;
        }
        state.ordersTodayOnly = false;
        if (state.ordersStatus === 'today') {
          state.ordersStatus = 'all';
        }
        state.ordersAppliedDateFrom = from;
        state.ordersAppliedDateTo = to;
        state.ordersPage = 1;
        renderOrders();
        return;
      }
      case 'clear-orders-date-range':
        state.ordersDateFrom = '';
        state.ordersDateTo = '';
        state.ordersAppliedDateFrom = '';
        state.ordersAppliedDateTo = '';
        state.ordersPage = 1;
        renderOrders();
        return;
      case 'toggle-orders-audit':
        state.ordersAuditMode = !state.ordersAuditMode;
        state.ordersPage = 1;
        await loadOrderData();
        return;
      case 'toggle-order-internal-test':
        if (order) {
          const nextFlag = !Boolean(order.isInternalTest);
          const promptMsg = nextFlag
            ? `Enter audit reason for marking ${order.orderNumber} as an internal test transaction (will exclude from customer & influencer reports):`
            : `Enter audit reason for unmarking ${order.orderNumber} as an internal test (optional):`;
          const reasonInput = window.prompt(promptMsg, nextFlag ? 'Internal QA / team test transaction' : 'Verified real customer order');
          if (reasonInput === null) return;
          const trimmedReason = String(reasonInput || '').trim();
          if (nextFlag && !trimmedReason) {
            toast('Reason required', 'Please provide an audit reason when marking an order as an internal test.', 'warning');
            return;
          }
          try {
            await apiRequest(`/api/merch/admin/orders/${encodeURIComponent(order.id)}/internal-test`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ isInternalTest: nextFlag, reason: trimmedReason }),
            });
            toast(
              nextFlag ? 'Marked as internal test' : 'Internal test flag removed',
              `${order.orderNumber} audit classification updated.`,
              'success'
            );
            await Promise.all([loadOrderData(), loadInfluencerData(), loadReportData()]);
          } catch (err) {
            toast('Update failed', err.message || 'Unable to update internal test classification.', 'danger');
          }
        }
        return;
      case 'update-order-status':
        if (order && target instanceof HTMLSelectElement) {
          const nextStatus = normalizeOrderStatus(target.value);
          const payload = { status: nextStatus };
          if (nextStatus === 'shipped' && !order.trackingNumber) {
            payload.tracking_number = `TRK-${Math.floor(10000 + Math.random() * 90000)}-HM`;
            payload.carrier_name = order.carrier || 'Shiprocket';
          }
          if (nextStatus === 'cancelled') {
            payload.reason = 'Cancelled by store administrator';
          }
          try {
            await updateOrderOnServer(order, payload);
            toast('Order updated', nextStatus === 'cancelled' ? `${order.orderNumber} cancelled and customer notified via email.` : `${order.orderNumber} moved to ${getStatusLabel(nextStatus)}.`, 'success');
          } catch (error) {
            toast('Order update failed', error.message || 'Unable to update the order status.', 'warning');
            renderOrders();
          }
        }
        return;
      case 'open-order-invoice':
        if (order) {
          await openOrderInvoice(order.id);
        }
        return;
      case 'download-order-invoice':
        if (order) {
          await downloadOrderInvoice(order.id);
        }
        return;
      case 'email-order-invoice':
        if (order) {
          await emailOrderInvoice(order.id);
        }
        return;
      case 'advance-order':
      case 'ship-order':
      case 'deliver-order':
        if (order) {
          const flow = ['pending', 'processing', 'shipped', 'delivered'];
          const currentIndex = flow.indexOf(String(order.status || 'pending'));
          let nextStatus = order.status;
          if (action === 'advance-order') {
            nextStatus = flow[Math.min(flow.length - 1, Math.max(0, currentIndex + 1))];
          }
          if (action === 'ship-order') nextStatus = 'shipped';
          if (action === 'deliver-order') nextStatus = 'delivered';

          const payload = { status: nextStatus };
          if (nextStatus === 'shipped' && !order.trackingNumber) {
            payload.tracking_number = `TRK-${Math.floor(10000 + Math.random() * 90000)}-HM`;
            payload.carrier_name = order.carrier || 'Shiprocket';
          }

          try {
            await updateOrderOnServer(order, payload);
            toast('Order updated', `${order.orderNumber} moved to ${getStatusLabel(nextStatus)}.`, 'success');
          } catch (error) {
            toast('Order update failed', error.message || 'Unable to update the order status.', 'warning');
          }
        }
        return;
      case 'cancel-order':
        if (order) {
          openConfirmModal({
            title: 'Cancel Order',
            message: `Are you sure you want to cancel order ${order.orderNumber}? A cancellation notification email will be sent to the customer automatically.`,
            confirmLabel: 'Cancel Order',
            onConfirm: async () => {
              try {
                await updateOrderOnServer(order, { status: 'cancelled', reason: 'Cancelled by store administrator' });
                toast('Order cancelled', `${order.orderNumber} has been cancelled and customer notified via email.`, 'success');
              } catch (error) {
                toast('Order cancel failed', error.message || 'Unable to cancel the order.', 'warning');
              }
            },
          });
        }
        return;
      case 'refund-order':
        if (order) {
          openConfirmModal({
            title: 'Approve refund',
            message: `Approve and record a refund for ${order.orderNumber}? This changes the payment status and cannot be undone here.`,
            confirmLabel: 'Approve refund',
            onConfirm: async () => {
              try {
                await refundOrderOnServer(order);
                toast('Refund approved', `${order.orderNumber} has been flagged for refund.`, 'success');
              } catch (error) {
                toast('Refund failed', error.message || 'Unable to record the refund.', 'warning');
              }
            },
          });
        }
        return;
      case 'orders-prev':
        state.ordersPage = Math.max(1, state.ordersPage - 1);
        renderOrders();
        return;
      case 'orders-next':
        state.ordersPage += 1;
        renderOrders();
        return;
      case 'select-customer':
        if (customer) {
          state.selectedCustomerId = String(state.selectedCustomerId) === String(customer.id) ? null : customer.id;
          renderCustomers();
        }
        return;
      case 'message-customer':
        if (customer) toast('Placeholder', `A message draft can be opened for ${customer.name}.`, 'default');
        return;
      case 'export-customer':
        if (customer) toast('Export ready', `${customer.name}'s profile export is prepared as mock data.`, 'success');
        return;
      case 'export-coupons':
        exportCouponsCsv();
        return;
      case 'select-coupon':
        if (coupon) {
          state.selectedCouponId = Number(state.selectedCouponId) === Number(coupon.id) ? null : coupon.id;
          renderCoupons();
        }
        return;
      case 'close-coupon-details':
        state.selectedCouponId = null;
        renderCoupons();
        return;
      case 'open-coupon-modal':
        renderEntityFormModal('coupon');
        return;
      case 'edit-coupon':
        renderEntityFormModal('coupon', coupon);
        return;
      case 'assign-coupon-owner':
        if (coupon && getCouponTypeValue(coupon) === 'influencer') {
          renderEntityFormModal('coupon', coupon);
          window.setTimeout(() => els.adminModalDialog.querySelector('[name="influencerId"]')?.focus(), 0);
        }
        return;
      case 'toggle-coupon':
        if (coupon) {
          const nextActive = Number(coupon.active ?? coupon.isActive ?? 0) === 1 ? 0 : 1;
          await apiRequest(`/api/admin/coupons/${encodeURIComponent(coupon.id)}/active`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ active: nextActive }),
          });
          toast('Coupon updated', `${coupon.code} is now ${nextActive ? 'active' : 'inactive'}.`, 'success');
          closeModal();
          await loadCouponData();
        }
        return;
      case 'copy-coupon':
        if (coupon) {
          copyTextToClipboard(coupon.code || '');
        }
        return;
      case 'generate-coupon-tracking-link': {
        if (!coupon) return;
        target.disabled = true;
        try {
          const resp = await apiRequest(`/api/admin/coupons/${encodeURIComponent(coupon.id)}/tracking-link`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          });
          const updatedCoupon = resp?.coupon || { ...coupon, trackingSlug: resp?.trackingSlug };
          state.coupons = state.coupons.map((c) => (String(c.id) === String(coupon.id) ? updatedCoupon : c));
          state.selectedCouponId = String(coupon.id);
          toast('Tracking link ready', resp?.message || 'Shareable tracking link generated.', 'success');
          if (target?.dataset?.inModal === '1') {
            renderEntityFormModal('coupon', updatedCoupon);
          } else {
            renderCoupons();
          }
          loadCouponData({ silent: true });
        } catch (err) {
          target.disabled = false;
          toast('Tracking link failed', err?.message || 'Unable to generate tracking link.', 'danger');
        }
        return;
      }
      case 'copy-coupon-link': {
        const linkUrl = target?.dataset?.url || (coupon ? `${window.location.origin}/c/${coupon.trackingSlug || coupon.code}` : '');
        const resolvedType = target?.dataset?.type || getCouponTypeValue(coupon);
        const typeLabel = resolvedType === 'private'
          ? 'Private coupon'
          : resolvedType === 'friends_family'
            ? 'Friends & Family'
            : resolvedType === 'influencer'
              ? 'Influencer coupon'
              : 'Public coupon';
        if (linkUrl) {
          copyTextToClipboard(linkUrl);
          toast('Link copied', `${typeLabel} tracking link copied to clipboard.`, 'success');
        }
        return;
      }
      case 'share-coupon-whatsapp': {
        const linkUrl = target?.dataset?.url || (coupon ? `${window.location.origin}/c/${coupon.trackingSlug || coupon.code}` : '');
        const code = target?.dataset?.code || coupon?.code || '';
        const resolvedType = target?.dataset?.type || getCouponTypeValue(coupon);
        const msg = resolvedType === 'friends_family'
          ? `Here is an exclusive Friends & Family discount for H2 House of Health! Use code ${code} or click here: ${linkUrl}`
          : resolvedType === 'private'
            ? `Here is an exclusive discount for H2 House of Health! Use code ${code} or click here: ${linkUrl}`
            : `Here is a special discount for H2 House of Health! Use code ${code} or click here: ${linkUrl}`;
        window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`, '_blank');
        return;
      }
      case 'share-coupon-email': {
        const couponId = target?.dataset?.id || coupon?.id || '';
        const targetCoupon = coupon || state.coupons.find((c) => String(c.id) === String(couponId));
        const linkUrl = target?.dataset?.url || (targetCoupon ? `${window.location.origin}/c/${targetCoupon.trackingSlug || targetCoupon.code}` : '');
        const code = target?.dataset?.code || targetCoupon?.code || '';
        const defaultEmail = targetCoupon?.recipientEmail || targetCoupon?.assignedUserEmail || targetCoupon?.influencerEmail || targetCoupon?.influencer?.email || '';
        const defaultName = targetCoupon?.recipientName || targetCoupon?.assignedUserName || targetCoupon?.influencerName || targetCoupon?.influencer?.name || '';
        if (!couponId) {
          const subject = 'Exclusive Discount – H2 House of Health';
          const body = `Hi,\n\nHere is your exclusive discount link for H2 House of Health wellness products:\n${linkUrl}\n\nUse coupon code ${code} at checkout to get your discount.\n\nEnjoy!`;
          window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
          return;
        }
        const dialog = openModal({
          title: 'Send Tracking Link via Email',
          subtitle: code ? `Coupon ${code}` : 'H2 Merch Coupon',
          size: 'sm',
          body: `
            <form class="admin-form" data-send-tracking-email-form>
              <label class="admin-field admin-field--wide">
                <span>Recipient Email *</span>
                <input class="admin-input" type="email" required data-share-email-to value="${escapeHtml(defaultEmail)}" placeholder="customer@example.com" />
              </label>
              <label class="admin-field admin-field--wide">
                <span>Recipient Name (optional)</span>
                <input class="admin-input" type="text" data-share-email-name value="${escapeHtml(defaultName)}" placeholder="Recipient name" />
              </label>
              <label class="admin-field admin-field--wide">
                <span>Personal Note (optional)</span>
                <textarea class="admin-textarea" rows="3" data-share-email-note placeholder="Optional message included in the email..."></textarea>
              </label>
              <p class="admin-table__muted" style="margin:0;font-size:12px;">Link: <span style="font-family:monospace;word-break:break-all;">${escapeHtml(linkUrl)}</span></p>
            </form>
          `,
          footer: `
            <button class="admin-btn admin-btn--ghost" type="button" data-action="close-modal">Cancel</button>
            <button class="admin-btn admin-btn--primary" type="button" data-send-tracking-email-submit>Send Email</button>
          `,
        });
        const submitBtn = dialog.querySelector('[data-send-tracking-email-submit]');
        const sendHandler = async () => {
          const emailInput = dialog.querySelector('[data-share-email-to]');
          const nameInput = dialog.querySelector('[data-share-email-name]');
          const noteInput = dialog.querySelector('[data-share-email-note]');
          const recipientEmail = String(emailInput?.value || '').trim();
          const recipientName = String(nameInput?.value || '').trim();
          const note = String(noteInput?.value || '').trim();
          if (!recipientEmail) {
            toast('Email required', 'Enter a valid recipient email address.', 'warning');
            emailInput?.focus();
            return;
          }
          if (submitBtn) submitBtn.disabled = true;
          try {
            const resp = await apiRequest(`/api/admin/coupons/${encodeURIComponent(couponId)}/send-tracking-email`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                recipientEmail,
                recipientName,
                note,
                origin: window.location.origin,
              }),
            });
            closeModal();
            toast('Email sent', resp?.message || `Tracking link sent to ${recipientEmail}.`, 'success');
          } catch (sendErr) {
            if (submitBtn) submitBtn.disabled = false;
            toast('Email failed', sendErr?.message || 'Unable to send tracking link email.', 'danger');
          }
        };
        submitBtn?.addEventListener('click', sendHandler);
        dialog.querySelector('[data-send-tracking-email-form]')?.addEventListener('submit', (e) => {
          e.preventDefault();
          sendHandler();
        });
        return;
      }
      case 'delete-coupon':
        if (coupon) {
          openConfirmModal({
            title: 'Delete coupon',
            message: `Delete coupon ${coupon.code}?`,
            confirmLabel: 'Delete',
            onConfirm: async () => {
              await apiRequest(`/api/admin/coupons/${encodeURIComponent(coupon.id)}`, { method: 'DELETE' });
              toast('Coupon deleted', `${coupon.code} removed from the list.`, 'danger');
              await loadCouponData();
            },
          });
        }
        return;
      case 'select-influencer':
        if (influencer) {
          state.selectedInfluencerId = influencer.id;
          renderInfluencers();
          window.setTimeout(() => {
            const section = document.getElementById('influencer-profile-panel');
            if (!section) return;
            section.scrollIntoView({ behavior: 'smooth', block: 'start' });
            if (typeof section.focus === 'function') {
              section.focus({ preventScroll: true });
            }
          }, 0);
        }
        return;
      case 'toggle-influencer-selection':
        if (target.checked) {
          if (!state.selectedInfluencerIds.includes(id)) state.selectedInfluencerIds.push(id);
        } else {
          state.selectedInfluencerIds = state.selectedInfluencerIds.filter((influencerId) => influencerId !== id);
        }
        renderInfluencers();
        return;
      case 'toggle-influencers-page-selection': {
        const visible = state.influencers.filter((item) => {
          const query = state.influencersSearch.trim().toLowerCase();
          return !query || [item.name, item.handle, item.email, item.phone].filter(Boolean).some((value) => String(value).toLowerCase().includes(query));
        });
        const allSelected = visible.length && visible.every((item) => state.selectedInfluencerIds.includes(Number(item.id)));
        if (allSelected) state.selectedInfluencerIds = state.selectedInfluencerIds.filter((influencerId) => !visible.some((item) => Number(item.id) === influencerId));
        else visible.forEach((item) => { if (!state.selectedInfluencerIds.includes(Number(item.id))) state.selectedInfluencerIds.push(Number(item.id)); });
        renderInfluencers();
        return;
      }
      case 'edit-selected-influencers':
        renderInfluencerEditModal(state.influencers.filter((item) => state.selectedInfluencerIds.includes(Number(item.id))));
        return;
      case 'bulk-influencer-edit': {
        const selectedInfluencer = state.influencers.find((item) => state.selectedInfluencerIds.includes(Number(item.id)));
        if (selectedInfluencer) renderEntityFormModal('influencer', selectedInfluencer);
        return;
      }
      case 'bulk-influencer-view-report':
      case 'bulk-influencer-download-report':
      case 'bulk-influencer-email-report': {
        const month = String(els.adminModalDialog.querySelector('[data-influencer-report-month]')?.value || '');
        const selectedInfluencers = state.influencers.filter((item) => state.selectedInfluencerIds.includes(Number(item.id)));
        closeModal();
        for (const selectedInfluencer of selectedInfluencers) {
          if (action === 'bulk-influencer-view-report') await viewInfluencerReport(selectedInfluencer, month);
          if (action === 'bulk-influencer-download-report') await downloadInfluencerReport(selectedInfluencer, month);
          if (action === 'bulk-influencer-email-report') await emailInfluencerReport(selectedInfluencer, month);
        }
        return;
      }
      case 'pay-influencer-commission': {
        const targetInfluencer = influencer || state.influencers.find((item) => Number(item.id) === Number(target?.dataset?.id));
        if (targetInfluencer) {
          renderPayCommissionModal(targetInfluencer);
        }
        return;
      }
      case 'submit-commission-payment':
        await handlePayCommissionSubmit(id || Number(target?.dataset?.id));
        return;
      case 'correct-influencer-commission': {
        const targetInfluencer = influencer || state.influencers.find((item) => Number(item.id) === Number(target?.dataset?.id));
        if (targetInfluencer) {
          renderCommissionCorrectionModal(targetInfluencer);
        }
        return;
      }
      case 'submit-commission-correction':
        await handleCommissionCorrectionSubmit(id || Number(target?.dataset?.id));
        return;
      case 'create-security': {
        const infId = target?.dataset?.influencerId || id;
        const targetInfluencer = state.influencers.find((item) => Number(item.id) === Number(infId));
        renderCreateSecurityModal(targetInfluencer);
        return;
      }
      case 'cancel-create-security': {
        const infId = target?.dataset?.influencerId || id;
        const targetInfluencer = state.influencers.find((item) => Number(item.id) === Number(infId));
        if (targetInfluencer) {
          await renderCommissionCorrectionModal(targetInfluencer);
        } else {
          closeModal();
        }
        return;
      }
      case 'submit-create-security': {
        const infId = target?.dataset?.influencerId || id;
        await handleCreateSecuritySubmit(infId);
        return;
      }
      case 'view-commission-history': {
        const targetInfluencer = influencer || state.influencers.find((item) => Number(item.id) === Number(target?.dataset?.id));
        if (targetInfluencer) {
          await renderPaymentHistoryModal(targetInfluencer);
        }
        return;
      }
      case 'view-payment-invoice': {
        const paymentId = Number(target?.dataset?.paymentId);
        const influencerId = Number(target?.dataset?.influencerId || id);
        if (influencerId && paymentId) {
          await viewPaymentInvoice(influencerId, paymentId);
        }
        return;
      }
      case 'send-commission-email': {
        const influencerId = target?.dataset?.influencerId || id;
        const paymentId = target?.dataset?.paymentId;
        await handleSendCommissionEmail(influencerId, paymentId, target);
        return;
      }
      case 'print-invoice': {
        const printFrame = els.adminModalDialog.querySelector('.admin-invoice-preview-frame');
        if (printFrame && printFrame.contentWindow) {
          printFrame.contentWindow.focus();
          printFrame.contentWindow.print();
        } else {
          window.print();
        }
        return;
      }
      case 'open-influencer-modal':
        renderEntityFormModal('influencer');
        return;
      case 'edit-influencer':
        renderEntityFormModal('influencer', influencer);
        return;
      case 'view-influencer-report': {
        const targetId = Number(target?.dataset?.id || id);
        const targetInfluencer = influencer ||
          state.influencers.find((item) => Number(item.id) === targetId) ||
          (Array.isArray(state.reports?.influencerReports) && state.reports.influencerReports.find((item) => Number(item.id) === targetId)) ||
          (targetId ? { id: targetId, name: target?.dataset?.name || 'Influencer' } : null);
        if (targetInfluencer) {
          await viewInfluencerReport(targetInfluencer, getActiveInfluencerReportPeriod(target));
        }
        return;
      }
      case 'toggle-influencer':
        if (influencer) {
          if (influencer.active) {
            openConfirmModal({
              title: 'Deactivate influencer',
              message: `Deactivate ${influencer.name}? They will remain in the directory but will not receive new campaign assignment work until reactivated.`,
              confirmLabel: 'Deactivate',
              tone: 'danger',
              onConfirm: async () => {
                await apiRequest(`/api/merch/admin/influencers/${encodeURIComponent(influencer.id)}/active`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ active: 0 }),
                });
                toast('Influencer deactivated', `${influencer.name} is now inactive.`, 'warning');
                closeModal();
                await loadInfluencerData();
              },
            });
          } else {
            await apiRequest(`/api/merch/admin/influencers/${encodeURIComponent(influencer.id)}/active`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ active: 1 }),
            });
            toast('Influencer reactivated', `${influencer.name} is now active again.`, 'success');
            closeModal();
            await loadInfluencerData();
          }
        }
        return;
      case 'assign-coupon':
        if (influencer) {
          renderInfluencerAssignmentModal(influencer);
        }
        return;
      case 'download-influencer-report':
      case 'download-influencer-report-pdf':
      case 'download-influencer-report-html': {
        const targetInfluencer = influencer ||
          state.influencers.find((item) => Number(item.id) === Number(target?.dataset?.id || id)) ||
          (Array.isArray(state.reports?.influencerReports) && state.reports.influencerReports.find((item) => Number(item.id) === Number(target?.dataset?.id || id))) ||
          { id: Number(target?.dataset?.id || id), name: target?.dataset?.name || 'Influencer' };
        if (targetInfluencer && targetInfluencer.id) {
          await downloadInfluencerReport(targetInfluencer, getActiveInfluencerReportPeriod(target), 'pdf');
        }
        return;
      }
      case 'email-influencer-report': {
        const targetInfluencer = influencer ||
          state.influencers.find((item) => Number(item.id) === Number(target?.dataset?.id || id)) ||
          (Array.isArray(state.reports?.influencerReports) && state.reports.influencerReports.find((item) => Number(item.id) === Number(target?.dataset?.id || id))) ||
          { id: Number(target?.dataset?.id || id), name: target?.dataset?.name || 'Influencer' };
        if (targetInfluencer && targetInfluencer.id) {
          await emailInfluencerReport(targetInfluencer, getActiveInfluencerReportPeriod(target), target);
        }
        return;
      }
      case 'whatsapp-influencer-report': {
        const targetInfluencer = influencer ||
          state.influencers.find((item) => Number(item.id) === Number(target?.dataset?.id || id)) ||
          (Array.isArray(state.reports?.influencerReports) && state.reports.influencerReports.find((item) => Number(item.id) === Number(target?.dataset?.id || id))) ||
          { id: Number(target?.dataset?.id || id), name: target?.dataset?.name || 'Influencer' };
        if (targetInfluencer && targetInfluencer.id) {
          await whatsappInfluencerReport(targetInfluencer, getActiveInfluencerReportPeriod(target));
        }
        return;
      }
      case 'reset-report-influencer':
        state.reportInfluencerId = '';
        state.selectedInfluencerReport = null;
        state.selectedInfluencerReportId = 0;
        renderReports();
        return;
      case 'export-report':
        downloadCurrentReport();
        return;
      case 'download-report-section':
        downloadCurrentReport(String(target.dataset.target || 'all'));
        return;
      case 'email-report':
        await emailCurrentReport();
        return;
      case 'open-report-section': {
        const targetId = String(target.dataset.target || '').trim();
        const sectionIdMap = {
          'revenue-report': 'revenue-report',
          'orders-report': 'orders-report',
          'products-report': 'products-report',
          'coupons-report': 'coupons-report',
          'influencer-report': 'influencer-report',
          'monthly-influencer-report': 'monthly-influencer-report',
        };
        const resolvedId = sectionIdMap[targetId] || targetId;
        const section = document.getElementById(resolvedId);
        if (section) {
          section.scrollIntoView({ behavior: 'smooth', block: 'start' });
          section.classList.add('admin-report-target--active');
          window.clearTimeout(section.__reportHighlightTimer);
          section.__reportHighlightTimer = window.setTimeout(() => {
            section.classList.remove('admin-report-target--active');
          }, 2200);
        }
        return;
      }
      case 'retry-auth': {
        await init();
        return;
      }
      case 'retry-view-load': {
        const viewKey = String(target?.dataset?.view || state.view || 'dashboard').trim();
        const entry = getViewRegistry().find((item) => item.id === viewKey);
        if (entry?.reload) {
          entry.reload();
        } else {
          renderViewSafe(viewKey);
        }
        return;
      }
      default:
        return;
    }
  }

  function handleNav(view, updateUrl = true) {
    if (!SECTION_TITLES[view]) return;
    state.view = view;
    if (updateUrl) {
      const targetHash = `#${view}`;
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }
    setSidebarOpen(false);
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (els.adminMain) els.adminMain.scrollTo({ top: 0, behavior: 'smooth' });
  }

 function preserveInputFocus(target, renderFn) {
    const wasFocused = document.activeElement === target;

    if (!wasFocused) {
        renderFn();
        return;
    }

    const selectionStart = target.selectionStart;
    const selectionEnd = target.selectionEnd;
    const inputKey = target.dataset.input;

    renderFn();

    const nextInput = document.querySelector(
        `[data-input="${inputKey}"]`
    );

    if (nextInput) {
        nextInput.focus();

        if (selectionStart !== null && selectionEnd !== null) {
            nextInput.setSelectionRange(selectionStart, selectionEnd);
        }
    }
} 
  function handleInput(target) {
    const inputKey = target.dataset.input;
    if (!inputKey) return;
    state[inputKey] = target.type === 'checkbox' ? (target.checked ? 'line' : 'bar') : target.value;
    if (inputKey === 'productsSearch' || inputKey === 'productsCategory' || inputKey === 'productsStatus' || inputKey === 'productsSort') {
      state.productsPage = 1;
      preserveInputFocus(target, renderProducts);
      return;
    }
    if (inputKey === 'ordersSearch' || inputKey === 'ordersStatus') {
      state.ordersPage = 1;
      preserveInputFocus(target, renderOrders);
      return;
    }
    if (inputKey === 'ordersDateFrom' || inputKey === 'ordersDateTo') {
      return;
    }
    if (inputKey === 'customersSearch') {
      preserveInputFocus(target, renderCustomers);
      return;
    }
    if (inputKey === 'customersDateFrom' || inputKey === 'customersDateTo') {
      const customerDateMax = getLocalDateInputMax();
      if (state[inputKey] > customerDateMax) {
        state[inputKey] = '';
        state.customersDateValidation = 'Future dates are not allowed.';
      } else {
        state.customersDateValidation = getCustomersDateValidation(state.customersDateFrom, state.customersDateTo);
      }
      preserveInputFocus(target, renderCustomers);
      return;
    }
    if (inputKey === 'couponsSearch' || inputKey === 'couponsStatus' || inputKey === 'couponsType') {
    const isCouponSearch = inputKey === 'couponsSearch';
    const wasFocused = isCouponSearch && document.activeElement === target;
    const selectionStart = isCouponSearch ? target.selectionStart : null;
    const selectionEnd = isCouponSearch ? target.selectionEnd : null;

    renderCoupons();

    if (wasFocused) {
        const nextSearchInput = document.querySelector('[data-input="couponsSearch"]');

        if (nextSearchInput) {
            nextSearchInput.focus();

            if (selectionStart !== null && selectionEnd !== null) {
                nextSearchInput.setSelectionRange(selectionStart, selectionEnd);
            }
        }
    }

    return;
}
    if (inputKey === 'couponsDatePeriod' || inputKey === 'couponsDateFrom' || inputKey === 'couponsDateTo') {
      renderCoupons();
      return;
    }
    if (inputKey === 'influencersSearch' || inputKey === 'influencerDetailsFilter') {
     preserveInputFocus(target, renderInfluencers);
      return;
    }
    if (inputKey === 'influencersDatePeriod' || inputKey === 'influencersDateFrom' || inputKey === 'influencersDateTo') {
      renderInfluencers();
      return;
    }
    if (inputKey === 'revenuePeriod') {
      renderDashboard();
      return;
    }
    if (inputKey === 'revenueChartMode') {
      renderDashboard();
      return;
    }
    if (inputKey === 'orderStatusPeriod') {
      renderDashboard();
      return;
    }
    if (inputKey === 'orderStatusFrom' || inputKey === 'orderStatusTo') {
      return;
    }
    if (inputKey === 'reportFrom' || inputKey === 'reportTo' || inputKey === 'reportFormat' || inputKey === 'reportInfluencerId') {
      if (inputKey === 'reportInfluencerId') {
        loadSelectedInfluencerReport(state.reportInfluencerId);
        return;
      }
      renderReports();
      loadReportData();
      if ((inputKey === 'reportFrom' || inputKey === 'reportTo') && Number(state.reportInfluencerId || 0) > 0) {
        loadSelectedInfluencerReport(state.reportInfluencerId);
      }
      return;
    }
  }

  async function uploadMerchImages(form) {
    const files = [...(form.elements.imageFile?.files || [])];
    if (!files.length) return [];
    return Promise.all(files.map(async (file) => {
      const uploadData = new FormData();
      uploadData.append('image', file);
      const result = await apiRequest('/api/merch/admin/upload-image', {
        method: 'POST',
        body: uploadData,
      });
      const imageUrl = String(result.imageUrl || result.url || '').trim();
      if (!imageUrl) throw new Error(`The image upload for ${file.name} returned no image URL.`);
      return imageUrl;
    }));
  }

  async function submitEntityForm(form) {
    const type = form.dataset.entityForm;
    const id = form.dataset.entityId ? Number(form.dataset.entityId) : null;
    const existingId = Number.isFinite(id) && id ? id : null;
    const existingEntity = existingId ? state.products.find((item) =>
      Number(item.parentProductId || item.productId || item.id) === existingId ||
      Number(item.id) === existingId
    ) : null;

    if (type === 'combo') {
      const fd = new FormData(form);
      const componentVariantIds = fd.getAll('componentVariantId').map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0);
      let uploadedImage = '';
      try {
        uploadedImage = (await uploadMerchImages(form))[0] || '';
      } catch (error) {
        toast('Image upload failed', error.message || 'Unable to upload the combo image.', 'danger');
        return;
      }
      const overallStock = Math.max(0, Math.floor(Number(fd.get('stock') || 10)));
      const payload = {
        name: String(fd.get('name') || '').trim(),
        price: Number(fd.get('price') || 0),
        image: uploadedImage || String(fd.get('currentImage') || existingEntity?.image || existingEntity?.imageUrl || '').trim(),
        description: String(fd.get('description') || '').trim(),
        status: String(fd.get('status') || 'published'),
        stock: overallStock,
        componentVariantIds,
        componentStocks: componentVariantIds.map((variantId) => {
          const stockVal = fd.get(`componentStock_${variantId}`) || overallStock;
          return { variantId, stock: Math.max(0, Math.floor(Number(stockVal))) };
        }),
      };
      if (!payload.name || !Number.isFinite(payload.price) || payload.price <= 0 || componentVariantIds.length < 2) {
        toast('Combo details incomplete', 'Add a name, price, and select at least two product variants.', 'warning');
        return;
      }
      try {
        await apiRequest(existingId ? `/api/merch/admin/combos/${encodeURIComponent(existingId)}` : '/api/merch/admin/combos', {
          method: existingId ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        toast(existingId ? 'Combo saved' : 'Combo created', `${payload.name} is now available in the merch store.`, 'success');
        closeModal();
        state.selectedProductIds = [];
        await loadProductData();
        renderAll();
      } catch (error) {
        toast('Combo not saved', error.message || 'Unable to save the combo.', 'danger');
      }
      return;
    }

    if (type === 'product') {
      const entity = updateProductFromForm(form, existingId ? state.products.find((item) => Number(item.id) === existingId) : null);
      if (!entity.name || !entity.sku) {
        toast('Missing details', 'Product name and SKU are required.', 'warning');
        return;
      }
      try {
        const uploadedImages = await uploadMerchImages(form);
        if (uploadedImages.length) {
          entity.images = uploadedImages;
          entity.image = uploadedImages[0];
        }
      } catch (error) {
        toast('Image upload failed', error.message || 'Unable to upload the product image.', 'danger');
        return;
      }
      if (existingId) {
        const productId = Number(entity.parentProductId || entity.productId || existingId);
        try {
          await apiRequest(`/api/merch/admin/products/${encodeURIComponent(productId)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              variantId: Number(entity.variantId || existingId),
              name: entity.name,
              sku: entity.sku,
              category: state.categories.find((item) => String(item.id) === String(entity.categoryId))?.slug || String(entity.category || '').toLowerCase(),
              price: entity.price,
              stock: entity.stock,
              size: entity.size,
              color: entity.color,
              imageUrl: entity.imageUrl,
              status: entity.status,
              image: entity.image,
              images: entity.images,
              imageUrls: entity.images,
              description: entity.description,
              specifications: entity.specifications,
              comboPurchase: entity.comboPurchase,
            }),
          });
          toast('Product saved', `${entity.name} was updated in the merch store.`, 'success');
          await loadProductData();
        } catch (error) {
          toast('Product not saved', error.message || 'Unable to update the product.', 'danger');
          return;
        }
      } else {
        if (entity.newCategoryName && entity.newCategorySlug) {
          const existingCategory = state.categories.find((category) => category.slug === entity.newCategorySlug);
          if (!existingCategory) {
            state.categories.push({ id: `custom-${entity.newCategorySlug}`, name: entity.newCategoryName, slug: entity.newCategorySlug, active: true, productCount: 0, description: `Products in the ${entity.newCategoryName} category.` });
          }
        }
        const selectedCategory = entity.newCategorySlug
          ? { slug: entity.newCategorySlug }
          : state.categories.find((category) => String(category.id) === String(entity.categoryId));
        try {
          await apiRequest('/api/merch/admin/products', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: entity.name,
            sku: entity.sku,
            category: selectedCategory?.slug || 'uncategorized',
            price: entity.price,
            stock: entity.stock,
            status: entity.status,
            image: entity.image,
            images: entity.images,
            imageUrls: entity.images,
            description: entity.description,
            specifications: entity.specifications,
            size: entity.size,
            color: entity.color,
            comboPurchase: entity.comboPurchase,
          }),
          });
        } catch (error) {
          toast('Product not saved', error.message || 'Unable to save the product. Please try again.', 'danger');
          return;
        }
        toast('Product added', `${entity.name} is now available in the merch store.`, 'success');
        await loadProductData();
      }
      closeModal();
      renderAll();
      return;
    }

    if (type === 'category') {
      const entity = updateCategoryFromForm(form, existingId ? state.categories.find((item) => Number(item.id) === existingId) : null);
      if (!entity.name || !entity.slug) {
        toast('Missing details', 'Category name and slug are required.', 'warning');
        return;
      }
      if (existingId) {
        state.categories = state.categories.map((item) => (Number(item.id) === existingId ? entity : item));
        toast('Category saved', `${entity.name} updated successfully.`, 'success');
      } else {
        state.categories.unshift(entity);
        toast('Category added', `${entity.name} added to categories.`, 'success');
      }
      closeModal();
      renderAll();
      return;
    }

    if (type === 'coupon') {
      const existingCoupon = existingId ? state.coupons.find((item) => Number(item.id) === existingId) : null;
      const entity = updateCouponFromForm(form, existingCoupon);

      const prevErrorBanner = form.querySelector('[data-form-error-banner]');
      if (prevErrorBanner) prevErrorBanner.remove();

      const hasScopeRules = Array.isArray(entity.scopeRules) && entity.scopeRules.length > 0;
      if (!entity.code) {
        toast('Missing details', 'Coupon code is required.', 'warning');
        return;
      }
      if (!entity.appliesTo && !hasScopeRules) {
        const appliesError = form.querySelector('[data-coupon-applies-error]');
        const appliesTrigger = form.querySelector('[data-coupon-products-toggle]');
        if (appliesError) appliesError.hidden = false;
        if (appliesTrigger) {
          appliesTrigger.style.borderColor = '#b91c1c';
          appliesTrigger.focus();
        }
        toast('Select products', 'Please select at least one product/category for this coupon (or choose All Merch Products).', 'warning');
        return;
      }
      if (!entity.discountValue && !hasScopeRules) {
        toast('Missing details', 'Coupon code and discount are required.', 'warning');
        return;
      }
      if (hasScopeRules && !entity.discountValue) {
        entity.discountValue = entity.scopeRules[0].discountValue || 1;
      }
      if (!hasScopeRules && entity.discountType === 'percentage' && (entity.discountValue < 1 || entity.discountValue > 100)) {
        toast('Invalid discount', 'Percentage discount must be between 1% and 100%.', 'warning');
        return;
      }
      if (!hasScopeRules && entity.couponCategory === 'influencer' && entity.commissionType === 'percentage' && (entity.commissionRate < 0 || entity.commissionRate > 100)) {
        toast('Invalid commission', 'Commission percentage must be between 0% and 100%.', 'warning');
        return;
      }
      if (entity.couponCategory === 'influencer' && !entity.influencerId) {
        toast('Missing influencer', 'Choose an assigned influencer for this coupon.', 'warning');
        return;
      }
      if (entity.couponCategory === 'private' && (!entity.recipientEmail || !isLikelyEmail(entity.recipientEmail))) {
        toast('Missing owner email', 'Enter a valid owner email for this private coupon.', 'warning');
        return;
      }

      const todayStr = getAppTodayDateString();
      const expiryStr = normalizeCouponDateValue(entity.expiry);
      const existingExpiryStr = normalizeCouponDateValue(existingCoupon?.validTill || existingCoupon?.expiresAt || existingCoupon?.expiry);
      if (expiryStr && expiryStr < todayStr) {
        const isExpiryChanged = !existingCoupon || expiryStr !== existingExpiryStr;
        if (isExpiryChanged) {
          toast('Invalid expiry date', 'Expiry date cannot be in the past. Choose today or a future date.', 'warning');
          const expiryField = form.querySelector('[name="expiry"]');
          if (expiryField) {
            expiryField.focus();
          }
          return;
        }
      }

      const isShareablePublicCreate = !existingId && ['public', 'seasonal', 'festival', 'first_purchase', 'influencer'].includes(entity.couponCategory);
      const isUsageScopedTracking =
        entity.couponType === 'private' ||
        (['public', 'seasonal', 'festival', 'first_purchase'].includes(entity.couponCategory) && (Boolean(entity.trackingSlug) || isShareablePublicCreate));
      const payload = {
        code: entity.code,
        description: entity.description,
        discountType: entity.discountType,
        discountValue: Number(entity.discountValue) || 0,
        commissionType: entity.commissionType,
        commissionRate: Number(entity.commissionRate) || 0,
        commissionPerOrderPaise: Math.max(0, Math.round(Number(entity.commissionPerOrderPaise || 0))),
        couponCategory: entity.couponCategory,
        couponType: entity.couponType,
        appliesTo: entity.appliesTo,
        festivalName: entity.festivalName,
        recipientName: entity.recipientName,
        recipientEmail: entity.recipientEmail,
        influencerId: entity.influencerId || null,
        validTill: entity.expiry || null,
        singleUse: Boolean(Number(entity.usageCount) === 1),
        sendEmail: false,
        maxRedemptions: entity.usageCount,
        perUserLimit: isUsageScopedTracking && Number.isFinite(entity.usageCount) && entity.usageCount > 0 ? entity.usageCount : 1,
        active: entity.status === 'active' ? 1 : 0,
        showAtCheckout: entity.showAtCheckout ? 1 : 0,
        portal: 'merch',
        trackingSlug: entity.trackingSlug || null,
        ...(isShareablePublicCreate && !entity.trackingSlug ? { generateTrackingLink: true } : {}),
        scopeRules: entity.scopeRules !== undefined ? entity.scopeRules : null,
      };
      const method = existingId ? 'PUT' : 'POST';
      const path = existingId ? `/api/admin/coupons/${encodeURIComponent(existingId)}` : '/api/admin/coupons';
      try {
        const result = await apiRequest(path, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        toast('Coupon saved', `${entity.code} ${existingId ? 'updated' : 'created'} successfully.`, 'success');
        closeModal();
        if (existingId) {
          state.selectedCouponId = existingId;
        } else if (result?.coupon?.id) {
          state.selectedCouponId = result.coupon.id;
          state.couponsSearch = '';
          const createdIsActive = Number(result.coupon.active ?? result.coupon.isActive ?? 1) === 1;
          if (state.couponsStatus === 'active' && !createdIsActive) state.couponsStatus = 'all';
          if (state.couponsStatus === 'inactive' && createdIsActive) state.couponsStatus = 'all';
          const createdType = getCouponTypeValue(result.coupon);
          if (state.couponsType !== 'all' && state.couponsType !== createdType) state.couponsType = 'all';
          if (state.couponsDatePeriod !== 'all' && !matchesDateFilter(result.coupon.createdAt, state.couponsDatePeriod, state.couponsDateFrom, state.couponsDateTo)) {
            state.couponsDatePeriod = 'all';
            state.couponsDateFrom = '';
            state.couponsDateTo = '';
          }
        }
        await loadCouponData();
        await loadInfluencerData();
        await loadReportData();
      } catch (error) {
        toast('Coupon not saved', error.message || 'Unable to save the coupon.', 'danger');
        let errorBanner = form.querySelector('[data-form-error-banner]');
        if (!errorBanner) {
          errorBanner = document.createElement('div');
          errorBanner.setAttribute('data-form-error-banner', '');
          errorBanner.className = 'admin-field admin-field--wide';
          errorBanner.style.cssText = 'color: #c53030; background: #fff5f5; border: 1px solid #feb2b2; padding: 10px 12px; border-radius: 6px; font-size: 13px; font-weight: 500; margin-bottom: 8px;';
          form.querySelector('.admin-form__grid')?.prepend(errorBanner);
        }
        errorBanner.textContent = error.message || 'Unable to save the coupon.';
        errorBanner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      return;
    }
    if (type === 'influencer') {
      if (form.dataset.submitting === 'true') return;
      const entity = updateInfluencerFromForm(form, existingId ? state.influencers.find((item) => Number(item.id) === existingId) : null);
      if (!entity.name || !entity.handle) {
        toast('Missing details', 'Influencer name and social handle are required.', 'warning');
        return;
      }
      try {
        form.dataset.submitting = 'true';
        const method = existingId ? 'PUT' : 'POST';
        const path = existingId
          ? `/api/merch/admin/influencers/${encodeURIComponent(existingId)}`
          : '/api/merch/admin/influencers';
        await apiRequest(path, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entity),
        });
        toast('Influencer saved', `${entity.name} ${existingId ? 'updated' : 'created'} successfully.`, 'success');
        closeModal();
        await loadInfluencerData();
        await loadCouponData();
        await loadReportData();
      } catch (error) {
        toast('Influencer not saved', error.message || 'Unable to save influencer data.', 'danger');
      } finally {
        form.dataset.submitting = 'false';
      }
      return;
    }
  }

  let eventsBound = false;
  let refreshTimerId = null;

  function bindEvents() {
    if (eventsBound) return;
    eventsBound = true;
    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const openProductDropdown = document.querySelector('[data-coupon-products-dropdown].is-open, [data-influencer-coupon-dropdown].is-open');
      if (openProductDropdown && !target.closest('[data-coupon-products-dropdown], [data-influencer-coupon-dropdown]')) {
        closeCouponProductDropdown();
      }

      const openVariantDropdown = document.querySelector('[data-campaign-variant-dropdown].is-open');
      if (openVariantDropdown && !target.closest('[data-campaign-variant-dropdown]')) {
        closeCampaignVariantDropdown();
      }

      const variantToggle = target.closest('[data-campaign-variant-toggle]');
      if (variantToggle) {
        event.preventDefault();
        toggleCampaignVariantDropdown();
        return;
      }

      if (els.profileDropdown && !els.profileDropdown.hidden && !target.closest('[data-profile-menu], [data-action="open-profile"]')) {
        closeProfileDropdown();
      }

      const actionTarget = target.closest('[data-action]');
      if (actionTarget) {
        if (actionTarget instanceof HTMLInputElement || actionTarget instanceof HTMLSelectElement) return;
        event.preventDefault();
        handleAction(actionTarget.dataset.action, actionTarget);
        return;
      }

      const navTarget = target.closest('[data-nav-view]');
      if (navTarget) {
        event.preventDefault();
        handleNav(navTarget.dataset.navView);
        return;
      }

      const orderFilter = target.closest('[data-order-filter]');
      if (orderFilter) {
        const filterVal = orderFilter.dataset.orderFilter;
        state.ordersStatus = filterVal;
        state.ordersTodayOnly = (filterVal === 'today');
        if (filterVal === 'today') {
          state.ordersDateFrom = '';
          state.ordersDateTo = '';
          state.ordersAppliedDateFrom = '';
          state.ordersAppliedDateTo = '';
        }
        state.ordersPage = 1;
        renderOrders();
        return;
      }
    });

    document.addEventListener('input', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.matches('#campaignSlugInput')) {
        const liveSpan = document.getElementById('campaignSlugLiveUrl');
        if (liveSpan) {
          liveSpan.innerHTML = `${window.location.origin}/c/<span>${escapeHtml(target.value.trim() || '...')}</span>`;
        }
      }
      handleInput(target);
    });

    document.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement)) return;
      if ((target instanceof HTMLInputElement || target instanceof HTMLSelectElement) && target.dataset.action) {
        handleAction(target.dataset.action, target);
        return;
      }
      if (target.matches('#campaignCouponSelect')) {
        const opt = target.selectedOptions[0];
        const feedback = document.getElementById('campaignCouponFeedback');
        if (feedback && opt) {
          feedback.textContent = opt.dataset.discount ? `Verified active merch coupon (${opt.dataset.discount})` : '';
        }
      }
      if (target.matches('#campaignInfluencerSelect')) {
        const infId = target.value;
        const couponSelect = document.getElementById('campaignCouponSelect');
        if (couponSelect && infId) {
          const options = Array.from(couponSelect.options);
          const assignedOpt = options.find((opt) => String(opt.dataset.influencerId) === String(infId));
          if (assignedOpt) {
            couponSelect.value = assignedOpt.value;
            const feedback = document.getElementById('campaignCouponFeedback');
            if (feedback) {
              feedback.textContent = `Assigned influencer coupon: ${assignedOpt.value} (${assignedOpt.dataset.discount || ''})`;
            }
          }
        }
      }
      if (target.matches('#campaignTargetProductSelect')) {
        const prodId = Number(target.value);
        const container = document.getElementById('campaignVariantDropdownContainer') || document.getElementById('campaignVariantCardsContainer');
        if (container) {
          container.innerHTML = renderCampaignVariantDropdown(prodId);
          updateCampaignVariantsDropdownState();
        }
      }
      if (target.matches('#campaignVariantCheckboxes input[name="targetVariantIds"]')) {
        const opt = target.closest('.admin-campaign-variant-option') || target.closest('.admin-campaign-variant-card');
        if (opt) {
          opt.classList.toggle('is-selected', target.checked);
        }
        updateCampaignVariantsDropdownState();
      }
      if (target.matches('[data-hype-label-select]')) {
        const customWrap = target.closest('.admin-hype-row')?.querySelector('[data-hype-custom-wrap]');
        if (customWrap) customWrap.hidden = target.value !== 'Custom Label';
      }
      if (target.closest('[data-entity-form]')) return;
      handleInput(target);
    });

    document.addEventListener('submit', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLFormElement)) return;
      if (target.matches('#campaignCreateForm') || target.matches('[data-form="campaign-create"]')) {
        event.preventDefault();
        handleCampaignCreateSubmit(target);
        return;
      }
      const entityForm = target.closest('[data-entity-form]');
      if (entityForm) {
        event.preventDefault();
        submitEntityForm(target);
        return;
      }

      if (target.matches('[data-form="influencer-coupons"]')) {
        event.preventDefault();
        updateInfluencerCouponsFromForm(target);
        return;
      }

      if (target.matches('[data-form="settings"]')) {
        event.preventDefault();
        updateSettingsFromForm(target);
      }
    });

    els.sidebarOpenBtn?.addEventListener('click', () => {
      if (window.matchMedia('(min-width: 981px)').matches) {
        toggleSidebarCollapsed();
      } else {
        setSidebarOpen(true);
      }
    });
    els.sidebarCloseBtn?.addEventListener('click', () => setSidebarOpen(false));
    els.sidebarOverlay?.addEventListener('click', () => setSidebarOpen(false));
    els.adminModal?.addEventListener('click', (event) => {
      const closeTarget = event.target instanceof Element ? event.target.closest('[data-action="close-modal"]') : null;
      if (closeTarget) {
        closeModal();
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (closeProfileDropdown()) {
          event.preventDefault();
          return;
        }
        if (closeCouponProductDropdown()) {
          event.preventDefault();
          return;
        }
        if (closeCampaignVariantDropdown()) {
          event.preventDefault();
          return;
        }
        if (!state.modalOpen && state.view === 'orders' && !state.orderDetailsClosed && state.selectedOrderId != null) {
          state.orderDetailsClosed = true;
          renderOrders();
          event.preventDefault();
          return;
        }
        setSidebarOpen(false);
        closeModal();
      }
    });

    window.addEventListener('hashchange', () => {
      const routeView = getViewFromLocation();
      if (routeView && routeView !== state.view) {
        handleNav(routeView, false);
      }
    });
  }

  async function init() {
    bindEvents();
    try {
      setSidebarCollapsed(localStorage.getItem('adminSidebarCollapsed') === '1');
    } catch (_) {}
    if (!(await ensureAdminSession())) return;
    state.view = getViewFromLocation();
    renderAll();
    loadDashboardStats();
    loadHypeData();
    loadProductData();
    loadTrashData();
    loadOrderData();
    loadCustomerData();
    loadInfluencerData();
    loadCouponData();
    loadReportData();
    loadSettingsData();
    loadSecurityQuestion();
    loadOffers();
    if (!refreshTimerId) {
      refreshTimerId = window.setInterval(() => {
        if (document.hidden) return;
        loadDashboardStats({ silent: true });
        loadOrderData({ silent: true });
        loadReportData({ silent: true });
        if (state.view === 'coupons') loadCouponData({ silent: true });
      }, 30000);
    }
  }

  function handleGlobalRuntimeError(rawError, fallbackMessage) {
    console.error('[Merch Admin Global Error]', rawError);
    if (!window.__H2MerchAdminPart1 || !window.__H2MerchAdminPart2 || typeof renderViewErrorFallbackHtml !== 'function') return;
    const activeViewEl = document.querySelector('.admin-view.is-active');
    if (activeViewEl && (!activeViewEl.innerHTML || activeViewEl.innerHTML.trim() === '' || activeViewEl.querySelector('#adminBootFallback'))) {
      activeViewEl.innerHTML = renderViewErrorFallbackHtml(
        'Something went wrong loading this page',
        rawError?.message || String(rawError || fallbackMessage),
        (typeof state !== 'undefined' && state?.view) || 'dashboard'
      );
    }
  }

  window.addEventListener('error', (event) => {
    handleGlobalRuntimeError(event.error || event.message, 'An unexpected error prevented this view from rendering.');
  });

  window.addEventListener('unhandledrejection', (event) => {
    handleGlobalRuntimeError(event.reason, 'An unexpected asynchronous error occurred while loading data.');
  });

  if (window.__H2MerchAdminPart1 && window.__H2MerchAdminPart2) {
    window.__H2MerchAdminLoaded = true;
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  } else {
    console.error('[Merch Admin Boot Error] Prerequisite admin script failed to load.');
  }
