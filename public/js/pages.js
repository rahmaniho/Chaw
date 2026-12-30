import {
  state, $, $$, api, downloadFile, escapeHtml, faDigits, formatNumber, money, currencyLabel, formatDate,
  todayJalali, toast, openModal, confirmAction, statusBadge, emptyState, pageHeader,
  loadingState, errorState, debounce, unitLabel, saleTypeLabel, paymentTypeLabel, methodLabel,
  icon, logoMark, openInvoiceShare
} from './core.js';
import { backupFilename, jalaliDateLabel } from './date-utils.js';
import { isLowStock } from './accounting-utils.js';
import { getCommittedTheme, getTheme, resolveTheme, themeDefinition, THEME_ID, previewTheme, commitTheme, restoreThemePreview } from './theme.js';

const go = hash => { location.hash = hash; };
const refresh = () => window.dispatchEvent(new CustomEvent('chaw:refresh'));
const BRAND_SLOGANS = [
  'ساده، سریع و دقیق.',
  'قهوه، طعم اصالت.',
  'هر فنجان، یک تجربهٔ بی‌نظیر.',
  'از دانه تا فنجان، با کیفیت.',
  'طعم قهوه، کیفیت زندگی.'
];
function sloganOptions(current) {
  const selected = current || BRAND_SLOGANS[0];
  const values = [...new Set([selected, ...BRAND_SLOGANS])];
  return values.map(value => `<option value="${escapeHtml(value)}" ${value === selected ? 'selected' : ''}>${escapeHtml(value)}</option>`).join('');
}
function invoicePaper(settings = {}) {
  const size = String(settings.invoice_page_size || 'A4').toUpperCase() === 'A5' ? 'A5' : 'A4';
  const orientation = settings.invoice_orientation === 'portrait' ? 'portrait' : 'landscape';
  const width = size === 'A4' ? (orientation === 'landscape' ? 297 : 210) : (orientation === 'landscape' ? 210 : 148);
  const height = size === 'A4' ? (orientation === 'landscape' ? 210 : 297) : (orientation === 'landscape' ? 148 : 210);
  // A5 is rendered from the same canonical layout as A4, scaled for print/PDF.
  const scale = size === 'A5' ? 0.705 : 1;
  return { size, orientation, width, height, scale };
}
function invoiceItemChunks(items, settings = {}) {
  const { orientation } = invoicePaper(settings);
  const first = orientation === 'landscape' ? 6 : 16;
  const continuation = orientation === 'landscape' ? 11 : 20;
  if (items.length <= first) return [items];
  const chunks = [items.slice(0, first)];
  for (let index = first; index < items.length; index += continuation) chunks.push(items.slice(index, index + continuation));
  return chunks;
}
const setInvoicePrintPage = (enabled, settings = {}) => {
  const current = document.querySelector('#invoice-print-page-style');
  if (!enabled) { current?.remove(); return; }
  const style = current || document.createElement('style');
  style.id = 'invoice-print-page-style';
  const paper = invoicePaper(settings);
  style.textContent = `@page { size: ${paper.size} ${paper.orientation}; margin: ${(10 * paper.scale).toFixed(2)}mm; }`;
  if (!current) document.head.appendChild(style);
};
const moneyCell = (value, settings) => `<span class="num">${money(value, settings)}</span>`;
const dateCell = value => `<span>${formatDate(value)}</span>`;
const actions = (items) => `<div class="actions">${items.join('')}</div>`;
const iconAction = (name, label, action, id, extra = '') => `<button class="icon-button ${extra}" data-action="${action}" data-id="${id}" title="${label}" aria-label="${label}">${icon(name, 17)}</button>`;

function bindActions(root, handlers) {
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-action]'); if (!button || !root.contains(button)) return;
    const handler = handlers[button.dataset.action]; if (handler) { event.preventDefault(); handler(button.dataset.id, button, event); }
  });
}
function customerOptions(customers, selected) {
  return `<option value="">انتخاب مشتری…</option>${customers.map(customer => `<option value="${customer.id}" ${String(customer.id) === String(selected) ? 'selected' : ''}>${escapeHtml(customer.company || customer.name)}${customer.phone ? ` — ${escapeHtml(customer.phone)}` : ''}</option>`).join('')}`;
}
function productOptions(products, selected) {
  return `<option value="">انتخاب محصول…</option>${products.map(product => `<option value="${product.id}" data-unit="${product.unit}" data-retail="${product.retail_price}" data-wholesale="${product.wholesale_price}" ${String(product.id) === String(selected) ? 'selected' : ''}>${escapeHtml(product.name)} (${escapeHtml(product.code)}) — ${formatNumber(product.stock)} ${unitLabel(product.unit)}</option>`).join('')}`;
}
function invoiceProfitEffect(invoice) {
  const profit = Number(invoice.total || 0) - Number(invoice.cost_total || 0);
  return invoice.kind === 'return' ? -profit : profit;
}
function dateInput(value) { return `<input type="text" name="invoice_date" value="${escapeHtml(faDigits(value || todayJalali()))}" placeholder="۱۴۰۵/۱۰/۰۵" dir="ltr" required>`; }
function transactionDateInput(value) { return `<input type="text" name="transaction_date" value="${escapeHtml(faDigits(value || todayJalali()))}" placeholder="۱۴۰۵/۱۰/۰۵" dir="ltr" required>`; }

// A dependency-free visualization of invoices already returned by the dashboard API.
function dashboardChart(data) {
  const invoices = (data.recent_invoices || []).filter(invoice => invoice.kind !== 'return').slice(0, 6).reverse();
  const maximum = Math.max(1, ...invoices.map(invoice => Number(invoice.total) || 0));
  const bars = invoices.map(invoice => {
    const value = Number(invoice.total) || 0;
    const height = Math.max(8, Math.round(value / maximum * 100));
    return `<div class="chart-bar" title="${escapeHtml(invoice.invoice_number)} · ${money(value)}"><span class="chart-bar-value">${formatNumber(value)}</span><span class="chart-bar-fill" style="height:${height}%"></span><small>${formatDate(invoice.invoice_date)}</small></div>`;
  }).join('');
  return `<section class="card dashboard-chart"><div class="card-header"><div><h2>فروش اخیر</h2><p>مبالغ فاکتورهای ثبت‌شده، بدون تغییر در محاسبات</p></div><span class="small muted">${formatNumber(invoices.length)} فاکتور اخیر</span></div>${invoices.length ? `<div class="chart-bars" role="img" aria-label="نمودار مبالغ شش فاکتور اخیر">${bars}</div>` : '<div class="chart-empty">با ثبت اولین فاکتور، نمودار فروش اینجا نمایش داده می‌شود.</div>'}</section>`;
}

