import { ensureJalaali, persianDate } from './date-utils.js';

let FONT_REGULAR;
let FONT_BOLD;
let COLORS;
let fontPromise;
let vendorPromise;

function loadScript(filename) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL(`../vendor/${filename}`, import.meta.url).href;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`بارگذاری ${filename} ناموفق بود.`));
    document.head.appendChild(script);
  });
}
async function ensurePdfVendor() {
  if (vendorPromise) return vendorPromise;
  vendorPromise = (async () => {
    await ensureJalaali();
    const scripts = [
      ['pdf-lib.min.js', 'PDFLib'], ['fontkit.umd.min.js', 'fontkit'],
      ['arabic-reshaper.js', 'ArabicReshaper'], ['bidi.min.js', 'bidi_js']
    ];
    for (const [filename, globalName] of scripts) {
      if (!globalThis[globalName]) await loadScript(filename);
    }
  })().catch(error => { vendorPromise = null; throw error; });
  return vendorPromise;
}
async function ensureFonts() {
  if (!fontPromise) {
    fontPromise = Promise.all([
      fetch(new URL('../fonts/Vazirmatn-Regular.ttf', import.meta.url)).then(response => response.arrayBuffer()),
      fetch(new URL('../fonts/Vazirmatn-Bold.ttf', import.meta.url)).then(response => response.arrayBuffer())
    ]).then(([regular, bold]) => { FONT_REGULAR = new Uint8Array(regular); FONT_BOLD = new Uint8Array(bold); });
  }
  return fontPromise;
}

const persianDigits = '۰۱۲۳۴۵۶۷۸۹';
function faDigits(value) { return String(value ?? '').replace(/\d/g, d => persianDigits[Number(d)]); }
function number(value) { return faDigits(Number(value || 0).toLocaleString('en-US')); }
function money(value) { return `${number(value)} تومان`; }
function shapeText(value) { return globalThis.ArabicReshaper.convertArabic(String(value ?? '')); }
function visualText(value) {
  const bidi = globalThis.bidi_js();
  const source = String(value ?? '');
  const shaped = shapeText(source);
  const hasPersianLetter = /[\u0621-\u064A\uFB50-\uFDFF\uFE70-\uFEFF]/.test(source);
  const levels = bidi.getEmbeddingLevels(shaped, hasPersianLetter ? 'rtl' : 'ltr');
  const chars = shaped.split('');
  const mirrored = bidi.getMirroredCharactersMap(shaped, levels);
  for (const [index, char] of mirrored) chars[index] = char;
  const flips = bidi.getReorderSegments(shaped, levels);
  for (const [start, end] of flips) chars.splice(start, end - start + 1, ...chars.slice(start, end + 1).reverse());
  return chars.join('');
}
function safe(value) { return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''); }

async function makeDocument(title) {
  await ensurePdfVendor();
  await ensureFonts();
  const { PDFDocument, rgb } = globalThis.PDFLib;
  COLORS = {
    espresso: rgb(0.16, 0.09, 0.055), coffee: rgb(0.31, 0.18, 0.11), gold: rgb(0.72, 0.54, 0.29),
    cream: rgb(0.975, 0.955, 0.91), paper: rgb(1, 1, 1), text: rgb(0.18, 0.16, 0.14),
    muted: rgb(0.43, 0.40, 0.36), line: rgb(0.87, 0.84, 0.78), green: rgb(0.12, 0.43, 0.29), red: rgb(0.65, 0.20, 0.16)
  };
  const doc = await PDFDocument.create();
  doc.registerFontkit(globalThis.fontkit);
  doc.setTitle(title || 'CHAW COFFEE');
  doc.setAuthor('CHAW COFFEE');
  doc.setCreator('CHAW COFFEE accounting');
  const regular = await doc.embedFont(FONT_REGULAR, { subset: true });
  const bold = await doc.embedFont(FONT_BOLD, { subset: true });
  installDirection(regular); installDirection(bold);
  return { doc, regular, bold };
}
// pdf-lib delegates shaping to fontkit. Fontkit accepts an explicit direction,
// but pdf-lib does not expose it; this small synchronous wrapper lets each
// drawn run request ltr (numbers/Latin) or rtl (Persian) without global state.
function installDirection(font) {
  const engine = font.embedder && font.embedder.font;
  if (!engine || engine.__chawDirectionWrapped) return;
  const original = engine.layout;
  engine.layout = function (text, features, script, language, direction) {
    return original.call(this, text, features, script, language, direction || this.__chawDirection || undefined);
  };
  engine.__chawDirectionWrapped = true;
}
function withDirection(font, direction, callback) {
  const engine = font.embedder && font.embedder.font;
  if (!engine || !direction) return callback();
  const previous = engine.__chawDirection;
  engine.__chawDirection = direction;
  try { return callback(); } finally { engine.__chawDirection = previous; }
}
function width(font, text, size) {
  // visualText has already applied the Unicode bidi algorithm. Fontkit must
  // not reverse it a second time, so every visual run is laid out as LTR.
  return withDirection(font, 'ltr', () => font.widthOfTextAtSize(visualText(text), size));
}
function draw(page, font, text, x, y, options = {}) {
  const size = options.size || 10;
  const value = safe(text);
  const textWidth = width(font, value, size);
  let drawX = x;
  if (options.align === 'right') drawX = x - textWidth;
  else if (options.align === 'center') drawX = x - textWidth / 2;
  withDirection(font, 'ltr', () => page.drawText(visualText(value), { x: drawX, y, size, font, color: options.color || COLORS.text, opacity: options.opacity ?? 1 }));
  return textWidth;
}
function wrap(font, text, size, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = []; let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && width(font, candidate, size) > maxWidth) { lines.push(line); line = word; }
    else line = candidate;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}
