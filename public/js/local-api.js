import { createXlsx } from './xlsx.js';
import { decodeShare, encodeShare } from './share-codec.js';
import { calculateProfitMetrics, isLowStock } from './accounting-utils.js';
import {
  ensureJalaali, latinDigits, toInteger, toQuantity, normalizeDate, todayISO, todayJalali,
  persianDate, jalaliMonthRange, convertQuantity, priceForUnit, jalaliDateLabel, backupFilename
} from './date-utils.js';

const STORAGE_KEY = 'chaw_local_database_v1';
const BACKUP_STATUS_KEY = 'chaw_local_backup_status_v1';
const TABLES = ['categories', 'products', 'customers', 'suppliers', 'invoices', 'invoice_items', 'payments', 'expenses', 'stock_movements', 'product_price_history', 'audit_logs', 'sms_logs', 'users', 'sessions'];
const clone = value => JSON.parse(JSON.stringify(value));
const bool = value => value === true || value === '1' || value === 1;
const DEFAULT_SETTINGS = {
  store_name: 'CHAW COFFEE', store_title: 'حسابداری فروش قهوه', store_phone: '021-00000000',
  store_address: 'تهران، ایران', store_header: 'ساده، سریع و دقیق.', currency: 'TOMAN', invoice_prefix: 'CHAW',
  invoice_page_size: 'A4', invoice_orientation: 'landscape',
  allow_negative_stock: false, low_stock_alerts: true, sms_provider: 'none', sms_webhook_url: '', sms_api_key: '',
  sms_template: 'فاکتور {invoice_number} — مبلغ نهایی: {total} {currency} — مانده: {balance} {currency} — {pdf_url}', theme: 'apple-crystal-glass'
};
function initialDatabase() {
  return {
    version: 1, settings: clone(DEFAULT_SETTINGS),
    users: [{ id: 1, username: 'admin', name: 'مدیر فروشگاه', password: 'chaw1234' }], sessions: [],
    ...Object.fromEntries(TABLES.filter(table => !['users', 'sessions'].includes(table)).map(table => [table, []]))
  };
}
let db;
function load() {
  if (db) return db;
  const fresh = initialDatabase();
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    db = saved ? { ...fresh, ...saved, settings: { ...fresh.settings, ...(saved.settings || {}) } } : fresh;
  } catch (_) { db = fresh; }
  for (const table of TABLES) if (!Array.isArray(db[table])) db[table] = [];
  return db;
}
function persist() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(db)); }
  catch (error) { const err = new Error('حافظه مرورگر پر است. یک نسخه پشتیبان دانلود کنید و داده‌های قدیمی را پاک کنید.'); err.status = 507; throw err; }
}
function transaction(callback) {
  load(); const before = clone(db);
  try { const result = callback(); persist(); return result; }
  catch (error) { db = before; throw error; }
}
function nextId(table) { return Math.max(0, ...db[table].map(row => Number(row.id) || 0)) + 1; }
function insert(table, values) {
  const row = { id: nextId(table), created_at: new Date().toISOString(), ...values };
  db[table].push(row); return row;
}
function patch(table, id, values) {
  const row = db[table].find(item => String(item.id) === String(id));
  if (!row) return null;
  Object.assign(row, values, { updated_at: new Date().toISOString() }); return row;
}
function audit(action, entityType, entityId, details = {}) {
  insert('audit_logs', { action, entity_type: entityType, entity_id: String(entityId), details: JSON.stringify(details) });
}
function randomToken() {
  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(24); globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
function settings() { load(); return db.settings; }
function currencyLabel() { return String(settings().currency || 'TOMAN').toUpperCase() === 'RIAL' ? 'ریال' : 'تومان'; }
function cleanSettings() { return { ...settings(), sms_api_key: '', sms_api_key_set: Boolean(settings().sms_api_key) }; }
function userView(user) { const { password, ...safe } = user; return safe; }
function currentUser() { load(); return db.users[0]; }
function customerBalance(customerId) {
  load(); const id = Number(customerId);
  const invoices = db.invoices.filter(invoice => Number(invoice.customer_id) === id && invoice.status === 'issued');
  const sales = invoices.filter(invoice => invoice.kind !== 'return').reduce((sum, invoice) => sum + Number(invoice.total), 0);
  const returns = invoices.filter(invoice => invoice.kind === 'return').reduce((sum, invoice) => sum + Number(invoice.total), 0);
  const receipts = db.payments.filter(payment => Number(payment.customer_id) === id && payment.type === 'receipt' && !payment.voided_at).reduce((sum, payment) => sum + Number(payment.amount), 0);
  const refunds = db.payments.filter(payment => Number(payment.customer_id) === id && payment.type === 'refund' && !payment.voided_at).reduce((sum, payment) => sum + Number(payment.amount), 0);
  return sales - returns - receipts + refunds;
}
function customerSummary(customer) {
  const id = customer.id;
  return { ...customer, balance: customerBalance(id),
    total_purchases: db.invoices.filter(invoice => Number(invoice.customer_id) === Number(id) && invoice.status === 'issued' && invoice.kind !== 'return').reduce((sum, invoice) => sum + Number(invoice.total), 0),
    total_paid: db.payments.filter(payment => Number(payment.customer_id) === Number(id) && payment.type === 'receipt' && !payment.voided_at).reduce((sum, payment) => sum + Number(payment.amount), 0)
  };
}
function invoiceFinancials(invoice) {
  const receipts = db.payments.filter(payment => Number(payment.invoice_id) === Number(invoice.id) && payment.type === 'receipt' && !payment.voided_at).reduce((sum, payment) => sum + Number(payment.amount), 0);
  const refunds = db.payments.filter(payment => Number(payment.invoice_id) === Number(invoice.id) && payment.type === 'refund' && !payment.voided_at).reduce((sum, payment) => sum + Number(payment.amount), 0);
  const isReturn = invoice.kind === 'return';
  return { ...invoice, receipts, refunds, paid: isReturn ? refunds : receipts, balance: isReturn ? Number(invoice.total) - refunds + receipts : Number(invoice.total) - receipts + refunds };
}
function invoiceWithItems(id) {
  load(); const invoice = db.invoices.find(item => String(item.id) === String(id));
  if (!invoice) return null;
  const customer = db.customers.find(item => String(item.id) === String(invoice.customer_id)) || {};
  return { ...invoiceFinancials(invoice), customer_name: customer.name || '', customer_company: customer.company || '', customer_phone: customer.phone || '', customer_address: customer.address || '', customer_type: customer.type || '',
    items: clone(db.invoice_items.filter(item => String(item.invoice_id) === String(id)).sort((a, b) => a.id - b.id)), persian_date: persianDate(invoice.invoice_date), store_settings: cleanSettings() };
}
function invoiceList(filter = () => true) {
  load();
  return db.invoices.filter(filter).map(invoice => {
    const customer = db.customers.find(item => String(item.id) === String(invoice.customer_id)) || {};
    return { ...invoiceFinancials(invoice), customer_name: customer.name || '', customer_company: customer.company || '', customer_phone: customer.phone || '', persian_date: persianDate(invoice.invoice_date) };
  }).sort((a, b) => String(b.invoice_date).localeCompare(String(a.invoice_date)) || b.id - a.id);
}
function paymentList(filter = () => true) {
  load();
  return db.payments.filter(filter).map(payment => {
    const customer = db.customers.find(item => String(item.id) === String(payment.customer_id)) || {};
    const supplier = db.suppliers.find(item => String(item.id) === String(payment.supplier_id)) || {};
    return { ...payment, customer_name: customer.name || '', customer_company: customer.company || '', supplier_name: supplier.name || '' };
  }).sort((a, b) => String(b.transaction_date).localeCompare(String(a.transaction_date)) || b.id - a.id);
}
function expenseList(filter = () => true) {
  load();
  return db.expenses.filter(filter).map(expense => {
    const payment = db.payments.find(item => String(item.id) === String(expense.payment_id)) || {};
    return { ...expense, voided_at: payment.voided_at || null, void_reason: payment.void_reason || null };
  }).sort((a, b) => String(b.transaction_date).localeCompare(String(a.transaction_date)) || b.id - a.id);
}
function stockMovementList(filter = () => true) {
  load();
  return db.stock_movements.filter(filter).map(movement => {
    const product = db.products.find(item => String(item.id) === String(movement.product_id)) || {};
    return { ...movement, product_name: product.name || '', product_unit: product.unit || movement.unit };
  }).sort((a, b) => b.id - a.id);
}
function ledgerForCustomer(customerId) {
  const entries = [];
  for (const invoice of db.invoices.filter(item => Number(item.customer_id) === Number(customerId) && item.status === 'issued').sort((a, b) => String(a.invoice_date).localeCompare(String(b.invoice_date)) || a.id - b.id)) {
    const isReturn = invoice.kind === 'return';
    entries.push({ date: invoice.invoice_date, description: `${isReturn ? 'برگشت فاکتور' : 'فاکتور'} ${invoice.invoice_number}`, debit: isReturn ? 0 : invoice.total, credit: isReturn ? invoice.total : 0, type: 'invoice', id: invoice.id });
  }
  for (const payment of db.payments.filter(item => Number(item.customer_id) === Number(customerId) && ['receipt', 'refund'].includes(item.type) && !item.voided_at).sort((a, b) => String(a.transaction_date).localeCompare(String(b.transaction_date)) || a.id - b.id)) {
    const receipt = payment.type === 'receipt';
    entries.push({ date: payment.transaction_date, description: `${receipt ? 'دریافت وجه' : 'بازپرداخت'} ${payment.reference || ''}`.trim(), debit: receipt ? 0 : payment.amount, credit: receipt ? payment.amount : 0, type: 'payment', id: payment.id });
  }
  entries.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.id - b.id);
  let balance = 0;
  return entries.map(entry => { balance += Number(entry.debit) - Number(entry.credit); return { ...entry, balance }; });
}
function productView(product) {
  const category = db.categories.find(item => String(item.id) === String(product.category_id));
  return { ...product, category_name: category?.name || '' };
}
function requireRecord(table, id, message) {
  const row = db[table].find(item => String(item.id) === String(id));
  if (!row) { const error = new Error(message); error.status = 404; throw error; }
  return row;
}
function fail(status, message) { const error = new Error(message); error.status = status; throw error; }
function nonNegativeQuantity(value, fallback = 0) {
  const quantity = toQuantity(value === null || value === undefined || value === '' ? fallback : value);
  if (quantity < 0) fail(400, 'موجودی و حداقل موجودی نمی‌تواند منفی باشد.');
  return quantity;
}

