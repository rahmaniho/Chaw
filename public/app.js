import {
  state, $, $$, api, setToken, escapeHtml, toast, icon, logoMark, loadingState, errorState, money,
  openModal, enhanceResponsiveTables, enhanceAccessibility, setScrollLock
} from './js/core.js';
import { renderPage, renderPublicShare } from './js/pages.js';
import { applyTheme, getTheme, resolveTheme } from './js/theme.js';

applyTheme(getTheme());
const app = $('#app');
const navItems = [
  ['dashboard', 'داشبورد', 'dashboard', 'اصلی'],
  ['products', 'محصولات', 'products', 'اصلی'],
  ['customers', 'مشتریان', 'customers', 'اصلی'],
  ['invoices', 'فاکتورها', 'invoice', 'فروش'],
  ['transactions', 'دریافت و پرداخت', 'transactions', 'مالی'],
  ['stock', 'موجودی انبار', 'stock', 'انبار'],
  ['reports', 'گزارش‌ها', 'reports', 'گزارش'],
  ['suppliers', 'تأمین‌کنندگان', 'customers', 'خرید'],
  ['settings', 'تنظیمات', 'settings', 'سیستم']
];
const navGroups = ['اصلی', 'فروش', 'مالی', 'انبار', 'گزارش', 'خرید', 'سیستم'];
const mobileItems = [
  ['dashboard', 'داشبورد', 'dashboard'],
  ['invoice/new', 'فروش جدید', 'plus'],
  ['products', 'کالاها', 'products'],
  ['invoices', 'فاکتورها', 'invoice'],
  ['menu', 'منو', 'menu']
];
let deferredInstallPrompt = null;
let pageObserver = null;
let drawerOpen = false;
let drawerReturnFocus = null;

