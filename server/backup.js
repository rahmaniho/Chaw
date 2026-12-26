const fs = require('fs');
const path = require('path');
const jalaali = require('jalaali-js');
const { db, dataDir, getSettings } = require('./db');
const { persianDate, todayISO } = require('./utils');

const TABLES = ['categories', 'products', 'customers', 'suppliers', 'invoices', 'invoice_items', 'payments', 'expenses', 'product_price_history', 'stock_movements', 'settings', 'users', 'audit_logs', 'sms_logs'];
const MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const backupDir = path.join(dataDir, 'backups');

function faDigits(value) { return String(value ?? '').replace(/\d/g, digit => PERSIAN_DIGITS[Number(digit)]); }
function jalaliParts(iso = todayISO()) {
  const date = jalaali.toJalaali(...String(iso).slice(0, 10).split('-').map(Number));
  return { jy: date.jy, jm: date.jm, jd: date.jd };
}
function jalaliDateLabel(iso = todayISO()) {
  const { jy, jm, jd } = jalaliParts(iso);
  return `${faDigits(jd)} ${MONTHS[jm - 1]} ${faDigits(jy)}`;
}
function backupNumber(iso = todayISO()) { return jalaliDateLabel(iso); }
function backupFilename(iso = todayISO()) { return `فایل-پشتیبان-${jalaliDateLabel(iso).replace(/\s+/g, '-')}.json`; }
function backupPath(iso = todayISO()) { return path.join(backupDir, backupFilename(iso)); }

function createBackup(iso = todayISO()) {
  const backup = {
    application: 'CHAW COFFEE', version: 1,
    backup_name: 'فایل پشتیبان', backup_date: jalaliDateLabel(iso), backup_number: backupNumber(iso),
    backup_date_jalali: persianDate(iso), exported_at: new Date().toISOString(), tables: {}
  };
  for (const table of TABLES) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name);
    backup.tables[table] = { columns, rows: db.prepare(`SELECT * FROM ${table}`).all() };
  }
  return backup;
}

function ensureDailyBackup(iso = todayISO()) {
  fs.mkdirSync(backupDir, { recursive: true });
  const filename = backupFilename(iso); const filePath = backupPath(iso);
  if (!fs.existsSync(filePath)) {
    const temporary = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(createBackup(iso), null, 2), 'utf8');
    fs.renameSync(temporary, filePath);
  }
  const stat = fs.statSync(filePath);
  return {
    application: 'CHAW COFFEE', backup_name: 'فایل پشتیبان', backup_date: jalaliDateLabel(iso),
    backup_number: backupNumber(iso), backup_date_jalali: persianDate(iso), filename,
    created_at: stat.birthtime?.toISOString?.() || stat.mtime.toISOString(), exists: true, automatic: true
  };
}

function backupStatus(iso = todayISO()) {
  try { return ensureDailyBackup(iso); }
  catch (error) {
    return {
      application: 'CHAW COFFEE', backup_name: 'فایل پشتیبان', backup_date: jalaliDateLabel(iso),
      backup_number: backupNumber(iso), backup_date_jalali: persianDate(iso), filename: backupFilename(iso),
      exists: false, automatic: true, error: error.message
    };
  }
}

module.exports = {
  backupDir, TABLES, faDigits, jalaliDateLabel, backupNumber, backupFilename, backupPath,
  createBackup, ensureDailyBackup, backupStatus
};
