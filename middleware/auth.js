const crypto = require('crypto');

function hasSession(req) {
  return Boolean(req.session && req.session.authenticated);
}

// Constant-time compare of the request's bearer token against API_TOKEN.
// With no API_TOKEN configured, bearer auth is disabled.
function hasValidToken(req) {
  const expected = process.env.API_TOKEN;
  if (!expected) return false;
  const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
  if (!match) return false;
  const a = crypto.createHash('sha256').update(match[1]).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

// Admin pages: logged-in session, otherwise send to the login form
function requireSession(req, res, next) {
  if (hasSession(req)) return next();
  res.redirect('/admin/login');
}

// JSON API (and later MCP): logged-in session or bearer token
function requireApiAuth(req, res, next) {
  if (hasSession(req) || hasValidToken(req)) return next();
  res.status(401).json({ success: false, error: 'Unauthorized' });
}

module.exports = { requireSession, requireApiAuth };