// ---------- Dashboard ----------
export async function renderDashboard(page) {
  page.innerHTML = loadingState(); const data = await api('/api/dashboard');
  const stats = [
    ['فروش امروز', data.sales_today, 'invoice', 'accent'], ['فروش ماه جاری', data.sales_month, 'reports', ''],
    ['دریافتی امروز', data.received_today, 'wallet', 'positive'], ['بدهی مشتریان', data.customer_debt, 'customers', 'negative'],
    ['هزینه‌های ماه', data.expenses_month, 'transactions', ''], ['برگشت‌های ماه', data.returns_month || 0, 'return', ''],
    ['سود ناخالص ماه', data.gross_profit_month, 'reports', 'positive'], ['سود خالص ماه', data.net_profit_month ?? data.gross_profit_month, 'reports', 'positive'],
    ['فاکتورهای امروز', data.invoices_today, 'invoice', ''], ['تعداد مشتریان', data.customers_count, 'customers', '']
  ];
  page.innerHTML = `
    <section class="dashboard-hero"><div class="hero-content"><div><div class="hero-eyebrow">CHAW COFFEE · ${escapeHtml(state.meta?.settings?.store_header || BRAND_SLOGANS[0])}<span class="dashboard-date">${formatDate(data.today)}</span></div><h1>سلام ${escapeHtml(state.user?.name || 'مدیر فروشگاه')}، روزت مبارک</h1><p>همه‌چیز برای یک فروش سریع و دقیق آماده است.</p></div><div class="hero-actions"><a class="button primary" href="#/invoice/new">${icon('plus', 18)} صدور فاکتور جدید</a><a class="button secondary" href="#/reports">${icon('reports', 18)} گزارش فروش</a></div></div></section>
    <div class="stats-grid">${stats.map(([label, value, iconName, cls]) => `<article class="card stat-card ${cls}"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon(iconName, 18)}</span></div><div class="stat-value ${['فاکتورهای امروز','تعداد مشتریان'].includes(label) ? 'small-value' : ''}">${['فاکتورهای امروز','تعداد مشتریان'].includes(label) ? formatNumber(value) : money(value)}</div><div class="stat-foot">${label === 'بدهی مشتریان' ? 'مانده قابل دریافت' : label === 'سود ناخالص ماه' ? 'پس از برگشت‌ها و بر اساس بهای تمام‌شده' : label === 'سود خالص ماه' ? 'پس از هزینه‌های جاری' : 'داده زنده از دیتابیس'}</div></article>`).join('')}</div>
    ${dashboardChart(data)}
    <div class="card quick-actions-card" style="margin-bottom:18px"><div class="card-header"><div><h2>میانبرهای عملیات روزانه</h2><p>مسیر کوتاه از ثبت تا دریافت وجه</p></div></div><div class="quick-grid">
      <a class="quick-action" href="#/invoice/new">${icon('invoice', 23)}<span>صدور فاکتور</span></a><a class="quick-action" href="#/customers">${icon('customers', 23)}<span>ثبت مشتری</span></a><a class="quick-action" href="#/products">${icon('products', 23)}<span>ثبت محصول</span></a><a class="quick-action" href="#/transactions?type=receipt">${icon('wallet', 23)}<span>ثبت دریافت وجه</span></a><a class="quick-action" href="#/transactions?type=expense">${icon('transactions', 23)}<span>ثبت هزینه</span></a><a class="quick-action" href="#/reports">${icon('reports', 23)}<span>گزارش فروش</span></a>
    </div></div>
    <div class="dashboard-columns"><section class="card"><div class="card-header"><div><h2>آخرین فاکتورها</h2><p>تازه‌ترین فروش‌های ثبت‌شده</p></div><a href="#/invoices">همه فاکتورها ${icon('arrow', 14)}</a></div>${data.recent_invoices.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>فاکتور</th><th>مشتری</th><th>مبلغ</th><th>وضعیت</th></tr></thead><tbody>${data.recent_invoices.map(invoice => `<tr><td><a class="row-title" href="#/invoice/${invoice.id}">${escapeHtml(invoice.invoice_number)}</a><div class="row-sub">${formatDate(invoice.invoice_date)}</div></td><td>${escapeHtml(invoice.customer_company || invoice.customer_name)}<div class="row-sub">${saleTypeLabel(invoice.sale_type)}</div></td><td>${moneyCell(invoice.total)}</td><td>${statusBadge(invoice.status)}</td></tr>`).join('')}</tbody></table></div>` : emptyState('هنوز فاکتوری ثبت نشده', 'با صدور اولین فاکتور، اینجا نمایش داده می‌شود.', '<a class="button primary small" href="#/invoice/new">صدور فاکتور</a>')}</section>
    <section class="card"><div class="card-header"><div><h2>آخرین تراکنش‌ها</h2><p>دریافت و پرداخت‌ها</p></div><a href="#/transactions">همه تراکنش‌ها ${icon('arrow', 14)}</a></div>${data.recent_transactions.length ? data.recent_transactions.map(transaction => `<div class="list-row"><span class="list-icon ${transaction.type === 'receipt' ? 'green' : 'red'}">${icon(transaction.type === 'receipt' ? 'wallet' : 'transactions', 17)}</span><div class="list-main"><strong>${escapeHtml(transaction.customer_company || transaction.customer_name || transaction.supplier_name || transaction.counterparty || paymentTypeLabel(transaction.type))}</strong><small>${paymentTypeLabel(transaction.type)} · ${formatDate(transaction.transaction_date)}</small></div><span class="list-amount ${transaction.type === 'receipt' ? 'green-text' : 'red-text'}">${transaction.type === 'receipt' ? '+' : '−'} ${formatNumber(transaction.amount)}</span></div>`).join('') : emptyState('تراکنشی ثبت نشده', 'دریافت وجه را از میانبرها ثبت کنید.')}</section></div>
    <div class="dashboard-columns equal"><section class="card"><div class="card-header"><div><h2>مشتریان بدهکار</h2><p>اولویت پیگیری دریافت</p></div><a href="#/customers">مدیریت مشتریان</a></div>${data.debtors.length ? data.debtors.map(customer => `<a class="list-row" href="#/customer/${customer.id}"><span class="avatar">${escapeHtml(customer.name.slice(0, 1))}</span><div class="list-main"><strong>${escapeHtml(customer.company || customer.name)}</strong><small>${escapeHtml(customer.phone || 'بدون شماره تماس')}</small></div><span class="list-amount red-text">${money(customer.balance)}</span></a>`).join('') : emptyState('بدهی معوقی وجود ندارد', 'همه حساب‌ها تسویه هستند.')}</section>
    <section class="card"><div class="card-header"><div><h2>محصولات کم‌موجود</h2><p>برای سفارش مجدد آماده شوید</p></div><a href="#/stock">مدیریت موجودی</a></div>${data.low_stock.length ? data.low_stock.map(product => `<a class="list-row" href="#/stock"><span class="list-icon red">${icon('box', 17)}</span><div class="list-main"><strong>${escapeHtml(product.name)}</strong><small>حداقل: ${formatNumber(product.min_stock)} ${unitLabel(product.unit)}</small></div><span class="list-amount red-text">${formatNumber(product.stock)} ${unitLabel(product.unit)}</span></a>`).join('') : emptyState('موجودی‌ها در وضعیت خوبی هستند', 'هشدار کمبود موجودی نمایش داده نمی‌شود.')}</section></div>`;
}

// ---------- Product management ----------
export async function openProductModal(product = null, onSaved = null) {
  const categories = await api('/api/categories');
  const editing = Boolean(product); const value = key => escapeHtml(product?.[key] ?? '');
  openModal({ title: editing ? 'ویرایش محصول' : 'تعریف محصول جدید', wide: true, submitLabel: editing ? 'ذخیره تغییرات' : 'تعریف محصول', body: `
    <div class="form-grid"><div class="field"><label class="required">نام محصول</label><input name="name" value="${value('name')}" required placeholder="مثلاً قهوه عربیکا"></div><div class="field"><label>کد محصول</label><input name="code" value="${value('code')}" placeholder="خودکار ساخته می‌شود"></div>
    <div class="field"><label>دسته‌بندی</label><select name="category_id"><option value="">بدون دسته‌بندی</option>${categories.map(category => `<option value="${category.id}" ${String(product?.category_id) === String(category.id) ? 'selected' : ''}>${escapeHtml(category.name)}</option>`).join('')}</select></div>
    <div class="field"><label>نوع محصول</label><select name="type">${[['bean','دانه قهوه'],['ground','آسیاب‌شده'],['espresso','اسپرسو'],['turkish','ترک'],['french','فرانسه'],['blend','ترکیبی'],['other','سایر']].map(([v,l]) => `<option value="${v}" ${product?.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label>واحد اندازه‌گیری</label><select name="unit">${[['kg','کیلوگرم'],['g','گرم'],['package','بسته'],['count','عدد']].map(([v,l]) => `<option value="${v}" ${product?.unit === v || (!product && v === 'kg') ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label>حداقل موجودی</label><input name="min_stock" type="number" step="any" value="${value('min_stock') || 0}"></div>
    <div class="field"><label>قیمت خرید (${currencyLabel()})</label><input name="purchase_price" type="number" min="0" value="${value('purchase_price') || 0}" required></div><div class="field"><label>قیمت فروش عمده (${currencyLabel()})</label><input name="wholesale_price" type="number" min="0" value="${value('wholesale_price') || 0}" required></div>
    <div class="field"><label>قیمت فروش خرده (${currencyLabel()})</label><input name="retail_price" type="number" min="0" value="${value('retail_price') || 0}" required></div><div class="field"><label>تصویر محصول (آدرس اختیاری)</label><input name="image_url" value="${value('image_url')}" placeholder="https://…"></div>
    ${editing ? '' : '<div class="field full"><label>موجودی اولیه</label><input name="stock" type="number" step="any" value="0"><div class="field-hint">این مقدار یک گردش موجودی اولیه می‌سازد.</div></div>'}
    <div class="field full"><label>توضیحات</label><textarea name="description">${value('description')}</textarea></div></div>`, onSubmit: async (form, data) => {
    await api(editing ? `/api/products/${product.id}` : '/api/products', { method: editing ? 'PUT' : 'POST', body: data }); toast(editing ? 'محصول به‌روزرسانی شد.' : 'محصول تعریف شد.'); onSaved?.(); refresh();
  } });
}
async function openPriceHistory(id) {
  const history = await api(`/api/products/${id}/history`);
  openModal({ title: 'تاریخچه قیمت محصول', hideSubmit: true, body: history.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>فیلد</th><th>قبلی</th><th>جدید</th><th>تاریخ</th></tr></thead><tbody>${history.map(item => `<tr><td>${({purchase_price:'قیمت خرید',wholesale_price:'قیمت عمده',retail_price:'قیمت خرده'})[item.field] || item.field}</td><td>${money(item.old_value)}</td><td>${money(item.new_value)}</td><td>${formatDate(item.changed_at)}</td></tr>`).join('')}</tbody></table></div>` : emptyState('تغییری ثبت نشده', 'با تغییر قیمت‌ها، سابقه اینجا ذخیره می‌شود.') });
}
export async function renderProducts(page) {
  page.innerHTML = loadingState(); const [products, categories] = await Promise.all([api('/api/products'), api('/api/categories')]);
  page.innerHTML = `${pageHeader('محصولات قهوه', 'قیمت عمده و خرده مستقل، موجودی و تاریخچه قیمت', `<button class="button primary" id="add-product">${icon('plus', 17)} محصول جدید</button>`)}
    <div class="toolbar"><div class="search-box">${icon('search', 18)}<input id="product-search" placeholder="جستجوی نام یا کد محصول…"></div><select class="select-inline" id="product-category"><option value="">همه دسته‌بندی‌ها</option>${categories.map(category => `<option value="${category.id}">${escapeHtml(category.name)}</option>`).join('')}</select><label class="checkbox-row"><input type="checkbox" id="product-low"> فقط کم‌موجود</label><span class="spacer"></span><span class="muted small">${formatNumber(products.length)} محصول</span></div><section class="card" id="products-card"></section>`;
  const card = $('#products-card', page); let current = products;
  const draw = rows => { card.innerHTML = rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>محصول</th><th>دسته‌بندی</th><th>قیمت عمده</th><th>قیمت خرده</th><th>موجودی</th><th>عملیات</th></tr></thead><tbody>${rows.map(product => `<tr><td><div class="row-title">${escapeHtml(product.name)}</div><div class="row-sub num">${escapeHtml(product.code)} · ${unitLabel(product.unit)}</div></td><td>${escapeHtml(product.category_name || '—')}</td><td>${moneyCell(product.wholesale_price)}</td><td>${moneyCell(product.retail_price)}</td><td><span class="${isLowStock(product) ? 'red-text bold' : ''}">${formatNumber(product.stock)} ${unitLabel(product.unit)}</span>${isLowStock(product) ? '<div class="row-sub red-text">کم‌موجود</div>' : ''}</td><td>${actions([iconAction('edit','ویرایش','edit-product',product.id),iconAction('clock','تاریخچه قیمت','history-product',product.id),iconAction('stock','اصلاح موجودی','stock-product',product.id),iconAction('trash','حذف','delete-product',product.id,'danger')])}</td></tr>`).join('')}</tbody></table></div>` : emptyState('محصولی پیدا نشد', 'جستجو را تغییر دهید یا محصول جدیدی تعریف کنید.', '<button class="button primary small" id="empty-add-product">تعریف محصول</button>'); };
  draw(current);
  const load = debounce(async () => { const q = $('#product-search', page).value; const category = $('#product-category', page).value; const low = $('#product-low', page).checked; current = await api(`/api/products?q=${encodeURIComponent(q)}&category=${category}&low=${low ? 1 : 0}`); draw(current); }, 250);
  $('#product-search', page).addEventListener('input', load); $('#product-category', page).addEventListener('change', load); $('#product-low', page).addEventListener('change', load);
  $('#add-product', page).onclick = () => openProductModal(); card.addEventListener('click', event => { if (event.target.closest('#empty-add-product')) openProductModal(); });
  bindActions(page, {
    'edit-product': async id => openProductModal(current.find(item => String(item.id) === String(id))),
    'history-product': id => openPriceHistory(id),
    'stock-product': id => openStockModal(current.find(item => String(item.id) === String(id))),
    'delete-product': async id => { const product = current.find(item => String(item.id) === String(id)); if (await confirmAction(`محصول «${product.name}» غیرفعال شود؟ سابقه فاکتورها حفظ می‌شود.`, 'غیرفعال کردن')) { await api(`/api/products/${id}`, { method: 'DELETE' }); toast('محصول غیرفعال شد.'); refresh(); } }
  });
}

// ---------- Customer management ----------
export async function openCustomerModal(customer = null, onSaved = null, shouldRefresh = true) {
  const editing = Boolean(customer); const value = key => escapeHtml(customer?.[key] ?? '');
  openModal({ title: editing ? 'ویرایش مشتری' : 'ثبت مشتری جدید', wide: true, submitLabel: editing ? 'ذخیره تغییرات' : 'ثبت مشتری', body: `<div class="form-grid"><div class="field"><label class="required">نام و نام خانوادگی</label><input name="name" value="${value('name')}" required></div><div class="field"><label>نام فروشگاه یا شرکت</label><input name="company" value="${value('company')}"></div><div class="field"><label>شماره موبایل</label><input name="phone" value="${value('phone')}" dir="ltr" placeholder="۰۹۱۲۳۴۵۶۷۸۹"></div><div class="field"><label>شماره تماس دوم</label><input name="phone2" value="${value('phone2')}" dir="ltr"></div><div class="field full"><label>آدرس</label><input name="address" value="${value('address')}"></div><div class="field"><label>نوع مشتری</label><select name="type"><option value="retail" ${customer?.type !== 'wholesale' ? 'selected' : ''}>خرده</option><option value="wholesale" ${customer?.type === 'wholesale' ? 'selected' : ''}>عمده</option></select></div><div class="field"><label>توضیحات</label><input name="notes" value="${value('notes')}"></div></div>`, onSubmit: async (form, data) => { const saved = await api(editing ? `/api/customers/${customer.id}` : '/api/customers', { method: editing ? 'PUT' : 'POST', body: data }); toast(editing ? 'مشتری به‌روزرسانی شد.' : 'مشتری ثبت شد.'); onSaved?.(saved); if (shouldRefresh) refresh(); } });
}
export async function renderCustomers(page) {
  page.innerHTML = loadingState(); let customers = await api('/api/customers');
  page.innerHTML = `${pageHeader('مشتریان', 'حساب هر مشتری بر اساس فاکتور و دریافت واقعی محاسبه می‌شود', `<button class="button primary" id="add-customer">${icon('plus', 17)} مشتری جدید</button>`)}<div class="toolbar"><div class="search-box">${icon('search', 18)}<input id="customer-search" placeholder="جستجو بر اساس نام، فروشگاه یا موبایل…"></div><span class="spacer"></span><span class="muted small">${formatNumber(customers.length)} مشتری</span></div><section class="card" id="customers-card"></section>`;
  const card = $('#customers-card', page);
  const draw = rows => { card.innerHTML = rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>مشتری</th><th>تماس</th><th>نوع</th><th>مجموع خرید</th><th>مانده بدهی</th><th>عملیات</th></tr></thead><tbody>${rows.map(customer => `<tr><td><a class="row-title" href="#/customer/${customer.id}">${escapeHtml(customer.company || customer.name)}</a><div class="row-sub">${escapeHtml(customer.name)}</div></td><td><span class="num">${escapeHtml(customer.phone || '—')}</span></td><td><span class="tag">${saleTypeLabel(customer.type)}</span></td><td>${moneyCell(customer.total_purchases)}</td><td><span class="${customer.balance > 0 ? 'red-text bold' : 'green-text'}">${money(customer.balance)}</span></td><td>${actions([iconAction('eye','مشاهده حساب','view-customer',customer.id),iconAction('edit','ویرایش','edit-customer',customer.id),iconAction('wallet','ثبت دریافت','receive-customer',customer.id),iconAction('trash','حذف','delete-customer',customer.id,'danger')])}</td></tr>`).join('')}</tbody></table></div>` : emptyState('مشتری‌ای پیدا نشد', 'مشتری جدید ثبت کنید تا فاکتور صادر کنید.', '<button class="button primary small" id="empty-add-customer">ثبت مشتری</button>'); };
  draw(customers); $('#customer-search', page).addEventListener('input', debounce(async event => { const q = event.target.value; customers = await api(`/api/customers?q=${encodeURIComponent(q)}`); draw(customers); }, 250)); $('#add-customer', page).onclick = () => openCustomerModal(); card.addEventListener('click', event => { if (event.target.closest('#empty-add-customer')) openCustomerModal(); });
  bindActions(page, { 'view-customer': id => go(`#/customer/${id}`), 'edit-customer': id => openCustomerModal(customers.find(item => String(item.id) === String(id))), 'receive-customer': id => openPaymentModal('receipt', customers.find(item => String(item.id) === String(id))), 'delete-customer': async id => { if (await confirmAction('این مشتری حذف شود؟ مشتریان دارای سابقه مالی قابل حذف نیستند.', 'حذف مشتری')) { await api(`/api/customers/${id}`, { method: 'DELETE' }); toast('مشتری حذف شد.'); refresh(); } } });
}