function normalizeItems(rawItems, saleType) {
  if (!Array.isArray(rawItems) || !rawItems.length) fail(400, 'حداقل یک محصول برای فاکتور انتخاب کنید.');
  return rawItems.map((raw, index) => {
    const product = db.products.find(item => String(item.id) === String(raw.product_id) && item.active !== 0);
    if (!product) fail(400, `محصول ردیف ${index + 1} پیدا نشد یا غیرفعال است.`);
    const quantity = toQuantity(raw.quantity); if (quantity <= 0) fail(400, `مقدار محصول ردیف ${index + 1} باید بزرگ‌تر از صفر باشد.`);
    const unit = raw.unit || product.unit; const baseQuantity = convertQuantity(quantity, unit, product.unit);
    const unitPrice = raw.unit_price !== undefined && raw.unit_price !== '' ? toInteger(raw.unit_price) : priceForUnit(product, unit, saleType);
    const discount = toInteger(raw.discount); const gross = Math.round(quantity * unitPrice);
    if (discount < 0 || discount > gross) fail(400, `تخفیف ردیف ${index + 1} معتبر نیست.`);
    const costUnit = Math.max(0, Math.round(product.purchase_price * convertQuantity(1, unit, product.unit)));
    return { product_id: product.id, product_name: product.name, quantity, unit, unit_price: unitPrice, discount, line_total: gross - discount, cost_unit: costUnit, cost_total: Math.round(quantity * costUnit), base_quantity: baseQuantity };
  });
}
function calculateTotals(items, headerDiscount, shipping) {
  const subtotal = items.reduce((sum, item) => sum + Math.round(item.quantity * item.unit_price), 0);
  const discount = items.reduce((sum, item) => sum + item.discount, 0) + headerDiscount;
  const total = subtotal - discount + shipping;
  if (headerDiscount < 0 || shipping < 0 || discount > subtotal + shipping || total < 0) fail(400, 'تخفیف یا مبلغ نهایی معتبر نیست.');
  return { subtotal, discount, header_discount: headerDiscount, shipping, total, cost_total: items.reduce((sum, item) => sum + item.cost_total, 0) };
}
function insertItems(invoiceId, items) {
  return items.map(item => {
    const row = insert('invoice_items', { invoice_id: invoiceId, product_id: item.product_id, product_name: item.product_name, quantity: item.quantity, unit: item.unit, unit_price: item.unit_price, discount: item.discount, line_total: item.line_total, cost_unit: item.cost_unit });
    return { ...item, item_id: row.id };
  });
}
function applyStock(invoiceId, items, kind) {
  for (const item of items) {
    const product = requireRecord('products', item.product_id, 'محصول پیدا نشد.');
    const delta = kind === 'return' ? item.base_quantity : -item.base_quantity;
    const balance = Number(product.stock) + delta;
    if (balance < 0 && !bool(settings().allow_negative_stock)) fail(409, `موجودی ${product.name} برای این عملیات کافی نیست.`);
    patch('products', product.id, { stock: balance });
    insert('stock_movements', { product_id: product.id, invoice_id: invoiceId, invoice_item_id: item.item_id, movement_type: kind === 'return' ? 'return' : 'sale', quantity_delta: delta, unit: product.unit, balance_after: balance, notes: kind === 'return' ? `برگشت از فاکتور ${invoiceId}` : `فروش فاکتور ${invoiceId}` });
  }
}
function reverseStock(invoiceId) {
  const movements = db.stock_movements.filter(item => String(item.invoice_id) === String(invoiceId) && ['sale', 'return'].includes(item.movement_type)).sort((a, b) => a.id - b.id);
  for (const old of movements) {
    const product = db.products.find(item => String(item.id) === String(old.product_id)); if (!product) continue;
    const delta = -Number(old.quantity_delta); const balance = Number(product.stock) + delta;
    if (balance < 0 && !bool(settings().allow_negative_stock)) fail(409, `برای اصلاح فاکتور، موجودی ${product.name} کافی نیست.`);
    patch('products', product.id, { stock: balance });
    insert('stock_movements', { product_id: product.id, invoice_id: invoiceId, movement_type: 'adjustment', quantity_delta: delta, unit: product.unit, balance_after: balance, notes: `اصلاح یا ابطال فاکتور ${invoiceId}` });
  }
}
function makePayment(invoice, amount, body, date) {
  if (amount <= 0) return null;
  const customer = db.customers.find(item => String(item.id) === String(invoice.customer_id));
  return insert('payments', { invoice_id: invoice.id, customer_id: invoice.customer_id, type: invoice.kind === 'return' ? 'refund' : 'receipt', category: body.payment_category || 'debt', method: body.payment_method || 'cash', amount, transaction_date: date, counterparty: customer?.company || customer?.name || '', notes: body.notes || '' }).id;
}
function nextInvoiceNumber(kind, date) {
  const sequence = Math.max(0, ...db.invoices.map(invoice => Number(invoice.invoice_seq) || 0)) + 1;
  const prefix = kind === 'return' ? 'RET' : (settings().invoice_prefix || 'CHAW');
  const year = persianDate(date).split('/')[0];
  return { sequence, number: `${prefix}-${year}-${String(sequence).padStart(4, '0')}` };
}
function createInvoice(body) {
  load(); const kind = body.kind === 'return' ? 'return' : 'sale';
  if (body.kind !== undefined && body.kind !== 'return' && body.kind !== 'sale') fail(400, 'نوع سند معتبر نیست.');
  const saleType = body.sale_type !== undefined ? body.sale_type : 'retail';
  if (!['retail', 'wholesale'].includes(saleType)) fail(400, 'نوع فروش معتبر نیست.');
  const date = normalizeDate(body.invoice_date || body.date);
  const isProforma = bool(body.is_proforma); const requestedStatus = body.status !== undefined ? body.status : 'issued';
  if (!['draft', 'issued'].includes(requestedStatus)) fail(400, 'وضعیت فاکتور معتبر نیست.');
  const status = isProforma ? 'draft' : requestedStatus;
  const customer = db.customers.find(item => String(item.id) === String(body.customer_id)); if (!customer) fail(400, 'مشتری انتخاب شده معتبر نیست.');
  if (kind === 'return') {
    const original = db.invoices.find(item => String(item.id) === String(body.return_of_invoice_id) && item.kind === 'sale' && item.status === 'issued');
    if (!original || String(original.customer_id) !== String(customer.id)) fail(400, 'فاکتور اصلی برای برگشت معتبر نیست.');
  }
  const items = normalizeItems(body.items, saleType); const headerDiscount = toInteger(body.discount ?? body.header_discount); const shipping = toInteger(body.shipping);
  const totals = calculateTotals(items, headerDiscount, shipping); const paid = status === 'issued' ? toInteger(body.paid) : 0;
  if (paid < 0 || paid > totals.total) fail(400, 'مبلغ پرداخت‌شده نمی‌تواند بیشتر از مبلغ نهایی باشد.');
  const id = transaction(() => {
    const numbering = nextInvoiceNumber(kind, date);
    const invoice = insert('invoices', { invoice_number: numbering.number, invoice_seq: numbering.sequence, customer_id: customer.id, sale_type: saleType, kind, status, is_proforma: isProforma ? 1 : 0, return_of_invoice_id: kind === 'return' ? body.return_of_invoice_id : null, invoice_date: date, ...totals, notes: body.notes || '', share_token: randomToken() });
    const inserted = insertItems(invoice.id, items); if (status === 'issued') applyStock(invoice.id, inserted, kind); if (paid > 0) makePayment(invoice, paid, body, date);
    audit('invoice.create', 'invoice', invoice.id, { number: numbering.number, status, total: totals.total, paid }); return invoice.id;
  });
  return invoiceWithItems(id);
}
function updateInvoice(id, body) {
  load(); const existing = requireRecord('invoices', id, 'فاکتور پیدا نشد.'); if (existing.status === 'void') fail(409, 'فاکتور ابطال‌شده قابل ویرایش نیست.');
  const oldFinancial = invoiceFinancials(existing);
  const targetStatus = bool(body.is_proforma) ? 'draft' : (body.status !== undefined ? body.status : existing.status);
  if (!['draft', 'issued'].includes(targetStatus)) fail(400, 'وضعیت فاکتور معتبر نیست.');
  if (existing.status === 'issued' && targetStatus === 'draft') fail(409, 'برای بازگرداندن فاکتور به پیش‌نویس، ابتدا آن را ابطال کنید.');
  let customer = db.customers.find(item => String(item.id) === String(existing.customer_id));
  if (!customer) fail(400, 'مشتری فاکتور معتبر نیست.');
  if (body.customer_id !== undefined) {
    customer = db.customers.find(item => String(item.id) === String(body.customer_id));
    if (!customer) fail(400, 'مشتری انتخاب شده معتبر نیست.');
  }
  if (existing.kind === 'return') {
    const original = db.invoices.find(item => String(item.id) === String(existing.return_of_invoice_id) && item.kind === 'sale');
    if (!original || String(original.customer_id) !== String(customer.id)) fail(400, 'مشتری برگشت باید با فاکتور اصلی یکسان باشد.');
  }
  const customerChanged = String(customer.id) !== String(existing.customer_id);
  if (customerChanged && db.payments.some(payment => String(payment.invoice_id) === String(existing.id) && !payment.voided_at)) fail(409, 'برای تغییر مشتری، ابتدا تراکنش‌های پرداخت این فاکتور را ابطال کنید.');
  const saleType = body.sale_type !== undefined ? body.sale_type : existing.sale_type;
  if (!['retail', 'wholesale'].includes(saleType)) fail(400, 'نوع فروش معتبر نیست.');
  const date = normalizeDate(body.invoice_date || existing.invoice_date);
  const items = normalizeItems(body.items, saleType); const headerDiscount = body.discount !== undefined || body.header_discount !== undefined ? toInteger(body.discount ?? body.header_discount) : existing.header_discount;
  const shipping = body.shipping !== undefined ? toInteger(body.shipping) : existing.shipping; const totals = calculateTotals(items, headerDiscount, shipping);
  const targetPaid = targetStatus === 'draft' ? 0 : (body.paid !== undefined ? toInteger(body.paid) : oldFinancial.paid);
  if (targetPaid < 0 || targetPaid > totals.total) fail(400, 'مبلغ پرداخت‌شده معتبر نیست.');
  if (existing.status === 'issued' && targetPaid < oldFinancial.paid) fail(409, 'برای کاهش پرداخت‌ها، تراکنش پرداخت را ابطال کنید.');
  transaction(() => {
    if (existing.status === 'issued') reverseStock(existing.id);
    db.invoice_items = db.invoice_items.filter(item => String(item.invoice_id) !== String(existing.id));
    patch('invoices', existing.id, { customer_id: customer.id, sale_type: saleType, invoice_date: date, ...totals, notes: body.notes !== undefined ? body.notes : existing.notes, status: targetStatus, is_proforma: body.is_proforma !== undefined ? (bool(body.is_proforma) ? 1 : 0) : (targetStatus === 'draft' ? existing.is_proforma : 0) });
    const inserted = insertItems(existing.id, items); if (targetStatus === 'issued') applyStock(existing.id, inserted, existing.kind);
    const difference = targetPaid - oldFinancial.paid; if (targetStatus === 'issued' && difference > 0) makePayment({ ...existing, customer_id: customer.id }, difference, body, date);
    audit('invoice.update', 'invoice', existing.id, { before: { total: existing.total, status: existing.status, customer_id: existing.customer_id }, after: { total: totals.total, status: targetStatus, paid: targetPaid, customer_id: customer.id } });
  });
  return invoiceWithItems(id);
}
function voidInvoice(id, reason) {
  load(); const invoice = requireRecord('invoices', id, 'فاکتور پیدا نشد.'); if (invoice.status === 'void') fail(409, 'فاکتور قبلاً ابطال شده است.'); if (!String(reason || '').trim()) fail(400, 'ثبت دلیل ابطال الزامی است.');
  transaction(() => { if (invoice.status === 'issued') reverseStock(id); patch('invoices', id, { status: 'void', void_reason: String(reason).trim() }); audit('invoice.void', 'invoice', id, { reason }); });
  return invoiceWithItems(id);
}
function copyInvoice(id) {
  const original = invoiceWithItems(id); if (!original) fail(404, 'فاکتور پیدا نشد.');
  const lineDiscount = original.items.reduce((sum, item) => sum + Number(item.discount), 0);
  return createInvoice({ customer_id: original.customer_id, sale_type: original.sale_type, kind: 'sale', status: 'draft', is_proforma: true, invoice_date: todayISO(), items: original.items.map(item => ({ product_id: item.product_id, quantity: item.quantity, unit: item.unit, unit_price: item.unit_price, discount: item.discount })), discount: Math.max(0, original.header_discount || (original.discount - lineDiscount)), shipping: original.shipping, notes: original.notes, paid: 0 });
}
function returnInvoice(id, body) {
  const original = invoiceWithItems(id); if (!original || original.kind !== 'sale' || original.status !== 'issued') fail(404, 'فاکتور اصلی برای برگشت پیدا نشد.');
  return createInvoice({ customer_id: original.customer_id, sale_type: original.sale_type, kind: 'return', status: 'issued', return_of_invoice_id: id, invoice_date: body.invoice_date || todayISO(), items: original.items.map(item => ({ product_id: item.product_id, quantity: item.quantity, unit: item.unit, unit_price: item.unit_price, discount: item.discount })), discount: original.header_discount || 0, shipping: body.shipping !== undefined ? body.shipping : original.shipping, notes: body.notes || `برگشت از فاکتور ${original.invoice_number}`, paid: body.paid || 0, payment_method: body.payment_method || 'cash', payment_category: 'refund' });
}

