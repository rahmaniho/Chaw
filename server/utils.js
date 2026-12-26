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
  if (!Number.isFinite(number)) throw new Error('مبلغ یا عدد وارد شده معتبر نیست.');
  return Math.round(number);
}
function toQuantity(value) {
  const number = Number(latinDigits(value).replace(/[,\s]/g, ''));
  if (!Number.isFinite(number)) throw new Error('مقدار وارد شده معتبر نیست.');
  return number;
}
function normalizeDate(value) {
  if (!value) return new Date().toISOString().slice(0, 10);
  const raw = latinDigits(value).trim();
  const jalaliMatch = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (jalaliMatch && Number(jalaliMatch[1]) >= 1300 && Number(jalaliMatch[1]) <= 1700) {
    const date = jalaali.toGregorian(Number(jalaliMatch[1]), Number(jalaliMatch[2]), Number(jalaliMatch[3]));
    return `${date.gy}-${String(date.gm).padStart(2, '0')}-${String(date.gd).padStart(2, '0')}`;
  }
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return isoMatch[0].slice(0, 10);
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) throw new Error('تاریخ وارد شده معتبر نیست.');
  return parsed.toISOString().slice(0, 10);
}
function todayISO() { return new Date().toISOString().slice(0, 10); }
function todayJalali() {
  const date = jalaali.toJalaali(new Date());
  return `${date.jy}/${String(date.jm).padStart(2, '0')}/${String(date.jd).padStart(2, '0')}`;
}
function persianDate(iso) {
  if (!iso) return '';
  const date = jalaali.toJalaali(new Date(`${String(iso).slice(0, 10)}T12:00:00Z`));
  return `${date.jy}/${String(date.jm).padStart(2, '0')}/${String(date.jd).padStart(2, '0')}`;
}
function convertQuantity(quantity, from, to) {
  if (from === to) return Number(quantity);
  const mass = { kg: 1000, g: 1 };
  if (mass[from] && mass[to]) return Number(quantity) * mass[from] / mass[to];
  throw new Error(`تبدیل واحد ${from} به ${to} پشتیبانی نمی‌شود.`);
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
  const year = jalaali.toJalaali(new Date(`${date}T12:00:00Z`)).jy;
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

module.exports = {
  latinDigits, toInteger, toQuantity, normalizeDate, todayISO, todayJalali, persianDate,
  convertQuantity, priceForUnit, getProduct, getCustomer, customerBalance, invoiceFinancials,
  invoiceItems, invoiceWithItems, nextInvoiceNumber, requireFields, asyncRoute, httpError
};
