import { state, $, $$, api, setToken, escapeHtml, toast, icon, logoMark, loadingState, errorState, isLocalMode } from './js/core.js';
import { renderPage, renderPublicShare } from './js/pages.js';

const app = $('#app');
const navItems = [
  ['dashboard', 'داشبورد', 'dashboard'], ['products', 'محصولات', 'products'], ['customers', 'مشتریان', 'customers'],
  ['invoices', 'فاکتورها', 'invoice'], ['transactions', 'دریافت و پرداخت', 'transactions'], ['stock', 'موجودی انبار', 'stock'],
  ['reports', 'گزارش‌ها', 'reports'], ['settings', 'تنظیمات', 'settings']
];
const mobileItems = [navItems[0], navItems[1], navItems[2], navItems[3], navItems[5]];
let deferredInstallPrompt = null;

function publicToken() {
  const hash = location.hash.match(/^#\/share\/([^?]+)/);
  const path = location.pathname.match(/\/share\/([^/?]+)/);
  return hash?.[1] || path?.[1] || null;
}

function currentSection() {
  const path = location.hash.replace(/^#\/?/, '').split('?')[0]; const part = path.split('/')[0] || 'dashboard';
  if (part === 'invoice' || part === 'invoices') return 'invoices'; if (part === 'customer') return 'customers'; return part;
}
function shell() {
  if ($('#page')) return;
  app.innerHTML = `<div class="app-shell"><aside class="sidebar"><a class="sidebar-brand" href="#/dashboard">${logoMark(43)}<div><strong>CHAW COFFEE</strong><span>حسابداری فروش قهوه</span></div></a><div class="side-caption">منوی اصلی</div><nav class="side-nav">${navItems.map(([route, label, iconName]) => `<a class="side-link" data-route="${route}" href="#/${route}">${icon(iconName, 19)}<span>${label}</span></a>`).join('')}</nav><div class="sidebar-bottom"><div class="install-card"><strong>CHAW را روی گوشی نصب کنید</strong><p>تجربه سریع‌تر و استفاده آفلاین از پوسته app</p><button class="button gold small" id="install-app">${icon('download', 14)} نصب اپلیکیشن</button></div><div class="user-card"><span class="avatar">${escapeHtml((state.user?.name || 'م')[0])}</span><div><strong>${escapeHtml(state.user?.name || 'مدیر فروشگاه')}</strong><small>${escapeHtml(state.user?.username || 'admin')}</small></div><button class="icon-button" id="logout" title="خروج">${icon('logout', 17)}</button></div></div></aside><main class="main">${isLocalMode ? '<div class="local-mode-banner">حالت بدون بک‌اند: داده‌ها فقط در این مرورگر ذخیره می‌شوند و از بخش تنظیمات می‌توانید پشتیبان بگیرید.</div>' : ''}<header class="topbar"><div class="topbar-title"><button class="icon-button mobile-menu" id="mobile-menu">${icon('menu', 20)}</button><div><strong id="topbar-section">داشبورد</strong><small>CHAW COFFEE · Simple. Fast. Accurate.</small></div></div><div class="topbar-actions"><a class="button secondary" href="#/reports">${icon('reports', 17)}<span>گزارش‌ها</span></a><a class="button primary" href="#/invoice/new">${icon('plus', 17)}<span>فاکتور جدید</span></a></div></header><div id="page" class="page"></div></main></div><nav class="mobile-bottom-nav">${mobileItems.map(([route, label, iconName]) => `<a class="mobile-nav-link" data-route="${route}" href="#/${route}">${icon(iconName, 20)}<span>${label === 'دریافت و پرداخت' ? 'تراکنش' : label}</span></a>`).join('')}</nav>`;
  $('#logout').onclick = async () => { try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch (_) {} setToken(''); state.user = null; renderLogin(); };
  $('#install-app').onclick = async () => { if (deferredInstallPrompt) { deferredInstallPrompt.prompt(); const choice = await deferredInstallPrompt.userChoice; deferredInstallPrompt = null; if (choice.outcome === 'accepted') toast('CHAW در حال نصب است.'); } else toast('برای نصب از منوی مرورگر گزینه Add to Home Screen یا Install app را انتخاب کنید.', 'info'); };
  $('#mobile-menu').onclick = () => toast('از نوار پایین برای جابه‌جایی بین بخش‌ها استفاده کنید.', 'info');
}
function updateNavigation() {
  const section = currentSection(); $$('[data-route]').forEach(link => link.classList.toggle('active', link.dataset.route === section));
  const labels = { dashboard: 'داشبورد', products: 'محصولات', customers: 'مشتریان', invoices: 'فاکتورها', transactions: 'دریافت و پرداخت', stock: 'موجودی انبار', reports: 'گزارش‌ها', settings: 'تنظیمات' };
  const title = $('#topbar-section'); if (title) title.textContent = labels[section] || 'CHAW COFFEE';
}
async function loadSession() {
  if (!state.user) state.user = (await api('/api/auth/me')).user;
  if (!state.meta) state.meta = await api('/api/meta');
}
async function renderRoute() {
  const token = publicToken();
  if (token) { try { await renderPublicShare(token, app); } catch (error) { app.innerHTML = errorState(error); } return; }
  if (!state.token) { renderLogin(); return; }
  try {
    await loadSession(); shell(); updateNavigation();
    const oldPage = $('#page'); const page = document.createElement('div'); page.id = 'page'; page.className = 'page'; oldPage.replaceWith(page);
    await renderPage(location.hash || '#/dashboard', page); updateNavigation();
  } catch (error) {
    if (error.status === 401) { setToken(''); renderLogin(); return; }
    const page = $('#page'); if (page) page.innerHTML = errorState(error); else app.innerHTML = errorState(error);
  }
}
function renderLogin() {
  app.innerHTML = `<div class="login-screen"><section class="login-art"><div class="login-brand">${logoMark(52)}<div><strong>CHAW COFFEE</strong><small>حسابداری فروش قهوه</small></div></div><div class="login-message"><div class="eyebrow">Simple. Fast. Accurate.</div><h1>فروش قهوه،<br>بدون پیچیدگی حسابداری.</h1><p>فاکتور صادر کنید، پول دریافت کنید و حساب مشتری را در کمترین زمان ببینید. همه‌چیز ساده، سریع و دقیق.</p><div class="login-features"><span class="login-feature">${icon('check', 16)} فاکتور PDF فارسی</span><span class="login-feature">${icon('check', 16)} حساب دقیق مشتری</span><span class="login-feature">${icon('check', 16)} نصب روی موبایل</span></div></div><div class="login-footer">CHAW COFFEE · مدیریت فروش عمده و خرده</div></section><section class="login-panel"><div class="login-form-wrap"><h2>خوش آمدید</h2><p>برای ورود به حساب فروشگاه وارد شوید.</p><form id="login-form"><div class="field"><label>نام کاربری</label><input name="username" value="admin" autocomplete="username" required></div><div class="field"><label>رمز عبور</label><input type="password" name="password" value="chaw1234" autocomplete="current-password" required></div><button class="button primary full" type="submit">${icon('arrow', 18)} ورود به داشبورد</button></form><div class="demo-credentials"><strong>حساب اولیه:</strong> admin / chaw1234<br>پس از اولین ورود، رمز عبور را از تنظیمات تغییر دهید.</div></div></section></div>`;
  $('#login-form').onsubmit = async event => { event.preventDefault(); const button = event.target.querySelector('[type=submit]'); button.disabled = true; button.textContent = 'در حال ورود…'; const data = Object.fromEntries(new FormData(event.target)); try { const result = await api('/api/auth/login', { method: 'POST', body: data }); setToken(result.token); state.user = result.user; state.meta = null; await loadSession(); shell(); location.hash = '#/dashboard'; await renderRoute(); } catch (error) { toast(error.message, 'error'); button.disabled = false; button.innerHTML = `${icon('arrow', 18)} ورود به داشبورد`; } };
}

window.addEventListener('hashchange', renderRoute);
window.addEventListener('chaw:refresh', renderRoute);
window.addEventListener('chaw:auth-required', () => { state.user = null; state.meta = null; renderLogin(); });
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); deferredInstallPrompt = event; });
window.addEventListener('load', () => { if ('serviceWorker' in navigator) navigator.serviceWorker.register(new URL('sw.js', document.baseURI), { scope: new URL('./', document.baseURI).pathname }).catch(() => {}); });

(async function init() {
  if (publicToken()) { await renderRoute(); return; }
  if (state.token) { try { await loadSession(); } catch (_) { setToken(''); } }
  if (!state.token) renderLogin(); else await renderRoute();
})();