function publicToken() {
  const hash = location.hash.match(/^#\/share\/([^?]+)/);
  const path = location.pathname.match(/\/share\/([^/?]+)/);
  return hash?.[1] || path?.[1] || null;
}

function currentSection() {
  const path = location.hash.replace(/^#\/?/, '').split('?')[0]; const part = path.split('/')[0] || 'dashboard';
  if (part === 'invoice' || part === 'invoices') return 'invoices'; if (part === 'customer') return 'customers'; return part;
}

function navLink(item, drawer = false) {
  const [route, label, iconName] = item;
  return `<a class="${drawer ? 'drawer-link' : 'side-link'}" data-route="${route}" href="#/${route}" title="${label}"${drawer ? ` data-drawer-link` : ''}>${icon(iconName, drawer ? 20 : 19)}<span>${label}</span></a>`;
}

function drawerNavigation() {
  return navGroups.map(group => {
    const items = navItems.filter(item => item[3] === group);
    return items.length ? `<section class="drawer-group"><h2 class="drawer-group-title">${group}</h2><nav class="drawer-nav" aria-label="${group}">${items.map(item => navLink(item, true)).join('')}</nav></section>` : '';
  }).join('');
}

function shell() {
  if ($('#page')) return;
  const collapsed = localStorage.getItem('chaw_sidebar_collapsed') === '1';
  app.innerHTML = `<div class="app-shell${collapsed ? ' sidebar-collapsed' : ''}">
    <aside class="sidebar" id="desktop-sidebar" aria-label="منوی اصلی فروشگاه">
      <div class="sidebar-brand"><a class="sidebar-brand-link" href="#/dashboard">${logoMark(43)}<div><strong>CHAW COFFEE</strong><span>حسابداری فروش قهوه</span></div></a><button type="button" class="icon-button sidebar-collapse" id="sidebar-collapse" aria-label="جمع کردن منو" aria-expanded="${!collapsed}" title="جمع کردن منو">${icon('menu', 18)}</button></div>
      <div class="side-caption">منوی اصلی</div>
      <nav class="side-nav" aria-label="صفحات فروشگاه">${navItems.map(item => navLink(item)).join('')}</nav>
      <div class="sidebar-bottom"><div class="install-card"><strong>CHAW را روی گوشی نصب کنید</strong><p>تجربه سریع‌تر و استفاده آفلاین از پوسته app</p><button type="button" class="button gold small" data-install>${icon('download', 14)} نصب اپلیکیشن</button></div><div class="user-card"><span class="avatar">${escapeHtml((state.user?.name || 'م')[0])}</span><div><strong>${escapeHtml(state.user?.name || 'مدیر فروشگاه')}</strong><small>${escapeHtml(state.user?.username || 'admin')}</small></div><button type="button" class="icon-button" data-logout title="خروج" aria-label="خروج">${icon('logout', 17)}</button></div></div>
    </aside>
    <div class="drawer-backdrop" id="drawer-backdrop" aria-hidden="true"></div>
    <aside class="mobile-drawer" id="mobile-drawer" aria-hidden="true" aria-label="منوی کامل موبایل" inert>
      <div class="drawer-header"><a class="drawer-brand" href="#/dashboard" data-drawer-link>${logoMark(38)}<div><strong>CHAW COFFEE</strong><span>مدیریت مالی و بازرگانی</span></div></a><button type="button" class="icon-button" data-close-drawer aria-label="بستن منو">${icon('close', 21)}</button></div>
      <div class="drawer-scroll">${drawerNavigation()}</div>
      <div class="drawer-footer"><div class="user-card"><span class="avatar">${escapeHtml((state.user?.name || 'م')[0])}</span><div><strong>${escapeHtml(state.user?.name || 'مدیر فروشگاه')}</strong><small>${escapeHtml(state.user?.username || 'admin')}</small></div><button type="button" class="icon-button" data-logout title="خروج" aria-label="خروج">${icon('logout', 17)}</button></div></div>
    </aside>
    <div class="main">
      <header class="topbar"><div class="topbar-title"><button type="button" class="icon-button mobile-menu" id="mobile-menu" data-open-drawer aria-label="باز کردن منو" aria-expanded="false">${icon('menu', 21)}</button><a class="topbar-brand" href="#/dashboard">${logoMark(31)}<div><strong id="topbar-section">داشبورد</strong><small>CHAW COFFEE · ${escapeHtml(state.meta?.settings?.store_header || 'ساده، سریع و دقیق.')}</small></div></a></div><div class="topbar-actions"><button type="button" class="icon-button topbar-search" id="global-search-button" aria-label="جست‌وجوی سراسری" title="جست‌وجوی سراسری">${icon('search', 20)}</button><a class="button secondary topbar-reports" href="#/reports">${icon('reports', 17)}<span>گزارش‌ها</span></a><a class="button primary topbar-new" href="#/invoice/new">${icon('plus', 17)}<span>فاکتور جدید</span></a></div></header>
      <div id="page" class="page"></div>
    </div>
    <nav class="mobile-bottom-nav" aria-label="دسترسی سریع">${mobileItems.map(([route, label, iconName]) => route === 'menu' ? `<button type="button" class="mobile-nav-link" data-open-drawer aria-label="باز کردن منوی کامل">${icon(iconName, 20)}<span>${label}</span></button>` : `<a class="mobile-nav-link" data-route="${route}" href="#/${route}">${icon(iconName, 20)}<span>${label}</span></a>`).join('')}</nav>
  </div>`;
  setupShell();
}

async function logout() {
  try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch (_) {}
  setToken(''); state.user = null; closeDrawer(false); renderLogin();
}

async function installApp() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt(); const choice = await deferredInstallPrompt.userChoice; deferredInstallPrompt = null;
    if (choice.outcome === 'accepted') toast('CHAW در حال نصب است.');
  } else toast('برای نصب از منوی مرورگر گزینه Add to Home Screen یا Install app را انتخاب کنید.', 'info');
}

function openDrawer() {
  const drawer = $('#mobile-drawer'); const backdrop = $('#drawer-backdrop'); if (!drawer || drawerOpen) return;
  drawerReturnFocus = document.activeElement; drawerOpen = true;
  drawer.inert = false; drawer.removeAttribute('inert'); drawer.classList.add('is-open'); backdrop.classList.add('is-open');
  drawer.setAttribute('aria-hidden', 'false'); backdrop.setAttribute('aria-hidden', 'false');
  $('#mobile-menu')?.setAttribute('aria-expanded', 'true'); setScrollLock(true);
  setTimeout(() => $('#mobile-drawer [data-close-drawer]')?.focus(), 60);
}