function createProduct(body) {
  const name = String(body.name || '').trim(); if (!name) fail(400, 'نام محصول الزامی است.');
  const unit = ['kg', 'g', 'package', 'count'].includes(body.unit) ? body.unit : 'kg'; const code = String(body.code || '').trim() || `PRD-${String(Date.now()).slice(-6)}`;
  const values = { name, code, category_id: body.category_id || null, type: body.type || 'bean', unit, image_url: body.image_url || null, purchase_price: toInteger(body.purchase_price), wholesale_price: toInteger(body.wholesale_price), retail_price: toInteger(body.retail_price), stock: nonNegativeQuantity(body.stock ?? 0), min_stock: nonNegativeQuantity(body.min_stock ?? 0), description: body.description || '', active: 1 };
  const id = transaction(() => {
    const product = insert('products', values);
    if (values.stock !== 0) insert('stock_movements', { product_id: product.id, movement_type: 'opening', quantity_delta: values.stock, unit, balance_after: values.stock, notes: 'موجودی اولیه' });
    for (const field of ['purchase_price', 'wholesale_price', 'retail_price']) insert('product_price_history', { product_id: product.id, field, old_value: 0, new_value: values[field] });
    audit('product.create', 'product', product.id, { name, code }); return product.id;
  });
  return productView(requireRecord('products', id, 'محصول پیدا نشد.'));
}
function updateProduct(id, body) {
  const old = requireRecord('products', id, 'محصول پیدا نشد.'); const name = String(body.name ?? old.name).trim(); if (!name) fail(400, 'نام محصول الزامی است.');
  const values = { name, code: body.code ?? old.code, category_id: body.category_id ?? old.category_id, type: body.type ?? old.type, unit: body.unit ?? old.unit, image_url: body.image_url ?? old.image_url, purchase_price: toInteger(body.purchase_price ?? old.purchase_price), wholesale_price: toInteger(body.wholesale_price ?? old.wholesale_price), retail_price: toInteger(body.retail_price ?? old.retail_price), min_stock: nonNegativeQuantity(body.min_stock ?? old.min_stock), description: body.description ?? old.description };
  transaction(() => { patch('products', id, values); for (const field of ['purchase_price', 'wholesale_price', 'retail_price']) if (Number(old[field]) !== Number(values[field])) insert('product_price_history', { product_id: old.id, field, old_value: old[field], new_value: values[field] }); audit('product.update', 'product', old.id, { before: old, after: values }); });
  return productView(requireRecord('products', id, 'محصول پیدا نشد.'));
}
function createCustomer(body) {
  const name = String(body.name || '').trim(); if (!name) fail(400, 'نام مشتری الزامی است.');
  const id = transaction(() => { const customer = insert('customers', { name, company: body.company || '', phone: body.phone || '', phone2: body.phone2 || '', address: body.address || '', type: body.type === 'wholesale' ? 'wholesale' : 'retail', notes: body.notes || '' }); audit('customer.create', 'customer', customer.id, { name }); return customer.id; });
  return customerSummary(requireRecord('customers', id, 'مشتری پیدا نشد.'));
}
function updateCustomer(id, body) {
  const old = requireRecord('customers', id, 'مشتری پیدا نشد.'); const name = String(body.name ?? old.name).trim(); if (!name) fail(400, 'نام مشتری الزامی است.');
  const values = { name, company: body.company ?? old.company, phone: body.phone ?? old.phone, phone2: body.phone2 ?? old.phone2, address: body.address ?? old.address, type: body.type ?? old.type, notes: body.notes ?? old.notes };
  transaction(() => { patch('customers', id, values); audit('customer.update', 'customer', old.id, { before: old, after: values }); }); return customerSummary(requireRecord('customers', id, 'مشتری پیدا نشد.'));
}
function createSupplier(body) {
  const name = String(body.name || '').trim(); if (!name) fail(400, 'نام تأمین‌کننده الزامی است.');
  const id = transaction(() => { const supplier = insert('suppliers', { name, phone: body.phone || '', address: body.address || '', notes: body.notes || '' }); audit('supplier.create', 'supplier', supplier.id, { name }); return supplier.id; }); return requireRecord('suppliers', id, 'تأمین‌کننده پیدا نشد.');
}
function updateSupplier(id, body) {
  const old = requireRecord('suppliers', id, 'تأمین‌کننده پیدا نشد.'); const values = { name: body.name ?? old.name, phone: body.phone ?? old.phone, address: body.address ?? old.address, notes: body.notes ?? old.notes };
  transaction(() => { patch('suppliers', id, values); audit('supplier.update', 'supplier', old.id, { before: old, after: values }); }); return requireRecord('suppliers', id, 'تأمین‌کننده پیدا نشد.');
}
const LOCAL_PAYMENT_TYPES = ['receipt', 'refund', 'supplier', 'expense'];
function localOptionalId(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const id = Number(latinDigits(value));
  if (!Number.isInteger(id) || id <= 0) fail(400, `${label} معتبر نیست.`);
  return id;
}
function localPaymentInput(body, old = null) {
  if (!old && (body.type === undefined || body.type === null || body.type === '')) fail(400, 'نوع تراکنش الزامی است.');
  const type = body.type ?? old?.type;
  if (!LOCAL_PAYMENT_TYPES.includes(type)) fail(400, 'نوع تراکنش معتبر نیست.');
  const amount = toInteger(body.amount ?? old?.amount); if (amount <= 0) fail(400, 'مبلغ تراکنش باید بزرگ‌تر از صفر باشد.');
  const date = normalizeDate(body.transaction_date || body.date || old?.transaction_date);
  const sameType = old && old.type === type;
  const value = (field, fallback = null) => body[field] !== undefined ? body[field] : (sameType ? old[field] : fallback);
  let invoiceId = localOptionalId(value('invoice_id'), 'فاکتور');
  let customerId = localOptionalId(value('customer_id'), 'مشتری');
  let supplierId = localOptionalId(value('supplier_id'), 'تأمین‌کننده');
  let counterparty = String(value('counterparty', '') || '').trim();
  if (type === 'receipt' || type === 'refund') {
    if (!customerId) fail(400, 'مشتری الزامی است.');
    const customer = db.customers.find(item => String(item.id) === String(customerId));
    if (!customer) fail(400, 'مشتری انتخاب شده معتبر نیست.');
    if (supplierId) fail(400, 'برای تراکنش مشتری، تأمین‌کننده انتخاب نکنید.');
    if (invoiceId) {
      const invoice = db.invoices.find(item => String(item.id) === String(invoiceId));
      if (!invoice) fail(400, 'فاکتور انتخاب شده معتبر نیست.');
      if (String(invoice.customer_id) !== String(customerId)) fail(400, 'مشتری تراکنش باید با مشتری فاکتور یکسان باشد.');
      if (invoice.status !== 'issued') fail(400, 'فقط به فاکتور ثبت‌شده می‌توان تراکنش متصل کرد.');
    }
    if (!counterparty) counterparty = customer.company || customer.name || '';
  } else if (type === 'supplier') {
    if (customerId || invoiceId) fail(400, 'برای پرداخت تأمین‌کننده، مشتری یا فاکتور انتخاب نکنید.');
    if (supplierId && !db.suppliers.some(item => String(item.id) === String(supplierId))) fail(400, 'تأمین‌کننده انتخاب شده معتبر نیست.');
    if (!supplierId && !counterparty) fail(400, 'تأمین‌کننده یا طرف حساب الزامی است.');
  } else {
    if (customerId || supplierId || invoiceId) fail(400, 'هزینه جاری نباید به مشتری، تأمین‌کننده یا فاکتور متصل باشد.');
  }
  if (type !== 'receipt' && type !== 'refund') { invoiceId = null; customerId = null; }
  if (type !== 'supplier') supplierId = null;
  const category = String(value('category', type === 'receipt' ? 'debt' : type === 'expense' ? 'other' : type) || (type === 'receipt' ? 'debt' : type === 'expense' ? 'other' : type)).trim();
  return { invoice_id: invoiceId, customer_id: customerId, supplier_id: supplierId, type, category,
    method: String(value('method', 'cash') || 'cash'), amount, transaction_date: date,
    counterparty, reference: String(value('reference', '') || '').trim(), notes: String(value('notes', '') || '').trim() };
}
function syncLocalExpense(paymentId, values) {
  const existing = db.expenses.find(item => String(item.payment_id) === String(paymentId));
  if (values.type !== 'expense') {
    if (existing) db.expenses = db.expenses.filter(item => String(item.id) !== String(existing.id));
    return null;
  }
  const fields = { transaction_date: values.transaction_date, category: values.category || 'other', amount: values.amount, method: values.method, counterparty: values.counterparty || '', reference: values.reference || '', notes: values.notes || '' };
  if (existing) { patch('expenses', existing.id, fields); return existing.id; }
  return insert('expenses', { payment_id: paymentId, ...fields }).id;
}
function createPayment(body) {
  const values = localPaymentInput(body); let id;
  transaction(() => {
    const payment = insert('payments', values); id = payment.id; syncLocalExpense(id, values);
    audit('payment.create', 'payment', id, { type: values.type, amount: values.amount, date: values.transaction_date });
  });
  return paymentList(item => String(item.id) === String(id))[0];
}
function updatePayment(id, body) {
  const old = requireRecord('payments', id, 'تراکنش پیدا نشد.'); if (old.voided_at) fail(409, 'تراکنش ابطال‌شده قابل ویرایش نیست.');
  const values = localPaymentInput(body, old);
  transaction(() => { patch('payments', id, values); syncLocalExpense(old.id, values); audit('payment.update', 'payment', old.id, { before: old, after: values }); });
  return paymentList(item => String(item.id) === String(id))[0];
}
function voidPayment(id, reason) {
  const old = requireRecord('payments', id, 'تراکنش پیدا نشد.'); if (old.voided_at) fail(409, 'تراکنش قبلاً ابطال شده است.');
  transaction(() => { patch('payments', id, { voided_at: new Date().toISOString(), void_reason: reason || 'ابطال تراکنش' }); audit('payment.void', 'payment', old.id, { reason }); }); return paymentList(item => String(item.id) === String(id))[0];
}
function createExpense(body) {
  const values = localPaymentInput({ ...body, type: 'expense' }); let id;
  transaction(() => {
    const payment = insert('payments', values); id = payment.id; const expenseId = syncLocalExpense(id, values);
    audit('expense.create', 'expense', expenseId, { amount: values.amount, category: values.category });
  });
  return expenseList(item => String(item.payment_id) === String(id))[0];
}
function updateExpense(id, body) {
  const old = requireRecord('expenses', id, 'هزینه پیدا نشد.');
  const payment = old.payment_id ? db.payments.find(item => String(item.id) === String(old.payment_id)) : null;
  if (payment?.voided_at) fail(409, 'تراکنش ابطال‌شده قابل ویرایش نیست.');
  const source = payment || { ...old, type: 'expense' };
  const values = localPaymentInput({ ...body, type: 'expense' }, source);
  transaction(() => {
    patch('expenses', id, { transaction_date: values.transaction_date, category: values.category, amount: values.amount, method: values.method, counterparty: values.counterparty, reference: values.reference, notes: values.notes });
    if (payment) patch('payments', payment.id, values);
    audit('expense.update', 'expense', old.id, { before: old, after: values });
  });
  return expenseList(item => String(item.id) === String(id))[0];
}
function voidExpense(id, reason) {
  const old = requireRecord('expenses', id, 'هزینه پیدا نشد.');
  const payment = old.payment_id ? db.payments.find(item => String(item.id) === String(old.payment_id)) : null;
  if (payment?.voided_at) fail(409, 'تراکنش قبلاً ابطال شده است.');
  transaction(() => { if (payment) { patch('payments', payment.id, { voided_at: new Date().toISOString(), void_reason: reason || 'ابطال هزینه' }); audit('expense.void', 'expense', old.id, { reason }); } });
  return expenseList(item => String(item.id) === String(id))[0];
}
function adjustStock(body) {
  const product = db.products.find(item => String(item.id) === String(body.product_id) && item.active !== 0); if (!product) fail(404, 'محصول پیدا نشد.');
  const supplierId = localOptionalId(body.supplier_id, 'تأمین‌کننده');
  if (supplierId && !db.suppliers.some(item => String(item.id) === String(supplierId))) fail(400, 'تأمین‌کننده انتخاب شده معتبر نیست.');
  const operation = body.operation || 'add'; const quantity = nonNegativeQuantity(body.quantity); const unit = body.unit || product.unit;
  if (!['add', 'remove', 'set'].includes(operation)) fail(400, 'عملیات موجودی معتبر نیست.');
  if (operation !== 'set' && quantity <= 0) fail(400, 'مقدار اصلاح موجودی باید بزرگ‌تر از صفر باشد.');
  const converted = convertQuantity(quantity, unit, product.unit);
  const delta = operation === 'set' ? converted - Number(product.stock) : operation === 'remove' ? -converted : converted; const date = normalizeDate(body.transaction_date || body.date); let paymentId = null; let movementId;
  transaction(() => {
    const balance = Number(product.stock) + delta; if (balance < 0 && !bool(settings().allow_negative_stock)) fail(409, 'موجودی پس از اصلاح منفی می‌شود.');
    patch('products', product.id, { stock: balance }); const movement = insert('stock_movements', { product_id: product.id, movement_type: body.reason || 'adjustment', quantity_delta: delta, unit: product.unit, balance_after: balance, notes: body.notes || '' }); movementId = movement.id;
    if (body.unit_cost && supplierId && delta !== 0) { const payment = insert('payments', { supplier_id: supplierId, type: 'supplier', category: 'purchase', method: body.method || 'cash', amount: Math.round(Math.abs(delta) * toInteger(body.unit_cost)), transaction_date: date, counterparty: body.counterparty || '', notes: body.notes || '' }); paymentId = payment.id; }
    audit('stock.adjust', 'product', product.id, { movement_id: movementId, delta, balance, reason: body.reason });
  });
  return { product: requireRecord('products', product.id, 'محصول پیدا نشد.'), movement: stockMovementList(item => String(item.id) === String(movementId))[0], payment_id: paymentId };
}