// ---------- Customer account and financial entry ----------
export async function renderCustomer(page, id) {
  page.innerHTML = loadingState(); const customer = await api(`/api/customers/${id}`);
  page.innerHTML = `${pageHeader(customer.company || customer.name, `${customer.name} · ${saleTypeLabel(customer.type)} · ${customer.phone || 'بدون تلفن'}`, `<button class="button secondary" id="edit-customer-detail">${icon('edit', 16)} ویرایش</button><button class="button primary" id="statement-pdf">${icon('pdf', 16)} صورتحساب PDF</button>`)}
    <div class="action-bar"><button class="button success-soft" id="receive-debt">${icon('wallet', 17)} ثبت دریافت بابت بدهی</button><button class="button secondary" id="customer-sms">${icon('sms', 17)} یادآوری پیامکی</button><a class="button ghost" href="#/customers">${icon('arrow', 16)} بازگشت به مشتریان</a></div>
    <div class="detail-grid"><div class="detail-item"><small>مجموع خرید</small><strong>${money(customer.total_purchases)}</strong></div><div class="detail-item"><small>مجموع پرداختی</small><strong class="positive">${money(customer.total_paid)}</strong></div><div class="detail-item"><small>مانده بدهی</small><strong class="${customer.balance > 0 ? 'negative' : 'positive'}">${money(customer.balance)}</strong></div><div class="detail-item"><small>تعداد فاکتورها</small><strong>${formatNumber(customer.invoices.length)}</strong></div></div>
    <div class="dashboard-columns"><section class="card"><div class="card-header"><div><h2>گردش حساب</h2><p>فاکتورها و تراکنش‌های واقعی مشتری</p></div></div>${customer.ledger.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>تاریخ</th><th>شرح</th><th>بدهکار</th><th>بستانکار</th><th>مانده</th></tr></thead><tbody>${customer.ledger.map(entry => `<tr><td>${formatDate(entry.date)}</td><td>${escapeHtml(entry.description)}</td><td>${entry.debit ? moneyCell(entry.debit) : '—'}</td><td>${entry.credit ? moneyCell(entry.credit) : '—'}</td><td><strong>${money(entry.balance)}</strong></td></tr>`).join('')}</tbody></table></div>` : emptyState('گردش حسابی وجود ندارد', 'با صدور فاکتور یا ثبت دریافت، گردش حساب ساخته می‌شود.')}</section>
    <section class="card"><div class="card-header"><div><h2>اطلاعات تماس</h2><p>برای پیگیری و ارسال صورتحساب</p></div></div><div class="setting-row"><div><label>موبایل</label><small class="num">${escapeHtml(customer.phone || 'ثبت نشده')}</small></div>${icon('sms', 20)}</div><div class="setting-row"><div><label>تماس دوم</label><small class="num">${escapeHtml(customer.phone2 || 'ثبت نشده')}</small></div>${icon('user', 20)}</div><div class="setting-row"><div><label>آدرس</label><small>${escapeHtml(customer.address || 'ثبت نشده')}</small></div>${icon('box', 20)}</div><div class="setting-row"><div><label>توضیحات</label><small>${escapeHtml(customer.notes || '—')}</small></div></div></section></div>
    <section class="card"><div class="card-header"><div><h2>فاکتورهای قبلی</h2><p>همه اسناد این مشتری</p></div><a href="#/invoice/new">فاکتور جدید</a></div>${customer.invoices.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>شماره</th><th>تاریخ</th><th>نوع</th><th>مبلغ نهایی</th><th>پرداخت‌شده</th><th>مانده</th><th></th></tr></thead><tbody>${customer.invoices.map(invoice => `<tr><td><a class="row-title" href="#/invoice/${invoice.id}">${escapeHtml(invoice.invoice_number)}</a></td><td>${formatDate(invoice.invoice_date)}</td><td>${invoice.kind === 'return' ? 'برگشت' : saleTypeLabel(invoice.sale_type)}</td><td>${moneyCell(invoice.total)}</td><td>${moneyCell(invoice.paid)}</td><td>${moneyCell(invoice.balance)}</td><td><a class="button ghost small" href="#/invoice/${invoice.id}">مشاهده</a></td></tr>`).join('')}</tbody></table></div>` : emptyState('فاکتوری برای این مشتری ثبت نشده است')}</section>`;
  $('#edit-customer-detail', page).onclick = () => openCustomerModal(customer); $('#receive-debt', page).onclick = () => openPaymentModal('receipt', customer); $('#statement-pdf', page).onclick = () => downloadFile(`/api/customers/${id}/statement.pdf?download=1`, `statement-${id}.pdf`).catch(error => toast(error.message, 'error'));
  $('#customer-sms', page).onclick = async () => { try { const result = await api(`/api/customers/${id}/sms`, { method: 'POST', body: {} }); toast('پیامک یادآوری ارسال شد.'); } catch (error) { toast(error.message, 'error'); } };
}

