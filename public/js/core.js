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
export function currencyCode(settings) {
  const value = typeof settings === 'string' ? settings : settings && typeof settings === 'object' ? settings.currency : state.meta?.settings?.currency;
  return String(value || 'TOMAN').toUpperCase() === 'RIAL' ? 'RIAL' : 'TOMAN';
}
export function currencyLabel(settings) { return currencyCode(settings) === 'RIAL' ? 'ریال' : 'تومان'; }
export function money(value, settings) { return `${formatNumber(value)} ${currencyLabel(settings)}`; }
export function formatDate(value) {
  if (!value) return '—';
  try {
    const iso = String(value).slice(0, 10);
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
  } catch (_) { return String(value).slice(0, 10); }
}
export function todayJalali() { return state.meta?.today_jalali || formatDate(new Date().toISOString().slice(0, 10)); }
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
let activeModalClose = null;
export function setElementInert(element, inert) {
  if (!element) return;
  element.inert = inert;
  if (inert) element.setAttribute('inert', ''); else element.removeAttribute('inert');
}
export function closeActiveModal() { if (activeModalClose) activeModalClose(); }
export function openModal({ title, body, submitLabel = 'ثبت و ذخیره', onSubmit, onClose, wide = false, hideSubmit = false }) {
  const root = $('#modal-root'); if (!root) return null;
  if (activeModalClose) activeModalClose();
  const previousFocus = document.activeElement;
  const appRoot = $('#app'); const appWasInert = appRoot?.inert || appRoot?.hasAttribute('inert');
  setElementInert(appRoot, true);
  let closed = false;
  root.innerHTML = `<div class="modal-backdrop"><section class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal-header"><h2 id="modal-title">${escapeHtml(title)}</h2><button type="button" class="icon-button" data-modal-close aria-label="بستن پنجره">${icon('close')}</button></header><form id="modal-form"><div class="modal-body">${body}</div><footer class="modal-footer">${hideSubmit ? '' : `<button type="button" class="button secondary" data-modal-close>انصراف</button><button type="submit" class="button primary">${escapeHtml(submitLabel)}</button>`}</footer></form></section></div>`;
  const form = $('#modal-form', root); const backdrop = $('.modal-backdrop', root);
  const focusable = () => $$('button, [href], input:not([type=hidden]), select, textarea, [tabindex]:not([tabindex="-1"])', root).filter(element => !element.disabled && element.getClientRects().length);
  const close = () => {
    if (closed) return; closed = true;
    root.innerHTML = ''; document.removeEventListener('keydown', onKey); setScrollLock(false);
    setElementInert(appRoot, Boolean(appWasInert));
    if (activeModalClose === close) activeModalClose = null;
    if (previousFocus?.isConnected) previousFocus.focus();
    onClose?.();
  };
  activeModalClose = close;
  const onKey = event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    const items = focusable(); if (!items.length) return;
    const first = items[0]; const last = items[items.length - 1];
    if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', onKey); setScrollLock(true);
  enhanceResponsiveTables(root);
  $$('[data-modal-close]', root).forEach(button => button.addEventListener('click', close));
  backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
  form.addEventListener('submit', async event => {
    event.preventDefault(); const submit = form.querySelector('[type=submit]'); if (submit) { submit.disabled = true; submit.classList.add('loading'); }
    try { await onSubmit?.(form, Object.fromEntries(new FormData(form))); close(); }
    catch (error) { toast(error.message, 'error'); if (submit) { submit.disabled = false; submit.classList.remove('loading'); } }
  });
  enhanceAccessibility(root);
  setTimeout(() => form.querySelector('input:not([type=hidden]), select, textarea')?.focus(), 50);
  return form;
}
export function confirmAction(message, confirmLabel = 'تأیید') {
  return new Promise(resolve => {
    const root = $('#modal-root'); if (!root) return resolve(false);
    if (activeModalClose) activeModalClose();
    const previousFocus = document.activeElement; let closed = false;
    const appRoot = $('#app'); const appWasInert = appRoot?.inert || appRoot?.hasAttribute('inert');
    setElementInert(appRoot, true);
    root.innerHTML = `<div class="modal-backdrop"><section class="modal confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message"><div class="confirm-icon">${icon('alert', 28)}</div><h2 id="confirm-title">اطمینان از عملیات</h2><p id="confirm-message">${escapeHtml(message)}</p><footer class="modal-footer"><button type="button" class="button secondary" data-confirm="no">انصراف</button><button type="button" class="button danger" data-confirm="yes">${escapeHtml(confirmLabel)}</button></footer></section></div>`;
    const close = value => {
      if (closed) return; closed = true;
      root.innerHTML = ''; document.removeEventListener('keydown', onKey); setScrollLock(false);
      setElementInert(appRoot, Boolean(appWasInert));
      if (activeModalClose === close) activeModalClose = null;
      if (previousFocus?.isConnected) previousFocus.focus(); resolve(value);
    };
    activeModalClose = close;
    const onKey = event => {
      if (event.key === 'Escape') { event.preventDefault(); close(false); return; }
      if (event.key !== 'Tab') return;
      const items = $$('button', root); const first = items[0]; const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey); setScrollLock(true);
    $('[data-confirm=no]', root).onclick = () => close(false); $('[data-confirm=yes]', root).onclick = () => close(true);
    $('.modal-backdrop', root).onclick = event => { if (event.target.classList.contains('modal-backdrop')) close(false); };
    setTimeout(() => $('[data-confirm=no]', root)?.focus(), 30);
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

// Derive the lock from visible overlays so nested drawer/modal lifecycles cannot leak it.
export function setScrollLock() {
  const locked = Boolean(document.querySelector('.modal-backdrop, .mobile-drawer.is-open'));
  document.body.classList.toggle('scroll-locked', locked);
}

let enhancementSequence = 0;
export function enhanceResponsiveTables(root = document) {
  $$('table.data-table, table.preview-table', root).forEach(table => {
    const headers = $$('thead th', table).map((header, index, all) => header.textContent.trim() || (index === all.length - 1 ? 'عملیات' : `ستون ${index + 1}`));
    $$('tbody tr', table).forEach(row => {
      $$('td', row).forEach((cell, index) => {
        if (!cell.dataset.label) cell.dataset.label = headers[index] || `ستون ${index + 1}`;
        cell.classList.toggle('cell-primary', index === 0);
        cell.classList.toggle('cell-actions', index === headers.length - 1);
      });
    });
    table.dataset.responsiveReady = 'true';
    table.parentElement?.classList.add('table-wrap-responsive');
  });
}

export function enhanceAccessibility(root = document) {
  $$('.field', root).forEach(field => {
    const control = field.querySelector('input:not([type=hidden]):not([type=radio]):not([type=checkbox]), select, textarea');
    const label = [...field.querySelectorAll('label')].find(item => control && !item.contains(control));
    if (control && label && !label.htmlFor) {
      if (!control.id) control.id = `chaw-field-${++enhancementSequence}`;
      label.htmlFor = control.id;
    }
    if (control && !control.getAttribute('aria-label') && !label?.htmlFor && control.placeholder) control.setAttribute('aria-label', control.placeholder);
    if (control?.type === 'number' && !control.getAttribute('inputmode')) control.setAttribute('inputmode', control.step === 'any' ? 'decimal' : 'numeric');
  });
  $$('label', root).forEach(label => {
    if (label.htmlFor || label.querySelector('input, select, textarea')) return;
    const control = label.parentElement?.querySelector('input:not([type=hidden]):not([type=radio]):not([type=checkbox]), select, textarea');
    if (control && !control.id) { control.id = `chaw-field-${++enhancementSequence}`; label.htmlFor = control.id; }
  });
  $$('button.icon-button', root).forEach(button => {
    if (!button.getAttribute('aria-label')) button.setAttribute('aria-label', button.title || button.textContent.trim() || 'عملیات');
  });
  $$('input[type=search]', root).forEach(input => {
    if (!input.getAttribute('aria-label') && input.placeholder) input.setAttribute('aria-label', input.placeholder);
    input.closest('.search-box')?.setAttribute('role', 'search');
  });
}

export function formatQuantity(value, unit) { return `${Number(value || 0).toLocaleString('fa-IR')} ${unitLabel(unit)}`; }
export function unitLabel(unit) { return ({ kg: 'کیلوگرم', g: 'گرم', package: 'بسته', count: 'عدد' })[unit] || unit; }
export function saleTypeLabel(type) { return type === 'wholesale' ? 'عمده' : 'خرده'; }
export function paymentTypeLabel(type) { return ({ receipt: 'دریافت از مشتری', refund: 'بازپرداخت به مشتری', supplier: 'پرداخت به تأمین‌کننده', expense: 'هزینه جاری' })[type] || type; }
export function methodLabel(method) { return ({ cash: 'نقدی', card: 'کارت‌خوان', transfer: 'انتقال بانکی' })[method] || method; }
export function initials(name) { return String(name || 'CH').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join(''); }

/* Invoice PDF sharing ------------------------------------------------------ */
// The share sheet receives a real File, rather than a URL with a .pdf suffix.
// This is important: WhatsApp, Telegram, email and other apps can receive an
// attachment when the browser/OS supports file sharing.
function invoicePdfFilename(invoice) {
  const number = String(invoice.invoice_number || invoice.id || 'document').replace(/[\\/:*?"<>|]/g, '-');
  return `invoice-${number}.pdf`;
}
function invoicePdfRequest(invoice, options) {
  if (options.publicToken) return `/api/public/invoices/${encodeURIComponent(options.publicToken)}/pdf?download=1`;
  return `/api/invoices/${invoice.id}/pdf?download=1`;
}
function invoiceShareLink(invoice, options) {
  if (options.publicToken) {
    if (isLocalMode) return location.href;
    return `${location.origin}/share/${encodeURIComponent(options.publicToken)}`;
  }
  return shareUrl(invoice);
}
function invoicePdfLink(invoice, options) {
  // A backend-free share link contains a snapshot and cannot expose a server
  // PDF URL on another device. In local mode the link opens the public page,
  // whose PDF button creates the same Blob locally.
  if (isLocalMode) return invoiceShareLink(invoice, options);
  const token = options.publicToken || invoice.share_token;
  return token
    ? `${location.origin}/api/public/invoices/${encodeURIComponent(token)}/pdf?download=1`
    : `${location.origin}/api/invoices/${invoice.id}/pdf?download=1`;
}
function savePdfBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function pdfSizeLabel(bytes) {
  if (bytes < 1024) return `${bytes} بایت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} کیلو‌بایت`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} مگابایت`;
}
function pdfPlatformLinks(invoice, link) {
  const text = encodeURIComponent(`فاکتور ${invoice.invoice_number} — ${money(invoice.total)}`);
  const url = encodeURIComponent(link);
  return {
    whatsapp: `https://wa.me/?text=${text}%0A${url}`,
    telegram: `https://t.me/share/url?url=${url}&text=${text}`,
    email: `mailto:?subject=${encodeURIComponent(`فاکتور ${invoice.invoice_number}`)}&body=${text}%0A${url}`,
    sms: `sms:?body=${text}%0A${url}`
  };
}

/**
 * Fetch the invoice as a PDF Blob and offer a platform-neutral share sheet.
 * `options.publicToken` is used by the unauthenticated public invoice page;
 * `options.button` is disabled only while the PDF is being generated.
 */
export async function openInvoiceShare(invoice, options = {}) {
  if (!invoice) return null;
  const button = options.button;
  if (button) button.disabled = true;
  let sourceBlob;
  try {
    sourceBlob = await apiBlob(invoicePdfRequest(invoice, options));
    if (!sourceBlob?.size) throw new Error('فایل PDF خالی دریافت شد.');
  } catch (error) {
    toast(error.message || 'دریافت فایل PDF ناموفق بود.', 'error');
    return null;
  } finally { if (button) button.disabled = false; }

  const blob = sourceBlob.type === 'application/pdf' ? sourceBlob : new Blob([sourceBlob], { type: 'application/pdf' });
  const filename = invoicePdfFilename(invoice);
  let file;
  if (typeof File === 'function') file = new File([blob], filename, { type: 'application/pdf' });
  else {
    // Older WebViews may expose Blob but not the File constructor. Keep the
    // PDF MIME type and add only the filename; never overwrite Blob.type.
    file = blob;
    try { Object.defineProperty(file, 'name', { value: filename, configurable: true }); }
    catch (_) { file = Object.assign(blob, { name: filename }); }
  }
  const canShareFiles = Boolean(
    typeof navigator !== 'undefined' && typeof navigator.share === 'function' &&
    (typeof navigator.canShare !== 'function' || (() => {
      try { return navigator.canShare({ files: [file] }); } catch (_) { return false; }
    })())
  );
  const pdfLink = invoicePdfLink(invoice, options);
  const message = `CHAW COFFEE\nفاکتور ${invoice.invoice_number}\nمبلغ نهایی: ${money(invoice.total)}`;
  const links = pdfPlatformLinks(invoice, pdfLink);
  const body = `
    <div class="invoice-share-panel">
      <div class="invoice-share-file">${icon('pdf', 28)}<div><strong>${escapeHtml(filename)}</strong><small>فایل PDF واقعی · ${pdfSizeLabel(blob.size)}</small></div><span class="badge issued">آماده</span></div>
      <p class="invoice-share-help">برای پیوست واقعی، «اشتراک فایل PDF» را انتخاب کنید و برنامه دلخواه را از پنجرهٔ اشتراک‌گذاری سیستم انتخاب کنید.</p>
      <div class="invoice-share-actions">
        <button type="button" class="button primary" data-share-native>${icon('share', 17)} ${canShareFiles ? 'اشتراک فایل PDF' : 'دانلود فایل برای پیوست'}</button>
        <button type="button" class="button secondary" data-share-download>${icon('download', 17)} دانلود PDF</button>
        <button type="button" class="button ghost" data-share-print>${icon('print', 17)} چاپ / PDF مرورگر</button>
      </div>
      <div class="invoice-share-fallback">
        <strong>جایگزین با لینک (بدون پیوست خودکار):</strong>
        <div class="invoice-share-platforms">
          <a class="button secondary small" target="_blank" rel="noopener" href="${escapeHtml(links.whatsapp)}">واتساپ</a>
          <a class="button secondary small" target="_blank" rel="noopener" href="${escapeHtml(links.telegram)}">تلگرام</a>
          <a class="button secondary small" href="${escapeHtml(links.email)}">ایمیل</a>
          <a class="button secondary small" href="${escapeHtml(links.sms)}">پیامک</a>
        </div>
        <p>این لینک‌ها فایل را پیوست نمی‌کنند؛ برای ارسال پیوست، فایل PDF را از دکمهٔ بالا دریافت و در برنامه دلخواه پیوست کنید.</p>
      </div>
    </div>`;
  const form = openModal({ title: `ارسال فاکتور ${invoice.invoice_number}`, body, wide: true, hideSubmit: true });
  if (!form) return null;
  const root = $('#modal-root');
  $('[data-share-download]', root).onclick = () => { savePdfBlob(blob, filename); toast('فایل PDF دانلود شد.'); };
  $('[data-share-print]', root).onclick = () => {
    $('[data-modal-close]', root)?.click();
    setTimeout(() => window.print(), 120);
  };
  $('[data-share-native]', root).onclick = async event => {
    const nativeButton = event.currentTarget; nativeButton.disabled = true;
    try {
      if (!canShareFiles) {
        savePdfBlob(blob, filename);
        toast('مرورگر اشتراک فایل را پشتیبانی نمی‌کند؛ فایل PDF دانلود شد تا در برنامه دلخواه پیوست شود.', 'info');
      } else {
        await navigator.share({ title: `فاکتور ${invoice.invoice_number}`, text: message, files: [file] });
        toast('فایل PDF برای اشتراک‌گذاری ارسال شد.');
      }
    } catch (error) {
      if (error?.name !== 'AbortError') {
        // A browser can advertise share() but reject files (older WebViews are
        // a common case). Leave the user with a real, explicitly named PDF.
        savePdfBlob(blob, filename);
        toast('اشتراک فایل انجام نشد؛ فایل PDF دانلود شد تا در برنامه دلخواه پیوست شود.', 'info');
      }
    } finally { nativeButton.disabled = false; }
  };
  return form;
}
