// Opt-in test data. The normal application starts with an empty ledger.
// Run only in a test environment: SEED_DEMO=1 npm run seed
if (process.env.SEED_DEMO !== '1') {
  console.log('Demo data is disabled. Set SEED_DEMO=1 explicitly in a test environment to seed it.');
  process.exit(0);
}
const { db, transaction } = require('../server/db');
const { createInvoice } = require('../server/invoice-service');
const { todayJalali } = require('../server/utils');

function ensureCustomer(name, company, phone) {
  const existing = db.prepare('SELECT id FROM customers WHERE phone=?').get(phone);
  if (existing) return existing.id;
  return Number(db.prepare('INSERT INTO customers(name,company,phone,type) VALUES (?,?,?,\'wholesale\')').run(name, company, phone).lastInsertRowid);
}
function ensureProduct(name, code, unit, purchase, wholesale, retail, stock) {
  const existing = db.prepare('SELECT id FROM products WHERE code=?').get(code);
  if (existing) return existing.id;
  const result = db.prepare(`INSERT INTO products(name,code,type,unit,purchase_price,wholesale_price,retail_price,stock,min_stock,description)
    VALUES (?,?, 'bean',?,?,?,?,?,?, 'داده آزمایشی محیط تست')`).run(name, code, unit, purchase, wholesale, retail, stock, 2);
  const id = Number(result.lastInsertRowid);
  db.prepare("INSERT INTO stock_movements(product_id,movement_type,quantity_delta,unit,balance_after,notes) VALUES (?,'opening',?,?,?,'موجودی اولیه آزمایشی')").run(id, stock, unit, stock);
  return id;
}

const customer = ensureCustomer('مشتری نمونه', 'کافه نمونه', '09120000000');
const espresso = ensureProduct('قهوه اسپرسو نمونه', 'DEMO-ESPR', 'kg', 800000, 1000000, 1200000, 20);
const turkish = ensureProduct('قهوه ترک نمونه', 'DEMO-TURK', 'package', 350000, 450000, 550000, 30);
createInvoice({ customer_id: customer, sale_type: 'wholesale', invoice_date: todayJalali(), items: [{ product_id: espresso, quantity: 2, unit: 'kg' }], discount: 100000, shipping: 50000, paid: 500000, payment_method: 'transfer', notes: 'فاکتور آزمایشی محیط تست' }, null);
console.log(`Demo data ready for customer ${customer}, products ${espresso} and ${turkish}. Delete this database before production use.`);