export async function openPaymentModal(type = 'receipt', customer = null, payment = null) {
  const [customers, suppliers] = await Promise.all([api('/api/customers'), api('/api/suppliers')]);
  const isExpense = type === 'expense' || payment?.type === 'expense'; const editing = Boolean(payment); const item = payment || {};
  const selectedCustomer = customer && typeof customer === 'object' ? customer.id : (customer || item.customer_id); const selectedSupplier = item.supplier_id;
  const categories = isExpense ? [['shipping','حمل'],['packaging','بسته‌بندی'],['rent','اجاره'],['salary','حقوق'],['marketing','بازاریابی'],['other','سایر هزینه‌ها']] : type === 'supplier' ? [['purchase','خرید مواد اولیه'],['supplier','پرداخت به تأمین‌کننده']] : [['debt','دریافت بابت بدهی'],['advance','دریافت علی‌الحساب']];
  const form = openModal({ title: editing ? 'ویرایش تراکنش' : isExpense ? 'ثبت هزینه جدید' : type === 'supplier' ? 'پرداخت به تأمین‌کننده' : type === 'refund' ? 'بازپرداخت به مشتری' : 'ثبت دریافت وجه', wide: true, submitLabel: editing ? 'ذخیره تغییرات' : 'ثبت تراکنش', body: `<div class="form-grid">
    ${isExpense || type === 'supplier' ? `<div class="field"><label>${isExpense ? 'طرف حساب / توضیح' : 'تأمین‌کننده'}</label>${isExpense ? `<input name="counterparty" value="${escapeHtml(item.counterparty || '')}" placeholder="مثلاً شرکت حمل">` : `<select name="supplier_id"><option value="">انتخاب تأمین‌کننده…</option>${suppliers.map(supplier => `<option value="${supplier.id}" ${String(selectedSupplier) === String(supplier.id) ? 'selected' : ''}>${escapeHtml(supplier.name)}</option>`).join('')}</select>`}</div>` : `<div class="field"><label class="required">مشتری</label><select name="customer_id" required>${customerOptions(customers, selectedCustomer)}</select></div>`}
    ${!isExpense && type !== 'supplier' ? `<div class="field full" id="payment-customer-debt"><div class="field-hint">مانده فعلی مشتری: <strong id="payment-customer-debt-value">—</strong></div></div>` : ''}
    <div class="field"><label class="required">مبلغ (${currencyLabel()})</label><input name="amount" type="number" min="1" value="${escapeHtml(item.amount || '')}" required></div>
    <div class="field"><label>تاریخ</label>${transactionDateInput(item.transaction_date)}</div><div class="field"><label>روش پرداخت</label><select name="method">${[['cash','نقدی'],['card','کارت‌خوان'],['transfer','انتقال بانکی']].map(([v,l]) => `<option value="${v}" ${item.method === v || (!item.method && v === 'cash') ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label>دسته تراکنش</label><select name="category">${categories.map(([v,l]) => `<option value="${v}" ${item.category === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="field"><label>شماره پیگیری</label><input name="reference" value="${escapeHtml(item.reference || '')}" dir="ltr"></div>
    <div class="field full"><label>توضیحات</label><textarea name="notes">${escapeHtml(item.notes || '')}</textarea></div></div>`, onSubmit: async (form, data) => {
    if (isExpense) {
      const isExpenseRecord = payment && Object.prototype.hasOwnProperty.call(payment, 'payment_id');
      const endpoint = editing ? (isExpenseRecord ? `/api/expenses/${payment.id}` : `/api/payments/${payment.id}`) : '/api/expenses';
      await api(endpoint, { method: editing ? 'PUT' : 'POST', body: data });
    } else await api(editing ? `/api/payments/${payment.id}` : '/api/payments', { method: editing ? 'PUT' : 'POST', body: { ...data, type: payment?.type || type } });
    toast(editing ? 'تراکنش به‌روزرسانی شد.' : 'تراکنش ثبت شد. مانده حساب به‌صورت خودکار به‌روز شد.'); refresh();
  } });
  if (!isExpense && type !== 'supplier') {
    const updateDebt = () => {
      const customerId = form.querySelector('[name=customer_id]')?.value || selectedCustomer;
      const selected = customers.find(item => String(item.id) === String(customerId));
      const balance = Number(selected?.balance ?? customer?.balance ?? 0) || 0;
      const value = $('#payment-customer-debt-value', form);
      if (value) value.textContent = `${money(balance)} · ${balance > 0 ? 'بدهکار' : 'تسویه'}`;
    };
    form.querySelector('[name=customer_id]')?.addEventListener('change', updateDebt);
    updateDebt();
  }
}

export async function openStockModal(product, movement = null) {
  if (!product) return toast('ابتدا یک محصول انتخاب کنید.', 'error'); const suppliers = await api('/api/suppliers');
  openModal({ title: `اصلاح موجودی · ${product.name}`, wide: true, submitLabel: 'ثبت گردش موجودی', body: `<input type="hidden" name="product_id" value="${product.id}"><div class="form-grid"><div class="field"><label>عملیات</label><select name="operation"><option value="add">افزایش موجودی</option><option value="remove">کاهش موجودی</option><option value="set">تنظیم موجودی فعلی</option></select></div><div class="field"><label class="required">مقدار</label><input name="quantity" type="number" step="any" min="0" required></div><div class="field"><label>واحد</label><select name="unit">${[['kg','کیلوگرم'],['g','گرم'],['package','بسته'],['count','عدد']].map(([v,l]) => `<option value="${v}" ${product.unit === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="field"><label>دلیل</label><select name="reason"><option value="purchase">خرید مواد اولیه</option><option value="opening">موجودی اولیه</option><option value="adjustment">اصلاح موجودی</option><option value="waste">ضایعات</option></select></div><div class="field"><label>تاریخ</label>${transactionDateInput()}</div><div class="field"><label>هزینه واحد خرید (اختیاری)</label><input name="unit_cost" type="number" min="0" placeholder="برای ثبت پرداخت تأمین‌کننده"></div><div class="field"><label>تأمین‌کننده (اختیاری)</label><select name="supplier_id"><option value="">بدون تأمین‌کننده</option>${suppliers.map(supplier => `<option value="${supplier.id}">${escapeHtml(supplier.name)}</option>`).join('')}</select></div><div class="field full"><label>توضیحات</label><textarea name="notes">${movement ? escapeHtml(movement.notes || '') : ''}</textarea></div></div><div class="field-hint">موجودی فعلی: ${formatNumber(product.stock)} ${unitLabel(product.unit)}. تمام تغییرات در گردش کالا ثبت می‌شود.</div>`, onSubmit: async (form, data) => { await api('/api/stock/adjust', { method: 'POST', body: data }); toast('گردش موجودی ثبت شد.'); refresh(); } });
}

// ---------- Invoice list, composer and document ----------
export async function renderInvoices(page) {
  page.innerHTML = loadingState(); let invoices = await api('/api/invoices');
  page.innerHTML = `${pageHeader('فاکتورها', 'صدور، ویرایش، برگشت و ارسال اسناد فروش', `<a class="button primary" href="#/invoice/new">${icon('plus', 17)} فاکتور جدید</a>`)}<div class="toolbar"><div class="search-box">${icon('search', 18)}<input id="invoice-search" placeholder="جستجوی شماره فاکتور یا مشتری…"></div><select class="select-inline" id="invoice-status"><option value="">همه وضعیت‌ها</option><option value="issued">ثبت‌شده</option><option value="draft">پیش‌نویس</option><option value="void">ابطال‌شده</option></select><select class="select-inline" id="invoice-type"><option value="">همه فروش‌ها</option><option value="wholesale">عمده</option><option value="retail">خرده</option></select><span class="spacer"></span><span class="muted small">${formatNumber(invoices.length)} سند</span></div><section class="card" id="invoices-card"></section>`;
  const card = $('#invoices-card', page); let current = invoices;
  const draw = rows => { card.innerHTML = rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>شماره فاکتور</th><th>مشتری</th><th>تاریخ</th><th>نوع فروش</th><th>مبلغ نهایی</th><th>مانده</th><th>وضعیت</th><th>عملیات</th></tr></thead><tbody>${rows.map(invoice => `<tr><td><a class="row-title" href="#/invoice/${invoice.id}">${escapeHtml(invoice.invoice_number)}</a><div class="row-sub">${invoice.kind === 'return' ? 'برگشت از فروش' : invoice.is_proforma ? 'پیش‌فاکتور' : ''}</div></td><td>${escapeHtml(invoice.customer_company || invoice.customer_name)}</td><td>${formatDate(invoice.invoice_date)}</td><td><span class="tag">${saleTypeLabel(invoice.sale_type)}</span></td><td>${moneyCell(invoice.total)}</td><td><span class="${invoice.balance > 0 ? 'red-text' : 'green-text'}">${money(invoice.balance)}</span></td><td>${statusBadge(invoice.status)}</td><td>${actions([iconAction('eye','مشاهده','view-invoice',invoice.id),iconAction('edit','ویرایش','edit-invoice',invoice.id),iconAction('pdf','دریافت PDF','pdf-invoice',invoice.id),iconAction('copy','کپی فاکتور','copy-invoice',invoice.id),iconAction('share','ارسال PDF','share-invoice',invoice.id)])}</td></tr>`).join('')}</tbody></table></div>` : emptyState('فاکتوری پیدا نشد', 'فیلترها را تغییر دهید یا اولین فاکتور را صادر کنید.', '<a class="button primary small" href="#/invoice/new">صدور فاکتور</a>'); };
  draw(current);
  const load = debounce(async () => { const params = new URLSearchParams(); if ($('#invoice-search', page).value) params.set('q', $('#invoice-search', page).value); if ($('#invoice-status', page).value) params.set('status', $('#invoice-status', page).value); if ($('#invoice-type', page).value) params.set('sale_type', $('#invoice-type', page).value); current = await api(`/api/invoices?${params}`); draw(current); }, 250);
  ['#invoice-search','#invoice-status','#invoice-type'].forEach(selector => { const element = $(selector, page); element.addEventListener(selector === '#invoice-search' ? 'input' : 'change', load); });
  bindActions(page, {
    'view-invoice': id => go(`#/invoice/${id}`), 'edit-invoice': id => go(`#/invoice/${id}/edit`),
    'pdf-invoice': async id => { await downloadFile(`/api/invoices/${id}/pdf?download=1`, `invoice-${id}.pdf`); toast('PDF واقعی فاکتور دانلود شد.'); },
    'copy-invoice': async id => { const copy = await api(`/api/invoices/${id}/copy`, { method: 'POST', body: {} }); toast('کپی پیش‌فاکتور ساخته شد.'); go(`#/invoice/${copy.id}/edit`); },
    'share-invoice': async (id, button) => {
      if (!current.some(item => String(item.id) === String(id))) return;
      try { const invoice = await api(`/api/invoices/${id}`); await openInvoiceShare(invoice, { button }); }
      catch (error) { toast(error.message, 'error'); }
    }
  });
}

function invoiceItemRow(item, products) {
  const selected = item.product_id || ''; const product = products.find(p => String(p.id) === String(selected));
  return `<div class="invoice-item-row" data-row><div class="item-product"><label>محصول</label><select name="product_id" required>${productOptions(products, selected)}</select></div><div><label>مقدار</label><input name="quantity" type="number" step="any" min="0.001" value="${escapeHtml(item.quantity || '')}" required></div><div><label>واحد</label><select name="unit">${[['kg','kg'],['g','g'],['package','بسته'],['count','عدد']].map(([v,l]) => `<option value="${v}" ${item.unit === v || (!item.unit && product?.unit === v) ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div><label>قیمت واحد</label><input name="unit_price" type="number" min="0" value="${escapeHtml(item.unit_price || '')}" placeholder="خودکار"></div><button type="button" class="icon-button remove-item" data-remove-row title="حذف ردیف">${icon('close', 16)}</button><div class="invoice-item-meta"><span>تخفیف ردیف: <input name="discount" type="number" min="0" value="${escapeHtml(item.discount || 0)}" style="width:90px;padding:4px 6px;font-size:10px"></span><span class="line-total">مبلغ ردیف: ۰</span></div></div>`;
}
function jsNumber(value) {
  const normalized = String(value ?? '')
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[,\s]/g, '');
  const number = Number(normalized);
  return Number.isFinite(number) ? number : 0;
}
function jsConvert(quantity, from, to) { if (from === to) return Number(quantity); const mass = { kg: 1000, g: 1 }; if (mass[from] && mass[to]) return Number(quantity) * mass[from] / mass[to]; return Number(quantity); }
function jsPrice(product, unit, saleType) { const base = saleType === 'wholesale' ? Number(product.wholesale_price) : Number(product.retail_price); return Math.round(base * jsConvert(1, unit, product.unit)); }
function productPickerCard(product, saleType) {
  const price = jsPrice(product, product.unit, saleType);
  return `<article class="product-picker-card" data-product-id="${product.id}"><div><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.code || '')} · ${escapeHtml(product.category_name || 'بدون دسته‌بندی')}</small><small>${money(price)} · موجودی ${formatNumber(product.stock)} ${unitLabel(product.unit)}</small></div><button type="button" class="button secondary" data-add-product="${product.id}" aria-label="افزودن ${escapeHtml(product.name)} به فاکتور">${icon('plus', 15)} افزودن</button></article>`;
}

export async function renderInvoiceForm(page, id = null) {
  page.innerHTML = loadingState(); const [products, customers, categories] = await Promise.all([api('/api/products'), api('/api/customers'), api('/api/categories').catch(() => [])]); const invoice = id ? await api(`/api/invoices/${id}`) : null;
  const editing = Boolean(invoice); const isIssued = invoice?.status === 'issued'; const items = invoice?.items?.length ? invoice.items : [{}];
  page.innerHTML = `${pageHeader(editing ? `ویرایش ${invoice.invoice_number}` : 'صدور فاکتور جدید', 'در کمتر از یک دقیقه مشتری و کالا را انتخاب کنید و فاکتور را ثبت کنید', `<a class="button secondary" href="#/invoices">${icon('arrow', 16)} بازگشت</a>`)}
  <form id="invoice-form"><div class="invoice-layout"><div><section class="card invoice-form-card"><div class="invoice-section"><div class="section-title"><span class="step">۱</span><div><h2>مشتری و نوع فروش</h2><p>مشتری موجود را انتخاب یا سریع ثبت کنید</p></div></div><div class="form-grid"><div class="field"><label class="required">مشتری</label><div style="display:flex;gap:7px"><select name="customer_id" required>${customerOptions(customers, invoice?.customer_id)}</select><button type="button" class="button secondary" id="quick-customer" title="ثبت سریع مشتری">${icon('plus', 17)}</button></div></div><div class="field"><label>نوع فروش</label><div class="radio-cards"><label class="radio-card"><input type="radio" name="sale_type" value="retail" ${invoice?.sale_type !== 'wholesale' ? 'checked' : ''}><span>${icon('user', 16)} خرده</span></label><label class="radio-card"><input type="radio" name="sale_type" value="wholesale" ${invoice?.sale_type === 'wholesale' ? 'checked' : ''}><span>${icon('customers', 16)} عمده</span></label></div></div><div class="field"><label>تاریخ شمسی</label>${dateInput(invoice?.invoice_date ? formatDate(invoice.invoice_date) : todayJalali())}</div><div class="field"><label class="checkbox-row"><input type="checkbox" name="is_proforma" ${invoice?.is_proforma ? 'checked' : ''} ${isIssued ? 'disabled' : ''}> ذخیره به‌صورت پیش‌فاکتور (بدون اثر انبار)</label></div></div></div>
  <div class="invoice-section"><div class="section-title"><span class="step">۲</span><div><h2>محصولات فاکتور</h2><p>قیمت واحد بر اساس نوع فروش پیشنهاد می‌شود و قابل ویرایش است</p></div><button type="button" class="button ghost small" id="add-item">${icon('plus', 15)} افزودن ردیف</button></div><details class="product-picker" id="product-picker" open><summary class="product-picker-summary"><div><strong>انتخاب سریع کالا</strong><small>جست‌وجو، دسته‌بندی و افزودن به ردیف‌های فاکتور</small></div><span class="small muted">${icon('products', 18)}</span></summary><div class="product-picker-content"><div class="product-picker-controls"><div class="search-box">${icon('search', 18)}<input id="product-picker-search" type="search" placeholder="جست‌وجوی کالا یا کد…" autocomplete="off"></div><button type="button" class="button secondary small" id="product-picker-clear">پاک کردن</button></div><div class="product-category-filter" id="product-category-filter" aria-label="دسته‌بندی کالاها"><button type="button" class="category-chip active" data-picker-category="">همه کالاها</button>${categories.map(category => `<button type="button" class="category-chip" data-picker-category="${category.id}">${escapeHtml(category.name)}</button>`).join('')}</div><div class="product-picker-grid" id="product-picker-grid"></div></div></details><div class="invoice-cart-meta"><span>اقلام انتخاب‌شده: <strong id="invoice-item-count">۰</strong></span><span>مبلغ جاری: <strong id="invoice-cart-total">${money(0)}</strong></span></div><div class="invoice-items" id="invoice-items">${items.map(item => invoiceItemRow(item, products)).join('')}</div></div>
  <div class="invoice-section"><div class="section-title"><span class="step">۳</span><div><h2>تسویه و توضیحات</h2><p>پرداخت واقعی یک تراکنش مالی می‌سازد</p></div></div><div class="form-grid"><div class="field"><label for="invoice-header-discount">تخفیف کلی (${currencyLabel()})</label><input id="invoice-header-discount" name="discount" type="number" min="0" value="${escapeHtml(invoice?.header_discount || 0)}"></div><div class="field"><label>هزینه حمل (${currencyLabel()})</label><input name="shipping" type="number" min="0" value="${escapeHtml(invoice?.shipping || 0)}"></div><div class="field"><label>مبلغ پرداخت‌شده (${currencyLabel()})</label><input name="paid" type="number" min="0" value="${escapeHtml(invoice?.paid || 0)}"></div><div class="field"><label>روش پرداخت</label><select name="payment_method">${[['cash','نقدی'],['card','کارت‌خوان'],['transfer','انتقال بانکی']].map(([v,l]) => `<option value="${v}" ${invoice?.payment_method === v || (!invoice?.payment_method && v === 'cash') ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="field"><label>دسته دریافت</label><select name="payment_category"><option value="debt">بابت بدهی فاکتور</option><option value="advance">علی‌الحساب</option></select></div><div class="field full"><label>توضیحات فاکتور</label><textarea name="notes">${escapeHtml(invoice?.notes || '')}</textarea></div></div></div></section></div>
  <aside class="card invoice-summary"><div class="card-header"><div><h2>خلاصه فاکتور</h2><p>محاسبه خودکار و زنده</p></div>${icon('invoice', 22)}</div><div class="summary-lines"><div class="summary-line"><span>جمع محصولات</span><strong id="sum-subtotal">${money(0)}</strong></div><div class="summary-line"><span>تخفیف‌ها</span><strong id="sum-discount">${money(0)}</strong></div><div class="summary-line"><span>هزینه حمل</span><strong id="sum-shipping">${money(0)}</strong></div><div class="summary-line total"><span>مبلغ نهایی</span><strong id="sum-total">${money(0)}</strong></div><div class="summary-line"><span>پرداخت‌شده</span><strong id="sum-paid">${money(0)}</strong></div><div class="summary-line balance"><span>مانده بدهی</span><strong id="sum-balance">${money(0)}</strong></div></div><div class="field-hint">با ثبت فاکتور قطعی، موجودی کالا و حساب مشتری در یک تراکنش به‌روز می‌شوند.</div><div style="display:flex;flex-direction:column;gap:8px;margin-top:18px">${!isIssued ? `<button type="submit" class="button secondary full" name="intent" value="draft">${icon('copy', 16)} ذخیره پیش‌نویس</button>` : ''}<button type="submit" class="button primary full" name="intent" value="issued">${icon('check', 17)} ${editing ? 'ذخیره تغییرات' : 'ثبت نهایی فاکتور'}</button></div></aside></div></form>`;
  const form = $('#invoice-form', page); const itemsContainer = $('#invoice-items', page);
  const selectedSaleType = () => form.querySelector('[name=sale_type]:checked')?.value || 'retail';
  const pickerGrid = $('#product-picker-grid', form); const pickerSearch = $('#product-picker-search', form);
  let pickerCategory = '';
  const renderPicker = () => {
    if (!pickerGrid) return;
    const query = (pickerSearch?.value || '').trim().toLowerCase();
    const filtered = products.filter(product => {
      const matchesCategory = !pickerCategory || String(product.category_id) === String(pickerCategory);
      const matchesQuery = !query || [product.name, product.code, product.category_name].some(value => String(value || '').toLowerCase().includes(query));
      return matchesCategory && matchesQuery;
    });
    pickerGrid.innerHTML = filtered.length ? filtered.map(product => productPickerCard(product, selectedSaleType())).join('') : '<div class="product-picker-empty">کالایی با این جست‌وجو یا دسته‌بندی پیدا نشد.</div>';
  };
  const addProduct = product => {
    if (!product) return;
    const rows = $$('.invoice-item-row', itemsContainer);
    if (rows.length === 1 && !rows[0].querySelector('[name=product_id]')?.value) rows[0].remove();
    itemsContainer.insertAdjacentHTML('beforeend', invoiceItemRow({ product_id: product.id, quantity: 1, unit: product.unit, unit_price: jsPrice(product, product.unit, selectedSaleType()), discount: 0 }, products));
    updateTotals(); toast(`${product.name} به فاکتور اضافه شد.`);
  };
  const updateTotals = () => {
    let subtotal = 0; let lineDiscount = 0;
    $$('.invoice-item-row', form).forEach(row => {
      const quantity = jsNumber(row.querySelector('[name=quantity]').value); const price = jsNumber(row.querySelector('[name=unit_price]').value); const discount = jsNumber(row.querySelector('[name=discount]').value); const gross = Math.round(quantity * price); const line = gross - discount; subtotal += gross; lineDiscount += discount; row.querySelector('.line-total').textContent = `مبلغ ردیف: ${money(line)}`;
    });
    const headerDiscount = jsNumber($('#invoice-header-discount', form).value); const shipping = jsNumber(form.querySelector('[name=shipping]').value); const paid = jsNumber(form.querySelector('[name=paid]').value); const total = subtotal - lineDiscount - headerDiscount + shipping;
    // Keep the live preview faithful to the server formula; validation errors must not be hidden by clamping.
    $('#sum-subtotal', form).textContent = money(subtotal); $('#sum-discount', form).textContent = money(lineDiscount + headerDiscount); $('#sum-shipping', form).textContent = money(shipping); $('#sum-total', form).textContent = money(total); $('#sum-paid', form).textContent = money(paid); $('#sum-balance', form).textContent = money(total - paid);
    const selectedRows = $$('.invoice-item-row', form).filter(row => row.querySelector('[name=product_id]')?.value);
    const itemCount = $('#invoice-item-count', form); if (itemCount) itemCount.textContent = formatNumber(selectedRows.length);
    const cartTotal = $('#invoice-cart-total', form); if (cartTotal) cartTotal.textContent = money(total);
  };
  form.addEventListener('input', event => { if (event.target.closest('.invoice-item-row') || ['discount', 'shipping', 'paid'].includes(event.target.name)) updateTotals(); });
  form.addEventListener('change', event => {
    if (event.target.matches('[name=sale_type]')) { $$('.invoice-item-row', form).forEach(row => { const select = row.querySelector('[name=product_id]'); const option = select.selectedOptions[0]; if (option?.value) { const product = products.find(p => String(p.id) === String(option.value)); if (product) row.querySelector('[name=unit_price]').value = jsPrice(product, row.querySelector('[name=unit]').value, selectedSaleType()); } }); renderPicker(); }
    if (event.target.matches('[name=product_id]')) { const row = event.target.closest('[data-row]'); const option = event.target.selectedOptions[0]; const product = products.find(p => String(p.id) === String(option?.value)); if (product) { row.querySelector('[name=unit]').value = product.unit; row.querySelector('[name=unit_price]').value = jsPrice(product, product.unit, selectedSaleType()); } }
    updateTotals();
  });
  $('#add-item', form).onclick = () => { itemsContainer.insertAdjacentHTML('beforeend', invoiceItemRow({}, products)); updateTotals(); };
  pickerSearch?.addEventListener('input', renderPicker);
  $('#product-picker-clear', form).onclick = () => { if (pickerSearch) pickerSearch.value = ''; pickerCategory = ''; $$('[data-picker-category]', form).forEach(button => button.classList.toggle('active', button.dataset.pickerCategory === '')); renderPicker(); };
  $$('[data-picker-category]', form).forEach(button => { button.onclick = () => { pickerCategory = button.dataset.pickerCategory || ''; $$('[data-picker-category]', form).forEach(item => item.classList.toggle('active', item === button)); renderPicker(); }; });
  pickerGrid?.addEventListener('click', event => { const button = event.target.closest('[data-add-product]'); if (button) addProduct(products.find(product => String(product.id) === String(button.dataset.addProduct))); });
  itemsContainer.addEventListener('click', event => { const button = event.target.closest('[data-remove-row]'); if (button) { if ($$('.invoice-item-row', itemsContainer).length === 1) return toast('فاکتور باید حداقل یک ردیف داشته باشد.', 'error'); button.closest('[data-row]').remove(); updateTotals(); } });
  $('#quick-customer', form).onclick = () => openCustomerModal(null, saved => { const select = form.querySelector('[name=customer_id]'); select.insertAdjacentHTML('beforeend', `<option value="${saved.id}" selected>${escapeHtml(saved.company || saved.name)}</option>`); select.value = saved.id; }, false);
  form.addEventListener('submit', async event => {
    event.preventDefault(); const intent = event.submitter?.value || 'issued'; const proforma = form.querySelector('[name=is_proforma]').checked; const status = proforma ? 'draft' : intent;
    const body = { customer_id: form.querySelector('[name=customer_id]').value, sale_type: selectedSaleType(), invoice_date: form.querySelector('[name=invoice_date]').value, status, is_proforma: proforma, discount: $('#invoice-header-discount', form).value, shipping: form.querySelector('[name=shipping]').value, paid: status === 'issued' ? form.querySelector('[name=paid]').value : 0, payment_method: form.querySelector('[name=payment_method]').value, payment_category: form.querySelector('[name=payment_category]').value, notes: form.querySelector('[name=notes]').value, items: $$('.invoice-item-row', form).map(row => ({ product_id: row.querySelector('[name=product_id]').value, quantity: row.querySelector('[name=quantity]').value, unit: row.querySelector('[name=unit]').value, unit_price: row.querySelector('[name=unit_price]').value, discount: row.querySelector('[name=discount]').value })) };
    const submit = event.submitter; if (submit) submit.disabled = true;
    try { const saved = await api(editing ? `/api/invoices/${invoice.id}` : '/api/invoices', { method: editing ? 'PUT' : 'POST', body }); toast(editing ? 'فاکتور به‌روزرسانی شد.' : status === 'draft' ? 'پیش‌فاکتور ذخیره شد.' : 'فاکتور ثبت و موجودی به‌روز شد.'); go(`#/invoice/${saved.id}`); }
    catch (error) { toast(error.message, 'error'); if (submit) submit.disabled = false; }
  });
  updateTotals(); renderPicker();
}

function invoicePreviewPage(invoice, store, items, pageIndex, pageCount, rowOffset) {
  const isFirst = pageIndex === 0; const isLast = pageIndex === pageCount - 1;
  const documentType = invoice.status === 'void' ? 'فاکتور ابطال‌شده' : invoice.kind === 'return' ? 'برگشت از فروش' : invoice.is_proforma ? 'پیش‌فاکتور' : 'فاکتور فروش';
  const lineTotal = (invoice.items || []).reduce((sum, item) => sum + Number(item.line_total || 0), 0);
  const documentNotes = [invoice.notes, invoice.status === 'void' && invoice.void_reason ? `دلیل ابطال: ${invoice.void_reason}` : ''].filter(Boolean).join(' — ');
  const partyFields = (name, phone, address, nameLabel = 'نام / شرکت') => `<div class="invoice-party-fields"><div><small>${nameLabel}</small><strong>${escapeHtml(name || '—')}</strong></div><div><small>شماره تماس</small><strong class="num">${escapeHtml(phone ? faDigits(phone) : 'ثبت نشده')}</strong></div><div><small>آدرس</small><strong>${escapeHtml(address || '—')}</strong></div></div>`;
  return `<div class="invoice-document ${isFirst ? 'invoice-document-first' : 'invoice-document-continuation'}">
    <header class="invoice-preview-head invoice-doc-head"><div class="invoice-doc-brand"><img class="invoice-doc-logo" src="./assets/invoice-logo.png" width="58" height="55" alt="CHAW COFFEE"><div><strong>${escapeHtml(store.store_name)}</strong><span>${escapeHtml(store.store_title)}</span></div></div><div class="invoice-doc-title"><h2>${escapeHtml(isFirst ? documentType : `ادامه ${documentType}`)}</h2><span>${invoice.status === 'void' ? 'سند ابطال‌شده' : 'سند فروش'}</span></div><div class="invoice-doc-meta"><div><small>شماره فاکتور</small><strong class="num">${escapeHtml(invoice.invoice_number)}</strong></div><div><small>تاریخ شمسی</small><strong>${formatDate(invoice.invoice_date)}</strong></div></div></header>
    ${isFirst ? `<section class="invoice-parties"><div class="invoice-party invoice-seller"><h3>فروشنده</h3>${partyFields(store.store_name, store.store_phone, store.store_address, 'نام / فروشگاه')}</div><div class="invoice-party invoice-buyer"><h3>خریدار</h3>${partyFields(invoice.customer_company ? `${invoice.customer_name} — ${invoice.customer_company}` : invoice.customer_name, invoice.customer_phone, invoice.customer_address)}</div></section>` : ''}
    <div class="table-wrap invoice-items-wrap"><table class="preview-table invoice-items-table"><thead><tr><th>ردیف</th><th>نام کالا یا خدمات</th><th>تعداد</th><th>واحد</th><th>قیمت واحد</th><th>تخفیف</th><th>جمع ردیف (${currencyLabel(store)})</th></tr></thead><tbody>${items.map((item, index) => `<tr><td>${faDigits(rowOffset + index + 1)}</td><td>${escapeHtml(item.product_name)}</td><td class="num">${formatNumber(item.quantity)}</td><td>${unitLabel(item.unit)}</td><td class="num">${formatNumber(item.unit_price)}</td><td class="num">${formatNumber(item.discount)}</td><td class="num">${formatNumber(item.line_total)}</td></tr>`).join('')}${isLast ? `<tr class="invoice-table-total"><td colspan="6">جمع ردیف‌ها</td><td class="num">${formatNumber(lineTotal)}</td></tr>` : ''}</tbody></table></div>
    ${isLast && documentNotes ? `<div class="invoice-notes"><strong>توضیحات:</strong> ${escapeHtml(documentNotes)}</div>` : ''}
    ${isLast ? `<section class="invoice-bottom"><div class="invoice-signature invoice-seller-sign"><span>مهر و امضای فروشنده</span><div></div></div><div class="invoice-signature invoice-buyer-sign"><span>مهر و امضای خریدار</span><div></div></div><div class="invoice-totals"><div class="summary-line"><span>جمع محصولات</span><strong>${money(invoice.subtotal, store)}</strong></div><div class="summary-line"><span>تخفیف</span><strong>${money(invoice.discount, store)}</strong></div><div class="summary-line"><span>هزینه حمل</span><strong>${money(invoice.shipping, store)}</strong></div><div class="summary-line total"><span>مبلغ نهایی</span><strong>${money(invoice.total, store)}</strong></div><div class="summary-line"><span>پرداخت‌شده</span><strong>${money(invoice.paid, store)}</strong></div><div class="summary-line balance"><span>مانده حساب</span><strong>${money(invoice.balance, store)}</strong></div></div></section>` : '<div class="invoice-continuation-note">ادامه ردیف‌های فاکتور در صفحه بعد</div>'}
    <footer class="invoice-doc-footer"><span>${escapeHtml(store.store_name)}</span><span>صفحه ${faDigits(pageIndex + 1)} از ${faDigits(pageCount)}</span></footer>
  </div>`;
}
function invoicePreview(invoice, settings = {}) {
  const store = {
    store_name: 'CHAW COFFEE', store_title: 'حسابداری فروش قهوه', store_phone: '', store_address: '',
    ...(invoice.store_settings || {}), ...settings
  };
  const paper = invoicePaper(settings);
  const items = invoice.items || [];
  const chunks = invoiceItemChunks(items, settings);
  let rowOffset = 0;
  const pages = chunks.map((chunk, index) => {
    const page = invoicePreviewPage(invoice, store, chunk, index, chunks.length, rowOffset);
    rowOffset += chunk.length; return page;
  });
  const paperStyle = `--invoice-zoom:${paper.scale};--invoice-paper-width:${paper.width}mm;--invoice-paper-height:${paper.height}mm`;
  return `<div class="invoice-preview formal-invoice invoice-paper-${paper.size.toLowerCase()} invoice-orientation-${paper.orientation}" data-page-size="${paper.size}" data-page-orientation="${paper.orientation}" style="${paperStyle}" dir="rtl">${pages.join('')}</div>`;
}
export async function renderInvoiceDetail(page, id) {
  page.innerHTML = loadingState(); const invoice = await api(`/api/invoices/${id}`);
  const invoiceSettings = { ...(state.meta?.settings || {}), ...(invoice.store_settings || {}) };
  setInvoicePrintPage(true, invoiceSettings);
  page.innerHTML = `${pageHeader(invoice.invoice_number, `${invoice.customer_company || invoice.customer_name} · ${formatDate(invoice.invoice_date)}`, statusBadge(invoice.status))}<div class="action-bar"><button class="button primary" id="invoice-share">${icon('share', 17)} ارسال / اشتراک PDF</button><button class="button secondary" id="invoice-pdf">${icon('pdf', 17)} دانلود PDF</button><button class="button secondary" id="invoice-sms">${icon('sms', 17)} ارسال لینک با پیامک</button>${invoice.status !== 'void' ? `<a class="button ghost" href="#/invoice/${id}/edit">${icon('edit', 16)} ویرایش</a><button class="button ghost" id="invoice-copy">${icon('copy', 16)} کپی</button><button class="button ghost" id="invoice-return">${icon('return', 16)} برگشت از فروش</button><button class="button danger-soft" id="invoice-void">${icon('trash', 16)} ابطال</button>` : ''}</div><div class="invoice-layout"><div>${invoicePreview(invoice, invoiceSettings)}</div><aside class="card"><div class="card-header"><div><h2>عملیات سند</h2><p>همه تغییرات در سابقه ثبت می‌شوند</p></div></div><div class="setting-row"><div><label>وضعیت پرداخت</label><small>${invoice.balance <= 0 ? 'تسویه کامل' : 'پرداخت جزئی یا نسیه'}</small></div><span class="badge ${invoice.balance <= 0 ? 'issued' : 'draft'}">${invoice.balance <= 0 ? 'تسویه' : 'مانده'}</span></div><div class="setting-row"><div><label>لینک مشتری</label><small>مشاهده امن فاکتور بدون ورود</small></div><button class="button secondary small" id="invoice-share-2">اشتراک PDF</button></div><div class="setting-row"><div><label>بهای تمام‌شده</label><small>${money(invoice.cost_total)}</small></div></div><div class="setting-row"><div><label>${invoice.kind === 'return' ? 'اثر برگشت بر سود' : 'سود ناخالص فاکتور'}</label><small>${money(invoiceProfitEffect(invoice))}</small></div></div>${invoice.status === 'void' ? `<p class="small red-text" style="margin-top:15px">دلیل ابطال: ${escapeHtml(invoice.void_reason || 'ثبت نشده')}</p>` : ''}</aside></div>`;
  const share = event => openInvoiceShare(invoice, { button: event.currentTarget });
  $('#invoice-share', page).onclick = share; $('#invoice-share-2', page).onclick = share;
  $('#invoice-pdf', page).onclick = async () => { try { await downloadFile(`/api/invoices/${id}/pdf?download=1`, `invoice-${invoice.invoice_number}.pdf`); toast('PDF فارسی آماده دانلود است.'); } catch (error) { toast(error.message, 'error'); } };
  $('#invoice-sms', page).onclick = async () => {
    try {
      await api(`/api/invoices/${id}/sms`, { method: 'POST', body: {} });
      toast('پیامک با لینک فاکتور ارسال شد؛ پیوست PDF ندارد.', 'info');
    } catch (error) { toast(error.message, 'error'); }
  };
  $('#invoice-copy', page)?.addEventListener('click', async () => { const copy = await api(`/api/invoices/${id}/copy`, { method: 'POST', body: {} }); toast('کپی پیش‌فاکتور ساخته شد.'); go(`#/invoice/${copy.id}/edit`); });
  $('#invoice-return', page)?.addEventListener('click', () => openReturnModal(invoice)); $('#invoice-void', page)?.addEventListener('click', () => openVoidModal(invoice));
}
function openReturnModal(invoice) {
  openModal({ title: `برگشت از فروش · ${invoice.invoice_number}`, wide: true, submitLabel: 'ثبت برگشت از فروش', body: `<div class="form-grid"><div class="field"><label>تاریخ شمسی</label>${dateInput(todayJalali())}</div><div class="field"><label>مبلغ بازپرداخت (${currencyLabel()})</label><input name="paid" type="number" min="0" value="${invoice.total}"></div><div class="field"><label>هزینه حمل برگشت</label><input name="shipping" type="number" min="0" value="${invoice.shipping || 0}"></div><div class="field"><label>روش بازپرداخت</label><select name="payment_method"><option value="cash">نقدی</option><option value="card">کارت‌خوان</option><option value="transfer">انتقال بانکی</option></select></div><div class="field full"><label>دلیل / توضیحات</label><textarea name="notes">برگشت از فاکتور ${escapeHtml(invoice.invoice_number)}</textarea></div></div><div class="field-hint">برگشت مستقل ثبت می‌شود و موجودی کالا افزایش می‌یابد.</div>`, onSubmit: async (form, data) => { const returned = await api(`/api/invoices/${invoice.id}/return`, { method: 'POST', body: data }); toast('برگشت از فروش ثبت شد.'); go(`#/invoice/${returned.id}`); } });
}
function openVoidModal(invoice) {
  openModal({ title: `ابطال فاکتور ${invoice.invoice_number}`, submitLabel: 'ابطال فاکتور', body: `<p class="small muted" style="margin-bottom:15px">اثر مالی و انبارداری فاکتور معکوس می‌شود؛ سابقه سند باقی می‌ماند.</p><div class="field"><label class="required">دلیل ابطال</label><textarea name="reason" required placeholder="دلیل ابطال را بنویسید…"></textarea></div>`, onSubmit: async (form, data) => { await api(`/api/invoices/${invoice.id}/void`, { method: 'POST', body: data }); toast('فاکتور ابطال شد و اثرات آن معکوس شد.'); refresh(); } });
}

// ---------- Transactions and expenses ----------
export async function renderTransactions(page) {
  page.innerHTML = loadingState(); const query = new URLSearchParams(location.hash.split('?')[1] || ''); const type = query.get('type') || 'all';
  const [payments, expenses] = await Promise.all([api('/api/payments'), api('/api/expenses')]);
  const rows = type === 'expense' ? expenses.map(item => ({ ...item, id: item.id, payment_id: item.payment_id, type: 'expense', customer_name: item.counterparty, transaction_date: item.transaction_date, amount: item.amount, method: item.method, voided_at: item.voided_at })) : payments.filter(item => type === 'all' || item.type === type);
  const titles = { all: 'تمام تراکنش‌ها', receipt: 'دریافت از مشتریان', refund: 'بازپرداخت به مشتریان', supplier: 'پرداخت به تأمین‌کنندگان', expense: 'هزینه‌های جاری' };
  page.innerHTML = `${pageHeader(titles[type] || titles.all, 'هر تراکنش یک رویداد مالی واقعی با سابقه قابل پیگیری است', `<button class="button primary" id="new-receipt">${icon('plus', 17)} ثبت دریافت</button><button class="button secondary" id="new-expense">${icon('transactions', 17)} ثبت هزینه</button>`)}<div class="toolbar"><a class="button ghost small ${type === 'all' ? 'active' : ''}" href="#/transactions">همه</a><a class="button ghost small" href="#/transactions?type=receipt">دریافت‌ها</a><a class="button ghost small" href="#/transactions?type=supplier">تأمین‌کنندگان</a><a class="button ghost small" href="#/transactions?type=expense">هزینه‌ها</a><span class="spacer"></span><span class="muted small">${formatNumber(rows.length)} رکورد</span></div><section class="card" id="transactions-card">${rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>تاریخ</th><th>نوع</th><th>طرف حساب</th><th>روش</th><th>مبلغ</th><th>وضعیت</th><th>عملیات</th></tr></thead><tbody>${rows.map(item => `<tr><td>${formatDate(item.transaction_date)}</td><td><span class="tag">${paymentTypeLabel(item.type)}</span></td><td>${escapeHtml(item.customer_company || item.customer_name || item.supplier_name || item.counterparty || '—')}<div class="row-sub">${escapeHtml(item.reference || item.notes || '')}</div></td><td>${methodLabel(item.method)}</td><td><strong class="${item.type === 'receipt' ? 'green-text' : 'red-text'}">${item.type === 'receipt' ? '+' : '−'} ${money(item.amount)}</strong></td><td>${item.voided_at ? '<span class="badge void">ابطال‌شده</span>' : '<span class="badge issued">ثبت‌شده</span>'}</td><td>${actions([!item.voided_at ? iconAction('edit','ویرایش','edit-transaction',item.id) : '', !item.voided_at ? iconAction('close','ابطال','void-transaction',item.id,'danger') : ''].filter(Boolean))}</td></tr>`).join('')}</tbody></table></div>` : emptyState('تراکنشی در این بخش نیست', 'یک دریافت یا هزینه جدید ثبت کنید.', '<button class="button primary small" id="empty-receipt">ثبت دریافت</button>')}</section>`;
  $('#new-receipt', page).onclick = () => openPaymentModal('receipt'); $('#new-expense', page).onclick = () => openPaymentModal('expense'); $('#empty-receipt', page)?.addEventListener('click', () => openPaymentModal('receipt'));
  bindActions(page, {
    'edit-transaction': id => { const item = rows.find(row => String(row.id) === String(id)); if (item.type === 'expense') openPaymentModal('expense', null, item); else openPaymentModal(item.type, null, item); },
    'void-transaction': async id => { const item = rows.find(row => String(row.id) === String(id)); if (!await confirmAction('این تراکنش ابطال شود؟ اثر آن در مانده حساب معکوس می‌شود.', 'ابطال تراکنش')) return; const reason = await promptReason('دلیل ابطال تراکنش'); if (!reason) return; await api(item.type === 'expense' && Object.prototype.hasOwnProperty.call(item, 'payment_id') ? `/api/expenses/${id}/void` : `/api/payments/${id}/void`, { method: 'POST', body: { reason } }); toast('تراکنش ابطال شد.'); refresh(); }
  });
}
function promptReason(title) {
  // Use the shared modal lifecycle so cancel, Escape and scroll restoration all agree.
  return new Promise(resolve => {
    let settled = false;
    const done = value => { if (!settled) { settled = true; resolve(value); } };
    openModal({
      title, submitLabel: 'تأیید',
      body: `<div class="field"><label for="reason-input">دلیل ابطال</label><textarea id="reason-input" required placeholder="دلیل را بنویسید…"></textarea></div>`,
      onSubmit: async form => {
        const value = form.querySelector('#reason-input').value.trim();
        if (!value) throw new Error('ثبت دلیل الزامی است.');
        done(value);
      },
      onClose: () => done('')
    });
  });
}

// ---------- Inventory ----------
export async function renderStock(page) {
  page.innerHTML = loadingState(); const [products, movements] = await Promise.all([api('/api/products'), api('/api/stock/movements')]);
  const low = products.filter(isLowStock); const value = products.reduce((sum, product) => sum + Number(product.stock) * Number(product.purchase_price), 0);
  page.innerHTML = `${pageHeader('مدیریت موجودی', 'گردش کالا، خرید، فروش، برگشت و ضایعات در یکجا', `<button class="button primary" id="stock-adjust-first">${icon('plus', 17)} اصلاح موجودی</button>`)}<div class="report-grid"><div class="report-card"><small>تعداد محصولات</small><strong>${formatNumber(products.length)}</strong></div><div class="report-card"><small>ارزش موجودی (${currencyLabel()})</small><strong>${formatNumber(value)}</strong></div><div class="report-card"><small>محصولات کم‌موجود</small><strong class="red-text">${formatNumber(low.length)}</strong></div><div class="report-card"><small>گردش‌های ثبت‌شده</small><strong>${formatNumber(movements.length)}</strong></div></div><div class="dashboard-columns"><section class="card"><div class="card-header"><div><h2>موجودی محصولات</h2><p>برای اصلاح موجودی محصول را انتخاب کنید</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>محصول</th><th>موجودی</th><th>حداقل</th><th>ارزش تقریبی</th><th></th></tr></thead><tbody>${products.map(product => `<tr><td><div class="row-title">${escapeHtml(product.name)}</div><div class="row-sub">${unitLabel(product.unit)}</div></td><td><strong class="${isLowStock(product) ? 'red-text' : ''}">${formatNumber(product.stock)}</strong></td><td>${formatNumber(product.min_stock)}</td><td>${money(product.stock * product.purchase_price)}</td><td><button class="button secondary small" data-action="adjust-stock" data-id="${product.id}">${icon('edit', 14)} اصلاح</button></td></tr>`).join('')}</tbody></table></div></section><section class="card"><div class="card-header"><div><h2>آخرین گردش کالا</h2><p>سابقه غیرقابل حذف تغییرات</p></div></div>${movements.slice(0, 10).map(movement => `<div class="list-row"><span class="list-icon ${movement.quantity_delta >= 0 ? 'green' : 'red'}">${icon(movement.quantity_delta >= 0 ? 'plus' : 'return', 16)}</span><div class="list-main"><strong>${escapeHtml(movement.product_name)}</strong><small>${escapeHtml(movement.movement_type)} · ${formatDate(movement.created_at)}</small></div><span class="list-amount ${movement.quantity_delta >= 0 ? 'green-text' : 'red-text'}">${movement.quantity_delta >= 0 ? '+' : ''}${formatNumber(movement.quantity_delta)} ${unitLabel(movement.unit)}</span></div>`).join('') || emptyState('گردشی ثبت نشده', 'با فروش یا اصلاح موجودی، سابقه ساخته می‌شود.')}</section></div>`;
  $('#stock-adjust-first', page).onclick = () => products[0] ? openStockModal(products[0]) : toast('ابتدا محصول تعریف کنید.', 'error');
  bindActions(page, { 'adjust-stock': id => openStockModal(products.find(product => String(product.id) === String(id))) });
}

// ---------- Reports ----------
function reportPrintDocument(sales, financial, products, from, to) {
  const settings = state.meta?.settings || {};
  const amount = value => escapeHtml(money(value, settings));
  const summaryRows = [
    ['فروش ناخالص', sales.summary.gross_sales], ['فروش عمده', sales.summary.wholesale],
    ['فروش خرده', sales.summary.retail], ['برگشت از فروش', sales.summary.returns],
    ['فروش خالص', sales.summary.net_sales], ['بهای تمام‌شده کالا', sales.summary.cost_of_goods_sold || 0],
    ['سود ناخالص قبل از برگشت‌ها', sales.summary.gross_profit_before_returns || 0],
    ['سود ناخالص پس از برگشت‌ها', sales.summary.gross_profit || 0]
  ];
  const financialRows = [
    ['دریافت‌ها', financial.receipts], ['پرداخت به تأمین‌کنندگان', financial.supplier_payments],
    ['هزینه‌های جاری', financial.expenses], ['بازپرداخت به مشتریان', financial.refunds],
    ['سود ناخالص قبل از برگشت‌ها', financial.gross_profit_before_returns || 0],
    ['سود ناخالص پس از برگشت‌ها', financial.gross_profit], ['سود خالص پس از هزینه‌ها', financial.net_profit ?? financial.gross_profit],
    ['بدهی مشتریان', financial.customer_debt],
    ['ارزش موجودی', products.summary.stock_value]
  ];
  const tableRows = (rows, count = false) => rows.map(([label, value]) => `<tr><th scope="row">${escapeHtml(label)}</th><td class="num">${count ? escapeHtml(formatNumber(value)) : amount(value)}</td></tr>`).join('');
  return `<article class="report-print-document" dir="rtl">
    <header class="report-print-head"><img src="./assets/app-icon.png" width="58" height="58" alt="CHAW COFFEE"><div><h1>CHAW COFFEE</h1><p>گزارش مالی و فروش</p></div><div class="report-print-meta"><strong>بازه گزارش</strong><span>${escapeHtml(faDigits(from))} تا ${escapeHtml(faDigits(to))}</span></div></header>
    <p class="report-print-slogan">${escapeHtml(settings.store_header || BRAND_SLOGANS[0])}</p>
    <section class="report-print-section"><h2>خلاصه فروش</h2><table><tbody>${tableRows(summaryRows)}<tr><th scope="row">تعداد فاکتور</th><td class="num">${escapeHtml(formatNumber(sales.summary.invoice_count))}</td></tr></tbody></table></section>
    <section class="report-print-section"><h2>وضعیت مالی</h2><table><tbody>${tableRows(financialRows)}</tbody></table></section>
    <section class="report-print-section"><h2>پرفروش‌ترین محصولات</h2>${sales.items.length ? `<table class="report-print-items"><thead><tr><th>محصول</th><th>مقدار فروش</th><th>تعداد فاکتور</th><th>مبلغ فروش</th></tr></thead><tbody>${sales.items.map(item => `<tr><td>${escapeHtml(item.product_name)}</td><td class="num">${escapeHtml(formatNumber(item.quantity))}</td><td class="num">${escapeHtml(formatNumber(item.invoice_count))}</td><td class="num">${amount(item.amount)}</td></tr>`).join('')}</tbody></table>` : '<p class="report-print-empty">فروش در این بازه ثبت نشده است.</p>'}</section>
    <footer class="report-print-footer"><span>CHAW COFFEE · ${escapeHtml(settings.store_header || BRAND_SLOGANS[0])}</span><span>محصولات کم‌موجود: ${escapeHtml(formatNumber(products.summary.low_stock))}</span></footer>
  </article>`;
}
function printReport(sales, financial, products, from, to) {
  if (document.body.classList.contains('report-print-mode')) return;
  let root = document.querySelector('#report-print-root');
  if (!root) { root = document.createElement('div'); root.id = 'report-print-root'; root.className = 'report-print-root'; document.body.appendChild(root); }
  root.innerHTML = reportPrintDocument(sales, financial, products, from, to);
  const pageStyle = document.createElement('style'); pageStyle.id = 'report-print-page-style';
  pageStyle.textContent = '@page { size: A4 portrait; margin: 12mm; }'; document.head.appendChild(pageStyle);
  let cleanupTimer = null;
  const cleanup = () => {
    if (cleanupTimer) clearTimeout(cleanupTimer);
    document.body.classList.remove('report-print-mode');
    root.remove(); pageStyle.remove(); window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup, { once: true });
  document.body.classList.add('report-print-mode');
  // This is a real HTML text document. No canvas, screenshot, or rasterized
  // report is involved, so browsers can select and print letters and numbers.
  cleanupTimer = setTimeout(cleanup, 60000);
  window.print();
}

export async function renderReports(page, fromOverride = null, toOverride = null) {
  page.innerHTML = loadingState(); const today = toOverride || todayJalali(); const currentToday = todayJalali(); const [year, month] = currentToday.split('/'); const from = fromOverride || `${year}/${month}/01`;
  const [sales, financial, products] = await Promise.all([api(`/api/reports/sales?from=${encodeURIComponent(from)}&to=${encodeURIComponent(today)}`), api(`/api/reports/financial?from=${encodeURIComponent(from)}&to=${encodeURIComponent(today)}`), api('/api/reports/products')]);
  page.innerHTML = `${pageHeader('گزارش‌های مالی و فروش', 'همه اعداد از دیتابیس واقعی و بر اساس تاریخ شمسی محاسبه می‌شوند', `<button class="button secondary" id="print-report">${icon('print', 16)} چاپ</button>`)}<div class="card" style="margin-bottom:18px"><div class="form-grid" style="align-items:end"><div class="field"><label>از تاریخ شمسی</label><input id="report-from" value="${from}" dir="ltr"></div><div class="field"><label>تا تاریخ شمسی</label><input id="report-to" value="${today}" dir="ltr"></div><div class="field"><button class="button primary" id="apply-report">${icon('filter', 16)} اعمال بازه</button></div><div class="field"><div style="display:flex;gap:7px;flex-wrap:wrap"><button class="button secondary small" data-export="sales" data-format="excel">Excel فروش</button><button class="button secondary small" data-export="sales" data-format="csv">CSV</button><button class="button secondary small" data-export="sales" data-format="pdf">PDF فروش</button><button class="button secondary small" data-export="financial" data-format="excel">Excel مالی</button><button class="button secondary small" data-export="financial" data-format="pdf">PDF مالی</button><button class="button secondary small" data-export="products" data-format="excel">Excel کالا</button></div></div></div></div>
  <div class="report-grid"><div class="report-card"><small>فروش ناخالص بازه</small><strong>${money(sales.summary.gross_sales)}</strong></div><div class="report-card"><small>برگشت از فروش</small><strong class="red-text">${money(sales.summary.returns)}</strong></div><div class="report-card"><small>فروش خالص</small><strong>${money(sales.summary.net_sales)}</strong></div><div class="report-card"><small>دریافت‌ها</small><strong class="green-text">${money(financial.receipts)}</strong></div><div class="report-card"><small>هزینه‌های جاری</small><strong class="red-text">${money(financial.expenses)}</strong></div><div class="report-card"><small>سود ناخالص قبل از برگشت‌ها</small><strong>${money(financial.gross_profit_before_returns || 0)}</strong></div><div class="report-card"><small>سود ناخالص پس از برگشت‌ها</small><strong>${money(financial.gross_profit)}</strong></div><div class="report-card"><small>سود خالص پس از هزینه‌ها</small><strong>${money(financial.net_profit ?? financial.gross_profit)}</strong></div></div>
  <div class="dashboard-columns"><section class="card"><div class="card-header"><div><h2>فروش عمده و خرده</h2><p>تفکیک نوع فروش در بازه انتخابی</p></div></div><div class="setting-row"><div><label>فروش عمده</label><small>${formatNumber(sales.summary.invoice_count)} فاکتور در مجموع</small></div><strong>${money(sales.summary.wholesale)}</strong></div><div class="setting-row"><div><label>فروش خرده</label><small>شبکه خرده‌فروشی</small></div><strong>${money(sales.summary.retail)}</strong></div><div class="setting-row"><div><label>برگشت از فروش</label><small>کسر از فروش ناخالص</small></div><strong class="red-text">${money(sales.summary.returns)}</strong></div><div class="setting-row"><div><label>فروش خالص</label><small>پس از برگشت</small></div><strong>${money(sales.summary.net_sales)}</strong></div></section><section class="card"><div class="card-header"><div><h2>وضعیت مالی</h2><p>جریان نقد و حساب مشتریان</p></div></div><div class="setting-row"><div><label>پرداخت به تأمین‌کنندگان</label></div><strong>${money(financial.supplier_payments)}</strong></div><div class="setting-row"><div><label>بازپرداخت به مشتریان</label></div><strong>${money(financial.refunds)}</strong></div><div class="setting-row"><div><label>بدهی مشتریان</label><small>مانده فعلی همه حساب‌ها</small></div><strong class="red-text">${money(financial.customer_debt)}</strong></div><div class="setting-row"><div><label>ارزش موجودی</label><small>بر اساس بهای خرید</small></div><strong>${money(products.summary.stock_value)}</strong></div></section></div>
  <section class="card"><div class="card-header"><div><h2>پرفروش‌ترین محصولات</h2><p>بر اساس مبلغ فروش در بازه</p></div></div>${sales.items.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>محصول</th><th>مقدار فروش</th><th>تعداد فاکتور</th><th>مبلغ فروش</th></tr></thead><tbody>${sales.items.map(item => `<tr><td class="row-title">${escapeHtml(item.product_name)}</td><td>${formatNumber(item.quantity)}</td><td>${formatNumber(item.invoice_count)}</td><td>${moneyCell(item.amount)}</td></tr>`).join('')}</tbody></table></div>` : emptyState('فروش در این بازه ثبت نشده است', 'بازه دیگری انتخاب کنید یا فاکتور صادر کنید.')}</section>`;
  $('#apply-report', page).onclick = () => { const fromValue = $('#report-from', page).value; const toValue = $('#report-to', page).value; renderReports(page, fromValue, toValue).catch(error => toast(error.message, 'error')); };
  $('#print-report', page).onclick = () => printReport(sales, financial, products, from, today);
  $$('[data-export]', page).forEach(button => button.onclick = async () => { const type = button.dataset.export; const format = button.dataset.format; const fromValue = $('#report-from', page).value; const toValue = $('#report-to', page).value; await downloadFile(`/api/reports/export?type=${type}&format=${format}&from=${encodeURIComponent(fromValue)}&to=${encodeURIComponent(toValue)}`, `${type}-${format === 'pdf' ? 'report.pdf' : format === 'excel' ? 'report.xlsx' : 'report.csv'}`); toast('خروجی گزارش دانلود شد.'); });
}

// ---------- Suppliers ----------
export async function openSupplierModal(supplier = null) {
  const editing = Boolean(supplier); const value = key => escapeHtml(supplier?.[key] || '');
  openModal({ title: editing ? 'ویرایش تأمین‌کننده' : 'تأمین‌کننده جدید', body: `<div class="field"><label class="required">نام تأمین‌کننده</label><input name="name" value="${value('name')}" required></div><div class="field"><label>شماره تماس</label><input name="phone" value="${value('phone')}" dir="ltr"></div><div class="field"><label>آدرس</label><input name="address" value="${value('address')}"></div><div class="field"><label>توضیحات</label><textarea name="notes">${value('notes')}</textarea></div>`, onSubmit: async (form, data) => { await api(editing ? `/api/suppliers/${supplier.id}` : '/api/suppliers', { method: editing ? 'PUT' : 'POST', body: data }); toast('تأمین‌کننده ذخیره شد.'); refresh(); } });
}
export async function renderSuppliers(page) {
  page.innerHTML = loadingState(); const suppliers = await api('/api/suppliers');
  page.innerHTML = `${pageHeader('تأمین‌کنندگان', 'طرف حساب خرید مواد اولیه و پرداخت‌ها', `<button class="button primary" id="add-supplier">${icon('plus', 17)} تأمین‌کننده جدید</button>`)}<section class="card">${suppliers.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>نام</th><th>تماس</th><th>آدرس</th><th>عملیات</th></tr></thead><tbody>${suppliers.map(supplier => `<tr><td class="row-title">${escapeHtml(supplier.name)}</td><td class="num">${escapeHtml(supplier.phone || '—')}</td><td>${escapeHtml(supplier.address || '—')}</td><td>${actions([iconAction('edit','ویرایش','edit-supplier',supplier.id),iconAction('wallet','ثبت پرداخت','pay-supplier',supplier.id)])}</td></tr>`).join('')}</tbody></table></div>` : emptyState('تأمین‌کننده‌ای ثبت نشده', 'برای ثبت خرید مواد اولیه، تأمین‌کننده تعریف کنید.', '<button class="button primary small" id="empty-add-supplier">تعریف تأمین‌کننده</button>')}</section>`;
  $('#add-supplier', page).onclick = () => openSupplierModal(); $('#empty-add-supplier', page)?.addEventListener('click', () => openSupplierModal());
  bindActions(page, { 'edit-supplier': id => openSupplierModal(suppliers.find(item => String(item.id) === String(id))), 'pay-supplier': id => openPaymentModal('supplier', null, { supplier_id: id }) });
}

// ---------- Settings, security and backup ----------
export async function renderSettings(page) {
  page.innerHTML = loadingState();
  const [settings, invoices, backupInfo] = await Promise.all([
    api('/api/settings'), api('/api/invoices'), api('/api/backup/info').catch(() => null)
  ]);
  let previewInvoice = null;
  if (invoices.length) {
    try { previewInvoice = await api(`/api/invoices/${invoices[0].id}`); } catch (_) { /* use the sample below */ }
  }
  if (!previewInvoice) previewInvoice = {
    id: 0, invoice_number: 'PREVIEW-0001', invoice_date: new Date().toISOString().slice(0, 10),
    customer_name: 'مشتری نمونه', customer_company: '', customer_phone: '', customer_address: '',
    items: Array.from({ length: 3 }, (_, index) => ({ product_name: `قهوه نمونه ${index + 1}`, quantity: 1, unit: 'kg', unit_price: 1000, discount: 0, line_total: 1000 })),
    notes: '', status: 'issued', kind: 'sale', is_proforma: false, sale_type: 'wholesale',
    subtotal: 3000, discount: 0, shipping: 0, total: 3000, paid: 0, balance: 3000, cost_total: 1500
  };
  const selectedTheme = resolveTheme(settings.theme);
  const pageSize = String(settings.invoice_page_size || 'A4').toUpperCase() === 'A5' ? 'A5' : 'A4';
  const pageOrientation = settings.invoice_orientation === 'portrait' ? 'portrait' : 'landscape';
  page.innerHTML = `${pageHeader('تنظیمات CHAW COFFEE', 'اطلاعات فروشگاه، فاکتور، پیامک، ظاهر و پشتیبان‌گیری', `<button class="button secondary" id="change-password">${icon('settings', 16)} تغییر رمز عبور</button>`)}<div class="settings-grid"><div>
  <form class="card settings-section" id="store-settings"><h3>اطلاعات فروشگاه</h3><p>این اطلاعات در سربرگ فاکتور PDF و لینک مشتری استفاده می‌شود.</p><div class="form-grid"><div class="field"><label>نام فروشگاه</label><input name="store_name" value="${escapeHtml(settings.store_name)}"></div><div class="field"><label>عنوان فارسی</label><input name="store_title" value="${escapeHtml(settings.store_title)}"></div><div class="field"><label>شماره تماس</label><input name="store_phone" value="${escapeHtml(settings.store_phone)}" dir="ltr"></div><div class="field"><label>آدرس</label><input name="store_address" value="${escapeHtml(settings.store_address)}"></div><div class="field full"><label>شعار برند</label><select name="store_header">${sloganOptions(settings.store_header)}</select><div class="field-hint">شعار انتخابی در سربرگ و PDF فاکتور نمایش داده می‌شود.</div></div><div class="field"><label>پیشوند شماره فاکتور</label><input name="invoice_prefix" value="${escapeHtml(settings.invoice_prefix)}" dir="ltr"></div><div class="field"><label>واحد پول</label><select name="currency"><option value="TOMAN" ${settings.currency !== 'RIAL' ? 'selected' : ''}>تومان</option><option value="RIAL" ${settings.currency === 'RIAL' ? 'selected' : ''}>ریال</option></select><div class="field-hint">تغییر واحد فقط برچسب نمایش را تغییر می‌دهد و مبالغ تبدیل نمی‌شوند.</div></div></div><button class="button primary" type="submit">${icon('check', 16)} ذخیره اطلاعات فروشگاه</button></form>
  <form class="card settings-section" id="invoice-settings">
    <h3>فاکتور و انبار</h3><p>قوانین پیش‌فرض عملیات روزانه و اندازه صفحه فاکتور</p>
    <div class="setting-row"><div><label>اجازه فروش با موجودی منفی</label><small>در صورت خاموش بودن، فروش با موجودی ناکافی خطا می‌دهد.</small></div><label class="switch"><input type="checkbox" name="allow_negative_stock" ${settings.allow_negative_stock ? 'checked' : ''}><span></span></label></div>
    <div class="setting-row"><div><label>هشدار کمبود موجودی</label><small>نمایش محصولات در داشبورد و انبار</small></div><label class="switch"><input type="checkbox" name="low_stock_alerts" ${settings.low_stock_alerts ? 'checked' : ''}><span></span></label></div>
    <div class="form-grid invoice-paper-options">
      <div class="field"><label for="invoice-page-size">اندازه صفحه فاکتور</label><select id="invoice-page-size" name="invoice_page_size"><option value="A4" ${pageSize === 'A4' ? 'selected' : ''}>A4</option><option value="A5" ${pageSize === 'A5' ? 'selected' : ''}>A5</option></select></div>
      <div class="field"><label for="invoice-page-orientation">جهت صفحه</label><select id="invoice-page-orientation" name="invoice_orientation"><option value="portrait" ${pageOrientation === 'portrait' ? 'selected' : ''}>عمودی</option><option value="landscape" ${pageOrientation === 'landscape' ? 'selected' : ''}>افقی</option></select></div>
    </div>
    <div class="invoice-paper-preview-head"><div><h4>پیش‌نمایش فاکتور</h4><p>تغییر گزینه‌ها بلافاصله روی این پیش‌نمایش اعمال می‌شود.</p></div><span class="tag" id="invoice-paper-preview-label">${pageSize} · ${pageOrientation === 'portrait' ? 'عمودی' : 'افقی'}</span></div>
    <div class="invoice-paper-preview-mount" id="invoice-paper-preview-mount" aria-live="polite">${invoicePreview(previewInvoice, settings)}</div>
    <button class="button primary" type="submit">${icon('check', 16)} ذخیره تنظیمات فاکتور</button>
  </form>
  <section class="card settings-section appearance-section chaw-theme-picker" id="appearance-settings">
    <div class="card-header"><div><h3>ظاهر و تم</h3><p>تم را انتخاب کنید، پیش‌نمایش را ببینید و سپس فعال‌سازی را ذخیره کنید.</p></div><span class="tag">Theme Engine</span></div>
    <div class="theme-options" role="radiogroup" aria-label="انتخاب تم نرم‌افزار">
      <label class="theme-option"><input type="radio" name="theme_choice" value="espresso" ${selectedTheme === 'espresso' ? 'checked' : ''}><span class="theme-option-content"><span class="theme-swatch theme-swatch-espresso" aria-hidden="true"></span><span><strong>اسپرسو و کرم</strong><small>تم کلاسیک قبلی</small></span></span></label>
      <label class="theme-option"><input type="radio" name="theme_choice" value="${THEME_ID}" ${selectedTheme === THEME_ID ? 'checked' : ''}><span class="theme-option-content"><span class="theme-swatch theme-swatch-crystal" aria-hidden="true"></span><span><strong>Apple Crystal Glass</strong><small>${themeDefinition(THEME_ID).persianName} · Premium / Glass</small></span></span></label>
    </div>
    <div class="theme-preview" id="theme-preview" data-theme="${selectedTheme}">
      <div class="theme-preview-heading"><span>پیش‌نمایش زنده</span><strong id="theme-preview-name">${themeDefinition(selectedTheme).name} · ${themeDefinition(selectedTheme).persianName}</strong></div>
      <div class="theme-preview-shell" aria-hidden="true"><div class="theme-preview-top"></div><div class="theme-preview-content"><div class="theme-preview-side"></div><div class="theme-preview-cards"><i></i><i></i><i></i></div></div></div>
    </div>
    <button type="button" class="button primary" id="apply-theme">فعال‌سازی و ذخیره تم</button>
  </section>
  </div>
  <div><form class="card settings-section" id="sms-settings"><h3>پنل پیامکی</h3><p>ارسال واقعی فقط با آدرس API معتبر پنل پیامکی انجام می‌شود.</p><div class="field"><label>ارائه‌دهنده</label><select name="sms_provider"><option value="none">غیرفعال / تنظیم نشده</option><option value="webhook" ${settings.sms_provider === 'webhook' ? 'selected' : ''}>API وب‌هوک</option></select></div><div class="field"><label>آدرس API پیامک</label><input name="sms_webhook_url" value="${escapeHtml(settings.sms_webhook_url || '')}" dir="ltr" placeholder="https://sms-provider.example/api/send"></div><div class="field"><label>کلید API</label><input name="sms_api_key" value="" dir="ltr" placeholder="${settings.sms_api_key_set ? 'کلید ذخیره شده است (برای تغییر وارد کنید)' : 'کلید API'}"></div><div class="field"><label>الگوی پیامک</label><textarea name="sms_template" style="min-height:150px">${escapeHtml(settings.sms_template)}</textarea><div class="field-hint">متغیرها: {invoice_number} {total} {paid} {balance} {currency} {pdf_url}</div></div><button class="button primary" type="submit">${icon('sms', 16)} ذخیره تنظیمات پیامک</button></form>
  <section class="card settings-section" id="backup-settings"><h3>پشتیبان‌گیری و بازیابی</h3><p>فایل JSON شامل داده‌های واقعی فروشگاه است؛ پشتیبان خودکار هر روز ایجاد می‌شود.</p><div class="backup-status"><div><strong>فایل پشتیبان</strong><small>پشتیبان خودکار روزانه</small></div><span class="tag">${escapeHtml(backupInfo?.backup_date || jalaliDateLabel())}</span></div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="button secondary" id="download-backup">${icon('download', 16)} دریافت فایل پشتیبان</button><label class="button gold" style="cursor:pointer">${icon('upload', 16)} بازیابی فایل<input type="file" id="restore-file" accept="application/json" hidden></label></div><div class="field-hint" style="margin-top:12px">تاریخ و شماره فایل: ${escapeHtml(backupInfo?.backup_number || jalaliDateLabel())}${backupInfo?.exists ? ' · نسخه امروز آماده است.' : ' · برای ایجاد نسخه امروز، فایل را دریافت کنید.'}${backupInfo?.error ? ` · ${escapeHtml(backupInfo.error)}` : ''}</div><div class="field-hint" style="margin-top:8px">بازیابی، داده‌های فعلی را جایگزین می‌کند و جلسه ورود را باطل می‌کند.</div></section>
  <section class="card settings-section"><h3>امنیت و سابقه</h3><p>رمز پیش‌فرض اولیه: admin / chaw1234 — پس از ورود آن را تغییر دهید.</p><div class="setting-row"><div><label>حساب فعلی</label><small>${escapeHtml(state.user?.username || 'admin')} · مدیر فروشگاه</small></div><span class="badge issued">فعال</span></div><a class="button secondary small" href="#/audit">${icon('clock', 15)} مشاهده سابقه تغییرات</a></section></div></div>`;
  const saveForm = (form, extra = {}) => { const data = Object.fromEntries(new FormData(form)); for (const key of ['allow_negative_stock','low_stock_alerts']) if (form.elements[key]) data[key] = form.elements[key].checked ? '1' : '0'; return api('/api/settings', { method: 'PUT', body: { ...data, ...extra } }).then(saved => { if (state.meta) state.meta = { ...state.meta, settings: saved }; toast('تنظیمات ذخیره شد.'); refresh(); }); };
  $('#store-settings', page).onsubmit = event => { event.preventDefault(); saveForm(event.target).catch(error => toast(error.message, 'error')); }; $('#invoice-settings', page).onsubmit = event => { event.preventDefault(); saveForm(event.target).catch(error => toast(error.message, 'error')); }; $('#sms-settings', page).onsubmit = event => { event.preventDefault(); saveForm(event.target).catch(error => toast(error.message, 'error')); };
  $('#change-password', page).onclick = () => openModal({ title: 'تغییر رمز عبور', submitLabel: 'تغییر رمز', body: `<div class="field"><label>رمز فعلی</label><input type="password" name="current_password" required></div><div class="field"><label>رمز جدید (حداقل ۸ کاراکتر)</label><input type="password" name="new_password" minlength="8" required></div>`, onSubmit: async (form, data) => { await api('/api/auth/password', { method: 'POST', body: data }); toast('رمز عبور تغییر کرد.'); } });
  $('#download-backup', page).onclick = () => downloadFile('/api/backup', backupInfo?.filename || backupFilename()).then(() => toast('فایل پشتیبان دانلود شد.')).catch(error => toast(error.message, 'error'));
  $('#restore-file', page).onchange = async event => { const file = event.target.files[0]; if (!file) return; if (!await confirmAction('بازیابی این فایل داده‌های فعلی را جایگزین می‌کند. ادامه می‌دهید؟', 'بازیابی پشتیبان')) return; try { const data = JSON.parse(await file.text()); await api('/api/restore', { method: 'POST', body: data }); localStorage.removeItem('chaw_token'); location.reload(); } catch (error) { toast(error.message, 'error'); } };
  setupInvoicePaperPreview(page, settings, previewInvoice);
  setupThemePicker(page);
}

function setupInvoicePaperPreview(root, initialSettings, invoice) {
  const form = $('#invoice-settings', root);
  const mount = $('#invoice-paper-preview-mount', root);
  const label = $('#invoice-paper-preview-label', root);
  if (!form || !mount || !label) return;
  const update = () => {
    const data = new FormData(form);
    const draft = {
      ...initialSettings,
      invoice_page_size: data.get('invoice_page_size'),
      invoice_orientation: data.get('invoice_orientation')
    };
    const paper = invoicePaper(draft);
    mount.innerHTML = invoicePreview(invoice, draft);
    label.textContent = `${paper.size} · ${paper.orientation === 'portrait' ? 'عمودی' : 'افقی'}`;
  };
  form.querySelectorAll('[name="invoice_page_size"], [name="invoice_orientation"]').forEach(control => control.addEventListener('change', update));
  update();
}

function setupThemePicker(root) {
  const picker = $('#appearance-settings', root);
  if (!picker) return;
  const choices = $$('input[name="theme_choice"]', picker);
  const preview = $('#theme-preview', picker);
  const previewName = $('#theme-preview-name', picker);
  const selectedChoice = () => choices.find(choice => choice.checked)?.value || getTheme();
  const updatePreview = () => {
    const selected = selectedChoice();
    const definition = themeDefinition(selected);
    preview.dataset.theme = selected;
    preview.classList.toggle('apple-crystal-glass', selected === THEME_ID);
    preview.classList.toggle('espresso-preview', selected !== THEME_ID);
    previewName.textContent = `${definition.name} · ${definition.persianName}`;
  };
  const selectCommittedTheme = theme => {
    choices.forEach(choice => { choice.checked = choice.value === theme; });
    updatePreview();
  };
  choices.forEach(choice => choice.addEventListener('change', updatePreview));
  updatePreview();
  $('#apply-theme', picker).onclick = async () => {
    const selected = selectedChoice();
    const previous = getCommittedTheme();
    const button = $('#apply-theme', picker);
    button.disabled = true;
    // Preview the whole shell without touching either preference store.
    previewTheme(selected);
    try {
      await api('/api/settings', { method: 'PUT', body: { theme: selected } });
      commitTheme(selected);
      if (state.meta) state.meta = { ...state.meta, settings: { ...state.meta.settings, theme: selected } };
      toast(`تم «${themeDefinition(selected).persianName}» فعال و ذخیره شد.`);
      refresh();
    } catch (error) {
      restoreThemePreview();
      selectCommittedTheme(previous);
      toast(error.message, 'error');
    } finally { button.disabled = false; }
  };
}

export async function renderAudit(page) {
  page.innerHTML = loadingState(); const logs = await api('/api/audit'); page.innerHTML = `${pageHeader('سابقه تغییرات', 'رویدادهای حساس مالی، انبار و تنظیمات', '')}<section class="card">${logs.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>تاریخ</th><th>رویداد</th><th>موجودیت</th><th>شناسه</th><th>جزئیات</th></tr></thead><tbody>${logs.map(log => `<tr><td>${formatDate(log.created_at)}</td><td><span class="tag">${escapeHtml(log.action)}</span></td><td>${escapeHtml(log.entity_type)}</td><td class="num">${escapeHtml(log.entity_id)}</td><td><code style="font-size:10px;white-space:normal">${escapeHtml(log.details || '')}</code></td></tr>`).join('')}</tbody></table></div>` : emptyState('رویدادی ثبت نشده', 'عملیات حساس پس از انجام در این بخش ثبت می‌شوند.')}</section>`;
}

// ---------- Public invoice link ----------
export async function renderPublicShare(token, root) {
  root.innerHTML = loadingState();
  const data = await api(`/api/public/invoices/${encodeURIComponent(token)}`);
  const invoice = data.invoice; const settings = data.settings || {};
  setInvoicePrintPage(true, settings);
  root.innerHTML = `<div class="public-screen"><div class="public-container">
    <div class="public-top"><div class="public-brand">${logoMark(43)}<div><strong>${escapeHtml(settings.store_name || 'CHAW COFFEE')}</strong><small>${escapeHtml(settings.store_title || 'حسابداری فروش قهوه')}</small></div></div><div class="public-actions"><button class="button secondary" id="public-share">${icon('share', 16)} <span>اشتراک فایل PDF</span></button><button class="button secondary" id="public-pdf-top">${icon('pdf', 16)} <span>دریافت PDF</span></button><button class="button primary" id="public-print">${icon('print', 16)} <span>چاپ</span></button></div></div>
    <div class="public-invoice"><div class="public-invoice-body">${invoicePreview(invoice, settings)}<div class="public-share-actions no-print"><button class="button primary" id="public-pdf">${icon('download', 16)} دانلود فاکتور PDF</button></div></div></div>
    <div class="public-footer"><strong>CHAW COFFEE</strong> · ${escapeHtml(settings.store_header || BRAND_SLOGANS[0])}<br>${escapeHtml(settings.store_phone ? faDigits(settings.store_phone) : '')} · ${escapeHtml(settings.store_address || '')}</div>
  </div></div>`;
  const downloadPublicPdf = () => downloadFile(`/api/public/invoices/${encodeURIComponent(token)}/pdf?download=1`, `invoice-${invoice.invoice_number}.pdf`).catch(error => toast(error.message, 'error'));
  $('#public-pdf-top', root).onclick = downloadPublicPdf; $('#public-pdf', root).onclick = downloadPublicPdf;
  $('#public-print', root).onclick = () => window.print();
  $('#public-share', root).onclick = event => openInvoiceShare(invoice, { publicToken: token, button: event.currentTarget });
}

// ---------- Route dispatcher ----------
export async function renderPage(path, page) {
  setInvoicePrintPage(false);
  const clean = String(path || '').replace(/^#\/?/, '').split('?')[0]; const parts = clean.split('/').filter(Boolean);
  if (!parts.length || parts[0] === 'dashboard') return renderDashboard(page);
  if (parts[0] === 'products') return renderProducts(page);
  if (parts[0] === 'customers') return renderCustomers(page);
  if (parts[0] === 'customer' && parts[1]) return renderCustomer(page, parts[1]);
  if (parts[0] === 'invoices') return renderInvoices(page);
  if (parts[0] === 'invoice' && parts[1] === 'new') return renderInvoiceForm(page);
  if (parts[0] === 'invoice' && parts[1] && parts[2] === 'edit') return renderInvoiceForm(page, parts[1]);
  if (parts[0] === 'invoice' && parts[1]) return renderInvoiceDetail(page, parts[1]);
  if (parts[0] === 'transactions') return renderTransactions(page);
  if (parts[0] === 'stock') return renderStock(page);
  if (parts[0] === 'reports') return renderReports(page);
  if (parts[0] === 'suppliers') return renderSuppliers(page);
  if (parts[0] === 'settings') return renderSettings(page);
  if (parts[0] === 'audit') return renderAudit(page);
  return renderDashboard(page);
}
