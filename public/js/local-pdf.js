import { ensureJalaali, persianDate } from './date-utils.js';

let FONT_REGULAR;
let FONT_BOLD;
let APP_ICON_PNG;
let INVOICE_LOGO_PNG;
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
async function fetchBytes(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`بارگذاری ${url} ناموفق بود.`);
  return new Uint8Array(await response.arrayBuffer());
}
async function ensureFonts() {
  if (!fontPromise) {
    fontPromise = Promise.all([
      fetchBytes(new URL('../fonts/Vazirmatn-Regular.ttf', import.meta.url)),
      fetchBytes(new URL('../fonts/Vazirmatn-Bold.ttf', import.meta.url)),
      fetchBytes(new URL('../assets/app-icon.png', import.meta.url)),
      fetchBytes(new URL('../assets/invoice-logo.png', import.meta.url))
    ]).then(([regular, bold, appIcon, invoiceLogo]) => {
      FONT_REGULAR = regular; FONT_BOLD = bold; APP_ICON_PNG = appIcon; INVOICE_LOGO_PNG = invoiceLogo;
    });
  }
  return fontPromise;
}

const persianDigits = '۰۱۲۳۴۵۶۷۸۹';
function faDigits(value) { return String(value ?? '').replace(/\d/g, d => persianDigits[Number(d)]); }
function number(value) { return faDigits(Number(value || 0).toLocaleString('en-US')); }
function currencyLabel(settings = {}) { return String(settings?.currency || 'TOMAN').toUpperCase() === 'RIAL' ? 'ریال' : 'تومان'; }
function money(value, settings = {}) { return `${number(value)} ${currencyLabel(settings)}`; }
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
    muted: rgb(0.43, 0.40, 0.36), line: rgb(0.87, 0.84, 0.78), green: rgb(0.12, 0.43, 0.29), red: rgb(0.65, 0.20, 0.16),
    formalLine: rgb(0.52, 0.52, 0.52), formalMuted: rgb(0.34, 0.34, 0.34), formalHeader: rgb(0.95, 0.95, 0.95), formalTotal: rgb(0.97, 0.97, 0.97)
  };
  const doc = await PDFDocument.create();
  doc.registerFontkit(globalThis.fontkit);
  doc.setTitle(title || 'CHAW COFFEE');
  doc.setAuthor('CHAW COFFEE');
  doc.setCreator('CHAW COFFEE accounting');
  const regular = await doc.embedFont(FONT_REGULAR, { subset: true });
  const bold = await doc.embedFont(FONT_BOLD, { subset: true });
  const logoImage = await doc.embedPng(APP_ICON_PNG);
  const invoiceLogoImage = await doc.embedPng(INVOICE_LOGO_PNG);
  installDirection(regular); installDirection(bold);
  return { doc, regular, bold, logoImage, invoiceLogoImage };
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
function header(page, regular, bold, settings, invoice, subtitle = 'فاکتور فروش', logoImage = null) {
  const widthPage = page.getWidth(); const right = widthPage - 42;
  rect(page, 0, page.getHeight() - 116, widthPage, 116, COLORS.espresso);
  rect(page, 0, page.getHeight() - 120, widthPage, 4, COLORS.gold);
  if (logoImage) page.drawImage(logoImage, { x: 42, y: page.getHeight() - 96, width: 50, height: 50 });
  else logo(page, 66, page.getHeight() - 58, 1.05);
  draw(page, bold, settings.store_name || 'CHAW COFFEE', right, page.getHeight() - 48, { size: 23, color: COLORS.paper, align: 'right', direction: 'ltr' });
  draw(page, regular, settings.store_title || 'حسابداری فروش قهوه', right, page.getHeight() - 70, { size: 11, color: COLORS.cream, align: 'right' });
  draw(page, regular, subtitle, 150, page.getHeight() - 45, { size: 13, color: COLORS.gold });
  draw(page, regular, faDigits(settings.store_phone || ''), 150, page.getHeight() - 65, { size: 9, color: COLORS.cream });
  draw(page, regular, settings.store_address || '', 150, page.getHeight() - 84, { size: 8.5, color: COLORS.cream });
  draw(page, regular, settings.store_header || 'ساده، سریع و دقیق.', right, page.getHeight() - 98, { size: 9, color: COLORS.gold, align: 'right' });
}
function borderRect(page, x, y, w, h, fill = COLORS.paper, stroke = COLORS.formalLine, thickness = 0.55) {
  page.drawRectangle({ x, y, width: w, height: h, color: fill, borderColor: stroke, borderWidth: thickness });
}
function fitText(font, text, size, maxWidth) {
  let value = String(text ?? '');
  if (width(font, value, size) <= maxWidth) return value;
  while (value.length > 1 && width(font, `${value}…`, size) > maxWidth) value = value.slice(0, -1);
  return `${value}…`;
}
function unitName(unit) {
  return ({ kg: 'کیلوگرم', g: 'گرم', package: 'بسته', count: 'عدد' })[unit] || unit || '—';
}
function formalHeader(page, regular, bold, settings, invoice, subtitle, invoiceLogoImage = null) {
  const w = page.getWidth(); const h = page.getHeight(); const left = 28; const right = w - 28;
  if (invoiceLogoImage) page.drawImage(invoiceLogoImage, { x: left, y: h - 52, width: 42, height: 40 });
  const metaLeft = left + (invoiceLogoImage ? 52 : 0);
  draw(page, bold, fitText(bold, settings.store_name || 'CHAW COFFEE', 16, 220), right, h - 29, { size: 16, align: 'right' });
  draw(page, regular, fitText(regular, settings.store_title || 'حسابداری فروش قهوه', 9, 220), right, h - 45, { size: 9, color: COLORS.formalMuted, align: 'right' });
  draw(page, bold, fitText(bold, subtitle, 18, 190), w / 2, h - 29, { size: 18, align: 'center' });
  draw(page, regular, invoice.status === 'void' ? 'سند ابطال‌شده' : 'سند فروش', w / 2, h - 45, { size: 9, color: COLORS.formalMuted, align: 'center' });
  draw(page, regular, fitText(regular, `شماره فاکتور: ${invoice.invoice_number}`, 9, 220), metaLeft, h - 29, { size: 9 });
  draw(page, regular, `تاریخ شمسی: ${faDigits(persianDate(invoice.invoice_date))}`, metaLeft, h - 45, { size: 9, color: COLORS.formalMuted });
  draw(page, regular, fitText(regular, settings.store_header || 'ساده، سریع و دقیق.', 7.5, 300), w / 2, h - 59, { size: 7.5, color: COLORS.formalMuted, align: 'center' });
  line(page, left, h - 66, right, h - 66, COLORS.formalLine, 0.7);
}
function formalParties(page, regular, bold, invoice, settings) {
  const w = page.getWidth(); const h = page.getHeight(); const left = 28; const right = w - 28; const tableWidth = right - left;
  const top = h - 70; const rowHeight = 47; const columnWidth = tableWidth / 3;
  const rows = [
    { title: 'فروشنده', name: settings.store_name || 'CHAW COFFEE', phone: settings.store_phone, address: settings.store_address, nameLabel: 'نام / فروشگاه' },
    { title: 'خریدار', name: invoice.customer_company ? `${invoice.customer_name} — ${invoice.customer_company}` : invoice.customer_name, phone: invoice.customer_phone, address: invoice.customer_address, nameLabel: 'نام / شرکت' }
  ];
  rows.forEach((row, index) => {
    const y = top - index * rowHeight; const bottom = y - rowHeight;
    borderRect(page, left, bottom, tableWidth, rowHeight, COLORS.paper);
    line(page, left, y - 15, right, y - 15, COLORS.formalLine, 0.5);
    draw(page, bold, row.title, w / 2, y - 11, { size: 9, align: 'center' });
    const fields = [
      { label: row.nameLabel, value: row.name, right: right - 7 },
      { label: 'شماره تماس', value: row.phone ? faDigits(row.phone) : 'ثبت نشده', right: left + columnWidth * 2 - 7 },
      { label: 'آدرس', value: row.address || '—', right: left + columnWidth - 7 }
    ];
    fields.forEach(field => {
      draw(page, regular, fitText(regular, field.label, 7, columnWidth - 14), field.right, y - 23, { size: 7, color: COLORS.formalMuted, align: 'right' });
      draw(page, regular, fitText(regular, field.value || '—', 8, columnWidth - 14), field.right, y - 37, { size: 8, color: COLORS.text, align: 'right' });
    });
    line(page, left + columnWidth, bottom, left + columnWidth, y - 15, COLORS.line, 0.4);
    line(page, left + columnWidth * 2, bottom, left + columnWidth * 2, y - 15, COLORS.line, 0.4);
  });
  return top - rowHeight * 2 - 14;
}
function itemsTable(page, regular, bold, invoice, startY, rowOffset = 0, options = {}) {
  const left = 28; const right = page.getWidth() - 28; const tableWidth = right - left;
  const ratios = [0.06, 0.30, 0.09, 0.08, 0.14, 0.12, 0.21];
  const columns = [
    { key: 'row', label: 'ردیف', align: 'center' }, { key: 'name', label: 'نام کالا یا خدمات', align: 'right' },
    { key: 'quantity', label: 'تعداد', align: 'center' }, { key: 'unit', label: 'واحد', align: 'center' },
    { key: 'price', label: 'قیمت واحد', align: 'right' }, { key: 'discount', label: 'تخفیف', align: 'right' },
    { key: 'total', label: `جمع ردیف (${currencyLabel(options.settings)})`, align: 'right' }
  ];
  let used = 0;
  const positioned = columns.map((column, index) => {
    const width = index === columns.length - 1 ? tableWidth - used : tableWidth * ratios[index];
    used += width; const colRight = right - used + width; const colLeft = colRight - width;
    return { ...column, width, left: colLeft, right: colRight };
  });
  let cursorY = startY;
  const headerHeight = 24;
  positioned.forEach(column => {
    borderRect(page, column.left, cursorY - headerHeight, column.width, headerHeight, COLORS.formalHeader);
    const value = fitText(bold, column.label, 8, column.width - 8);
    draw(page, bold, value, column.align === 'center' ? column.left + column.width / 2 : column.right - 5, cursorY - 16, { size: 8, align: column.align });
  });
  cursorY -= headerHeight;
  const rowHeight = 25;
  invoice.items.forEach((item, index) => {
    const rowY = cursorY - rowHeight;
    const values = {
      row: faDigits(rowOffset + index + 1), name: item.product_name,
      quantity: faDigits(Number(item.quantity).toLocaleString('en-US')), unit: unitName(item.unit),
      price: number(item.unit_price), discount: number(item.discount), total: number(item.line_total)
    };
    positioned.forEach(column => {
      borderRect(page, column.left, rowY, column.width, rowHeight, index % 2 ? COLORS.paper : COLORS.formalTotal, COLORS.formalLine, 0.35);
      const value = fitText(regular, values[column.key], column.key === 'name' ? 8 : 8.5, column.width - 8);
      draw(page, regular, value, column.align === 'center' ? column.left + column.width / 2 : column.right - 5, rowY + 8, { size: column.key === 'name' ? 8 : 8.5, align: column.align, color: COLORS.text });
    });
    cursorY = rowY;
  });
  if (options.showTotal) {
    const totalY = cursorY - rowHeight; const totalWidth = positioned[positioned.length - 1].width;
    borderRect(page, left, totalY, tableWidth - totalWidth, rowHeight, COLORS.formalHeader, COLORS.formalLine, 0.45);
    borderRect(page, right - totalWidth, totalY, totalWidth, rowHeight, COLORS.formalHeader, COLORS.formalLine, 0.45);
    draw(page, bold, 'جمع ردیف‌ها', left + (tableWidth - totalWidth) / 2, totalY + 8, { size: 8.5, align: 'center' });
    draw(page, bold, number(options.total || 0), right - 5, totalY + 8, { size: 8.5, align: 'right' });
    cursorY = totalY;
  }
  return cursorY;
}
function totalsBox(page, regular, bold, invoice, y, settings = {}) {
  const left = 28; const right = page.getWidth() - 28; const contentWidth = right - left; const height = 112;
  const totalsWidth = contentWidth * 0.32; const signatureWidth = (contentWidth - totalsWidth) / 2;
  const totalsLeft = left; const buyerLeft = left + totalsWidth; const sellerLeft = left + totalsWidth + signatureWidth;
  borderRect(page, sellerLeft, y - height, signatureWidth, height, COLORS.paper);
  borderRect(page, buyerLeft, y - height, signatureWidth, height, COLORS.paper);
  borderRect(page, totalsLeft, y - height, totalsWidth, height, COLORS.paper);
  draw(page, bold, 'مهر و امضای فروشنده', sellerLeft + signatureWidth / 2, y - 15, { size: 9, align: 'center' });
  draw(page, bold, 'مهر و امضای خریدار', buyerLeft + signatureWidth / 2, y - 15, { size: 9, align: 'center' });
  line(page, sellerLeft, y - 27, sellerLeft + signatureWidth, y - 27, COLORS.formalLine, 0.45);
  line(page, buyerLeft, y - 27, buyerLeft + signatureWidth, y - 27, COLORS.formalLine, 0.45);
  const rows = [
    ['جمع محصولات', money(invoice.subtotal, settings)], ['تخفیف', money(invoice.discount, settings)],
    ['هزینه حمل', money(invoice.shipping, settings)], ['مبلغ نهایی', money(invoice.total, settings)],
    ['پرداخت‌شده', money(invoice.paid, settings)], ['مانده حساب', money(invoice.balance, settings)]
  ];
  rows.forEach(([label, value], index) => {
    const rowY = y - 14 - index * 16;
    if (index === 3) line(page, totalsLeft + 6, rowY + 12, totalsLeft + totalsWidth - 6, rowY + 12, COLORS.formalLine, 0.55);
    draw(page, index >= 3 ? bold : regular, label, totalsLeft + totalsWidth - 7, rowY, { size: 8, align: 'right', color: COLORS.text });
    draw(page, index >= 3 ? bold : regular, value, totalsLeft + 7, rowY, { size: 8, color: COLORS.text });
  });
  return y - height;
}
function invoiceFooter(page, regular, invoice, settings, pageNumber, pageCount, includeNotes = true) {
  const left = 28; const right = page.getWidth() - 28;
  line(page, left, 58, right, 58, COLORS.formalLine, 0.55);
  const noteParts = includeNotes ? [invoice.notes, invoice.status === 'void' && invoice.void_reason ? `دلیل ابطال: ${invoice.void_reason}` : ''].filter(Boolean) : [];
  if (noteParts.length) {
    const notes = wrap(regular, noteParts.join(' — '), 8, page.getWidth() - 210).slice(0, 2);
    notes.forEach((note, index) => draw(page, regular, note, right, 45 - index * 10, { size: 8, color: COLORS.formalMuted, align: 'right' }));
  }
  draw(page, regular, settings.store_name || 'CHAW COFFEE', left, 23, { size: 8, color: COLORS.formalMuted });
  draw(page, regular, `صفحه ${faDigits(pageNumber)} از ${faDigits(pageCount)}`, right, 23, { size: 8, color: COLORS.formalMuted, align: 'right' });
}

