const assert = require('node:assert/strict');

// Run against an isolated server/database, for example:
// DATA_DIR=/tmp/chaw-test DB_PATH=/tmp/chaw-test.db PORT=3005 node server/index.js
// BASE_URL=http://127.0.0.1:3005 node tests/accounting-regression.js
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3005';
let token;

async function request(path, options = {}) {
  const response = await fetch(BASE + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  return { status: response.status, data: await response.json() };
}
async function ok(path, options) {
  const result = await request(path, options);
  assert.ok(result.status >= 200 && result.status < 300, `${path}: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
}

(async () => {
  token = (await ok('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'chaw1234' } })).token;
  const customer = await ok('/api/customers', { method: 'POST', body: { name: 'مشتری رگرسیون' } });
  const product = await ok('/api/products', { method: 'POST', body: {
    name: 'قهوه رگرسیون', code: `REG-${Date.now()}`, unit: 'kg', purchase_price: 800000,
    wholesale_price: 1000000, retail_price: 1200000, stock: 20, min_stock: 2
  } });
  const baseInvoice = {
    customer_id: customer.id, sale_type: 'retail',
    items: [{ product_id: product.id, quantity: 2, unit: 'kg', discount: 200000 }],
    discount: 100000, shipping: 50000, paid: 500000
  };
  const invoice = await ok('/api/invoices', { method: 'POST', body: { ...baseInvoice, invoice_date: '۱۴۰۵/۱۰/۰۵' } });
  assert.equal(invoice.invoice_date, '2026-12-26');
  assert.equal(invoice.subtotal, 2400000);
  assert.equal(invoice.discount, 300000);
  assert.equal(invoice.header_discount, 100000);
  assert.equal(invoice.items[0].line_total, 2200000);
  assert.equal(invoice.total, 2150000);
  assert.equal(invoice.paid, 500000);
  assert.equal(invoice.balance, 1650000);

  for (const date of ['1405/13/01', '1405/12/30', '2026-02-30', '2026-99-99', '2026-12-26junk']) {
    const result = await request('/api/invoices', { method: 'POST', body: { ...baseInvoice, invoice_date: date } });
    assert.equal(result.status, 400, `${date}: ${JSON.stringify(result.data)}`);
    assert.match(result.data.error, /تاریخ/);
  }
  const negativeShipping = await request('/api/invoices', { method: 'POST', body: { ...baseInvoice, shipping: -1 } });
  assert.equal(negativeShipping.status, 400);
  console.log('PASS: combined discounts, Jalali/ISO validation, malformed dates, shipping and balance');
})().catch(error => { console.error('FAIL:', error); process.exit(1); });
