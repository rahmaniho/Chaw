const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, getSettings, setSetting, audit, transaction, root } = require('./db');
const { login, logout, optionalAuth, requireAuth, me, changePassword } = require('./auth');
const {
  toInteger, toNonNegativeQuantity, currencyLabel, normalizeDate, todayISO, todayJalali, persianDate, customerBalance,
  invoiceFinancials, invoiceWithItems, asyncRoute, httpError, latinDigits, calculateProfitMetrics
} = require('./utils');
const invoiceService = require('./invoice-service');
const pdf = require('./pdf');
const { createXlsx } = require('./xlsx');
const { createBackup, ensureDailyBackup, backupStatus, backupFilename } = require('./backup');

const router = express.Router();
const asyncH = asyncRoute;
const TABLES = ['categories', 'products', 'customers', 'suppliers', 'invoices', 'invoice_items', 'payments', 'expenses', 'product_price_history', 'stock_movements', 'settings', 'users', 'audit_logs', 'sms_logs'];

function runDailyBackup() {
  try { ensureDailyBackup(); } catch (error) { console.error(`پشتیبان خودکار روزانه: ${error.message}`); }
}
// Check on API traffic as well as startup so a long-running server crosses
// midnight without missing the next day's snapshot.
router.use((req, res, next) => { runDailyBackup(); next(); });
runDailyBackup();