function closeDrawer(restoreFocus = true) {
  const drawer = $('#mobile-drawer'); const backdrop = $('#drawer-backdrop'); if (!drawer || !drawerOpen) return;
  drawerOpen = false; drawer.inert = true; drawer.setAttribute('inert', ''); drawer.classList.remove('is-open'); backdrop.classList.remove('is-open');
  drawer.setAttribute('aria-hidden', 'true'); backdrop.setAttribute('aria-hidden', 'true');
  $('#mobile-menu')?.setAttribute('aria-expanded', 'false'); setScrollLock(false);
  if (restoreFocus && drawerReturnFocus?.isConnected) drawerReturnFocus.focus();
}

function setupShell() {
  $$('[data-open-drawer]').forEach(button => { button.onclick = openDrawer; });
  $$('[data-close-drawer]').forEach(button => { button.onclick = () => closeDrawer(); });
  $$('[data-drawer-link]').forEach(link => link.addEventListener('click', () => closeDrawer(false)));
  $$('[data-logout]').forEach(button => { button.onclick = logout; });
  $$('[data-install]').forEach(button => { button.onclick = installApp; });
  const backdrop = $('#drawer-backdrop'); if (backdrop) backdrop.onclick = () => closeDrawer();
  const collapse = $('#sidebar-collapse');
  if (collapse) collapse.onclick = () => {
    const shellElement = $('.app-shell'); const isCollapsed = shellElement.classList.toggle('sidebar-collapsed');
    localStorage.setItem('chaw_sidebar_collapsed', isCollapsed ? '1' : '0');
    collapse.setAttribute('aria-expanded', String(!isCollapsed));
    collapse.setAttribute('aria-label', isCollapsed ? 'باز کردن منو' : 'جمع کردن منو');
    collapse.title = isCollapsed ? 'باز کردن منو' : 'جمع کردن منو';
  };
  const search = $('#global-search-button'); if (search) search.onclick = openGlobalSearch;
}

