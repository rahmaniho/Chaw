const { db, getSettings } = require('./db');
const jalaali = require('jalaali-js');

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
function latinDigits(value) {
  return String(value ?? '').replace(/[۰-۹]/g, d => String(PERSIAN_DIGITS.indexOf(d))).replace(/[٠-٩]/g, d => String(ARABIC_DIGITS.indexOf(d)));
}
function toInteger(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const cleaned = latinDigits(value).replace(/[,\s]/g, '').replace(/تومان|ريال|ریال/g, '');
  const number = Number(cleaned);
  if (!Number.isFinite(number)) throw httpError(400, 'مبلغ یا عدد وارد شده معتبر نیست.');
  return Math.round(number);
}
function toQuantity(value) {
  const number = Number(latinDigits(value).replace(/[,\s]/g, ''));
  if (!Number.isFinite(number)) throw httpError(400, 'مقدار وارد شده معتبر نیست.');
  return number;
}
function toNonNegativeQuantity(value, fallback = 0) {
  const quantity = toQuantity(value === null || value === undefined || value === '' ? fallback : value);
  if (quantity < 0) throw httpError(400, 'موجودی و حداقل موجودی نمی‌تواند منفی باشد.');
  return quantity;
}
function currencyLabel(settings = {}) {
  return String(settings?.currency || 'TOMAN').toUpperCase() === 'RIAL' ? 'ریال' : 'تومان';
}
function isValidGregorianDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= lengths[month - 1];
}
function invalidDate() { throw httpError(400, 'تاریخ وارد شده معتبر نیست.'); }
function normalizeDate(value) {
  if (!value) return new Date().toISOString().slice(0, 10);
  const raw = latinDigits(value).trim();
  const jalaliMatch = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (jalaliMatch && Number(jalaliMatch[1]) >= 1300 && Number(jalaliMatch[1]) <= 1700) {
    const [jy, jm, jd] = jalaliMatch.slice(1).map(Number);
    if (!jalaali.isValidJalaaliDate(jy, jm, jd)) invalidDate();
    const date = jalaali.toGregorian(jy, jm, jd);
    return `${date.gy}-${String(date.gm).padStart(2, '0')}-${String(date.gd).padStart(2, '0')}`;
  }
  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?=$|[T\s])/);
  if (isoMatch) {
    const [year, month, day] = isoMatch.slice(1).map(Number);
    if (!isValidGregorianDate(year, month, day)) invalidDate();
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  if (/^\d{4}[-/]/.test(raw)) invalidDate();
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) invalidDate();
  return parsed.toISOString().slice(0, 10);
}
function todayISO() { return new Date().toISOString().slice(0, 10); }
function todayJalali() { return persianDate(todayISO()); }
function persianDate(iso) {
  if (!iso) return '';
  const match = String(iso).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) invalidDate();
  const [year, month, day] = match.slice(1).map(Number);
  if (!isValidGregorianDate(year, month, day)) invalidDate();
  // Pass calendar components, not a Date: Date getters are timezone-dependent.
  const date = jalaali.toJalaali(year, month, day);
  return `${date.jy}/${String(date.jm).padStart(2, '0')}/${String(date.jd).padStart(2, '0')}`;
}
function convertQuantity(quantity, from, to) {
  const number = toQuantity(quantity);
  if (from === to) return number;
  const mass = { kg: 1000, g: 1 };
  if (mass[from] && mass[to]) return number * mass[from] / mass[to];
  throw httpError(400, `تبدیل واحد ${from} به ${to} پشتیبانی نمی‌شود.`);
}
function priceForUnit(product, unit, saleType = 'retail') {
  const basePrice = saleType === 'wholesale' ? product.wholesale_price : product.retail_price;
  return Math.max(0, Math.round(basePrice * convertQuantity(1, unit, product.unit)));
}
function getProduct(id) { return db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(id); }
function getCustomer(id) { return db.prepare('SELECT * FROM customers WHERE id = ?').get(id); }
function customerBalance(customerId) {
  const row = db.prepare(`
    SELECT
      (SELECT COALESCE(SUM(total), 0) FROM invoices WHERE customer_id = ? AND status = 'issued' AND kind = 'sale') -
      (SELECT COALESCE(SUM(total), 0) FROM invoices WHERE customer_id = ? AND status = 'issued' AND kind = 'return') -
      (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE customer_id = ? AND type = 'receipt' AND voided_at IS NULL) +
      (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE customer_id = ? AND type = 'refund' AND voided_at IS NULL) AS balance
  `).get(customerId, customerId, customerId, customerId);
  return Number(row.balance) || 0;
}
function invoiceFinancials(invoice) {
  const receipts = Number(db.prepare("SELECT COALESCE(SUM(amount), 0) AS value FROM payments WHERE invoice_id = ? AND type = 'receipt' AND voided_at IS NULL").get(invoice.id).value) || 0;
  const refunds = Number(db.prepare("SELECT COALESCE(SUM(amount), 0) AS value FROM payments WHERE invoice_id = ? AND type = 'refund' AND voided_at IS NULL").get(invoice.id).value) || 0;
  const isReturn = invoice.kind === 'return';
  const paid = isReturn ? refunds : receipts;
  const balance = isReturn ? invoice.total - refunds + receipts : invoice.total - receipts + refunds;
  return { ...invoice, receipts, refunds, paid, balance };
}
function invoiceItems(invoiceId) {
  return db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id').all(invoiceId);
}
function invoiceWithItems(id) {
  const invoice = db.prepare(`
    SELECT i.*, c.name AS customer_name, c.company AS customer_company, c.phone AS customer_phone,
           c.address AS customer_address, c.type AS customer_type
    FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?
  `).get(id);
  if (!invoice) return null;
  return { ...invoiceFinancials(invoice), items: invoiceItems(id), persian_date: persianDate(invoice.invoice_date) };
}
function nextInvoiceNumber(kind = 'sale', date = todayISO()) {
  const settings = getSettings();
  const seq = Number(db.prepare('SELECT COALESCE(MAX(invoice_seq), 0) + 1 AS seq FROM invoices').get().seq);
  const prefix = kind === 'return' ? 'RET' : (settings.invoice_prefix || 'CHAW');
  const year = persianDate(date).split('/')[0];
  return { seq, number: `${prefix}-${year}-${String(seq).padStart(4, '0')}` };
}
function requireFields(body, fields) {
  for (const field of fields) {
    if (body[field] === undefined || body[field] === null || body[field] === '') throw new Error(`فیلد ${field} الزامی است.`);
  }
}
function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}
function httpError(status, message) {
  const error = new Error(message); error.status = status; return error;
}
function calculateProfitMetrics(sales = [], returns = [], expenses = 0) {
  const sum = (invoices, field) => invoices.reduce((total, invoice) => total + Number(invoice[field] || 0), 0);
  const salesRevenue = sum(sales, 'total');
  const returnsValue = sum(returns, 'total');
  const salesCost = sum(sales, 'cost_total');
  const returnCost = sum(returns, 'cost_total');
  const netSales = salesRevenue - returnsValue;
  const costOfGoodsSold = salesCost - returnCost;
  const grossProfitBeforeReturns = salesRevenue - salesCost;
  const grossProfit = netSales - costOfGoodsSold;
  return {
    sales_revenue: salesRevenue,
    gross_sales: salesRevenue,
    returns_value: returnsValue,
    returns: returnsValue,
    net_sales: netSales,
    sales_cost: salesCost,
    returns_cost: returnCost,
    cost_of_goods_sold: costOfGoodsSold,
    gross_profit_before_returns: grossProfitBeforeReturns,
    gross_profit: grossProfit,
    net_profit: grossProfit - Number(expenses || 0)
  };
}

module.exports = {
  latinDigits, toInteger, toQuantity, toNonNegativeQuantity, currencyLabel, normalizeDate, todayISO, todayJalali, persianDate,
  convertQuantity, priceForUnit, getProduct, getCustomer, customerBalance, invoiceFinancials,
  invoiceItems, invoiceWithItems, nextInvoiceNumber, requireFields, asyncRoute, httpError, calculateProfitMetrics
};