function sendPdf(res, buffer, filename, download = false) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${filename}"`);
  res.setHeader('Content-Length', buffer.length);
  res.send(buffer);
}
function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function sendCsv(res, filename, headers, rows) {
  const content = '\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(content);
}
function sendExcel(res, filename, headers, rows) {
  const workbook = createXlsx(headers, rows);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Length', workbook.length);
  res.send(workbook);
}
function cleanSettings(settings) {
  return { ...settings, sms_api_key: '', sms_api_key_set: Boolean(settings.sms_api_key) };
}
function customerSummary(customer) {
  const balance = customerBalance(customer.id);
  const purchases = Number(db.prepare("SELECT COALESCE(SUM(total),0) AS value FROM invoices WHERE customer_id=? AND kind='sale' AND status='issued'").get(customer.id).value) || 0;
  const paid = Number(db.prepare("SELECT COALESCE(SUM(amount),0) AS value FROM payments WHERE customer_id=? AND type='receipt' AND voided_at IS NULL").get(customer.id).value) || 0;
  return { ...customer, balance, total_purchases: purchases, total_paid: paid };
}
function listCustomers(query = '') {
  const term = `%${query || ''}%`;
  const customers = db.prepare(`SELECT * FROM customers WHERE name LIKE ? OR company LIKE ? OR phone LIKE ? OR phone2 LIKE ? ORDER BY id DESC`).all(term, term, term, term);
  return customers.map(customerSummary);
}
function invoiceList(where = '', params = []) {
  const invoices = db.prepare(`SELECT i.*, c.name AS customer_name, c.company AS customer_company, c.phone AS customer_phone
    FROM invoices i JOIN customers c ON c.id=i.customer_id ${where} ORDER BY i.invoice_date DESC, i.id DESC LIMIT 300`).all(...params);
  return invoices.map(invoice => ({ ...invoiceFinancials(invoice), persian_date: persianDate(invoice.invoice_date) }));
}
function paymentList(where = '', params = []) {
  return db.prepare(`SELECT p.*, c.name AS customer_name, c.company AS customer_company, s.name AS supplier_name
    FROM payments p LEFT JOIN customers c ON c.id=p.customer_id LEFT JOIN suppliers s ON s.id=p.supplier_id
    ${where} ORDER BY p.transaction_date DESC, p.id DESC LIMIT 500`).all(...params);
}
function expenseList(where = '', params = []) {
  return db.prepare(`SELECT e.*, p.voided_at, p.void_reason FROM expenses e LEFT JOIN payments p ON p.id=e.payment_id ${where} ORDER BY e.transaction_date DESC, e.id DESC LIMIT 500`).all(...params);
}
function stockMovementList(where = '', params = []) {
  return db.prepare(`SELECT m.*, p.name AS product_name, p.unit AS product_unit FROM stock_movements m JOIN products p ON p.id=m.product_id ${where} ORDER BY m.id DESC LIMIT 500`).all(...params);
}
function ledgerForCustomer(customerId) {
  const entries = [];
  const invoices = db.prepare("SELECT * FROM invoices WHERE customer_id=? AND status='issued' ORDER BY invoice_date, id").all(customerId);
  for (const invoice of invoices) {
    const isReturn = invoice.kind === 'return';
    entries.push({ date: invoice.invoice_date, description: `${isReturn ? 'برگشت فاکتور' : 'فاکتور'} ${invoice.invoice_number}`, debit: isReturn ? 0 : invoice.total, credit: isReturn ? invoice.total : 0, type: 'invoice', id: invoice.id });
  }
  const payments = db.prepare("SELECT * FROM payments WHERE customer_id=? AND type IN ('receipt','refund') AND voided_at IS NULL ORDER BY transaction_date, id").all(customerId);
  for (const payment of payments) {
    const receipt = payment.type === 'receipt';
    entries.push({ date: payment.transaction_date, description: `${receipt ? 'دریافت وجه' : 'بازپرداخت'} ${payment.reference || ''}`.trim(), debit: receipt ? 0 : payment.amount, credit: receipt ? payment.amount : 0, type: 'payment', id: payment.id });
  }
  entries.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.id - b.id);
  let running = 0;
  return entries.map(entry => { running += entry.debit - entry.credit; return { ...entry, balance: running }; });
}
function jalaliMonthRange() {
  const jalaali = require('jalaali-js');
  const [jy, jm] = persianDate(todayISO()).split('/').map(Number);
  const start = jalaali.toGregorian(jy, jm, 1);
  const next = jm === 12 ? jalaali.toGregorian(jy + 1, 1, 1) : jalaali.toGregorian(jy, jm + 1, 1);
  const iso = date => `${date.gy}-${String(date.gm).padStart(2, '0')}-${String(date.gd).padStart(2, '0')}`;
  const last = new Date(Date.UTC(next.gy, next.gm - 1, next.gd) - 86400000).toISOString().slice(0, 10);
  return { from: iso(start), to: last };
}
const PAYMENT_TYPES = ['receipt', 'refund', 'supplier', 'expense'];
function optionalId(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const id = Number(latinDigits(value));
  if (!Number.isInteger(id) || id <= 0) throw httpError(400, `${label} معتبر نیست.`);
  return id;
}
function paymentInput(body, old = null) {
  if (!old && (body.type === undefined || body.type === null || body.type === '')) throw httpError(400, 'نوع تراکنش الزامی است.');
  const type = body.type ?? old?.type;
  if (!PAYMENT_TYPES.includes(type)) throw httpError(400, 'نوع تراکنش معتبر نیست.');
  const amount = toInteger(body.amount ?? old?.amount);
  if (amount <= 0) throw httpError(400, 'مبلغ تراکنش باید بزرگ‌تر از صفر باشد.');
  const date = normalizeDate(body.transaction_date || body.date || old?.transaction_date);
  const sameType = old && old.type === type;
  const value = (field, fallback = null) => body[field] !== undefined ? body[field] : (sameType ? old[field] : fallback);
  let invoiceId = optionalId(value('invoice_id'), 'فاکتور');
  let customerId = optionalId(value('customer_id'), 'مشتری');
  let supplierId = optionalId(value('supplier_id'), 'تأمین‌کننده');
  let counterparty = String(value('counterparty', '') || '').trim();
  if (type === 'receipt' || type === 'refund') {
    if (!customerId) throw httpError(400, 'مشتری الزامی است.');
    const customer = db.prepare('SELECT * FROM customers WHERE id=?').get(customerId);
    if (!customer) throw httpError(400, 'مشتری انتخاب شده معتبر نیست.');
    if (supplierId) throw httpError(400, 'برای تراکنش مشتری، تأمین‌کننده انتخاب نکنید.');
    if (invoiceId) {
      const invoice = db.prepare('SELECT * FROM invoices WHERE id=?').get(invoiceId);
      if (!invoice) throw httpError(400, 'فاکتور انتخاب شده معتبر نیست.');
      if (Number(invoice.customer_id) !== customerId) throw httpError(400, 'مشتری تراکنش باید با مشتری فاکتور یکسان باشد.');
      if (invoice.status !== 'issued') throw httpError(400, 'فقط به فاکتور ثبت‌شده می‌توان تراکنش متصل کرد.');
    }
    if (!counterparty) counterparty = customer.company || customer.name || '';
  } else if (type === 'supplier') {
    if (customerId || invoiceId) throw httpError(400, 'برای پرداخت تأمین‌کننده، مشتری یا فاکتور انتخاب نکنید.');
    if (supplierId && !db.prepare('SELECT id FROM suppliers WHERE id=?').get(supplierId)) throw httpError(400, 'تأمین‌کننده انتخاب شده معتبر نیست.');
    if (!supplierId && !counterparty) throw httpError(400, 'تأمین‌کننده یا طرف حساب الزامی است.');
  } else {
    if (customerId || supplierId || invoiceId) throw httpError(400, 'هزینه جاری نباید به مشتری، تأمین‌کننده یا فاکتور متصل باشد.');
    invoiceId = null; customerId = null; supplierId = null;
  }
  if (type !== 'receipt' && type !== 'refund') { invoiceId = null; customerId = null; }
  if (type !== 'supplier') supplierId = null;
  const category = String(value('category', type === 'receipt' ? 'debt' : type === 'expense' ? 'other' : type) || (type === 'receipt' ? 'debt' : type === 'expense' ? 'other' : type)).trim();
  return {
    invoice_id: invoiceId, customer_id: customerId, supplier_id: supplierId, type, category,
    method: String(value('method', 'cash') || 'cash'), amount, transaction_date: date,
    counterparty, reference: String(value('reference', '') || '').trim(), notes: String(value('notes', '') || '').trim()
  };
}
function syncExpense(paymentId, values) {
  const existing = db.prepare('SELECT * FROM expenses WHERE payment_id=?').get(paymentId);
  if (values.type !== 'expense') {
    if (existing) db.prepare('DELETE FROM expenses WHERE id=?').run(existing.id);
    return null;
  }
  const fields = [values.transaction_date, values.category || 'other', values.amount, values.method, values.counterparty || '', values.reference || '', values.notes || ''];
  if (existing) {
    db.prepare('UPDATE expenses SET transaction_date=?,category=?,amount=?,method=?,counterparty=?,reference=?,notes=? WHERE id=?').run(...fields, existing.id);
    return existing.id;
  }
  const result = db.prepare('INSERT INTO expenses(payment_id,transaction_date,category,amount,method,counterparty,reference,notes) VALUES (?,?,?,?,?,?,?,?)').run(paymentId, ...fields);
  return Number(result.lastInsertRowid);
}
function invoicesForReport(kind, from, to, saleType = '') {
  const params = [kind, from, to]; let typeSql = '';
  if (saleType) { typeSql = ' AND sale_type=?'; params.push(saleType); }
  return db.prepare(`SELECT * FROM invoices WHERE status='issued' AND kind=? AND invoice_date BETWEEN ? AND ?${typeSql} ORDER BY invoice_date DESC, id DESC`).all(...params);
}
function activeExpensesInRange(from, to) {
  return db.prepare(`SELECT e.* FROM expenses e LEFT JOIN payments p ON p.id=e.payment_id
    WHERE e.transaction_date BETWEEN ? AND ? AND (p.id IS NULL OR (p.voided_at IS NULL AND p.type='expense')) ORDER BY e.transaction_date, e.id`).all(from, to);
}
function profitForRange(from, to, expenses = 0, saleType = '') {
  return calculateProfitMetrics(invoicesForReport('sale', from, to, saleType), invoicesForReport('return', from, to, saleType), expenses);
}
function financialReport(from, to) {
  const value = (sql, ...params) => Number(db.prepare(sql).get(...params).value) || 0;
  const expenseRows = activeExpensesInRange(from, to);
  const expenses = expenseRows.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const metrics = profitForRange(from, to, expenses);
  const debt = db.prepare('SELECT * FROM customers').all().map(customerSummary).filter(customer => customer.balance > 0).reduce((sum, customer) => sum + customer.balance, 0);
  const categoryMap = new Map();
  for (const expense of expenseRows) categoryMap.set(expense.category, (categoryMap.get(expense.category) || 0) + Number(expense.amount || 0));
  return {
    from, to,
    receipts: value("SELECT COALESCE(SUM(amount),0) AS value FROM payments WHERE type='receipt' AND voided_at IS NULL AND transaction_date BETWEEN ? AND ?", from, to),
    supplier_payments: value("SELECT COALESCE(SUM(amount),0) AS value FROM payments WHERE type='supplier' AND voided_at IS NULL AND transaction_date BETWEEN ? AND ?", from, to),
    expenses, refunds: value("SELECT COALESCE(SUM(amount),0) AS value FROM payments WHERE type='refund' AND voided_at IS NULL AND transaction_date BETWEEN ? AND ?", from, to),
    ...metrics, customer_debt: debt,
    categories: [...categoryMap].map(([category, amount]) => ({ category, amount }))
  };
}
function salesReport(from, to, saleType = '') {
  const params = [from, to]; let typeSql = ''; if (saleType) { typeSql = ' AND sale_type=?'; params.push(saleType); }
  const invoices = invoicesForReport('sale', from, to, saleType);
  const returns = invoicesForReport('return', from, to, saleType);
  const metrics = calculateProfitMetrics(invoices, returns, 0);
  const items = db.prepare(`SELECT ii.product_name, SUM(ii.quantity) AS quantity, SUM(ii.line_total) AS amount, COUNT(DISTINCT ii.invoice_id) AS invoice_count
    FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE i.status='issued' AND i.kind='sale' AND i.invoice_date BETWEEN ? AND ? ${saleType ? 'AND i.sale_type=?' : ''} GROUP BY ii.product_name ORDER BY amount DESC`).all(...params);
  const sumType = type => invoices.filter(invoice => invoice.sale_type === type).reduce((sum, invoice) => sum + Number(invoice.total || 0), 0);
  return { from, to, sale_type: saleType, invoices, returns, summary: {
    gross_sales: metrics.sales_revenue, wholesale: sumType('wholesale'), retail: sumType('retail'),
    returns: metrics.returns_value, net_sales: metrics.net_sales, invoice_count: invoices.length,
    cost_of_goods_sold: metrics.cost_of_goods_sold, gross_profit_before_returns: metrics.gross_profit_before_returns,
    gross_profit: metrics.gross_profit
  }, items };
}