function updateNavigation() {
  const section = currentSection();
  $$('[data-route]').forEach(link => {
    const route = link.dataset.route;
    const active = route === section || (route === 'invoice/new' && section === 'invoices' && location.hash.startsWith('#/invoice/new'));
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
  const labels = { dashboard: 'داشبورد', products: 'محصولات', customers: 'مشتریان', invoices: 'فاکتورها', transactions: 'دریافت و پرداخت', stock: 'موجودی انبار', reports: 'گزارش‌ها', suppliers: 'تأمین‌کنندگان', settings: 'تنظیمات', audit: 'سابقه تغییرات' };
  const title = $('#topbar-section'); if (title) title.textContent = labels[section] || 'CHAW COFFEE';
  const slogan = $('.topbar-brand small'); if (slogan) slogan.textContent = `CHAW COFFEE · ${state.meta?.settings?.store_header || 'ساده، سریع و دقیق.'}`;
}

async function loadSession() {
  if (!state.user) state.user = (await api('/api/auth/me')).user;
  if (!state.meta) {
    state.meta = await api('/api/meta');
    applyTheme(resolveTheme(state.meta.settings?.theme));
  }
}

function enhancePage(page) {
  pageObserver?.disconnect();
  const enhance = () => { enhanceResponsiveTables(page); enhanceAccessibility(page); };
  enhance();
  if (typeof MutationObserver !== 'undefined') {
    pageObserver = new MutationObserver(enhance);
    pageObserver.observe(page, { childList: true, subtree: true });
  }
}

async function renderRoute() {
  closeDrawer(false);
  const token = publicToken();
  if (token) {
    try { await renderPublicShare(token, app); enhanceResponsiveTables(app); enhanceAccessibility(app); }
    catch (error) { app.innerHTML = errorState(error); }
    return;
  }
  if (!state.token) { renderLogin(); return; }
  try {
    await loadSession(); shell(); updateNavigation();
    const oldPage = $('#page'); const page = document.createElement('div'); page.id = 'page'; page.className = 'page'; oldPage.replaceWith(page);
    await renderPage(location.hash || '#/dashboard', page); enhancePage(page); updateNavigation();
  } catch (error) {
    if (error.status === 401) { setToken(''); state.user = null; renderLogin(); return; }
    const page = $('#page'); if (page) { page.innerHTML = errorState(error); enhancePage(page); } else app.innerHTML = errorState(error);
  }
}

function renderLogin() {
  document.querySelector('#invoice-print-page-style')?.remove();
  app.innerHTML = `<div class="login-screen"><section class="login-art"><div class="login-brand"><img class="login-brand-logo" src="./assets/brand-logo.png" width="96" height="64" alt="CHAW COFFEE"><div><strong>CHAW COFFEE</strong><small>حسابداری فروش قهوه</small></div></div><div class="login-message"><div class="eyebrow">ساده، سریع و دقیق.</div><h1>فروش قهوه،<br>بدون پیچیدگی حسابداری.</h1><p>فاکتور صادر کنید، پول دریافت کنید و حساب مشتری را در کمترین زمان ببینید. همه‌چیز ساده، سریع و دقیق.</p><div class="login-features"><span class="login-feature">${icon('check', 16)} فاکتور PDF فارسی</span><span class="login-feature">${icon('check', 16)} حساب دقیق مشتری</span><span class="login-feature">${icon('check', 16)} نصب روی موبایل</span></div></div><div class="login-footer">CHAW COFFEE · مدیریت فروش عمده و خرده</div></section><section class="login-panel"><div class="login-form-wrap"><div class="login-mobile-brand">${logoMark(42)}<strong>CHAW COFFEE</strong></div><h2>خوش آمدید</h2><p>برای ورود به حساب فروشگاه وارد شوید.</p><form id="login-form"><div class="field"><label for="login-username">نام کاربری</label><input id="login-username" name="username" value="admin" autocomplete="username" required></div><div class="field"><label for="login-password">رمز عبور</label><input id="login-password" type="password" name="password" value="chaw1234" autocomplete="current-password" required></div><button class="button primary full" type="submit">${icon('arrow', 18)} ورود به داشبورد</button></form><div class="demo-credentials"><strong>حساب اولیه:</strong> admin / chaw1234<br>پس از اولین ورود، رمز عبور را از تنظیمات تغییر دهید.</div></div></section></div>`;
  $('#login-form').onsubmit = async event => {
    event.preventDefault(); const button = event.target.querySelector('[type=submit]'); button.disabled = true; button.textContent = 'در حال ورود…';
    const data = Object.fromEntries(new FormData(event.target));
    try {
      const result = await api('/api/auth/login', { method: 'POST', body: data }); setToken(result.token); state.user = result.user; state.meta = null; await loadSession(); shell(); location.hash = '#/dashboard'; await renderRoute();
    } catch (error) { toast(error.message, 'error'); button.disabled = false; button.innerHTML = `${icon('arrow', 18)} ورود به داشبورد`; }
  };
}

function searchResultGroup(title, rows) {
  if (!rows.length) return '';
  return `<section class="search-result-group"><h3>${title}</h3>${rows.map(row => `<a class="search-result" href="${row.href}" data-search-route="${row.href}"><span class="search-result-icon">${icon(row.icon || 'search', 18)}</span><span><strong>${escapeHtml(row.title)}</strong><small>${escapeHtml(row.subtitle || '')}</small></span>${icon('arrow', 15)}</a>`).join('')}</section>`;
}

function openGlobalSearch() {
  if ($('#global-search-input')) return;
  let timer = null; let sequence = 0;
  const form = openModal({
    title: 'جست‌وجوی سراسری', hideSubmit: true, wide: true,
    body: `<div class="global-search-panel"><div class="global-search-input-row"><div class="search-box">${icon('search', 19)}<input id="global-search-input" type="search" placeholder="نام کالا، مشتری یا شماره فاکتور…" autocomplete="off"></div><button type="button" class="button secondary small" id="global-search-clear">پاک کردن</button></div><div id="global-search-results" class="global-search-results" aria-live="polite"><p class="search-hint">برای جست‌وجو حداقل دو حرف وارد کنید.</p></div></div>`
  });
  if (!form) return;
  const input = $('#global-search-input', form); const results = $('#global-search-results', form); const clear = $('#global-search-clear', form);
  const runSearch = async () => {
    const query = input.value.trim(); const current = ++sequence;
    if (query.length < 2) { results.innerHTML = '<p class="search-hint">برای جست‌وجو حداقل دو حرف وارد کنید.</p>'; return; }
    results.innerHTML = '<div class="search-loading"><span class="spinner"></span><span>در حال جست‌وجو…</span></div>';
    const encoded = encodeURIComponent(query);
    try {
      const [products, customers, invoices] = await Promise.all([
        api(`/api/products?q=${encoded}`), api(`/api/customers?q=${encoded}`), api(`/api/invoices?q=${encoded}`)
      ]);
      if (current !== sequence) return;
      const productRows = products.slice(0, 5).map(product => ({ title: product.name, subtitle: `${product.code || ''} · موجودی ${product.stock ?? 0}`, href: '#/products', icon: 'products' }));
      const customerRows = customers.slice(0, 5).map(customer => ({ title: customer.company || customer.name, subtitle: `${customer.name || ''} · ${customer.phone || 'بدون تلفن'}`, href: `#/customer/${customer.id}`, icon: 'user' }));
      const invoiceRows = invoices.slice(0, 5).map(invoice => ({ title: invoice.invoice_number, subtitle: `${invoice.customer_company || invoice.customer_name || ''} · ${money(invoice.total || 0)}`, href: `#/invoice/${invoice.id}`, icon: 'invoice' }));
      const content = searchResultGroup('کالاها', productRows) + searchResultGroup('مشتریان', customerRows) + searchResultGroup('فاکتورها', invoiceRows);
      results.innerHTML = content || '<div class="search-empty">نتیجه‌ای پیدا نشد. عبارت دیگری امتحان کنید.</div>';
    } catch (error) { if (current === sequence) results.innerHTML = `<div class="search-empty error">${escapeHtml(error.message)}</div>`; }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(runSearch, 220); if (!input.value.trim()) runSearch(); });
  clear.onclick = () => { input.value = ''; sequence++; results.innerHTML = '<p class="search-hint">برای جست‌وجو حداقل دو حرف وارد کنید.</p>'; input.focus(); };
  results.addEventListener('click', event => {
    const link = event.target.closest('[data-search-route]'); if (!link) return;
    event.preventDefault(); location.hash = link.dataset.searchRoute; form.querySelector('[data-modal-close]')?.click();
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); results.querySelector('[data-search-route]')?.click(); }
  });
}

window.addEventListener('hashchange', renderRoute);
window.addEventListener('chaw:refresh', renderRoute);
window.addEventListener('chaw:auth-required', () => { state.user = null; state.meta = null; renderLogin(); });
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); deferredInstallPrompt = event; });
window.addEventListener('resize', () => { if (innerWidth >= 1024) closeDrawer(false); });
document.addEventListener('keydown', event => {
  if (!drawerOpen || $('.modal-backdrop')) return;
  if (event.key === 'Escape') { event.preventDefault(); closeDrawer(); return; }
  if (event.key !== 'Tab') return;
  const drawer = $('#mobile-drawer'); if (!drawer) return;
  const items = $$('a, button, input, select, textarea, [tabindex]:not([tabindex="-1"])', drawer).filter(element => !element.disabled && element.getClientRects().length);
  if (!items.length) return; const first = items[0]; const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});
window.addEventListener('load', () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register(new URL('sw.js', document.baseURI), { scope: new URL('./', document.baseURI).pathname }).catch(() => {});
});

(async function init() {
  if (publicToken()) { await renderRoute(); return; }
  if (state.token) { try { await loadSession(); } catch (_) { setToken(''); } }
  if (!state.token) renderLogin(); else await renderRoute();
})();
