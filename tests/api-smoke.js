const assert = require('node:assert/strict');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3001';
let token;
async function request(path, options = {}) {
  const response = await fetch(BASE + path, { ...options, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) }, body: options.body ? JSON.stringify(options.body) : undefined });
  const type = response.headers.get('content-type') || '';
  const data = type.includes('json') ? await response.json() : await response.arrayBuffer();
  return { status: response.status, data, headers: response.headers };
}
async function ok(path, options) { const result = await request(path, options); assert.ok(result.status >= 200 && result.status < 300, `${path}: ${result.status} ${JSON.stringify(result.data).slice(0, 500)}`); return result.data; }
(async () => {
  const login = await ok('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'chaw1234' } }); token = login.token;
  const customer = await ok('/api/customers', { method: 'POST', body: { name: 'مشتری آزمون', company: 'کافه آزمون', phone: '09121234567', type: 'wholesale' } });
  const product = await ok('/api/products', { method: 'POST', body: { name: 'قهوه آزمون', code: 'TEST-100', unit: 'kg', purchase_price: 800000, wholesale_price: 1000000, retail_price: 1200000, stock: 10, min_stock: 2 } });
  const wholesale = await ok('/api/invoices', { method: 'POST', body: { customer_id: customer.id, sale_type: 'wholesale', invoice_date: '1405/10/05', items: [{ product_id: product.id, quantity: 2, unit: 'kg' }], discount: 100000, shipping: 50000, paid: 500000, payment_method: 'transfer' } });
  assert.equal(wholesale.total, 1950000); assert.equal(wholesale.balance, 1450000); assert.equal(wholesale.items[0].unit_price, 1000000);
  let current = await ok(`/api/products/${product.id}/history`); assert.equal(current.length, 3);
  let dashboard = await ok('/api/dashboard'); assert.equal(dashboard.sales_today, 1950000); assert.equal(dashboard.received_today, 500000);
  const retail = await ok('/api/invoices', { method: 'POST', body: { customer_id: customer.id, sale_type: 'retail', invoice_date: '1405/10/05', items: [{ product_id: product.id, quantity: 500, unit: 'g' }], paid: 600000 } });
  assert.equal(retail.items[0].unit_price, 1200); assert.equal(retail.total, 600000); assert.equal(retail.balance, 0);
  const credit = await ok('/api/invoices', { method: 'POST', body: { customer_id: customer.id, sale_type: 'wholesale', invoice_date: '1405/10/05', items: [{ product_id: product.id, quantity: 1, unit: 'kg' }], paid: 0 } });
  assert.equal(credit.balance, 1000000);
  await ok('/api/payments', { method: 'POST', body: { customer_id: customer.id, type: 'receipt', amount: 500000, method: 'cash', transaction_date: '1405/10/05' } });
  let account = await ok(`/api/customers/${customer.id}`); assert.equal(account.balance, 1950000);
  const edited = await ok(`/api/invoices/${credit.id}`, { method: 'PUT', body: { customer_id: customer.id, sale_type: 'wholesale', invoice_date: '1405/10/05', status: 'issued', items: [{ product_id: product.id, quantity: 0.5, unit: 'kg', unit_price: 1000000 }], discount: 0, shipping: 0, paid: 0 } });
  assert.equal(edited.total, 500000); account = await ok(`/api/customers/${customer.id}`); assert.equal(account.balance, 1450000);
  const returned = await ok(`/api/invoices/${wholesale.id}/return`, { method: 'POST', body: { invoice_date: '1405/10/05', paid: 500000, payment_method: 'cash' } });
  assert.equal(returned.kind, 'return'); account = await ok(`/api/customers/${customer.id}`); assert.equal(account.balance, 0);
  await ok(`/api/invoices/${retail.id}/void`, { method: 'POST', body: { reason: 'آزمون ابطال' } }); account = await ok(`/api/customers/${customer.id}`); assert.equal(account.balance, -600000);
  const pdf = await request(`/api/invoices/${wholesale.id}/pdf`); assert.equal(pdf.status, 200); assert.equal(Buffer.from(pdf.data).subarray(0, 4).toString(), '%PDF');
  const publicInvoice = await request(`/api/public/invoices/${wholesale.share_token}`); assert.equal(publicInvoice.status, 200); assert.equal(publicInvoice.data.invoice.id, wholesale.id);
  const sms = await request(`/api/invoices/${wholesale.id}/sms`, { method: 'POST', body: {} }); assert.equal(sms.status, 409);
  await ok('/api/expenses', { method: 'POST', body: { amount: 100000, category: 'shipping', transaction_date: '1405/10/05', method: 'cash' } });
  const financial = await ok('/api/reports/financial?from=1405/01/01&to=1405/10/05'); assert.equal(financial.expenses, 100000); assert.ok(financial.gross_profit > 0);
  const sales = await ok('/api/reports/sales?from=1405/01/01&to=1405/10/05'); assert.ok(sales.summary.invoice_count >= 2);
  const productsReport = await ok('/api/reports/products'); assert.ok(productsReport.products.length >= 1);
  for (const type of ['sales', 'financial', 'products']) {
    const excel = await request(`/api/reports/export?type=${type}&format=excel&from=1405/01/01&to=1405/10/05`);
    assert.equal(excel.status, 200, `${type} Excel export`);
    const workbook = Buffer.from(excel.data);
    assert.equal(workbook.subarray(0, 2).toString(), 'PK');
    assert.match(excel.headers.get('content-disposition') || '', /\.xlsx/);
    assert.ok(workbook.includes(Buffer.from('[Content_Types].xml')));
    assert.ok(workbook.includes(Buffer.from('xl/worksheets/sheet1.xml')));
  }
  const beforeNegative = await ok('/api/products'); const stockBefore = beforeNegative.find(p => p.id === product.id).stock;
  const negative = await request('/api/invoices', { method: 'POST', body: { customer_id: customer.id, sale_type: 'retail', items: [{ product_id: product.id, quantity: 100, unit: 'kg' }] } }); assert.equal(negative.status, 409);
  const afterNegative = await ok('/api/products'); assert.equal(afterNegative.find(p => p.id === product.id).stock, stockBefore);
  await ok('/api/stock/adjust', { method: 'POST', body: { product_id: product.id, operation: 'remove', quantity: 0.5, unit: 'kg', reason: 'waste' } });
  const backup = await ok('/api/backup'); assert.equal(backup.application, 'CHAW COFFEE'); assert.ok(backup.tables.invoices.rows.length >= 3);
  const extra = await ok('/api/customers', { method: 'POST', body: { name: 'باید بعد از بازیابی حذف شود' } });
  await ok('/api/restore', { method: 'POST', body: backup }); token = (await ok('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'chaw1234' } })).token;
  const customers = await ok('/api/customers'); assert.ok(!customers.some(item => item.id === extra.id));
  const audit = await ok('/api/audit'); assert.ok(audit.length > 0);
  console.log('PASS: customer, products, wholesale/retail, full/partial/credit, receipt, edit, return, void, PDF, public share, SMS config guard, reports, XLSX exports, stock guard, backup/restore, audit');
})().catch(error => { console.error('FAIL:', error); process.exit(1); });
