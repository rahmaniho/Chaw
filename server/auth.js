const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db } = require('./db');
const { asyncRoute, httpError } = require('./utils');

const SESSION_DAYS = 30;
function hashToken(token) { return crypto.createHash('sha256').update(token).digest('hex'); }
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hashToken(token), userId, expires);
  return token;
}
function publicUser(user) { return user ? { id: user.id, username: user.username, name: user.name, role: user.role } : null; }

const login = asyncRoute(async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) throw httpError(401, 'نام کاربری یا رمز عبور اشتباه است.');
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  const token = createSession(user.id);
  res.json({ token, user: publicUser(user) });
});

const logout = asyncRoute(async (req, res) => {
  if (req.token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(req.token));
  res.json({ ok: true });
});

function optionalAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  req.token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (req.token) {
    const session = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?')
      .get(hashToken(req.token), Date.now());
    if (session) req.user = session;
  }
  next();
}
function requireAuth(req, _res, next) {
  optionalAuth(req, _res, () => {
    if (!req.user) return next(httpError(401, 'برای ادامه وارد حساب شوید.'));
    next();
  });
}
const me = asyncRoute(async (req, res) => res.json({ user: publicUser(req.user) }));
function changePassword(req, res) {
  const current = String(req.body.current_password || '');
  const next = String(req.body.new_password || '');
  if (next.length < 8) throw httpError(400, 'رمز عبور جدید باید حداقل ۸ کاراکتر باشد.');
  if (!bcrypt.compareSync(current, req.user.password_hash)) throw httpError(400, 'رمز عبور فعلی درست نیست.');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(next, 10), req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.user.id, hashToken(req.token));
  res.json({ ok: true });
}

module.exports = { login, logout, optionalAuth, requireAuth, me, changePassword, publicUser };