function invoicesForLocalReport(kind, from, to, saleType = '') {
  return db.invoices.filter(invoice => invoice.status === 'issued' && invoice.kind === kind && invoice.invoice_date >= from && invoice.invoice_date <= to && (!saleType || invoice.sale_type === saleType));
}
function activeLocalExpenses(from, to) {
  return db.expenses.filter(expense => expense.transaction_date >= from && expense.transaction_date <= to && (() => {
    const payment = db.payments.find(item => String(item.id) === String(expense.payment_id));
    return !payment || (!payment.voided_at && payment.type === 'expense');
  })());
}
function localProfitForRange(from, to, expenses = 0, saleType = '') {
  return calculateProfitMetrics(invoicesForLocalReport('sale', from, to, saleType), invoicesForLocalReport('return', from, to, saleType), expenses);
}
function reportSales(fromValue, toValue, saleType = '') {
  const from = normalizeDate(fromValue || '1300/01/01'); const to = normalizeDate(toValue || todayISO());
  const invoices = invoicesForLocalReport('sale', from, to, saleType);
  const returns = invoicesForLocalReport('return', from, to, saleType);
  const metrics = calculateProfitMetrics(invoices, returns, 0);
  const ids = new Set(invoices.map(invoice => String(invoice.id))); const returnIds = new Set(returns.map(invoice => String(invoice.id))); const groups = new Map();
  for (const item of db.invoice_items.filter(item => ids.has(String(item.invoice_id)))) {
    const group = groups.get(item.product_name) || { product_name: item.product_name, quantity: 0, amount: 0, invoice_ids: new Set() };
    group.quantity += Number(item.quantity); group.amount += Number(item.line_total); group.invoice_ids.add(String(item.invoice_id)); groups.set(item.product_name, group);
  }
  const items = [...groups.values()].map(group => ({ product_name: group.product_name, quantity: group.quantity, amount: group.amount, invoice_count: group.invoice_ids.size })).sort((a, b) => b.amount - a.amount);
  const sumType = type => invoices.filter(invoice => invoice.sale_type === type).reduce((sum, invoice) => sum + Number(invoice.total), 0);
  return { from, to, sale_type: saleType, invoices: invoiceList(invoice => ids.has(String(invoice.id))), returns: invoiceList(invoice => returnIds.has(String(invoice.id))), summary: {
    gross_sales: metrics.sales_revenue, wholesale: sumType('wholesale'), retail: sumType('retail'),
    returns: metrics.returns_value, net_sales: metrics.net_sales, invoice_count: invoices.length,
    cost_of_goods_sold: metrics.cost_of_goods_sold, gross_profit_before_returns: metrics.gross_profit_before_returns,
    gross_profit: metrics.gross_profit, returns_cost: metrics.returns_cost
  }, items };
}
function reportFinancial(fromValue, toValue) {
  const from = normalizeDate(fromValue || '1300/01/01'); const to = normalizeDate(toValue || todayISO()); const inRange = value => value >= from && value <= to;
  const sum = (items, field = 'amount') => items.reduce((total, item) => total + Number(item[field] || 0), 0);
  const receipts = sum(db.payments.filter(payment => payment.type === 'receipt' && !payment.voided_at && inRange(payment.transaction_date)));
  const supplier = sum(db.payments.filter(payment => payment.type === 'supplier' && !payment.voided_at && inRange(payment.transaction_date)));
  const expenseRows = activeLocalExpenses(from, to); const expenses = sum(expenseRows);
  const refunds = sum(db.payments.filter(payment => payment.type === 'refund' && !payment.voided_at && inRange(payment.transaction_date)));
  const metrics = localProfitForRange(from, to, expenses);
  const debt = db.customers.map(customerSummary).filter(customer => customer.balance > 0).reduce((sumValue, customer) => sumValue + customer.balance, 0);
  const categoryMap = {};
  for (const expense of expenseRows) categoryMap[expense.category] = (categoryMap[expense.category] || 0) + Number(expense.amount || 0);
  const categories = Object.entries(categoryMap).map(([category, amount]) => ({ category, amount }));
  return { from, to, receipts, supplier_payments: supplier, expenses, refunds, ...metrics, customer_debt: debt, categories };
}
function reportProducts() {
  const products = db.products.filter(product => product.active !== 0).map(product => {
    const items = db.invoice_items.filter(item => String(item.product_id) === String(product.id) && db.invoices.find(invoice => String(invoice.id) === String(item.invoice_id) && invoice.status === 'issued' && invoice.kind === 'sale'));
    return { ...productView(product), sold_quantity: items.reduce((sum, item) => sum + Number(item.quantity), 0), sales_amount: items.reduce((sum, item) => sum + Number(item.line_total), 0) };
  }).sort((a, b) => b.sales_amount - a.sales_amount);
  return { products, summary: { stock_value: products.reduce((sum, product) => sum + Number(product.stock) * Number(product.purchase_price), 0), low_stock: products.filter(isLowStock).length } };
}
function backup() {
  load(); const tables = {}; const iso = todayISO(); const label = jalaliDateLabel(iso);
  for (const table of [...TABLES, 'settings']) tables[table] = table === 'settings' ? { columns: Object.keys(db.settings), rows: [clone(db.settings)] } : { columns: Object.keys(db[table][0] || {}), rows: clone(db[table]) };
  return {
    application: 'CHAW COFFEE', version: 1, backup_name: 'فایل پشتیبان',
    backup_date: label, backup_number: label, backup_date_jalali: persianDate(iso),
    exported_at: new Date().toISOString(), tables
  };
}
function dailyBackupKey(iso = todayISO()) { return `chaw_local_backup_${iso}`; }
function backupInfo() {
  const iso = todayISO(); const label = jalaliDateLabel(iso); let saved = {};
  try { saved = JSON.parse(localStorage.getItem(BACKUP_STATUS_KEY) || '{}'); } catch (_) {}
  return {
    application: 'CHAW COFFEE', ...saved,
    backup_name: 'فایل پشتیبان', backup_date: label,
    backup_number: label, backup_date_jalali: persianDate(iso), filename: backupFilename(iso),
    exists: Boolean(localStorage.getItem(dailyBackupKey(iso))), automatic: true, local_mode: true
  };
}
function ensureDailyBackup() {
  load(); const iso = todayISO(); const key = dailyBackupKey(iso);
  try {
    if (!localStorage.getItem(key)) {
      const data = backup(); localStorage.setItem(key, JSON.stringify(data, null, 2));
      const info = backupInfo(); localStorage.setItem(BACKUP_STATUS_KEY, JSON.stringify({ ...info, created_at: data.exported_at }));
    }
    return backupInfo();
  } catch (error) {
    const info = { ...backupInfo(), exists: false, error: 'حافظه مرورگر برای ایجاد فایل پشتیبان کافی نیست.' };
    try { localStorage.setItem(BACKUP_STATUS_KEY, JSON.stringify(info)); } catch (_) {}
    return info;
  }
}
function restore(backupData) {
  if (!backupData || backupData.application !== 'CHAW COFFEE' || !backupData.tables) fail(400, 'فایل پشتیبان معتبر نیست.');
  transaction(() => {
    const fresh = initialDatabase();
    for (const table of TABLES) if (Array.isArray(backupData.tables[table]?.rows)) db[table] = clone(backupData.tables[table].rows);
    if (backupData.tables.settings?.rows?.[0]) db.settings = { ...fresh.settings, ...clone(backupData.tables.settings.rows[0]) };
    audit('system.restore', 'settings', 'backup', { exported_at: backupData.exported_at });
  }); return { ok: true, message: 'پشتیبان بازیابی شد.' };
}

