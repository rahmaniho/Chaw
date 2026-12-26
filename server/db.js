const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');

const root = path.resolve(__dirname, '..');
const dataDir = process.env.DATA_DIR || path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const databasePath = process.env.DB_PATH || path.join(dataDir, 'chaw.db');

const db = new DatabaseSync(databasePath);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');
try { db.exec('PRAGMA journal_mode = WAL;'); } catch (_) { /* in-memory databases may not support WAL */ }

db.exec(`
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  type TEXT NOT NULL DEFAULT 'bean',
  unit TEXT NOT NULL DEFAULT 'kg',
  image_url TEXT,
  purchase_price INTEGER NOT NULL DEFAULT 0,
  wholesale_price INTEGER NOT NULL DEFAULT 0,
  retail_price INTEGER NOT NULL DEFAULT 0,
  stock REAL NOT NULL DEFAULT 0,
  min_stock REAL NOT NULL DEFAULT 0,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  company TEXT,
  phone TEXT,
  phone2 TEXT,
  address TEXT,
  type TEXT NOT NULL DEFAULT 'retail',
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  invoice_seq INTEGER NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  sale_type TEXT NOT NULL DEFAULT 'retail',
  kind TEXT NOT NULL DEFAULT 'sale',
  status TEXT NOT NULL DEFAULT 'issued',
  is_proforma INTEGER NOT NULL DEFAULT 0,
  return_of_invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  invoice_date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  header_discount INTEGER NOT NULL DEFAULT 0,
  shipping INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  cost_total INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  void_reason TEXT,
  share_token TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit TEXT NOT NULL,
  unit_price INTEGER NOT NULL,
  discount INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL,
  cost_unit INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'debt',
  method TEXT NOT NULL DEFAULT 'cash',
  amount INTEGER NOT NULL CHECK(amount >= 0),
  transaction_date TEXT NOT NULL,
  counterparty TEXT,
  reference TEXT,
  notes TEXT,
  voided_at TEXT,
  void_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER UNIQUE REFERENCES payments(id) ON DELETE SET NULL,
  transaction_date TEXT NOT NULL,
  category TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount >= 0),
  method TEXT NOT NULL DEFAULT 'cash',
  counterparty TEXT,
  reference TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS product_price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  old_value INTEGER NOT NULL,
  new_value INTEGER NOT NULL,
  changed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  invoice_item_id INTEGER REFERENCES invoice_items(id) ON DELETE SET NULL,
  movement_type TEXT NOT NULL,
  quantity_delta REAL NOT NULL,
  unit TEXT NOT NULL,
  balance_after REAL NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sms_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  phone TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL,
  provider_response TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(invoice_date);
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_stock_product ON stock_movements(product_id);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
`);

const defaultSettings = {
  store_name: 'CHAW COFFEE',
  store_title: 'حسابداری فروش قهوه',
  store_phone: '021-00000000',
  store_address: 'تهران، ایران',
  store_header: 'ساده، سریع و دقیق.',
  currency: 'TOMAN',
  invoice_prefix: 'CHAW',
  invoice_page_size: 'A4',
  invoice_orientation: 'landscape',
  allow_negative_stock: '0',
  low_stock_alerts: '1',
  sms_provider: 'none',
  sms_webhook_url: '',
  sms_api_key: '',
  sms_template: 'CHAW COFFEE\nفاکتور {invoice_number}\nمبلغ نهایی: {total} {currency}\nپرداخت‌شده: {paid} {currency}\nمانده حساب: {balance} {currency}\nدریافت PDF: {pdf_url}',
  theme: 'apple-crystal-glass'
};
const settingInsert = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
for (const [key, value] of Object.entries(defaultSettings)) settingInsert.run(key, value);

if (db.prepare('SELECT COUNT(*) AS count FROM users').get().count === 0) {
  const password = process.env.DEFAULT_ADMIN_PASSWORD || 'chaw1234';
  db.prepare('INSERT INTO users(username, password_hash, name, role) VALUES (?, ?, ?, ?)')
    .run('admin', bcrypt.hashSync(password, 10), 'مدیر فروشگاه', 'admin');
}

const categorySeed = ['قهوه اسپرسو', 'قهوه ترک', 'قهوه فرانسه', 'قهوه عربیکا', 'قهوه روبوستا', 'قهوه ترکیبی', 'دانه قهوه', 'قهوه آسیاب‌شده', 'سایر محصولات'];
const categoryInsert = db.prepare('INSERT OR IGNORE INTO categories(name) VALUES (?)');
for (const name of categorySeed) categoryInsert.run(name);

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const result = {};
  for (const row of rows) {
    try { result[row.key] = JSON.parse(row.value); } catch (_) { result[row.key] = row.value; }
  }
  return result;
}
function setSetting(key, value) {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, serialized);
}
function audit(action, entityType, entityId, details = {}, userId = null) {
  db.prepare('INSERT INTO audit_logs(action, entity_type, entity_id, details, user_id) VALUES (?, ?, ?, ?, ?)')
    .run(action, entityType, String(entityId ?? ''), JSON.stringify(details), userId);
}
function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) { /* already rolled back */ }
    throw error;
  }
}

module.exports = { db, dataDir, databasePath, getSettings, setSetting, audit, transaction, root };
