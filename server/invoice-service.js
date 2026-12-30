const crypto = require('crypto');
const { db, getSettings, audit, transaction } = require('./db');
const {
  toInteger, toQuantity, normalizeDate, todayISO, convertQuantity, priceForUnit,
  getProduct, getCustomer, invoiceFinancials, invoiceWithItems, nextInvoiceNumber, httpError
} = require('./utils');

function normalizeItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) throw httpError(400, 'حداقل یک محصول برای فاکتور انتخاب کنید.');
  return rawItems.map((raw, index) => {
    const product = getProduct(raw.product_id);
    if (!product) throw httpError(400, `محصول ردیف ${index + 1} پیدا نشد یا غیرفعال است.`);
    const quantity = toQuantity(raw.quantity);
    if (quantity <= 0) throw httpError(400, `مقدار محصول ردیف ${index + 1} باید بزرگ‌تر از صفر باشد.`);
    const unit = raw.unit || product.unit;
    const baseQuantity = convertQuantity(quantity, unit, product.unit);
    const unitPrice = raw.unit_price !== undefined && raw.unit_price !== '' ? toInteger(raw.unit_price) : priceForUnit(product, unit, raw.sale_type);
    const discount = toInteger(raw.discount);
    const gross = Math.round(quantity * unitPrice);
    if (discount < 0 || discount > gross) throw httpError(400, `تخفیف ردیف ${index + 1} معتبر نیست.`);
    const costUnit = Math.max(0, Math.round(product.purchase_price * convertQuantity(1, unit, product.unit)));
    return {
      product_id: product.id, product_name: product.name, product, quantity, unit,
      unit_price: unitPrice, discount, line_total: gross - discount,
      cost_unit: costUnit, cost_total: Math.round(quantity * costUnit), base_quantity: baseQuantity
    };
  });
}
function normalizeInvoiceItems(rawItems, saleType) {
  if (!Array.isArray(rawItems)) throw httpError(400, 'ردیف‌های فاکتور معتبر نیست.');
  return normalizeItems(rawItems.map(item => ({ ...item, sale_type: saleType })));
}
function calculateTotals(items, headerDiscount, shipping) {
  const subtotal = items.reduce((sum, item) => sum + Math.round(item.quantity * item.unit_price), 0);
  const lineDiscount = items.reduce((sum, item) => sum + item.discount, 0);
  const discount = lineDiscount + headerDiscount;
  const total = subtotal - discount + shipping;
  if (headerDiscount < 0 || shipping < 0 || discount > subtotal + shipping || total < 0) throw httpError(400, 'تخفیف یا مبلغ نهایی معتبر نیست.');
  return { subtotal, discount, header_discount: headerDiscount, shipping, total, cost_total: items.reduce((sum, item) => sum + item.cost_total, 0) };
}
function insertItems(invoiceId, items) {
  const statement = db.prepare(`INSERT INTO invoice_items
    (invoice_id, product_id, product_name, quantity, unit, unit_price, discount, line_total, cost_unit)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  return items.map(item => {
    const result = statement.run(invoiceId, item.product_id, item.product_name, item.quantity, item.unit,
      item.unit_price, item.discount, item.line_total, item.cost_unit);
    return { ...item, item_id: Number(result.lastInsertRowid) };
  });
}
function applyStock(invoiceId, items, kind) {
  const settings = getSettings();
  const allowNegative = settings.allow_negative_stock === true || settings.allow_negative_stock === '1' || settings.allow_negative_stock === 1;
  const update = db.prepare('UPDATE products SET stock = ?, updated_at = datetime(\'now\') WHERE id = ?');
  const movement = db.prepare(`INSERT INTO stock_movements
    (product_id, invoice_id, invoice_item_id, movement_type, quantity_delta, unit, balance_after, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const item of items) {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id);
    const delta = kind === 'return' ? item.base_quantity : -item.base_quantity;
    const balanceAfter = Number(product.stock) + delta;
    if (balanceAfter < 0 && !allowNegative) {
      throw httpError(409, `موجودی ${product.name} برای این عملیات کافی نیست. موجودی فعلی: ${product.stock} ${product.unit}`);
    }
    update.run(balanceAfter, product.id);
    movement.run(product.id, invoiceId, item.item_id, kind === 'return' ? 'return' : 'sale', delta, product.unit, balanceAfter,
      kind === 'return' ? `برگشت از فاکتور ${invoiceId}` : `فروش فاکتور ${invoiceId}`);
  }
}
function reverseStock(invoiceId) {
  const settings = getSettings();
  const allowNegative = settings.allow_negative_stock === true || settings.allow_negative_stock === '1' || settings.allow_negative_stock === 1;
  const movements = db.prepare("SELECT * FROM stock_movements WHERE invoice_id = ? AND movement_type IN ('sale', 'return') ORDER BY id").all(invoiceId);
  const update = db.prepare('UPDATE products SET stock = ?, updated_at = datetime(\'now\') WHERE id = ?');
  const insert = db.prepare(`INSERT INTO stock_movements
    (product_id, invoice_id, movement_type, quantity_delta, unit, balance_after, notes)
    VALUES (?, ?, 'adjustment', ?, ?, ?, ?)`);
  for (const old of movements) {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(old.product_id);
    if (!product) continue;
    const delta = -Number(old.quantity_delta);
    const balanceAfter = Number(product.stock) + delta;
    if (balanceAfter < 0 && !allowNegative) throw httpError(409, `برای اصلاح فاکتور، موجودی ${product.name} کافی نیست.`);
    update.run(balanceAfter, product.id);
    insert.run(product.id, invoiceId, delta, product.unit, balanceAfter, `اصلاح یا ابطال فاکتور ${invoiceId}`);
  }
}
function makePayment(invoice, amount, body, date) {
  if (amount <= 0) return null;
  const customer = getCustomer(invoice.customer_id);
  const result = db.prepare(`INSERT INTO payments
    (invoice_id, customer_id, type, category, method, amount, transaction_date, counterparty, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      invoice.id, invoice.customer_id, invoice.kind === 'return' ? 'refund' : 'receipt',
      body.payment_category || 'debt', body.payment_method || 'cash', amount, date,
      customer ? (customer.company || customer.name) : '', body.notes || ''
    );
  return Number(result.lastInsertRowid);
}
function createInvoice(body, userId = null) {
  const kind = body.kind === 'return' ? 'return' : 'sale';
  if (body.kind !== undefined && body.kind !== 'return' && body.kind !== 'sale') throw httpError(400, 'نوع سند معتبر نیست.');
  const saleType = body.sale_type !== undefined ? body.sale_type : 'retail';
  if (!['retail', 'wholesale'].includes(saleType)) throw httpError(400, 'نوع فروش معتبر نیست.');
  const date = normalizeDate(body.invoice_date || body.date);
  const isProforma = body.is_proforma === true || body.is_proforma === '1' || body.is_proforma === 1;
  const requestedStatus = body.status !== undefined ? body.status : 'issued';
  if (!['draft', 'issued'].includes(requestedStatus)) throw httpError(400, 'وضعیت فاکتور معتبر نیست.');
  const status = isProforma ? 'draft' : requestedStatus;
  const customerId = Number(body.customer_id);
  if (!Number.isInteger(customerId) || customerId <= 0) throw httpError(400, 'مشتری انتخاب شده معتبر نیست.');
  const customer = getCustomer(customerId);
  if (!customer) throw httpError(400, 'مشتری انتخاب شده معتبر نیست.');
  if (kind === 'return') {
    const original = db.prepare("SELECT * FROM invoices WHERE id = ? AND kind = 'sale' AND status = 'issued'").get(body.return_of_invoice_id);
    if (!original) throw httpError(400, 'فاکتور اصلی برای برگشت از فروش معتبر نیست.');
    if (Number(original.customer_id) !== Number(customer.id)) throw httpError(400, 'مشتری برگشت باید با فاکتور اصلی یکسان باشد.');
  }
  const items = normalizeInvoiceItems(body.items || [], saleType);
  const headerDiscount = toInteger(body.discount || body.header_discount);
  const shipping = toInteger(body.shipping);
  const totals = calculateTotals(items, headerDiscount, shipping);
  const paid = status === 'issued' ? toInteger(body.paid) : 0;
  if (paid < 0 || paid > totals.total) throw httpError(400, 'مبلغ پرداخت‌شده نمی‌تواند بیشتر از مبلغ نهایی باشد.');
  let invoiceId;
  transaction(() => {
    const numbering = nextInvoiceNumber(kind, date);
    const result = db.prepare(`INSERT INTO invoices
      (invoice_number, invoice_seq, customer_id, sale_type, kind, status, is_proforma, return_of_invoice_id,
       invoice_date, subtotal, discount, header_discount, shipping, total, cost_total, notes, share_token)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        numbering.number, numbering.seq, customer.id, saleType, kind, status,
        isProforma ? 1 : 0, kind === 'return' ? body.return_of_invoice_id : null, date,
        totals.subtotal, totals.discount, totals.header_discount, totals.shipping, totals.total, totals.cost_total,
        body.notes || '', crypto.randomBytes(24).toString('base64url')
      );
    invoiceId = Number(result.lastInsertRowid);
    const inserted = insertItems(invoiceId, items);
    if (status === 'issued') applyStock(invoiceId, inserted, kind);
    if (paid > 0) makePayment({ id: invoiceId, customer_id: customer.id, kind }, paid, body, date);
    audit('invoice.create', 'invoice', invoiceId, { number: numbering.number, status, total: totals.total, paid }, userId);
  });
  return invoiceWithItems(invoiceId);
}
function updateInvoice(id, body, userId = null) {
  const existing = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
  if (!existing) throw httpError(404, 'فاکتور پیدا نشد.');
  if (existing.status === 'void') throw httpError(409, 'فاکتور ابطال‌شده قابل ویرایش نیست.');
  const oldFinancial = invoiceFinancials(existing);
  const targetStatus = body.is_proforma ? 'draft' : (body.status !== undefined ? body.status : existing.status);
  if (!['draft', 'issued'].includes(targetStatus)) throw httpError(400, 'وضعیت فاکتور معتبر نیست.');
  if (existing.status === 'issued' && targetStatus === 'draft') throw httpError(409, 'برای بازگرداندن فاکتور به پیش‌نویس، ابتدا آن را ابطال کنید.');
  const kind = existing.kind;
  let customer = getCustomer(existing.customer_id);
  if (!customer) throw httpError(400, 'مشتری فاکتور معتبر نیست.');
  if (body.customer_id !== undefined) {
    const customerId = Number(body.customer_id);
    if (!Number.isInteger(customerId) || customerId <= 0) throw httpError(400, 'مشتری انتخاب شده معتبر نیست.');
    customer = getCustomer(customerId);
    if (!customer) throw httpError(400, 'مشتری انتخاب شده معتبر نیست.');
  }
  if (kind === 'return') {
    const original = db.prepare("SELECT * FROM invoices WHERE id=? AND kind='sale'").get(existing.return_of_invoice_id);
    if (!original || Number(original.customer_id) !== Number(customer.id)) throw httpError(400, 'مشتری برگشت باید با فاکتور اصلی یکسان باشد.');
  }
  const customerChanged = Number(customer.id) !== Number(existing.customer_id);
  if (customerChanged && db.prepare("SELECT COUNT(*) AS value FROM payments WHERE invoice_id=? AND voided_at IS NULL").get(existing.id).value > 0) {
    throw httpError(409, 'برای تغییر مشتری، ابتدا تراکنش‌های پرداخت این فاکتور را ابطال کنید.');
  }
  const saleType = body.sale_type !== undefined ? body.sale_type : existing.sale_type;
  if (!['retail', 'wholesale'].includes(saleType)) throw httpError(400, 'نوع فروش معتبر نیست.');
  const date = normalizeDate(body.invoice_date || existing.invoice_date);
  const items = normalizeInvoiceItems(body.items || [], saleType);
  const headerDiscount = body.discount !== undefined || body.header_discount !== undefined ? toInteger(body.discount ?? body.header_discount) : existing.header_discount;
  const shipping = body.shipping !== undefined ? toInteger(body.shipping) : existing.shipping;
  const totals = calculateTotals(items, headerDiscount, shipping);
  const targetPaid = targetStatus === 'draft' ? 0 : (body.paid !== undefined ? toInteger(body.paid) : oldFinancial.paid);
  if (targetPaid < 0 || targetPaid > totals.total) throw httpError(400, 'مبلغ پرداخت‌شده معتبر نیست.');
  if (existing.status === 'issued' && targetPaid < oldFinancial.paid) throw httpError(409, 'برای کاهش پرداخت‌ها، تراکنش پرداخت را ابطال کنید.');
  const invoiceId = Number(id);
  transaction(() => {
    if (existing.status === 'issued') reverseStock(invoiceId);
    db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(invoiceId);
    db.prepare(`UPDATE invoices SET customer_id=?, sale_type=?, invoice_date=?, subtotal=?, discount=?, header_discount=?, shipping=?, total=?, cost_total=?, notes=?, status=?, is_proforma=?, updated_at=datetime('now') WHERE id=?`)
      .run(customer.id, saleType, date,
        totals.subtotal, totals.discount, totals.header_discount, totals.shipping, totals.total, totals.cost_total,
        body.notes !== undefined ? body.notes : existing.notes, targetStatus, body.is_proforma !== undefined ? (body.is_proforma ? 1 : 0) : (targetStatus === 'draft' ? existing.is_proforma : 0), invoiceId);
    const inserted = insertItems(invoiceId, items);
    if (targetStatus === 'issued') applyStock(invoiceId, inserted, kind);
    const difference = targetPaid - oldFinancial.paid;
    if (targetStatus === 'issued' && difference > 0) makePayment({ id: invoiceId, customer_id: customer.id, kind }, difference, body, date);
    audit('invoice.update', 'invoice', invoiceId, { before: { total: existing.total, status: existing.status, customer_id: existing.customer_id }, after: { total: totals.total, status: targetStatus, paid: targetPaid, customer_id: customer.id } }, userId);
  });
  return invoiceWithItems(invoiceId);
}
function voidInvoice(id, reason, userId = null) {
  const existing = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
  if (!existing) throw httpError(404, 'فاکتور پیدا نشد.');
  if (existing.status === 'void') throw httpError(409, 'فاکتور قبلاً ابطال شده است.');
  if (!String(reason || '').trim()) throw httpError(400, 'ثبت دلیل ابطال الزامی است.');
  transaction(() => {
    if (existing.status === 'issued') reverseStock(id);
    db.prepare("UPDATE invoices SET status='void', void_reason=?, updated_at=datetime('now') WHERE id=?").run(String(reason).trim(), id);
    audit('invoice.void', 'invoice', id, { reason, previous_status: existing.status }, userId);
  });
  return invoiceWithItems(id);
}
function copyInvoice(id, userId = null) {
  const original = invoiceWithItems(id);
  if (!original) throw httpError(404, 'فاکتور پیدا نشد.');
  const lineDiscount = original.items.reduce((sum, item) => sum + item.discount, 0);
  return createInvoice({
    customer_id: original.customer_id, sale_type: original.sale_type, kind: 'sale', status: 'draft', is_proforma: true,
    invoice_date: todayISO(), items: original.items.map(item => ({ product_id: item.product_id, quantity: item.quantity, unit: item.unit, unit_price: item.unit_price, discount: item.discount })),
    discount: Math.max(0, original.header_discount || (original.discount - lineDiscount)), shipping: original.shipping, notes: original.notes, paid: 0
  }, userId);
}
function returnInvoice(id, body, userId = null) {
  const original = invoiceWithItems(id);
  if (!original || original.kind !== 'sale' || original.status !== 'issued') throw httpError(404, 'فاکتور اصلی برای برگشت پیدا نشد.');
  return createInvoice({
    customer_id: original.customer_id, sale_type: original.sale_type, kind: 'return', status: 'issued', return_of_invoice_id: id,
    invoice_date: body.invoice_date || todayISO(), items: original.items.map(item => ({ product_id: item.product_id, quantity: item.quantity, unit: item.unit, unit_price: item.unit_price, discount: item.discount })),
    discount: original.header_discount || 0, shipping: body.shipping !== undefined ? body.shipping : original.shipping, notes: body.notes || `برگشت از فاکتور ${original.invoice_number}`,
    paid: body.paid || 0, payment_method: body.payment_method || 'cash', payment_category: 'refund'
  }, userId);
}

module.exports = { normalizeItems, calculateTotals, applyStock, reverseStock, createInvoice, updateInvoice, voidInvoice, copyInvoice, returnInvoice };