function publicInvoice(token) {
  load();
  if (String(token).startsWith('local.')) { const payload = decodeShare(token); return { invoice: payload.invoice, settings: payload.settings || cleanSettings() }; }
  const invoice = db.invoices.find(item => item.share_token === token); if (!invoice) fail(404, 'لینک فاکتور پیدا نشد.');
  return { invoice: invoiceWithItems(invoice.id), settings: cleanSettings() };
}
async function sendSms(kind, id) {
  load(); let phone; let message; let invoice = null; let customer = null;
  if (kind === 'invoice') {
    invoice = invoiceWithItems(id); if (!invoice) fail(404, 'فاکتور پیدا نشد.'); customer = db.customers.find(item => String(item.id) === String(invoice.customer_id)); phone = String(invoice.customer_phone || '').replace(/\D/g, '');
    const base = new URL('./', location.href).href; const token = encodeShare({ invoice, settings: cleanSettings() }); const pdfUrl = `${base}#/share/${token}`;
    const values = { invoice_number: invoice.invoice_number, total: invoice.total, paid: invoice.paid, balance: invoice.balance, currency: currencyLabel(), pdf_url: pdfUrl };
    message = settings().sms_template || 'فاکتور {invoice_number} — مبلغ نهایی: {total} {currency} — مانده: {balance} {currency}'; for (const [key, value] of Object.entries(values)) message = message.split(`{${key}}`).join(String(value));
  } else {
    customer = requireRecord('customers', id, 'مشتری پیدا نشد.'); phone = String(customer.phone || '').replace(/\D/g, ''); const balance = customerBalance(customer.id);
    message = `CHAW COFFEE\n${customer.company || customer.name} عزیز،\nمانده بدهی شما: ${balance} ${currencyLabel()}.\nلطفاً برای تسویه تماس بگیرید.\n${settings().store_phone || ''}`;
  }
  if (!phone) fail(400, 'برای این مشتری شماره موبایل ثبت نشده است.');
  const log = { invoice_id: invoice?.id || null, customer_id: customer?.id || null, phone, message, status: 'not_configured', provider_response: '' };
  if (!settings().sms_webhook_url || settings().sms_provider === 'none') { insert('sms_logs', log); persist(); fail(409, 'پنل پیامکی تنظیم نشده است. ابتدا در تنظیمات آدرس API پیامک را وارد کنید؛ متن پیامک آماده شد.'); }
  try {
    const response = await fetch(settings().sms_webhook_url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(settings().sms_api_key ? { Authorization: `Bearer ${settings().sms_api_key}` } : {}) }, body: JSON.stringify({ to: phone, message, invoice_id: invoice?.id || null, customer_id: customer?.id || null }), signal: AbortSignal.timeout(10000) });
    const text = await response.text(); log.status = response.ok ? 'sent' : 'failed'; log.provider_response = text.slice(0, 1000); insert('sms_logs', log); persist();
    if (!response.ok) fail(502, `پاسخ پنل پیامکی: ${response.status}`); audit(kind === 'invoice' ? 'invoice.sms' : 'customer.sms', kind, id, { phone, status: log.status }); return { ok: true, message, status: log.status };
  } catch (error) {
    if (!db.sms_logs.some(item => item.phone === phone && item.message === message && item.status === 'sent')) { log.status = 'failed'; log.provider_response = String(error.message).slice(0, 1000); insert('sms_logs', log); persist(); }
    fail(502, `ارسال پیامک ناموفق بود: ${error.message}`);
  }
}

