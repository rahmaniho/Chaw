import { icon, logoMark } from './icons.js';
import { encodeShare } from './share-codec.js';

export { icon, logoMark };
export const isLocalMode = window.CHAW_LOCAL_MODE === true || location.hostname.endsWith('.github.io') || location.protocol === 'file:' || new URLSearchParams(location.search).has('local');
export function basePath() {
  const path = location.pathname;
  if (path.endsWith('/index.html')) return path.slice(0, -'index.html'.length);
  if (path.endsWith('/')) return path;
  return path.slice(0, path.lastIndexOf('/') + 1) || '/';
}
export function shareUrl(invoice) {
  if (!isLocalMode) return `${location.origin}/share/${invoice.share_token}`;
  const localQuery = new URLSearchParams(location.search).has('local') ? '?local=1' : '';
  return `${location.origin}${basePath()}${localQuery}#/share/${encodeShare({ invoice, settings: invoice.store_settings || {} })}`;
}
export const state = { token: localStorage.getItem('chaw_token') || '', user: null, meta: null };
export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}
export function faDigits(value) { return String(value ?? '').replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]); }
export function formatNumber(value) { return Number(value || 0).toLocaleString('fa-IR'); }
export function money(value) { return `${formatNumber(value)} تومان`; }
export function formatDate(value) {
  if (!value) return '—';
  try { return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(`${String(value).slice(0, 10)}T12:00:00`)); }
  catch (_) { return String(value).slice(0, 10); }
}
export function todayJalali() { return state.meta?.today_jalali || new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
export function setToken(token) { state.token = token || ''; if (token) localStorage.setItem('chaw_token', token); else localStorage.removeItem('chaw_token'); }
export async function api(path, options = {}) {
  if (isLocalMode && path.startsWith('/api/')) {
    const { localRequest } = await import('./local-api.js');
    return localRequest(path, options);
  }
  const headers = { ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  let body = options.body;
  if (body && !(body instanceof FormData) && typeof body !== 'string') body = JSON.stringify(body);
  const response = await fetch(path, { ...options, headers, body });
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    if (response.status === 401 && !path.includes('/auth/login')) {
      setToken(''); window.dispatchEvent(new CustomEvent('chaw:auth-required'));
    }
    const error = new Error(data?.error || data || `خطای ارتباط با سرور (${response.status})`);
    error.status = response.status; throw error;
  }
  return data;
}
export async function apiBlob(path) {
  if (isLocalMode && path.startsWith('/api/')) {
    const { localBlob } = await import('./local-api.js');
    return localBlob(path);
  }
  const response = await fetch(path, { headers: state.token ? { Authorization: `Bearer ${state.token}` } : {} });
  if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'دریافت فایل ناموفق بود.'); }
  return response.blob();
}
export async function downloadFile(path, filename) {
  const blob = await apiBlob(path); const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function toast(message, type = 'success') {
  let container = $('#toast-container');
  if (!container) { container = document.createElement('div'); container.id = 'toast-container'; container.className = 'toast-container'; document.body.appendChild(container); }
  const item = document.createElement('div'); item.className = `toast ${type}`; item.innerHTML = `${icon(type === 'error' ? 'alert' : type === 'info' ? 'clock' : 'check', 19)}<span></span>`;
  item.querySelector('span').textContent = message; container.appendChild(item);
  setTimeout(() => { item.classList.add('leaving'); setTimeout(() => item.remove(), 250); }, 4200);
}
export function openModal({ title, body, submitLabel = 'ثبت و ذخیره', onSubmit, wide = false, hideSubmit = false }) {
  const root = $('#modal-root'); if (!root) return null;
  root.innerHTML = `<div class="modal-backdrop"><section class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}"><header class="modal-header"><h2>${escapeHtml(title)}</h2><button type="button" class="icon-button" data-modal-close aria-label="بستن">${icon('close')}</button></header><form id="modal-form"><div class="modal-body">${body}</div><footer class="modal-footer">${hideSubmit ? '' : `<button type="button" class="button secondary" data-modal-close>انصراف</button><button type="submit" class="button primary">${escapeHtml(submitLabel)}</button>`}</footer></form></section></div>`;
  const form = $('#modal-form', root); const backdrop = $('.modal-backdrop', root);
  const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); };
  const onKey = event => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  $$('[data-modal-close]', root).forEach(button => button.addEventListener('click', close));
  backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
  form.addEventListener('submit', async event => {
    event.preventDefault(); const submit = form.querySelector('[type=submit]'); if (submit) { submit.disabled = true; submit.classList.add('loading'); }
    try { await onSubmit?.(form, Object.fromEntries(new FormData(form))); close(); }
    catch (error) { toast(error.message, 'error'); if (submit) { submit.disabled = false; submit.classList.remove('loading'); } }
  });
  setTimeout(() => form.querySelector('input:not([type=hidden]), select, textarea')?.focus(), 50);
  return form;
}
export function confirmAction(message, confirmLabel = 'تأیید') {
  return new Promise(resolve => {
    const root = $('#modal-root'); if (!root) return resolve(false);
    root.innerHTML = `<div class="modal-backdrop"><section class="modal confirm-modal" role="dialog" aria-modal="true"><div class="confirm-icon">${icon('alert', 28)}</div><h2>اطمینان از عملیات</h2><p>${escapeHtml(message)}</p><footer class="modal-footer"><button class="button secondary" data-confirm="no">انصراف</button><button class="button danger" data-confirm="yes">${escapeHtml(confirmLabel)}</button></footer></section></div>`;
    const close = value => { root.innerHTML = ''; resolve(value); };
    $('[data-confirm=no]', root).onclick = () => close(false); $('[data-confirm=yes]', root).onclick = () => close(true);
    $('.modal-backdrop', root).onclick = event => { if (event.target.classList.contains('modal-backdrop')) close(false); };
  });
}
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('لینک کپی شد.'); }
  catch (_) { const input = document.createElement('textarea'); input.value = text; document.body.appendChild(input); input.select(); document.execCommand('copy'); input.remove(); toast('لینک کپی شد.'); }
}
export function statusBadge(status) {
  const labels = { issued: 'ثبت‌شده', draft: 'پیش‌نویس', void: 'ابطال‌شده', sent: 'ارسال‌شده', failed: 'ناموفق' };
  return `<span class="badge ${status}">${labels[status] || escapeHtml(status)}</span>`;
}
export function emptyState(title, description = '', action = '') {
  return `<div class="empty-state"><div class="empty-icon">${icon('coffee', 34)}</div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(description)}</p>${action}</div>`;
}
export function pageHeader(title, subtitle, actions = '') {
  return `<div class="page-header"><div><h1>${escapeHtml(title)}</h1>${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}</div><div class="page-actions">${actions}</div></div>`;
}
export function loadingState() { return `<div class="loading-state"><span class="spinner"></span><p>در حال دریافت اطلاعات…</p></div>`; }
export function errorState(error) { return `<div class="empty-state error-state">${icon('alert', 34)}<h3>مشکلی پیش آمد</h3><p>${escapeHtml(error.message)}</p><button class="button secondary" onclick="location.reload()">تلاش دوباره</button></div>`; }
export function debounce(fn, delay = 300) { let timer; return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); }; }
export function formatQuantity(value, unit) { return `${Number(value || 0).toLocaleString('fa-IR')} ${unitLabel(unit)}`; }
export function unitLabel(unit) { return ({ kg: 'کیلوگرم', g: 'گرم', package: 'بسته', count: 'عدد' })[unit] || unit; }
export function saleTypeLabel(type) { return type === 'wholesale' ? 'عمده' : 'خرده'; }
export function paymentTypeLabel(type) { return ({ receipt: 'دریافت از مشتری', refund: 'بازپرداخت به مشتری', supplier: 'پرداخت به تأمین‌کننده', expense: 'هزینه جاری' })[type] || type; }
export function methodLabel(method) { return ({ cash: 'نقدی', card: 'کارت‌خوان', transfer: 'انتقال بانکی' })[method] || method; }
export function initials(name) { return String(name || 'CH').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join(''); }