function paragraph(page, font, text, right, y, maxWidth, options = {}) {
  const size = options.size || 10; const lineHeight = options.lineHeight || size * 1.65;
  const lines = wrap(font, text, size, maxWidth);
  lines.forEach((line, index) => draw(page, font, line, right, y - index * lineHeight, { ...options, size, align: 'right' }));
  return y - lines.length * lineHeight;
}
function rect(page, x, y, w, h, color) { page.drawRectangle({ x, y, width: w, height: h, color }); }
function line(page, x1, y1, x2, y2, color = COLORS.line, thickness = 0.7) { page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness, color }); }
function logo(page, x, y, scale = 1) {
  page.drawCircle({ x, y, size: 25 * scale, color: COLORS.gold });
  page.drawCircle({ x, y, size: 20 * scale, color: COLORS.espresso });
  // A small, original coffee-cup mark drawn as vectors (no screenshot or raster logo).
  page.drawRectangle({ x: x - 10 * scale, y: y - 8 * scale, width: 20 * scale, height: 13 * scale, color: COLORS.cream });
  page.drawRectangle({ x: x - 8 * scale, y: y - 6 * scale, width: 16 * scale, height: 3 * scale, color: COLORS.gold });
  page.drawCircle({ x: x + 12 * scale, y: y - 1 * scale, size: 5 * scale, color: COLORS.cream });
  page.drawCircle({ x: x + 12 * scale, y: y - 1 * scale, size: 2.5 * scale, color: COLORS.espresso });
  page.drawLine({ start: { x: x - 5 * scale, y: y + 9 * scale }, end: { x: x - 8 * scale, y: y + 16 * scale }, thickness: 1.4 * scale, color: COLORS.cream });
  page.drawLine({ start: { x: x + 3 * scale, y: y + 9 * scale }, end: { x: x + 1 * scale, y: y + 17 * scale }, thickness: 1.4 * scale, color: COLORS.cream });
}
function header(page, regular, bold, settings, invoice, subtitle = 'فاکتور فروش') {
  const widthPage = page.getWidth(); const right = widthPage - 42;
  rect(page, 0, page.getHeight() - 116, widthPage, 116, COLORS.espresso);
  rect(page, 0, page.getHeight() - 120, widthPage, 4, COLORS.gold);
  logo(page, 66, page.getHeight() - 58, 1.05);
  draw(page, bold, settings.store_name || 'CHAW COFFEE', right, page.getHeight() - 48, { size: 23, color: COLORS.paper, align: 'right', direction: 'ltr' });
  draw(page, regular, settings.store_title || 'حسابداری فروش قهوه', right, page.getHeight() - 70, { size: 11, color: COLORS.cream, align: 'right' });
  draw(page, regular, subtitle, 150, page.getHeight() - 45, { size: 13, color: COLORS.gold });
  draw(page, regular, faDigits(settings.store_phone || ''), 150, page.getHeight() - 65, { size: 9, color: COLORS.cream });
  draw(page, regular, settings.store_address || '', 150, page.getHeight() - 84, { size: 8.5, color: COLORS.cream });
  draw(page, regular, settings.store_header || 'Simple. Fast. Accurate.', right, page.getHeight() - 98, { size: 9, color: COLORS.gold, align: 'right', direction: 'ltr' });
}
function invoiceMeta(page, regular, bold, invoice, settings) {
  const y = page.getHeight() - 148; const right = page.getWidth() - 42;
  const numberLabel = 'شماره فاکتور:';
  const numberLabelWidth = draw(page, bold, numberLabel, right, y, { size: 12, align: 'right' });
  draw(page, bold, invoice.invoice_number, right - numberLabelWidth - 8, y, { size: 12, align: 'right', direction: 'ltr' });
  const dateLabel = 'تاریخ شمسی:';
  const dateLabelWidth = draw(page, regular, dateLabel, right, y - 22, { size: 10, color: COLORS.muted, align: 'right' });
  draw(page, regular, faDigits(persianDate(invoice.invoice_date)), right - dateLabelWidth - 8, y - 22, { size: 10, color: COLORS.muted, align: 'right', direction: 'ltr' });
  const status = invoice.status === 'void' ? 'ابطال‌شده' : invoice.is_proforma ? 'پیش‌فاکتور' : invoice.kind === 'return' ? 'برگشت از فروش' : invoice.sale_type === 'wholesale' ? 'فروش عمده' : 'فروش خرده';
  draw(page, regular, status, 42, y, { size: 10, color: invoice.status === 'void' ? COLORS.red : COLORS.coffee });
  if (invoice.status === 'void' && invoice.void_reason) draw(page, regular, `دلیل ابطال: ${invoice.void_reason}`, 42, y - 22, { size: 9, color: COLORS.red });
}
function customerBox(page, regular, bold, invoice) {
  const y = page.getHeight() - 220; const right = page.getWidth() - 42;
  rect(page, 42, y - 62, page.getWidth() - 84, 76, COLORS.cream);
  draw(page, bold, 'اطلاعات مشتری', right - 14, y - 2, { size: 11, align: 'right', color: COLORS.coffee });
  const name = invoice.customer_company ? `${invoice.customer_name} — ${invoice.customer_company}` : invoice.customer_name;
  draw(page, regular, name, right - 14, y - 23, { size: 11, align: 'right' });
  const phoneLabel = 'تلفن:';
  const phoneLabelWidth = draw(page, regular, phoneLabel, right - 14, y - 43, { size: 9, color: COLORS.muted, align: 'right' });
  draw(page, regular, invoice.customer_phone ? faDigits(invoice.customer_phone) : 'ثبت نشده', right - 14 - phoneLabelWidth - 6, y - 43, { size: 9, color: COLORS.muted, align: 'right' });
  draw(page, regular, invoice.customer_address || '', 56, y - 43, { size: 9, color: COLORS.muted });
}
function itemsTable(page, regular, bold, invoice, startY = null, rowOffset = 0) {
  const left = 42; const right = page.getWidth() - 42; const tableWidth = right - left;
  const columns = [
    { key: 'row', label: 'ردیف', width: 30, align: 'center' },
    { key: 'name', label: 'نام محصول', width: 142, align: 'right' },
    { key: 'quantity', label: 'مقدار', width: 58, align: 'center' },
    { key: 'unit', label: 'واحد', width: 45, align: 'center' },
    { key: 'price', label: 'قیمت واحد', width: 105, align: 'right' },
    { key: 'total', label: 'مبلغ کل', width: tableWidth - 380, align: 'right' }
  ];
  let y = startY ?? (page.getHeight() - 310);
  rect(page, left, y - 25, tableWidth, 30, COLORS.espresso);
  let cursor = right;
  for (const col of columns) {
    const colRight = cursor; cursor -= col.width;
    draw(page, bold, col.label, col.align === 'center' ? colRight - col.width / 2 : colRight - 7, y - 16, { size: 9, color: COLORS.paper, align: col.align === 'center' ? 'center' : 'right' });
  }
  y -= 25;
  invoice.items.forEach((item, index) => {
    const rowHeight = 30;
    if (index % 2 === 0) rect(page, left, y - rowHeight, tableWidth, rowHeight, COLORS.cream);
    cursor = right;
    const values = {
      row: faDigits(rowOffset + index + 1), name: item.product_name, quantity: faDigits(Number(item.quantity).toLocaleString('en-US')),
      unit: item.unit, price: number(item.unit_price), total: number(item.line_total)
    };
    for (const col of columns) {
      const colRight = cursor; cursor -= col.width;
      const value = values[col.key];
      const maxWidth = col.width - 12;
      let display = String(value);
      if (col.key === 'name' && width(regular, display, 9) > maxWidth) {
        while (display.length > 3 && width(regular, `${display}…`, 9) > maxWidth) display = display.slice(0, -1);
        display += '…';
      }
      draw(page, regular, display, col.align === 'center' ? colRight - col.width / 2 : colRight - 7, y - 18, { size: col.key === 'name' ? 9 : 8.5, align: col.align === 'center' ? 'center' : 'right', color: COLORS.text });
    }
    line(page, left, y - rowHeight, right, y - rowHeight, COLORS.line, 0.45);
    y -= rowHeight;
  });
  return y;
}
function totalsBox(page, regular, bold, invoice, y) {
  const right = page.getWidth() - 42; const boxWidth = 250; const left = right - boxWidth;
  const rows = [
    ['جمع محصولات (تومان)', number(invoice.subtotal)],
    ['تخفیف (تومان)', number(invoice.discount)],
    ['هزینه حمل (تومان)', number(invoice.shipping)],
    ['مبلغ نهایی (تومان)', number(invoice.total)],
    ['پرداخت‌شده (تومان)', number(invoice.paid)],
    ['مانده حساب (تومان)', number(invoice.balance)]
  ];
  let cursor = y - 8;
  rect(page, left, cursor - 142, boxWidth, 154, COLORS.cream);
  rows.forEach(([label, value], index) => {
    const rowY = cursor - index * 23;
    if (index === 3) line(page, left + 12, rowY + 17, right - 12, rowY + 17, COLORS.gold, 1);
    draw(page, index >= 3 ? bold : regular, label, right - 14, rowY, { size: index >= 3 ? 10 : 9, align: 'right', color: index === 5 && invoice.balance > 0 ? COLORS.red : COLORS.text });
    draw(page, index >= 3 ? bold : regular, value, left + 14, rowY, { size: index >= 3 ? 10 : 9, color: index === 5 && invoice.balance > 0 ? COLORS.red : COLORS.text });
  });
  return cursor - 160;
}
function footer(page, regular, invoice, settings) {
  const y = 70;
  line(page, 42, y + 25, page.getWidth() - 42, y + 25, COLORS.line);
  if (invoice.notes) paragraph(page, regular, `توضیحات: ${invoice.notes}`, page.getWidth() - 42, y + 8, page.getWidth() - 84, { size: 9, color: COLORS.muted, lineHeight: 15 });
  draw(page, regular, settings.store_name || 'CHAW COFFEE', page.getWidth() / 2, 30, { size: 9, color: COLORS.gold, align: 'center' });
  draw(page, regular, 'Simple. Fast. Accurate.', page.getWidth() / 2, 18, { size: 8, color: COLORS.muted, align: 'center' });
}