async function route(method, parts, query, body) {
  load(); const [first, second, third, fourth] = parts;
  if (first === 'auth' && second === 'login' && method === 'POST') {
    const user = db.users.find(item => item.username === body.username); if (!user || user.password !== body.password) fail(401, 'نام کاربری یا رمز عبور نادرست است.');
    const token = randomToken(); db.sessions.push({ token, user_id: user.id, created_at: new Date().toISOString() }); persist(); return { token, user: userView(user) };
  }
  if (first === 'auth' && second === 'me') return { user: userView(currentUser()) };
  if (first === 'auth' && second === 'logout') { db.sessions = []; persist(); return { ok: true }; }
  if (first === 'auth' && second === 'password' && method === 'POST') {
    const user = currentUser(); if (user.password !== body.current_password) fail(400, 'رمز فعلی نادرست است.'); if (String(body.new_password || '').length < 8) fail(400, 'رمز جدید حداقل ۸ کاراکتر است.');
    transaction(() => { user.password = body.new_password; audit('auth.password', 'user', user.id, {}); }); return { ok: true };
  }
  if (first === 'meta') return { today: todayISO(), today_jalali: todayJalali(), settings: cleanSettings(), server_time: new Date().toISOString(), local_mode: true };
  if (first === 'dashboard') {
    const today = todayISO(); const month = jalaliMonthRange();
    const sales = db.invoices.filter(invoice => invoice.status === 'issued' && invoice.kind === 'sale');
    const customers = db.customers.map(customerSummary); const recentInvoices = invoiceList(invoice => invoice.status !== 'void').slice(0, 5);
    const monthExpenses = activeLocalExpenses(month.from, month.to);
    const expensesMonth = monthExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
    const monthProfit = localProfitForRange(month.from, month.to, expensesMonth);
    return {
      today, month,
      sales_today: sales.filter(invoice => invoice.invoice_date === today).reduce((sum, invoice) => sum + Number(invoice.total), 0),
      sales_month: sales.filter(invoice => invoice.invoice_date >= month.from && invoice.invoice_date <= month.to).reduce((sum, invoice) => sum + Number(invoice.total), 0),
      received_today: db.payments.filter(payment => payment.type === 'receipt' && !payment.voided_at && payment.transaction_date === today).reduce((sum, payment) => sum + Number(payment.amount), 0),
      customer_debt: customers.filter(customer => customer.balance > 0).reduce((sum, customer) => sum + customer.balance, 0),
      expenses_month: expensesMonth, gross_profit_month: monthProfit.gross_profit,
      gross_profit_before_returns_month: monthProfit.gross_profit_before_returns, net_profit_month: monthProfit.net_profit,
      returns_month: monthProfit.returns_value, net_sales_month: monthProfit.net_sales, cost_of_goods_sold_month: monthProfit.cost_of_goods_sold,
      invoices_today: sales.filter(invoice => invoice.invoice_date === today).length, customers_count: customers.length,
      recent_invoices: recentInvoices, recent_transactions: paymentList().slice(0, 6),
      debtors: customers.filter(customer => customer.balance > 0).sort((a, b) => b.balance - a.balance).slice(0, 5),
      low_stock: db.products.filter(product => product.active !== 0 && isLowStock(product)).map(productView).slice(0, 5)
    };
  }
  if (first === 'categories') {
    if (method === 'GET') return db.categories.map(category => ({ ...category, product_count: db.products.filter(product => String(product.category_id) === String(category.id)).length })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    if (method === 'POST') { const name = String(body.name || '').trim(); if (!name) fail(400, 'نام دسته‌بندی الزامی است.'); const id = transaction(() => { const category = insert('categories', { name }); audit('category.create', 'category', category.id, { name }); return category.id; }); return requireRecord('categories', id, 'دسته‌بندی پیدا نشد.'); }
  }
  if (first === 'categories' && second) {
    const category = requireRecord('categories', second, 'دسته‌بندی پیدا نشد.');
    if (method === 'PUT') { const name = String(body.name || '').trim(); if (!name) fail(400, 'نام دسته‌بندی الزامی است.'); transaction(() => patch('categories', second, { name })); return requireRecord('categories', second, 'دسته‌بندی پیدا نشد.'); }
    if (method === 'DELETE') { transaction(() => { db.categories = db.categories.filter(item => String(item.id) !== String(second)); audit('category.delete', 'category', second, {}); }); return { ok: true }; }
  }
  if (first === 'products' && !second) {
    if (method === 'GET') { const q = String(query.get('q') || '').toLowerCase(); const category = query.get('category'); const low = query.get('low') === '1'; return db.products.filter(product => product.active !== 0 && (!q || [product.name, product.code, product.description].some(value => String(value || '').toLowerCase().includes(q))) && (!category || String(product.category_id) === String(category)) && (!low || isLowStock(product))).map(productView).sort((a, b) => String(a.name).localeCompare(String(b.name))); }
    if (method === 'POST') return createProduct(body);
  }
  if (first === 'products' && third === 'history') return db.product_price_history.filter(item => String(item.product_id) === String(second)).sort((a, b) => b.id - a.id);
  if (first === 'products' && second) { const product = requireRecord('products', second, 'محصول پیدا نشد.'); if (method === 'GET') return productView(product); if (method === 'PUT') return updateProduct(second, body); if (method === 'DELETE') { transaction(() => { patch('products', second, { active: 0 }); audit('product.delete', 'product', second, { soft_delete: true }); }); return { ok: true }; } }
  if (first === 'customers' && !second) {
    if (method === 'GET') { const q = String(query.get('q') || '').toLowerCase(); return db.customers.filter(customer => !q || [customer.name, customer.company, customer.phone, customer.phone2].some(value => String(value || '').toLowerCase().includes(q))).map(customerSummary).sort((a, b) => b.id - a.id); }
    if (method === 'POST') return createCustomer(body);
  }
  if (first === 'customers' && second && third === 'sms') return sendSms('customer', second);
  if (first === 'customers' && second) {
    const customer = requireRecord('customers', second, 'مشتری پیدا نشد.');
    if (method === 'GET') return { ...customerSummary(customer), ledger: ledgerForCustomer(second), invoices: invoiceList(invoice => String(invoice.customer_id) === String(second)), payments: paymentList(payment => String(payment.customer_id) === String(second)) };
    if (method === 'PUT') return updateCustomer(second, body);
    if (method === 'DELETE') { if (db.invoices.some(invoice => String(invoice.customer_id) === String(second)) || db.payments.some(payment => String(payment.customer_id) === String(second))) fail(409, 'مشتری دارای فاکتور یا تراکنش است و برای حفظ سابقه حذف نمی‌شود.'); transaction(() => { db.customers = db.customers.filter(item => String(item.id) !== String(second)); audit('customer.delete', 'customer', second, {}); }); return { ok: true }; }
  }
  if (first === 'invoices' && !second) {
    if (method === 'GET') { const q = String(query.get('q') || '').toLowerCase(); return invoiceList(invoice => (!q || [invoice.invoice_number, invoice.customer_name, invoice.customer_company].some(value => String(value || '').toLowerCase().includes(q))) && (!query.get('status') || invoice.status === query.get('status')) && (!query.get('sale_type') || invoice.sale_type === query.get('sale_type')) && (!query.get('from') || invoice.invoice_date >= normalizeDate(query.get('from'))) && (!query.get('to') || invoice.invoice_date <= normalizeDate(query.get('to')))); }
    if (method === 'POST') return createInvoice(body);
  }
  if (first === 'invoices' && second && third === 'void') return voidInvoice(second, body.reason);
  if (first === 'invoices' && second && third === 'copy') return copyInvoice(second);
  if (first === 'invoices' && second && third === 'return') return returnInvoice(second, body);
  if (first === 'invoices' && second && third === 'sms') return sendSms('invoice', second);
  if (first === 'invoices' && second) { if (method === 'GET') { const invoice = invoiceWithItems(second); if (!invoice) fail(404, 'فاکتور پیدا نشد.'); return { ...invoice, customer_balance: customerBalance(invoice.customer_id) }; } if (method === 'PUT') return updateInvoice(second, body); }
  if (first === 'suppliers' && !second) { if (method === 'GET') return db.suppliers.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))); if (method === 'POST') return createSupplier(body); }
  if (first === 'suppliers' && second) { requireRecord('suppliers', second, 'تأمین‌کننده پیدا نشد.'); if (method === 'PUT') return updateSupplier(second, body); if (method === 'DELETE') { if (db.payments.some(payment => String(payment.supplier_id) === String(second))) fail(409, 'تأمین‌کننده دارای تراکنش است.'); transaction(() => { db.suppliers = db.suppliers.filter(item => String(item.id) !== String(second)); }); return { ok: true }; } }
  if (first === 'payments' && !second) { if (method === 'GET') return paymentList(payment => (!query.get('type') || payment.type === query.get('type')) && (!query.get('customer_id') || String(payment.customer_id) === String(query.get('customer_id'))) && (!query.get('from') || payment.transaction_date >= normalizeDate(query.get('from'))) && (!query.get('to') || payment.transaction_date <= normalizeDate(query.get('to')))); if (method === 'POST') return createPayment(body); }
  if (first === 'payments' && second && third === 'void') return voidPayment(second, body.reason);
  if (first === 'payments' && second && method === 'PUT') return updatePayment(second, body);
  if (first === 'expenses' && !second) { if (method === 'GET') return expenseList(expense => (!query.get('from') || expense.transaction_date >= normalizeDate(query.get('from'))) && (!query.get('to') || expense.transaction_date <= normalizeDate(query.get('to')))); if (method === 'POST') return createExpense(body); }
  if (first === 'expenses' && second && third === 'void') return voidExpense(second, body.reason);
  if (first === 'expenses' && second && method === 'PUT') return updateExpense(second, body);
  if (first === 'stock' && second === 'movements') return stockMovementList(movement => !query.get('product_id') || String(movement.product_id) === String(query.get('product_id')));
  if (first === 'stock' && second === 'adjust' && method === 'POST') return adjustStock(body);
  if (first === 'reports' && second === 'sales') return reportSales(query.get('from'), query.get('to'), query.get('sale_type') || '');
  if (first === 'reports' && second === 'financial') return reportFinancial(query.get('from'), query.get('to'));
  if (first === 'reports' && second === 'products') return reportProducts();
  if (first === 'settings' && method === 'GET') return cleanSettings();
  if (first === 'settings' && method === 'PUT') {
    const allowed = ['store_name', 'store_title', 'store_phone', 'store_address', 'store_header', 'currency', 'invoice_prefix', 'invoice_page_size', 'invoice_orientation', 'allow_negative_stock', 'low_stock_alerts', 'sms_provider', 'sms_webhook_url', 'sms_api_key', 'sms_template', 'theme'];
    if (body.currency !== undefined && !['TOMAN', 'RIAL'].includes(String(body.currency).toUpperCase())) fail(400, 'واحد پول باید تومان یا ریال باشد.');
    transaction(() => {
      for (const key of allowed) if (body[key] !== undefined && !(key === 'sms_api_key' && body[key] === '' && settings().sms_api_key)) db.settings[key] = key === 'currency' ? String(body[key]).toUpperCase() : body[key];
      audit('settings.update', 'settings', 'settings', { keys: Object.keys(body) });
    });
    return cleanSettings();
  }
  if (first === 'audit') return db.audit_logs.slice().sort((a, b) => b.id - a.id).slice(0, 300);
  if (first === 'backup' && second === 'info') return backupInfo();
  if (first === 'backup' && method === 'GET') { ensureDailyBackup(); return backup(); }
  if (first === 'restore' && method === 'POST') return restore(body);
  if (first === 'public' && second === 'invoices' && third) return publicInvoice(third);
  fail(404, 'مسیر درخواستی پیدا نشد.');
}

