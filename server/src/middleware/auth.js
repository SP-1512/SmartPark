const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config');
const db = require('../database/db');

/**
 * Strict authentication middleware.
 * Verifies signed JWT token from Authorization header.
 * Identity and role are strictly loaded from verified database state.
 */
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication token required (format: Bearer <token>)' });
  }

  const token = authHeader.split(' ')[1];
  if (!token || token.trim() === '') {
    return res.status(401).json({ error: 'Authentication token missing from Bearer header' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (!decoded || !decoded.id) {
      return res.status(401).json({ error: 'Invalid token payload' });
    }

    // Always fetch latest authoritative user and role from SQLite database
    const user = db.get('SELECT id, name, email, role, phone FROM users WHERE id = ?', [decoded.id]);
    if (!user) {
      return res.status(401).json({ error: 'User account not found or has been deactivated' });
    }

    req.user = user;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
    return res.status(401).json({ error: 'Invalid or malformed authentication token' });
  }
}

/**
 * Role-Based Access Control (RBAC) middleware.
 * Requires user to have one of the permitted roles.
 */
function requireRole(allowedRoles = []) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Forbidden: Access requires one of roles [${allowedRoles.join(', ')}]. Current role: '${req.user.role}'`
      });
    }
    next();
  };
}

module.exports = {
  authenticate,
  requireRole
};