function footer(page, regular, invoice, settings) {
  const y = 70;
  line(page, 42, y + 25, page.getWidth() - 42, y + 25, COLORS.line);
  if (invoice.notes) paragraph(page, regular, `توضیحات: ${invoice.notes}`, page.getWidth() - 42, y + 8, page.getWidth() - 84, { size: 9, color: COLORS.muted, lineHeight: 15 });
  draw(page, regular, settings.store_name || 'CHAW COFFEE', page.getWidth() / 2, 30, { size: 9, color: COLORS.gold, align: 'center' });
  draw(page, regular, settings.store_header || 'ساده، سریع و دقیق.', page.getWidth() / 2, 18, { size: 8, color: COLORS.muted, align: 'center' });
}

function invoicePaperLayout(settings = {}) {
  const size = String(settings.invoice_page_size || 'A4').toUpperCase() === 'A5' ? 'A5' : 'A4';
  const orientation = settings.invoice_orientation === 'portrait' ? 'portrait' : 'landscape';
  const output = size === 'A4'
    ? (orientation === 'landscape' ? [841.89, 595.28] : [595.28, 841.89])
    : (orientation === 'landscape' ? [595.28, 419.53] : [419.53, 595.28]);
  // Draw on a canonical A4 canvas, then scale the completed page for A5.
  const canonical = orientation === 'landscape' ? [841.89, 595.28] : [595.28, 841.89];
  return {
    size, orientation, output, canonical,
    firstRows: orientation === 'landscape' ? 6 : 16,
    continuationRows: orientation === 'landscape' ? 11 : 20
  };
}
function invoiceItemChunks(items, layout) {
  if (items.length <= layout.firstRows) return [items];
  const chunks = [items.slice(0, layout.firstRows)];
  for (let index = layout.firstRows; index < items.length; index += layout.continuationRows) chunks.push(items.slice(index, index + layout.continuationRows));
  return chunks;
}
async function generateInvoicePdf(invoice, settings = {}) {
  const { doc, regular, bold, invoiceLogoImage } = await makeDocument(`فاکتور ${invoice.invoice_number}`);
  const allItems = invoice.items || [];
  const layout = invoicePaperLayout(settings);
  const chunks = invoiceItemChunks(allItems, layout);
  const lineTotal = allItems.reduce((sum, item) => sum + Number(item.line_total || 0), 0);
  let rowOffset = 0;
  chunks.forEach((items, pageIndex) => {
    const page = doc.addPage(layout.canonical);
    const w = page.getWidth(); const h = page.getHeight();
    borderRect(page, 18, 18, w - 36, h - 36, COLORS.paper, COLORS.formalLine, 0.55);
    const subtitle = invoice.status === 'void' ? 'فاکتور ابطال‌شده' : invoice.kind === 'return' ? 'برگشت از فروش' : invoice.is_proforma ? 'پیش‌فاکتور' : 'فاکتور فروش';
    let tableStart;
    if (pageIndex === 0) {
      formalHeader(page, regular, bold, settings, invoice, subtitle, invoiceLogoImage);
      tableStart = formalParties(page, regular, bold, invoice, settings);
    } else {
      formalHeader(page, regular, bold, settings, invoice, `ادامه ${subtitle}`, invoiceLogoImage);
      tableStart = h - 72;
    }
    const isLast = pageIndex === chunks.length - 1;
    const tableEnd = itemsTable(page, regular, bold, { ...invoice, items }, tableStart, rowOffset, { showTotal: isLast, total: lineTotal, settings });
    rowOffset += items.length;
    if (isLast) totalsBox(page, regular, bold, invoice, Math.max(74, tableEnd - 10), settings);
    else draw(page, regular, 'ادامه ردیف‌های فاکتور در صفحه بعد', w - 28, 70, { size: 8, color: COLORS.formalMuted, align: 'right' });
    invoiceFooter(page, regular, invoice, settings, pageIndex + 1, chunks.length, isLast);
    const [outputWidth, outputHeight] = layout.output;
    const [canonicalWidth, canonicalHeight] = layout.canonical;
    if (outputWidth !== canonicalWidth || outputHeight !== canonicalHeight) {
      page.scaleContent(outputWidth / canonicalWidth, outputHeight / canonicalHeight);
      page.setSize(outputWidth, outputHeight);
    }
  });
  return await doc.save();
}