function csvCell(value) { const text = String(value ?? ''); return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; }
function csvBlob(headers, rows) { return new Blob(['\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' }); }
function reportRows(type, from, to) {
  if (type === 'sales') {
    const report = reportSales(from, to);
    const documents = [...report.invoices, ...report.returns].sort((a, b) => String(a.invoice_date).localeCompare(String(b.invoice_date)) || a.id - b.id);
    const rows = documents.map(invoice => {
      const profit = Number(invoice.total || 0) - Number(invoice.cost_total || 0);
      return [invoice.invoice_number, persianDate(invoice.invoice_date), invoice.customer_name, invoice.sale_type === 'wholesale' ? 'عمده' : 'خرده', invoice.kind === 'return' ? 'برگشت از فروش' : 'فروش', invoice.subtotal, invoice.discount, invoice.shipping, invoice.total, invoice.cost_total, invoice.kind === 'return' ? -profit : profit];
    });
    const headers = ['شماره سند', 'تاریخ شمسی', 'مشتری', 'نوع فروش', 'نوع سند', 'جمع', 'تخفیف', 'حمل', 'مبلغ نهایی', 'بهای تمام‌شده', 'اثر سود ناخالص'];
    const summary = [
      ['تعداد فاکتور', report.summary.invoice_count], ['فروش ناخالص', report.summary.gross_sales],
      ['برگشت از فروش', report.summary.returns], ['فروش خالص', report.summary.net_sales],
      ['سود ناخالص پس از برگشت‌ها', report.summary.gross_profit]
    ].map(([label, value]) => ({ label, value }));
    return { headers, rows, pdfRows: [...summary, ...rows.slice(0, 12).map(row => ({ label: row[0], value: row[8] }))] };
  }
  if (type === 'financial') {
    const report = reportFinancial(from, to);
    const rows = [
      ['مجموع دریافت‌ها', report.receipts],
      ['پرداخت به تأمین‌کنندگان', report.supplier_payments],
      ['هزینه‌های جاری', report.expenses],
      ['فروش خالص', report.net_sales],
      ['بهای تمام‌شده کالا', report.cost_of_goods_sold],
      ['سود ناخالص قبل از برگشت‌ها', report.gross_profit_before_returns],
      ['برگشت از فروش', report.returns_value],
      ['سود ناخالص پس از برگشت‌ها', report.gross_profit],
      ['سود خالص پس از هزینه‌ها', report.net_profit],
      ...report.categories.map(category => [`هزینه ${category.category}`, category.amount])
    ];
    return { headers: ['شرح', `مبلغ ${currencyLabel()}`], rows, pdfRows: rows.map(([label, value]) => ({ label, value: `${value.toLocaleString('en-US')} ${currencyLabel()}` })) };
  }
  const report = reportProducts(); const rows = report.products.map(product => [product.name, product.code, product.unit, product.stock, product.min_stock, product.purchase_price, product.wholesale_price, product.retail_price, product.stock * product.purchase_price, product.sales_amount]);
  return { headers: ['محصول', 'کد', 'واحد', 'موجودی', 'حداقل', 'قیمت خرید', 'قیمت عمده', 'قیمت خرده', 'ارزش موجودی', 'فروش'], rows, pdfRows: rows.slice(0, 18).map(row => ({ label: row[0], value: row[8] })) };
}

