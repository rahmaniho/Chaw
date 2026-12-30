const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
let jalaaliPromise;

export function latinDigits(value) {
  return String(value ?? '').replace(/[۰-۹]/g, digit => String(PERSIAN_DIGITS.indexOf(digit))).replace(/[٠-٩]/g, digit => String(ARABIC_DIGITS.indexOf(digit)));
}
export function toInteger(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const cleaned = latinDigits(value).replace(/[,\s]/g, '').replace(/تومان|ريال|ریال/g, '');
  const number = Number(cleaned);
  if (!Number.isFinite(number)) { const error = new Error('مبلغ یا عدد وارد شده معتبر نیست.'); error.status = 400; throw error; }
  return Math.round(number);
}
export function toQuantity(value) {
  const number = Number(latinDigits(value).replace(/[,\s]/g, ''));
  if (!Number.isFinite(number)) { const error = new Error('مقدار وارد شده معتبر نیست.'); error.status = 400; throw error; }
  return number;
}
export function ensureJalaali() {
  if (globalThis.jalaali) return Promise.resolve(globalThis.jalaali);
  if (!jalaaliPromise) {
    jalaaliPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('../vendor/jalaali.min.js', import.meta.url).href;
      script.onload = () => resolve(globalThis.jalaali);
      script.onerror = () => { jalaaliPromise = null; reject(new Error('بارگذاری تقویم شمسی ناموفق بود.')); };
      document.head.appendChild(script);
    });
  }
  return jalaaliPromise;
}
export function todayISO() { return new Date().toISOString().slice(0, 10); }
export function todayJalali() { return persianDate(todayISO()); }
const JALALI_MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
export function jalaliDateLabel(iso = todayISO()) {
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(`${String(iso).slice(0, 10)}T12:00:00Z`));
  } catch (_) {
    if (!globalThis.jalaali) return String(iso).slice(0, 10);
    const [jy, jm, jd] = persianDate(iso).split('/').map(Number);
    return `${String(jd).replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)])} ${JALALI_MONTHS[jm - 1]} ${String(jy).replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)])}`;
  }
}
export function backupFilename(iso = todayISO()) {
  const label = jalaliDateLabel(iso).replace(/\s+/g, '-');
  return `فایل-پشتیبان-${label}.json`;
}
function isValidGregorianDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= lengths[month - 1];
}
function invalidDate() { const error = new Error('تاریخ وارد شده معتبر نیست.'); error.status = 400; throw error; }
export function normalizeDate(value) {
  if (!value) return todayISO();
  const raw = latinDigits(value).trim();
  const jalali = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (jalali && Number(jalali[1]) >= 1300 && Number(jalali[1]) <= 1700) {
    const [jy, jm, jd] = jalali.slice(1).map(Number);
    if (!globalThis.jalaali.isValidJalaaliDate(jy, jm, jd)) invalidDate();
    const date = globalThis.jalaali.toGregorian(jy, jm, jd);
    return `${date.gy}-${String(date.gm).padStart(2, '0')}-${String(date.gd).padStart(2, '0')}`;
  }
  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?=$|[T\s])/);
  if (iso) {
    const [year, month, day] = iso.slice(1).map(Number);
    if (!isValidGregorianDate(year, month, day)) invalidDate();
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  if (/^\d{4}[-/]/.test(raw)) invalidDate();
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) invalidDate();
  return parsed.toISOString().slice(0, 10);
}
export function persianDate(iso) {
  if (!iso) return '';
  const match = String(iso).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) invalidDate();
  const [year, month, day] = match.slice(1).map(Number);
  if (!isValidGregorianDate(year, month, day)) invalidDate();
  // Calendar components avoid the local-time shift caused by Date getters.
  const date = globalThis.jalaali.toJalaali(year, month, day);
  return `${date.jy}/${String(date.jm).padStart(2, '0')}/${String(date.jd).padStart(2, '0')}`;
}
export function jalaliMonthRange() {
  const [jy, jm] = persianDate(todayISO()).split('/').map(Number);
  const start = globalThis.jalaali.toGregorian(jy, jm, 1);
  const next = jm === 12 ? globalThis.jalaali.toGregorian(jy + 1, 1, 1) : globalThis.jalaali.toGregorian(jy, jm + 1, 1);
  const iso = date => `${date.gy}-${String(date.gm).padStart(2, '0')}-${String(date.gd).padStart(2, '0')}`;
  const last = new Date(Date.UTC(next.gy, next.gm - 1, next.gd) - 86400000).toISOString().slice(0, 10);
  return { from: iso(start), to: last };
}
export function convertQuantity(quantity, from, to) {
  const number = toQuantity(quantity);
  if (from === to) return number;
  const mass = { kg: 1000, g: 1 };
  if (mass[from] && mass[to]) return number * mass[from] / mass[to];
  const error = new Error(`تبدیل واحد ${from} به ${to} پشتیبانی نمی‌شود.`); error.status = 400; throw error;
}
export function priceForUnit(product, unit, saleType = 'retail') {
  const basePrice = saleType === 'wholesale' ? product.wholesale_price : product.retail_price;
  return Math.max(0, Math.round(basePrice * convertQuantity(1, unit, product.unit)));
}