async function generateStatementPdf(customer, ledger, settings = {}) {
  const { doc, regular, bold, logoImage } = await makeDocument(`صورتحساب ${customer.name}`);
  let page = doc.addPage([595.28, 841.89]);
  header(page, regular, bold, settings, { invoice_number: `حساب ${customer.name}` }, 'صورتحساب مشتری', logoImage);
  const right = page.getWidth() - 42;
  draw(page, bold, customer.company || customer.name, right, page.getHeight() - 155, { size: 16, align: 'right' });
  const statementPhoneLabel = 'تلفن:';
  const statementPhoneWidth = draw(page, regular, statementPhoneLabel, right, page.getHeight() - 177, { size: 10, color: COLORS.muted, align: 'right' });
  draw(page, regular, customer.phone ? faDigits(customer.phone) : 'ثبت نشده', right - statementPhoneWidth - 6, page.getHeight() - 177, { size: 10, color: COLORS.muted, align: 'right' });
  const balanceLabel = `مانده بدهی (${currencyLabel(settings)}):`;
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
  const { doc, regular, bold, logoImage } = await makeDocument(title);
  const page = doc.addPage([595.28, 841.89]); const right = page.getWidth() - 42;
  header(page, regular, bold, settings, { invoice_number: title }, title, logoImage);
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

export { generateInvoicePdf, generateStatementPdf, generateReportPdf, shapeText, faDigits, number, money, currencyLabel, COLORS };