export async function localRequest(path, options = {}) {
  await ensureJalaali(); ensureDailyBackup(); const url = new URL(path, location.origin); const method = (options.method || 'GET').toUpperCase();
  let body = options.body || {}; if (typeof body === 'string') { try { body = JSON.parse(body); } catch (_) { body = {}; } }
  const parts = url.pathname.split('/').filter(Boolean); if (parts[0] === 'api') parts.shift();
  return clone(await route(method, parts, url.searchParams, body));
}
export async function localBlob(path) {
  await ensureJalaali(); ensureDailyBackup(); const url = new URL(path, location.origin); const parts = url.pathname.split('/').filter(Boolean); if (parts[0] === 'api') parts.shift();
  const [first, second, third, fourth] = parts;
  if (first === 'invoices' && second && third === 'pdf') { const invoice = invoiceWithItems(second); if (!invoice) fail(404, 'فاکتور پیدا نشد.'); const pdf = await import('./local-pdf.js'); return new Blob([await pdf.generateInvoicePdf(invoice, settings())], { type: 'application/pdf' }); }
  if (first === 'customers' && second && third === 'statement.pdf') { const customer = requireRecord('customers', second, 'مشتری پیدا نشد.'); const pdf = await import('./local-pdf.js'); return new Blob([await pdf.generateStatementPdf(customerSummary(customer), ledgerForCustomer(second), settings())], { type: 'application/pdf' }); }
  if (first === 'public' && second === 'invoices' && third && fourth === 'pdf') { const data = publicInvoice(third); const pdf = await import('./local-pdf.js'); return new Blob([await pdf.generateInvoicePdf(data.invoice, data.settings)], { type: 'application/pdf' }); }
  if (first === 'reports' && second === 'export') {
    const type = url.searchParams.get('type') || 'sales'; const format = url.searchParams.get('format') || 'csv'; const from = url.searchParams.get('from') || '1300/01/01'; const to = url.searchParams.get('to') || todayISO(); const data = reportRows(type, from, to);
    if (format === 'excel') return new Blob([createXlsx(data.headers, data.rows)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    if (format === 'pdf') { const pdf = await import('./local-pdf.js'); return new Blob([await pdf.generateReportPdf(type === 'sales' ? 'گزارش فروش' : type === 'financial' ? 'گزارش مالی' : 'گزارش کالا', data.pdfRows, settings())], { type: 'application/pdf' }); }
    return csvBlob(data.headers, data.rows);
  }
  if (first === 'backup') return new Blob([JSON.stringify(backup(), null, 2)], { type: 'application/json;charset=utf-8' });
  fail(404, 'فایل درخواستی پیدا نشد.');
}
export function clearLocalDatabase() { db = initialDatabase(); persist(); }
