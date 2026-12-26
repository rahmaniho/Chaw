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
  if (!Number.isFinite(number)) throw new Error('مبلغ یا عدد وارد شده معتبر نیست.');
  return Math.round(number);
}
export function toQuantity(value) {
  const number = Number(latinDigits(value).replace(/[,\s]/g, ''));
  if (!Number.isFinite(number)) throw new Error('مقدار وارد شده معتبر نیست.');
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
export function todayJalali() {
  const date = globalThis.jalaali.toJalaali(new Date());
  return `${date.jy}/${String(date.jm).padStart(2, '0')}/${String(date.jd).padStart(2, '0')}`;
}
export function normalizeDate(value) {
  if (!value) return todayISO();
  const raw = latinDigits(value).trim();
  const jalali = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (jalali && Number(jalali[1]) >= 1300 && Number(jalali[1]) <= 1700) {
    const date = globalThis.jalaali.toGregorian(Number(jalali[1]), Number(jalali[2]), Number(jalali[3]));
    return `${date.gy}-${String(date.gm).padStart(2, '0')}-${String(date.gd).padStart(2, '0')}`;
  }
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0].slice(0, 10);
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) throw new Error('تاریخ وارد شده معتبر نیست.');
  return parsed.toISOString().slice(0, 10);
}
export function persianDate(iso) {
  if (!iso) return '';
  const date = globalThis.jalaali.toJalaali(new Date(`${String(iso).slice(0, 10)}T12:00:00Z`));
  return `${date.jy}/${String(date.jm).padStart(2, '0')}/${String(date.jd).padStart(2, '0')}`;
}
export function jalaliMonthRange() {
  const now = globalThis.jalaali.toJalaali(new Date());
  const start = globalThis.jalaali.toGregorian(now.jy, now.jm, 1);
  const next = now.jm === 12 ? globalThis.jalaali.toGregorian(now.jy + 1, 1, 1) : globalThis.jalaali.toGregorian(now.jy, now.jm + 1, 1);
  const iso = date => `${date.gy}-${String(date.gm).padStart(2, '0')}-${String(date.gd).padStart(2, '0')}`;
  const last = new Date(Date.UTC(next.gy, next.gm - 1, next.gd) - 86400000).toISOString().slice(0, 10);
  return { from: iso(start), to: last };
}
export function convertQuantity(quantity, from, to) {
  if (from === to) return Number(quantity);
  const mass = { kg: 1000, g: 1 };
  if (mass[from] && mass[to]) return Number(quantity) * mass[from] / mass[to];
  throw new Error(`تبدیل واحد ${from} به ${to} پشتیبانی نمی‌شود.`);
}
export function priceForUnit(product, unit, saleType = 'retail') {
  const basePrice = saleType === 'wholesale' ? product.wholesale_price : product.retail_price;
  return Math.max(0, Math.round(basePrice * convertQuantity(1, unit, product.unit)));
}
