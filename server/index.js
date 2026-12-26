const express = require('express');
const path = require('path');
const fs = require('fs');
const api = require('./api');

const app = express();
const port = Number(process.env.PORT || 3000);
const publicDir = path.join(__dirname, '..', 'public');

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));
app.use('/api', api);
app.use(express.static(publicDir, { maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
app.get('/share/:token', (req, res) => {
  // Path-based public links need root-relative assets; hash links remain untouched on Pages.
  const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8').replace('<head>', '<head><base href="/">');
  res.type('html').send(html);
});
app.get('*', (req, res) => res.sendFile(path.join(publicDir, 'index.html')));

app.use((error, req, res, _next) => {
  const status = Number(error.status) || (error.code && String(error.code).startsWith('SQLITE') ? 409 : 500);
  if (status >= 500) console.error(error);
  res.status(status).json({ error: error.message || 'خطای غیرمنتظره در سرور رخ داد.' });
});

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`CHAW COFFEE is running on http://0.0.0.0:${port}`);
});
module.exports = { app, server };