// Public authentication and share routes are intentionally registered before the auth guard.
router.post('/auth/login', login);
router.post('/auth/logout', optionalAuth, logout);
router.get('/auth/me', requireAuth, me);
router.post('/auth/password', requireAuth, changePassword);
router.get('/public/invoices/:token', asyncH(async (req, res) => {
  const invoice = db.prepare('SELECT id FROM invoices WHERE share_token=?').get(req.params.token);
  if (!invoice) throw httpError(404, 'لینک فاکتور پیدا نشد.');
  const settings = getSettings();
  res.json({ invoice: invoiceWithItems(invoice.id), settings: {
    store_name: settings.store_name, store_title: settings.store_title, store_phone: settings.store_phone,
    store_address: settings.store_address, store_header: settings.store_header,
    invoice_page_size: settings.invoice_page_size || 'A4', invoice_orientation: settings.invoice_orientation || 'landscape'
  } });
}));
router.get('/public/invoices/:token/pdf', asyncH(async (req, res) => {
  const row = db.prepare('SELECT id FROM invoices WHERE share_token=?').get(req.params.token);
  if (!row) throw httpError(404, 'لینک فاکتور پیدا نشد.');
  const invoice = invoiceWithItems(row.id);
  sendPdf(res, await pdf.generateInvoicePdf(invoice, getSettings()), `invoice-${row.id}.pdf`, req.query.download === '1');
}));

router.use(requireAuth);

router.get('/meta', (req, res) => {
  const settings = getSettings();
  res.json({ today: todayISO(), today_jalali: todayJalali(), settings: cleanSettings(settings), server_time: new Date().toISOString() });
});
router.get('/dashboard', asyncH(async (req, res) => {
  const today = todayISO(); const month = jalaliMonthRange();
  const number = (sql, ...params) => Number(db.prepare(sql).get(...params).value) || 0;
  const salesToday = number("SELECT COALESCE(SUM(total),0) AS value FROM invoices WHERE status='issued' AND kind='sale' AND invoice_date=?", today);
  const salesMonth = number("SELECT COALESCE(SUM(total),0) AS value FROM invoices WHERE status='issued' AND kind='sale' AND invoice_date BETWEEN ? AND ?", month.from, month.to);
  const receivedToday = number("SELECT COALESCE(SUM(amount),0) AS value FROM payments WHERE type='receipt' AND voided_at IS NULL AND transaction_date=?", today);
  const monthExpenses = activeExpensesInRange(month.from, month.to);
  const expensesMonth = monthExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const monthProfit = profitForRange(month.from, month.to, expensesMonth);
  const invoicesToday = number("SELECT COUNT(*) AS value FROM invoices WHERE status='issued' AND kind='sale' AND invoice_date=?", today);
  const customers = db.prepare('SELECT * FROM customers').all().map(customerSummary);
  const debt = customers.filter(c => c.balance > 0).reduce((sum, c) => sum + c.balance, 0);
  const recentInvoices = invoiceList('WHERE i.status != \'void\'').slice(0, 5);
  const recentTransactions = paymentList().slice(0, 6);
  const debtors = customers.filter(c => c.balance > 0).sort((a, b) => b.balance - a.balance).slice(0, 5);
  const lowStock = db.prepare('SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.active=1 AND p.min_stock > 0 AND p.stock <= p.min_stock ORDER BY p.stock ASC LIMIT 5').all();
  res.json({
    today, month, sales_today: salesToday, sales_month: salesMonth, received_today: receivedToday,
    customer_debt: debt, expenses_month: expensesMonth, gross_profit_month: monthProfit.gross_profit,
    gross_profit_before_returns_month: monthProfit.gross_profit_before_returns, net_profit_month: monthProfit.net_profit,
    returns_month: monthProfit.returns_value, net_sales_month: monthProfit.net_sales, cost_of_goods_sold_month: monthProfit.cost_of_goods_sold,
    invoices_today: invoicesToday, customers_count: customers.length, recent_invoices: recentInvoices,
    recent_transactions: recentTransactions, debtors, low_stock: lowStock
  });
}));

// Products and categories
router.get('/categories', (req, res) => res.json(db.prepare('SELECT c.*, COUNT(p.id) AS product_count FROM categories c LEFT JOIN products p ON p.category_id=c.id GROUP BY c.id ORDER BY c.name').all()));
router.post('/categories', (req, res) => {
  const name = String(req.body.name || '').trim(); if (!name) throw httpError(400, 'نام دسته‌بندی الزامی است.');
  const result = db.prepare('INSERT INTO categories(name) VALUES (?)').run(name); audit('category.create', 'category', result.lastInsertRowid, { name }, req.user.id);
  res.status(201).json(db.prepare('SELECT * FROM categories WHERE id=?').get(result.lastInsertRowid));
});
router.put('/categories/:id', (req, res) => {
  const name = String(req.body.name || '').trim(); if (!name) throw httpError(400, 'نام دسته‌بندی الزامی است.');
  db.prepare('UPDATE categories SET name=? WHERE id=?').run(name, req.params.id); audit('category.update', 'category', req.params.id, { name }, req.user.id);
  res.json(db.prepare('SELECT * FROM categories WHERE id=?').get(req.params.id));
});
router.delete('/categories/:id', (req, res) => { db.prepare('DELETE FROM categories WHERE id=?').run(req.params.id); audit('category.delete', 'category', req.params.id, {}, req.user.id); res.json({ ok: true }); });