async function generateInvoicePdf(invoice, settings = {}) {
  const { doc, regular, bold } = await makeDocument(`فاکتور ${invoice.invoice_number}`);
  const allItems = invoice.items || [];
  // Keep the first page compact for customer/totals context and use the full
  // continuation page for larger invoices. Every page remains real A4 PDF.
  const chunks = [];
  if (allItems.length <= 7) chunks.push(allItems);
  else {
    chunks.push(allItems.slice(0, 7));
    for (let index = 7; index < allItems.length; index += 12) chunks.push(allItems.slice(index, index + 12));
  }
  let rowOffset = 0;
  chunks.forEach((items, pageIndex) => {
    const page = doc.addPage([595.28, 841.89]);
    let tableStart;
    if (pageIndex === 0) {
      header(page, regular, bold, settings, invoice, invoice.kind === 'return' ? 'برگشت از فروش' : invoice.is_proforma ? 'پیش‌فاکتور' : 'فاکتور فروش');
      invoiceMeta(page, regular, bold, invoice, settings);
      customerBox(page, regular, bold, invoice);
      tableStart = page.getHeight() - 310;
    } else {
      rect(page, 0, page.getHeight() - 70, page.getWidth(), 70, COLORS.espresso);
      logo(page, 60, page.getHeight() - 35, .65);
      draw(page, bold, settings.store_name || 'CHAW COFFEE', page.getWidth() - 42, page.getHeight() - 32, { size: 16, color: COLORS.paper, align: 'right' });
      draw(page, regular, `ادامه فاکتور ${invoice.invoice_number}`, 110, page.getHeight() - 32, { size: 10, color: COLORS.gold });
      draw(page, regular, invoice.customer_company || invoice.customer_name, page.getWidth() - 42, page.getHeight() - 53, { size: 9, color: COLORS.cream, align: 'right' });
      tableStart = page.getHeight() - 100;
    }
    const tableEnd = itemsTable(page, regular, bold, { ...invoice, items }, tableStart, rowOffset);
    rowOffset += items.length;
    const isLast = pageIndex === chunks.length - 1;
    if (isLast) totalsBox(page, regular, bold, invoice, Math.min(tableEnd - 18, 440));
    else draw(page, regular, 'ادامه ردیف‌های فاکتور در صفحه بعد', page.getWidth() - 42, 180, { size: 9, color: COLORS.muted, align: 'right' });
    footer(page, regular, invoice, settings);
    draw(page, regular, `صدور از سیستم CHAW COFFEE • ${faDigits(new Date().toISOString().slice(0, 10))}`, 42, 42, { size: 7.5, color: COLORS.muted });
  });
  return await doc.save();
}

