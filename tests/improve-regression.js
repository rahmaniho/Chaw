const assert = require('node:assert/strict');

// Run against a fresh isolated database, for example:
// DATA_DIR=/tmp/chaw-improve DB_PATH=/tmp/chaw-improve.db PORT=3007 node server/index.js
// BASE_URL=http://127.0.0.1:3007 node tests/improve-regression.js
// The test uses the server's current Jalali date and asserts exact report totals.

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3007';
let token;
async function request(path, options = {}) {
  const response = await fetch(BASE + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });
  const type = response.headers.get('content-type') || '';
  const data = type.includes('json') ? await response.json() : await response.text();
  return { status: response.status, data };
}
async function ok(path, options) {
  const result = await request(path, options);
  assert.ok(result.status >= 200 && result.status < 300, `${path}: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
}
const post = (path, body) => ok(path, { method: 'POST', body });
const put = (path, body) => ok(path, { method: 'PUT', body });
const bad = async (path, body, status = 400) => {
  const result = await request(path, { method: 'POST', body });
  assert.equal(result.status, status, `${path}: ${JSON.stringify(result.data)}`);
};

(async () => {
  token = (await post('/api/auth/login', { username: 'admin', password: 'chaw1234' })).token;
  const meta = await ok('/api/meta');
  const day = meta.today_jalali;
  const range = `from=${encodeURIComponent(day)}&to=${encodeURIComponent(day)}`;
  const customer = await post('/api/customers', { name: 'مشتری اعتبارسنجی' });
  const otherCustomer = await post('/api/customers', { name: 'مشتری دیگر' });
  const supplier = await post('/api/suppliers', { name: 'تأمین‌کننده آزمون' });
  const product = await post('/api/products', {
    name: 'محصول سود', code: `IMP-${Date.now()}`, unit: 'kg', purchase_price: 100,
    wholesale_price: 200, retail_price: 300, stock: 20, min_stock: 0
  });
  const zeroMinimum = await post('/api/products', {
    name: 'حداقل صفر', code: `ZERO-${Date.now()}`, unit: 'kg', purchase_price: 1,
    wholesale_price: 2, retail_price: 3, stock: 0, min_stock: 0
  });
  const lowProduct = await post('/api/products', {
    name: 'کم‌موجود', code: `LOW-${Date.now()}`, unit: 'kg', purchase_price: 1,
    wholesale_price: 2, retail_price: 3, stock: 1, min_stock: 1
  });

  const saleInput = {
    customer_id: customer.id, sale_type: 'wholesale', invoice_date: day,
    items: [{ product_id: product.id, quantity: 2, unit: 'kg' }], discount: 0, shipping: 0, paid: 0
  };
  const sale = await post('/api/invoices', saleInput);
  assert.equal(sale.total, 400); assert.equal(sale.cost_total, 200);
  const returned = await post(`/api/invoices/${sale.id}/return`, { invoice_date: day, paid: 0 });
  assert.equal(returned.kind, 'return'); assert.equal(returned.total, 400); assert.equal(returned.cost_total, 200);

  await bad('/api/payments', { customer_id: customer.id, amount: 10 });
  await bad('/api/payments', { type: 'unknown', customer_id: customer.id, amount: 10 });
  await bad('/api/payments', { type: 'receipt', customer_id: 999999, amount: 10 });
  await bad('/api/payments', { type: 'receipt', customer_id: customer.id, invoice_id: 999999, amount: 10 });
  await bad('/api/payments', { type: 'receipt', customer_id: otherCustomer.id, invoice_id: sale.id, amount: 10 });
  await bad('/api/payments', { type: 'supplier', supplier_id: 999999, amount: 10 });
  await bad('/api/payments', { type: 'receipt', customer_id: customer.id, amount: 0 });
  await bad('/api/payments', { type: 'receipt', customer_id: customer.id, amount: 'not-a-number' });
  const receipt = await post('/api/payments', { type: 'receipt', customer_id: customer.id, invoice_id: sale.id, amount: 25, transaction_date: day });
  assert.equal(receipt.invoice_id, sale.id); assert.equal(receipt.customer_id, customer.id);
  await post('/api/payments', { type: 'supplier', supplier_id: supplier.id, amount: 30, transaction_date: day });

  const expense = await post('/api/expenses', { amount: 100, category: 'shipping', transaction_date: day, counterparty: 'حمل' });
  const editedExpense = await put(`/api/expenses/${expense.id}`, { amount: 125, category: 'rent', transaction_date: day, method: 'transfer', counterparty: 'اجاره' });
  assert.equal(editedExpense.amount, 125); assert.equal(editedExpense.category, 'rent');
  const payments = await ok('/api/payments?type=expense');
  const linkedPayment = payments.find(payment => payment.id === expense.payment_id);
  assert.equal(linkedPayment.amount, 125); assert.equal(linkedPayment.category, 'rent'); assert.equal(linkedPayment.method, 'transfer');
  await put(`/api/payments/${expense.payment_id}`, { amount: 130, category: 'salary', method: 'card' });
  const expensesAfterPaymentEdit = await ok('/api/expenses');
  const syncedExpense = expensesAfterPaymentEdit.find(item => item.id === expense.id);
  assert.equal(syncedExpense.amount, 130); assert.equal(syncedExpense.category, 'salary'); assert.equal(syncedExpense.method, 'card');
  const voidedExpense = await post('/api/expenses', { amount: 50, category: 'shipping', transaction_date: day });
  await post(`/api/expenses/${voidedExpense.id}/void`, { reason: 'آزمون' });
  const voidedEdit = await request(`/api/expenses/${voidedExpense.id}`, { method: 'PUT', body: { amount: 60 } });
  assert.equal(voidedEdit.status, 409);
  await post('/api/expenses', { amount: 70, category: 'marketing', transaction_date: '1300/01/01' });

  const voidedPayment = await post('/api/payments', { type: 'receipt', customer_id: customer.id, amount: 10, transaction_date: day });
  await post(`/api/payments/${voidedPayment.id}/void`, { reason: 'آزمون' });
  const voidedPaymentEdit = await request(`/api/payments/${voidedPayment.id}`, { method: 'PUT', body: { amount: 20 } });
  assert.equal(voidedPaymentEdit.status, 409);

  const financial = await ok(`/api/reports/financial?${range}`);
  assert.equal(financial.expenses, 130);
  assert.deepEqual(financial.categories, [{ category: 'salary', amount: 130 }]);
  assert.equal(financial.sales_revenue, 400); assert.equal(financial.returns_value, 400);
  assert.equal(financial.net_sales, 0); assert.equal(financial.cost_of_goods_sold, 0);
  assert.equal(financial.gross_profit_before_returns, 200); assert.equal(financial.gross_profit, 0);
  assert.equal(financial.net_profit, -130);
  const sales = await ok(`/api/reports/sales?${range}`);
  assert.equal(sales.summary.gross_sales, 400); assert.equal(sales.summary.returns, 400);
  assert.equal(sales.summary.net_sales, 0); assert.equal(sales.summary.gross_profit_before_returns, 200); assert.equal(sales.summary.gross_profit, 0);
  const retailSales = await ok(`/api/reports/sales?${range}&sale_type=retail`);
  assert.equal(retailSales.summary.gross_sales, 0); assert.equal(retailSales.summary.returns, 0);
  const dashboard = await ok('/api/dashboard');
  assert.equal(dashboard.expenses_month, 130); assert.equal(dashboard.gross_profit_month, 0); assert.equal(dashboard.net_profit_month, -130);

  const low = await ok('/api/products?low=1');
  assert.ok(low.some(item => item.id === lowProduct.id)); assert.ok(!low.some(item => item.id === zeroMinimum.id));
  await bad('/api/products', { name: 'موجودی منفی', stock: -1, min_stock: 0 });
  await bad('/api/stock/adjust', { product_id: product.id, operation: 'add', quantity: -1, unit: 'kg' });
  await bad('/api/stock/adjust', { product_id: product.id, operation: 'add', quantity: 1, unit: 'kg', supplier_id: 999999, unit_cost: 100 });
  await bad('/api/invoices', { ...saleInput, sale_type: 'invalid' });
  await bad('/api/invoices', { ...saleInput, items: {} });

  const csv = await request(`/api/reports/export?type=financial&format=csv&${range}`);
  assert.equal(csv.status, 200); assert.match(csv.data, /سود خالص پس از هزینه‌ها/);
  assert.ok(!csv.data.includes('هزینه marketing')); assert.ok(!csv.data.includes('هزینه shipping'));
  const salesCsv = await request(`/api/reports/export?type=sales&format=csv&${range}`);
  assert.equal(salesCsv.status, 200); assert.match(salesCsv.data, /برگشت از فروش/); assert.match(salesCsv.data, /اثر سود ناخالص/);
  console.log('PASS: strict payments, voided edits, synchronized expenses, return-aware profit, date/void-aware categories, low-stock rules');
})().catch(error => { console.error('FAIL:', error); process.exit(1); });