router.get('/products', (req, res) => {
  const term = `%${req.query.q || ''}%`; const category = req.query.category ? Number(req.query.category) : null;
  const low = req.query.low === '1';
  const rows = db.prepare(`SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id=p.category_id
    WHERE p.active=1 AND (p.name LIKE ? OR p.code LIKE ? OR p.description LIKE ?) ${category ? 'AND p.category_id=?' : ''} ${low ? 'AND p.min_stock>0 AND p.stock<=p.min_stock' : ''} ORDER BY p.name`).all(...(category ? [term, term, term, category] : [term, term, term]));
  res.json(rows);
});
router.post('/products', (req, res) => {
  const body = req.body; const name = String(body.name || '').trim(); if (!name) throw httpError(400, 'نام محصول الزامی است.');
  const unit = ['kg', 'g', 'package', 'count'].includes(body.unit) ? body.unit : 'kg';
  let code = String(body.code || '').trim();
  if (!code) code = `PRD-${String(Date.now()).slice(-6)}`;
  const values = [name, code, body.category_id || null, body.type || 'bean', unit, body.image_url || null,
    toInteger(body.purchase_price), toInteger(body.wholesale_price), toInteger(body.retail_price), toNonNegativeQuantity(body.stock ?? 0), toNonNegativeQuantity(body.min_stock ?? 0), body.description || ''];
  let id;
  transaction(() => {
    const result = db.prepare(`INSERT INTO products(name,code,category_id,type,unit,image_url,purchase_price,wholesale_price,retail_price,stock,min_stock,description)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(...values); id = Number(result.lastInsertRowid);
    if (values[9] !== 0) db.prepare("INSERT INTO stock_movements(product_id,movement_type,quantity_delta,unit,balance_after,notes) VALUES (?,'opening',?,?,?,?)").run(id, values[9], unit, values[9], 'موجودی اولیه');
    for (const [field, value] of [['purchase_price', values[6]], ['wholesale_price', values[7]], ['retail_price', values[8]]]) db.prepare('INSERT INTO product_price_history(product_id,field,old_value,new_value) VALUES (?,?,0,?)').run(id, field, value);
    audit('product.create', 'product', id, { name, code }, req.user.id);
  });
  res.status(201).json(db.prepare('SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.id=?').get(id));
});
router.get('/products/:id/history', (req, res) => res.json(db.prepare('SELECT * FROM product_price_history WHERE product_id=? ORDER BY id DESC').all(req.params.id)));
router.put('/products/:id', (req, res) => {
  const old = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id); if (!old) throw httpError(404, 'محصول پیدا نشد.');
  const body = req.body; const name = String(body.name ?? old.name).trim(); if (!name) throw httpError(400, 'نام محصول الزامی است.');
  const values = [name, body.code ?? old.code, body.category_id ?? old.category_id, body.type ?? old.type, body.unit ?? old.unit,
    body.image_url ?? old.image_url, toInteger(body.purchase_price ?? old.purchase_price), toInteger(body.wholesale_price ?? old.wholesale_price), toInteger(body.retail_price ?? old.retail_price),
    toNonNegativeQuantity(body.min_stock ?? old.min_stock), body.description ?? old.description, req.params.id];
  transaction(() => {
    db.prepare(`UPDATE products SET name=?,code=?,category_id=?,type=?,unit=?,image_url=?,purchase_price=?,wholesale_price=?,retail_price=?,min_stock=?,description=?,updated_at=datetime('now') WHERE id=?`).run(...values);
    for (const [field, oldValue, newValue] of [['purchase_price', old.purchase_price, values[6]], ['wholesale_price', old.wholesale_price, values[7]], ['retail_price', old.retail_price, values[8]]]) {
      if (Number(oldValue) !== Number(newValue)) db.prepare('INSERT INTO product_price_history(product_id,field,old_value,new_value) VALUES (?,?,?,?)').run(old.id, field, oldValue, newValue);
    }
    audit('product.update', 'product', old.id, { before: old, after: values }, req.user.id);
  });
  res.json(db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id));
});
router.delete('/products/:id', (req, res) => {
  db.prepare('UPDATE products SET active=0, updated_at=datetime(\'now\') WHERE id=?').run(req.params.id); audit('product.delete', 'product', req.params.id, { soft_delete: true }, req.user.id); res.json({ ok: true });
});

// Customers and their derived ledger
router.get('/customers', (req, res) => res.json(listCustomers(req.query.q)));
router.post('/customers', (req, res) => {
  const body = req.body; const name = String(body.name || '').trim(); if (!name) throw httpError(400, 'نام مشتری الزامی است.');
  const result = db.prepare(`INSERT INTO customers(name,company,phone,phone2,address,type,notes) VALUES (?,?,?,?,?,?,?)`)
    .run(name, body.company || '', body.phone || '', body.phone2 || '', body.address || '', body.type === 'wholesale' ? 'wholesale' : 'retail', body.notes || '');
  audit('customer.create', 'customer', result.lastInsertRowid, { name }, req.user.id); res.status(201).json(customerSummary(db.prepare('SELECT * FROM customers WHERE id=?').get(result.lastInsertRowid)));
});
router.get('/customers/:id', (req, res) => {
  const customer = db.prepare('SELECT * FROM customers WHERE id=?').get(req.params.id); if (!customer) throw httpError(404, 'مشتری پیدا نشد.');
  const summary = customerSummary(customer); const ledger = ledgerForCustomer(customer.id);
  const invoices = invoiceList('WHERE i.customer_id=?', [customer.id]);
  const payments = paymentList('WHERE p.customer_id=?', [customer.id]);
  res.json({ ...summary, ledger, invoices, payments });
});
router.put('/customers/:id', (req, res) => {
  const old = db.prepare('SELECT * FROM customers WHERE id=?').get(req.params.id); if (!old) throw httpError(404, 'مشتری پیدا نشد.');
  const body = req.body; const name = String(body.name ?? old.name).trim(); if (!name) throw httpError(400, 'نام مشتری الزامی است.');
  db.prepare(`UPDATE customers SET name=?,company=?,phone=?,phone2=?,address=?,type=?,notes=?,updated_at=datetime('now') WHERE id=?`)
    .run(name, body.company ?? old.company, body.phone ?? old.phone, body.phone2 ?? old.phone2, body.address ?? old.address, body.type ?? old.type, body.notes ?? old.notes, old.id);
  audit('customer.update', 'customer', old.id, { before: old, after: body }, req.user.id); res.json(customerSummary(db.prepare('SELECT * FROM customers WHERE id=?').get(old.id)));
});
router.delete('/customers/:id', (req, res) => {
  const count = Number(db.prepare('SELECT (SELECT COUNT(*) FROM invoices WHERE customer_id=?) + (SELECT COUNT(*) FROM payments WHERE customer_id=?) AS value').get(req.params.id, req.params.id).value);
  if (count > 0) throw httpError(409, 'مشتری دارای فاکتور یا تراکنش است و برای حفظ سابقه حذف نمی‌شود.');
  db.prepare('DELETE FROM customers WHERE id=?').run(req.params.id); audit('customer.delete', 'customer', req.params.id, {}, req.user.id); res.json({ ok: true });
});
router.get('/customers/:id/statement.pdf', asyncH(async (req, res) => {
  const customer = customerSummary(db.prepare('SELECT * FROM customers WHERE id=?').get(req.params.id));
  if (!customer.id) throw httpError(404, 'مشتری پیدا نشد.');
  sendPdf(res, await pdf.generateStatementPdf(customer, ledgerForCustomer(customer.id), getSettings()), `statement-${customer.id}.pdf`, req.query.download === '1');
}));

router.post('/customers/:id/sms', asyncH(async (req, res) => {
  const customer = db.prepare('SELECT * FROM customers WHERE id=?').get(req.params.id);
  if (!customer) throw httpError(404, 'مشتری پیدا نشد.');
  const balance = customerBalance(customer.id); const phone = String(customer.phone || '').replace(/\D/g, '');
  if (!phone) throw httpError(400, 'برای این مشتری شماره موبایل ثبت نشده است.');
  const settings = getSettings();
  const message = `CHAW COFFEE\\n${customer.company || customer.name} عزیز،\\nمانده بدهی شما: ${balance} ${currencyLabel(settings)}.\\nلطفاً برای تسویه تماس بگیرید.\\n${settings.store_phone || ''}`;
  if (!settings.sms_webhook_url || settings.sms_provider === 'none') throw httpError(409, 'پنل پیامکی تنظیم نشده است. ابتدا در تنظیمات آدرس API پیامک را وارد کنید.');
  let responseText = '';
  try {
    const response = await fetch(settings.sms_webhook_url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(settings.sms_api_key ? { Authorization: `Bearer ${settings.sms_api_key}` } : {}) }, body: JSON.stringify({ to: phone, message, customer_id: customer.id }), signal: AbortSignal.timeout(10000) });
    responseText = await response.text(); if (!response.ok) throw new Error(`پاسخ پنل پیامکی: ${response.status}`);
  } catch (error) {
    db.prepare("INSERT INTO sms_logs(customer_id,phone,message,status,provider_response) VALUES (?,?,?,'failed',?)").run(customer.id, phone, message, String(error.message).slice(0, 1000));
    throw httpError(502, `ارسال پیامک ناموفق بود: ${error.message}`);
  }
  db.prepare("INSERT INTO sms_logs(customer_id,phone,message,status,provider_response) VALUES (?,?,?,'sent',?)").run(customer.id, phone, message, responseText.slice(0, 1000));
  audit('customer.sms', 'customer', customer.id, { phone }, req.user.id); res.json({ ok: true, message });
}));

// Invoices
router.get('/invoices', (req, res) => {
  const clauses = []; const params = [];
  if (req.query.q) { clauses.push('(i.invoice_number LIKE ? OR c.name LIKE ? OR c.company LIKE ?)'); const term = `%${req.query.q}%`; params.push(term, term, term); }
  if (req.query.status) { clauses.push('i.status=?'); params.push(req.query.status); }
  if (req.query.sale_type) { clauses.push('i.sale_type=?'); params.push(req.query.sale_type); }
  if (req.query.from) { clauses.push('i.invoice_date>=?'); params.push(normalizeDate(req.query.from)); }
  if (req.query.to) { clauses.push('i.invoice_date<=?'); params.push(normalizeDate(req.query.to)); }
  res.json(invoiceList(clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params));
});
router.post('/invoices', (req, res) => res.status(201).json(invoiceService.createInvoice(req.body, req.user.id)));
router.get('/invoices/:id', (req, res) => { const invoice = invoiceWithItems(req.params.id); if (!invoice) throw httpError(404, 'فاکتور پیدا نشد.'); res.json({ ...invoice, customer_balance: customerBalance(invoice.customer_id) }); });
router.put('/invoices/:id', (req, res) => res.json(invoiceService.updateInvoice(req.params.id, req.body, req.user.id)));
router.post('/invoices/:id/void', (req, res) => res.json(invoiceService.voidInvoice(req.params.id, req.body.reason, req.user.id)));
router.post('/invoices/:id/copy', (req, res) => res.status(201).json(invoiceService.copyInvoice(req.params.id, req.user.id)));
router.post('/invoices/:id/return', (req, res) => res.status(201).json(invoiceService.returnInvoice(req.params.id, req.body, req.user.id)));
router.get('/invoices/:id/pdf', asyncH(async (req, res) => {
  const invoice = invoiceWithItems(req.params.id); if (!invoice) throw httpError(404, 'فاکتور پیدا نشد.');
  sendPdf(res, await pdf.generateInvoicePdf(invoice, getSettings()), `invoice-${invoice.id}.pdf`, req.query.download === '1');
}));
router.post('/invoices/:id/sms', asyncH(async (req, res) => {
  const invoice = invoiceWithItems(req.params.id); if (!invoice) throw httpError(404, 'فاکتور پیدا نشد.');
  const settings = getSettings(); const phone = String(invoice.customer_phone || '').replace(/\D/g, '');
  if (!phone) throw httpError(400, 'برای مشتری شماره موبایل ثبت نشده است.');
  const base = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
  const values = { invoice_number: invoice.invoice_number, total: invoice.total, paid: invoice.paid, balance: invoice.balance, currency: currencyLabel(settings), pdf_url: `${base}/api/public/invoices/${invoice.share_token}/pdf` };
  let message = settings.sms_template || 'فاکتور {invoice_number} — مبلغ نهایی: {total} {currency} — مانده: {balance} {currency}';
  for (const [key, value] of Object.entries(values)) message = message.split(`{${key}}`).join(String(value));
  if (!settings.sms_webhook_url || settings.sms_provider === 'none') {
    db.prepare("INSERT INTO sms_logs(invoice_id,customer_id,phone,message,status,provider_response) VALUES (?,?,?,?,'not_configured',?)").run(invoice.id, invoice.customer_id, phone, message, 'پنل پیامکی تنظیم نشده است');
    throw httpError(409, 'پنل پیامکی تنظیم نشده است. ابتدا در تنظیمات آدرس API پیامک را وارد کنید؛ متن پیامک آماده شد.');
  }
  let responseText = ''; let status = 'failed';
  try {
    const response = await fetch(settings.sms_webhook_url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(settings.sms_api_key ? { Authorization: `Bearer ${settings.sms_api_key}` } : {}) }, body: JSON.stringify({ to: phone, message, invoice_id: invoice.id }), signal: AbortSignal.timeout(10000) });
    responseText = await response.text(); status = response.ok ? 'sent' : 'failed';
    if (!response.ok) throw new Error(`پاسخ پنل پیامکی: ${response.status}`);
  } catch (error) {
    db.prepare('INSERT INTO sms_logs(invoice_id,customer_id,phone,message,status,provider_response) VALUES (?,?,?,?,?,?)').run(invoice.id, invoice.customer_id, phone, message, status, String(error.message).slice(0, 1000));
    throw httpError(502, `ارسال پیامک ناموفق بود: ${error.message}`);
  }
  db.prepare('INSERT INTO sms_logs(invoice_id,customer_id,phone,message,status,provider_response) VALUES (?,?,?,?,?,?)').run(invoice.id, invoice.customer_id, phone, message, status, responseText.slice(0, 1000));
  audit('invoice.sms', 'invoice', invoice.id, { phone, status }, req.user.id); res.json({ ok: true, message, status });
}));

// Payments, expenses and suppliers
router.get('/suppliers', (req, res) => res.json(db.prepare('SELECT * FROM suppliers ORDER BY name').all()));
router.post('/suppliers', (req, res) => {
  const name = String(req.body.name || '').trim(); if (!name) throw httpError(400, 'نام تأمین‌کننده الزامی است.');
  const result = db.prepare('INSERT INTO suppliers(name,phone,address,notes) VALUES (?,?,?,?)').run(name, req.body.phone || '', req.body.address || '', req.body.notes || '');
  audit('supplier.create', 'supplier', result.lastInsertRowid, { name }, req.user.id); res.status(201).json(db.prepare('SELECT * FROM suppliers WHERE id=?').get(result.lastInsertRowid));
});
router.put('/suppliers/:id', (req, res) => {
  const old = db.prepare('SELECT * FROM suppliers WHERE id=?').get(req.params.id); if (!old) throw httpError(404, 'تأمین‌کننده پیدا نشد.');
  db.prepare('UPDATE suppliers SET name=?,phone=?,address=?,notes=? WHERE id=?').run(req.body.name ?? old.name, req.body.phone ?? old.phone, req.body.address ?? old.address, req.body.notes ?? old.notes, old.id);
  audit('supplier.update', 'supplier', old.id, { before: old, after: req.body }, req.user.id); res.json(db.prepare('SELECT * FROM suppliers WHERE id=?').get(old.id));
});
router.delete('/suppliers/:id', (req, res) => {
  const count = Number(db.prepare('SELECT COUNT(*) AS value FROM payments WHERE supplier_id=?').get(req.params.id).value); if (count) throw httpError(409, 'تأمین‌کننده دارای تراکنش است.');
  db.prepare('DELETE FROM suppliers WHERE id=?').run(req.params.id); res.json({ ok: true });
});
router.get('/payments', (req, res) => {
  const clauses = []; const params = [];
  if (req.query.type) { clauses.push('p.type=?'); params.push(req.query.type); }
  if (req.query.customer_id) { clauses.push('p.customer_id=?'); params.push(req.query.customer_id); }
  if (req.query.from) { clauses.push('p.transaction_date>=?'); params.push(normalizeDate(req.query.from)); }
  if (req.query.to) { clauses.push('p.transaction_date<=?'); params.push(normalizeDate(req.query.to)); }
  res.json(paymentList(clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params));
});
router.post('/payments', (req, res) => {
  const values = paymentInput(req.body); let id;
  transaction(() => {
    const columns = ['invoice_id', 'customer_id', 'supplier_id', 'type', 'category', 'method', 'amount', 'transaction_date', 'counterparty', 'reference', 'notes'];
    const result = db.prepare(`INSERT INTO payments(${columns.join(',')}) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(...columns.map(column => values[column]));
    id = Number(result.lastInsertRowid); syncExpense(id, values);
    audit('payment.create', 'payment', id, { type: values.type, amount: values.amount, date: values.transaction_date }, req.user.id);
  });
  res.status(201).json(paymentList('WHERE p.id=?', [id])[0]);
});
router.put('/payments/:id', (req, res) => {
  const old = db.prepare('SELECT * FROM payments WHERE id=?').get(req.params.id); if (!old) throw httpError(404, 'تراکنش پیدا نشد.');
  if (old.voided_at) throw httpError(409, 'تراکنش ابطال‌شده قابل ویرایش نیست.');
  const values = paymentInput(req.body, old);
  transaction(() => {
    db.prepare(`UPDATE payments SET invoice_id=?,customer_id=?,supplier_id=?,type=?,category=?,method=?,amount=?,transaction_date=?,counterparty=?,reference=?,notes=?,updated_at=datetime('now') WHERE id=?`)
      .run(values.invoice_id, values.customer_id, values.supplier_id, values.type, values.category, values.method, values.amount, values.transaction_date, values.counterparty, values.reference, values.notes, old.id);
    syncExpense(old.id, values);
    audit('payment.update', 'payment', old.id, { before: old, after: values }, req.user.id);
  });
  res.json(paymentList('WHERE p.id=?', [old.id])[0]);
});
router.post('/payments/:id/void', (req, res) => {
  const old = db.prepare('SELECT * FROM payments WHERE id=?').get(req.params.id); if (!old) throw httpError(404, 'تراکنش پیدا نشد.');
  if (old.voided_at) throw httpError(409, 'تراکنش قبلاً ابطال شده است.');
  db.prepare("UPDATE payments SET voided_at=datetime('now'),void_reason=?,updated_at=datetime('now') WHERE id=?").run(req.body.reason || 'ابطال تراکنش', old.id);
  audit('payment.void', 'payment', old.id, { reason: req.body.reason }, req.user.id); res.json(paymentList('WHERE p.id=?', [old.id])[0]);
});
router.get('/expenses', (req, res) => {
  const clauses = []; const params = [];
  if (req.query.from) { clauses.push('e.transaction_date>=?'); params.push(normalizeDate(req.query.from)); }
  if (req.query.to) { clauses.push('e.transaction_date<=?'); params.push(normalizeDate(req.query.to)); }
  res.json(expenseList(clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params));
});
router.post('/expenses', (req, res) => {
  const values = paymentInput({ ...req.body, type: 'expense' }); let id;
  transaction(() => {
    const columns = ['invoice_id', 'customer_id', 'supplier_id', 'type', 'category', 'method', 'amount', 'transaction_date', 'counterparty', 'reference', 'notes'];
    const payment = db.prepare(`INSERT INTO payments(${columns.join(',')}) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(...columns.map(column => values[column]));
    id = Number(payment.lastInsertRowid); const expenseId = syncExpense(id, values);
    audit('expense.create', 'expense', expenseId, { amount: values.amount, category: values.category }, req.user.id);
  });
  res.status(201).json(expenseList('WHERE e.payment_id=?', [id])[0]);
});
router.put('/expenses/:id', (req, res) => {
  const old = db.prepare('SELECT e.*, p.type AS payment_type, p.voided_at FROM expenses e LEFT JOIN payments p ON p.id=e.payment_id WHERE e.id=?').get(req.params.id); if (!old) throw httpError(404, 'هزینه پیدا نشد.');
  if (old.voided_at) throw httpError(409, 'تراکنش ابطال‌شده قابل ویرایش نیست.');
  const payment = old.payment_id ? db.prepare('SELECT * FROM payments WHERE id=?').get(old.payment_id) : null;
  const source = payment || { ...old, type: 'expense' };
  const values = paymentInput({ ...req.body, type: 'expense' }, source);
  transaction(() => {
    if (payment) db.prepare('UPDATE payments SET transaction_date=?,category=?,amount=?,method=?,counterparty=?,reference=?,notes=?,updated_at=datetime(\'now\') WHERE id=?').run(values.transaction_date, values.category, values.amount, values.method, values.counterparty, values.reference, values.notes, old.payment_id);
    db.prepare('UPDATE expenses SET transaction_date=?,category=?,amount=?,method=?,counterparty=?,reference=?,notes=? WHERE id=?').run(values.transaction_date, values.category, values.amount, values.method, values.counterparty, values.reference, values.notes, old.id);
    audit('expense.update', 'expense', old.id, { before: old, after: values }, req.user.id);
  });
  res.json(expenseList('WHERE e.id=?', [old.id])[0]);
});
router.post('/expenses/:id/void', (req, res) => {
  const old = db.prepare('SELECT * FROM expenses WHERE id=?').get(req.params.id); if (!old) throw httpError(404, 'هزینه پیدا نشد.');
  if (old.payment_id) {
    const payment = db.prepare('SELECT voided_at FROM payments WHERE id=?').get(old.payment_id);
    if (payment?.voided_at) throw httpError(409, 'تراکنش قبلاً ابطال شده است.');
    db.prepare("UPDATE payments SET voided_at=datetime('now'),void_reason=?,updated_at=datetime('now') WHERE id=?").run(req.body.reason || 'ابطال هزینه', old.payment_id);
    audit('expense.void', 'expense', old.id, { reason: req.body.reason }, req.user.id);
  }
  res.json(expenseList('WHERE e.id=?', [old.id])[0]);
});

// Inventory adjustments and movement history
router.get('/stock/movements', (req, res) => {
  const clauses = []; const params = [];
  if (req.query.product_id) { clauses.push('m.product_id=?'); params.push(req.query.product_id); }
  res.json(stockMovementList(clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params));
});
router.post('/stock/adjust', (req, res) => {
  const body = req.body; const product = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(body.product_id); if (!product) throw httpError(404, 'محصول پیدا نشد.');
  const supplierId = optionalId(body.supplier_id, 'تأمین‌کننده');
  if (supplierId && !db.prepare('SELECT id FROM suppliers WHERE id=?').get(supplierId)) throw httpError(400, 'تأمین‌کننده انتخاب شده معتبر نیست.');
  const operation = body.operation || 'add'; const quantity = toNonNegativeQuantity(body.quantity); const unit = body.unit || product.unit;
  if (!['add', 'remove', 'set'].includes(operation)) throw httpError(400, 'عملیات موجودی معتبر نیست.');
  if (operation !== 'set' && quantity <= 0) throw httpError(400, 'مقدار اصلاح موجودی باید بزرگ‌تر از صفر باشد.');
  let deltaBase;
  if (operation === 'set') deltaBase = require('./utils').convertQuantity(quantity, unit, product.unit) - Number(product.stock);
  else { const converted = require('./utils').convertQuantity(quantity, unit, product.unit); deltaBase = operation === 'remove' ? -converted : converted; }
  const date = normalizeDate(body.transaction_date || body.date); let movementId; let paymentId = null;
  transaction(() => {
    const settings = getSettings(); const allowNegative = settings.allow_negative_stock === true || settings.allow_negative_stock === '1' || settings.allow_negative_stock === 1;
    const balance = Number(product.stock) + deltaBase; if (balance < 0 && !allowNegative) throw httpError(409, 'موجودي پس از اصلاح منفی می‌شود.');
    db.prepare('UPDATE products SET stock=?,updated_at=datetime(\'now\') WHERE id=?').run(balance, product.id);
    const movement = db.prepare('INSERT INTO stock_movements(product_id,movement_type,quantity_delta,unit,balance_after,notes) VALUES (?,?,?,?,?,?)').run(product.id, body.reason || 'adjustment', deltaBase, product.unit, balance, body.notes || '');
    movementId = Number(movement.lastInsertRowid);
    if (body.unit_cost && supplierId && deltaBase !== 0) {
      const amount = Math.round(Math.abs(deltaBase) * toInteger(body.unit_cost));
      const payment = db.prepare("INSERT INTO payments(supplier_id,type,category,method,amount,transaction_date,counterparty,notes) VALUES (?,'supplier','purchase',?,?,?,?,?)").run(supplierId, body.method || 'cash', amount, date, body.counterparty || '', body.notes || '');
      paymentId = Number(payment.lastInsertRowid);
    }
    audit('stock.adjust', 'product', product.id, { movement_id: movementId, delta: deltaBase, balance, reason: body.reason }, req.user.id);
  });
  res.status(201).json({ product: db.prepare('SELECT * FROM products WHERE id=?').get(product.id), movement: stockMovementList('WHERE m.id=?', [movementId])[0], payment_id: paymentId });
});

// Reports and exports
router.get('/reports/sales', (req, res) => {
  const from = normalizeDate(req.query.from || '1300/01/01'); const to = normalizeDate(req.query.to || todayISO()); const type = req.query.sale_type || '';
  res.json(salesReport(from, to, type));
});
router.get('/reports/financial', (req, res) => {
  const from = normalizeDate(req.query.from || '1300/01/01'); const to = normalizeDate(req.query.to || todayISO());
  res.json(financialReport(from, to));
});
router.get('/reports/products', (req, res) => {
  const products = db.prepare(`SELECT p.*, c.name AS category_name, COALESCE(s.sold_quantity,0) AS sold_quantity, COALESCE(s.sales_amount,0) AS sales_amount
    FROM products p LEFT JOIN categories c ON c.id=p.category_id
    LEFT JOIN (SELECT ii.product_id, SUM(ii.quantity) AS sold_quantity, SUM(ii.line_total) AS sales_amount
      FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE i.status='issued' AND i.kind='sale' GROUP BY ii.product_id) s ON s.product_id=p.id
    WHERE p.active=1 ORDER BY sales_amount DESC`).all();
  res.json({ products, summary: { stock_value: products.reduce((s, p) => s + Number(p.stock) * Number(p.purchase_price), 0), low_stock: products.filter(p => p.min_stock > 0 && p.stock <= p.min_stock).length } });
});
router.get('/reports/export', asyncH(async (req, res) => {
  const type = req.query.type || 'sales'; const format = req.query.format || 'csv';
  if (type === 'sales') {
    const from = normalizeDate(req.query.from || '1300/01/01'); const to = normalizeDate(req.query.to || todayISO());
    const report = salesReport(from, to, req.query.sale_type || '');
    const documents = [...report.invoices, ...report.returns].sort((a, b) => String(a.invoice_date).localeCompare(String(b.invoice_date)) || a.id - b.id);
    const rows = documents.map(invoice => {
      const customer = db.prepare('SELECT name FROM customers WHERE id=?').get(invoice.customer_id);
      const profit = Number(invoice.total || 0) - Number(invoice.cost_total || 0);
      return [invoice.invoice_number, persianDate(invoice.invoice_date), customer?.name || '', invoice.sale_type === 'wholesale' ? 'عمده' : 'خرده', invoice.kind === 'return' ? 'برگشت از فروش' : 'فروش', invoice.subtotal, invoice.discount, invoice.shipping, invoice.total, invoice.cost_total, invoice.kind === 'return' ? -profit : profit];
    });
    const headers = ['شماره سند', 'تاریخ شمسی', 'مشتری', 'نوع فروش', 'نوع سند', 'جمع', 'تخفیف', 'حمل', 'مبلغ نهایی', 'بهای تمام‌شده', 'اثر سود ناخالص'];
    if (format === 'pdf') {
      const summary = [
        ['تعداد فاکتور', report.summary.invoice_count], ['فروش ناخالص', report.summary.gross_sales],
        ['برگشت از فروش', report.summary.returns], ['فروش خالص', report.summary.net_sales],
        ['سود ناخالص پس از برگشت‌ها', report.summary.gross_profit]
      ].map(([label, value]) => ({ label, value: fa(Number(value || 0).toLocaleString('en-US')) }));
      const reportRows = [...summary, ...rows.slice(0, 12).map(row => ({ label: row[0], value: row[8] }))];
      return sendPdf(res, await pdf.generateReportPdf('گزارش فروش', reportRows, getSettings()), `sales-${from}-${to}.pdf`, true);
    }
    if (format === 'excel') return sendExcel(res, `sales-${from}-${to}.xlsx`, headers, rows);
    return sendCsv(res, `sales-${from}-${to}.csv`, headers, rows);
  }
  if (type === 'financial') {
    const from = normalizeDate(req.query.from || '1300/01/01'); const to = normalizeDate(req.query.to || todayISO());
    const report = financialReport(from, to);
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
    if (format === 'pdf') {
      const reportRows = rows.map(([label, value]) => ({ label, value: `${value.toLocaleString('en-US')} ${currencyLabel(getSettings())}` }));
      return sendPdf(res, await pdf.generateReportPdf('گزارش مالی', reportRows, getSettings()), `financial-${from}-${to}.pdf`, true);
    }
    if (format === 'excel') return sendExcel(res, `financial-${from}-${to}.xlsx`, ['شرح', `مبلغ ${currencyLabel(getSettings())}`], rows);
    return sendCsv(res, `financial-${from}-${to}.csv`, ['شرح', `مبلغ ${currencyLabel(getSettings())}`], rows);
  }
  if (type === 'products') {
    const products = db.prepare(`SELECT p.name,p.code,p.unit,p.stock,p.min_stock,p.purchase_price,p.wholesale_price,p.retail_price,
      COALESCE((SELECT SUM(ii.line_total) FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE ii.product_id=p.id AND i.status='issued' AND i.kind='sale'),0) AS sales_amount
      FROM products p WHERE p.active=1 ORDER BY p.name`).all();
    const rows = products.map(product => [product.name, product.code, product.unit, product.stock, product.min_stock, product.purchase_price, product.wholesale_price, product.retail_price, product.stock * product.purchase_price, product.sales_amount]);
    const headers = ['محصول', 'کد', 'واحد', 'موجودی', 'حداقل', 'قیمت خرید', 'قیمت عمده', 'قیمت خرده', 'ارزش موجودی', 'فروش'];
    if (format === 'pdf') return sendPdf(res, await pdf.generateReportPdf('گزارش کالا', rows.slice(0, 18).map(row => ({ label: row[0], value: row[8] })), getSettings()), 'products-report.pdf', true);
    if (format === 'excel') return sendExcel(res, 'products-report.xlsx', headers, rows);
    return sendCsv(res, 'products-report.csv', headers, rows);
  }
  throw httpError(400, 'نوع گزارش معتبر نیست.');
}));
function fa(value) { return pdf.faDigits(value); }

// Settings, audit and backup
router.get('/settings', (req, res) => res.json(cleanSettings(getSettings())));
router.put('/settings', (req, res) => {
  const allowed = ['store_name', 'store_title', 'store_phone', 'store_address', 'store_header', 'currency', 'invoice_prefix', 'invoice_page_size', 'invoice_orientation', 'allow_negative_stock', 'low_stock_alerts', 'sms_provider', 'sms_webhook_url', 'sms_api_key', 'sms_template', 'theme'];
  for (const key of allowed) if (req.body[key] !== undefined) {
    if (key === 'sms_api_key' && req.body[key] === '' && getSettings().sms_api_key) continue;
    if (key === 'currency' && !['TOMAN', 'RIAL'].includes(String(req.body[key]).toUpperCase())) throw httpError(400, 'واحد پول باید تومان یا ریال باشد.');
    const value = key === 'currency' ? String(req.body[key]).toUpperCase() : req.body[key];
    setSetting(key, value);
  }
  audit('settings.update', 'settings', 'settings', { keys: Object.keys(req.body) }, req.user.id); res.json(cleanSettings(getSettings()));
});
router.get('/audit', (req, res) => {
  const clauses = []; const params = [];
  if (req.query.entity_type) { clauses.push('entity_type=?'); params.push(req.query.entity_type); }
  if (req.query.entity_id) { clauses.push('entity_id=?'); params.push(req.query.entity_id); }
  res.json(db.prepare(`SELECT * FROM audit_logs ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 300`).all(...params));
});
router.get('/backup/info', (req, res) => res.json(backupStatus()));
router.get('/backup', (req, res) => {
  const today = todayISO(); const backup = createBackup(today); const filename = backupFilename(today);
  const fallback = `chaw-backup-${persianDate(today).replace(/\//g, '-')}.json`;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.send(JSON.stringify(backup, null, 2));
});
router.post('/restore', (req, res) => {
  const backup = req.body; if (!backup || backup.application !== 'CHAW COFFEE' || !backup.tables) throw httpError(400, 'فایل پشتیبان معتبر نیست.');
  transaction(() => {
    db.exec('PRAGMA defer_foreign_keys = ON');
    for (const table of ['sms_logs', 'audit_logs', 'stock_movements', 'product_price_history', 'expenses', 'payments', 'invoice_items', 'invoices', 'products', 'customers', 'suppliers', 'categories', 'settings', 'users']) db.prepare(`DELETE FROM ${table}`).run();
    db.prepare('DELETE FROM sessions').run();
    for (const table of ['users', 'settings', 'categories', 'suppliers', 'customers', 'products', 'invoices', 'invoice_items', 'payments', 'expenses', 'product_price_history', 'stock_movements', 'audit_logs', 'sms_logs']) {
      const data = backup.tables[table]; if (!data || !Array.isArray(data.rows)) continue;
      const columns = data.columns || Object.keys(data.rows[0] || {});
      for (const row of data.rows) {
        const placeholders = columns.map(() => '?').join(',');
        db.prepare(`INSERT INTO ${table}(${columns.join(',')}) VALUES (${placeholders})`).run(...columns.map(column => row[column] ?? null));
      }
    }
    audit('system.restore', 'settings', 'backup', { exported_at: backup.exported_at }, req.user.id);
  });
  res.json({ ok: true, message: 'پشتیبان بازیابی شد. برای اعمال حساب کاربری دوباره وارد شوید.' });
});

module.exports = router;