async function generateStatementPdf(customer, ledger, settings = {}) {
  const { doc, regular, bold } = await makeDocument(`صورتحساب ${customer.name}`);
  let page = doc.addPage([595.28, 841.89]);
  header(page, regular, bold, settings, { invoice_number: `حساب ${customer.name}` }, 'صورتحساب مشتری');
  const right = page.getWidth() - 42;
  draw(page, bold, customer.company || customer.name, right, page.getHeight() - 155, { size: 16, align: 'right' });
  const statementPhoneLabel = 'تلفن:';
  const statementPhoneWidth = draw(page, regular, statementPhoneLabel, right, page.getHeight() - 177, { size: 10, color: COLORS.muted, align: 'right' });
  draw(page, regular, customer.phone ? faDigits(customer.phone) : 'ثبت نشده', right - statementPhoneWidth - 6, page.getHeight() - 177, { size: 10, color: COLORS.muted, align: 'right' });
  const balanceLabel = 'مانده بدهی (تومان):';
  const balanceLabelWidth = draw(page, bold, balanceLabel, right, page.getHeight() - 207, { size: 13, color: (customer.balance || 0) > 0 ? COLORS.red : COLORS.green, align: 'right' });
  draw(page, bold, number(customer.balance || 0), right - balanceLabelWidth - 8, page.getHeight() - 207, { size: 13, color: (customer.balance || 0) > 0 ? COLORS.red : COLORS.green, align: 'right' });
  let y = page.getHeight() - 250;
  draw(page, bold, 'گردش حساب', right, y, { size: 12, align: 'right' });
  y -= 28;
  rect(page, 42, y - 22, page.getWidth() - 84, 28, COLORS.espresso);
  draw(page, bold, 'شرح', right - 8, y - 14, { size: 9, color: COLORS.paper, align: 'right' });
  draw(page, bold, 'بدهکار', page.getWidth() / 2 + 40, y - 14, { size: 9, color: COLORS.paper, align: 'center' });
  draw(page, bold, 'بستانکار', page.getWidth() / 2 - 40, y - 14, { size: 9, color: COLORS.paper, align: 'center' });
  draw(page, bold, 'مانده', 54, y - 14, { size: 9, color: COLORS.paper });
  y -= 22;
  let balance = 0;
  for (const entry of ledger) {
    const debit = Number(entry.debit || 0); const credit = Number(entry.credit || 0); balance += debit - credit;
    if (indexOutOfPage(y)) { page = doc.addPage([595.28, 841.89]); y = page.getHeight() - 60; }
    draw(page, regular, entry.description, right - 8, y - 15, { size: 9, align: 'right' });
    draw(page, regular, debit ? number(debit) : '—', page.getWidth() / 2 + 40, y - 15, { size: 9, align: 'center' });
    draw(page, regular, credit ? number(credit) : '—', page.getWidth() / 2 - 40, y - 15, { size: 9, align: 'center' });
    draw(page, regular, number(balance), 54, y - 15, { size: 9 });
    line(page, 42, y - 25, page.getWidth() - 42, y - 25, COLORS.line, 0.4); y -= 30;
  }
  footer(page, regular, { notes: '' }, settings);
  return await doc.save();
}
function indexOutOfPage(y) { return y < 100; }

async function generateReportPdf(title, rows, settings = {}) {
  const { doc, regular, bold } = await makeDocument(title);
  const page = doc.addPage([595.28, 841.89]); const right = page.getWidth() - 42;
  header(page, regular, bold, settings, { invoice_number: title }, 'گزارش مالی');
  let y = page.getHeight() - 155;
  for (const row of rows) {
    if (y < 70) { /* reports are intentionally kept to one page for the v1 simple report */ }
    draw(page, regular, row.label, right, y, { size: 10, align: 'right' });
    draw(page, bold, row.value == null ? '' : faDigits(String(row.value)), 42, y, { size: 10 });
    line(page, 42, y - 8, right, y - 8, COLORS.line, 0.4); y -= 28;
  }
  footer(page, regular, { notes: '' }, settings);
  return await doc.save();
}

export { generateInvoicePdf, generateStatementPdf, generateReportPdf, shapeText, faDigits, number, money, COLORS };
