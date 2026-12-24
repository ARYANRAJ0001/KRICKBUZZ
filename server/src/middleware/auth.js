import jwt from 'jsonwebtoken';

/**
 * Creates a signed JWT token containing user id, email, name, and server-verified role.
 */
export function signToken(user, jwtSecret) {
  return jwt.sign(
    {
      sub: String(user.id),
      email: user.email,
      name: user.name,
      role: user.role
    },
    jwtSecret,
    { expiresIn: '7d' }
  );
}

/**
 * Formats a safe public user profile without password hashes.
 */
export function serializeUser(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.created_at
  };
}

/**
 * Extracts Bearer token from Authorization header cleanly.
 */
export function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/**
 * Builds Express middlewares enforcing authentication and server-side roles.
 */
export function createAuthMiddleware({ db, jwtSecret }) {
  const findUserStmt = db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?');

  function verifyRequestUser(token) {
    const decoded = jwt.verify(token, jwtSecret);
    const user = findUserStmt.get(Number(decoded.sub));
    if (!user) {
      const err = new Error('User account not found');
      err.status = 401;
      throw err;
    }
    return serializeUser(user);
  }

  function requireAuth(req, res, next) {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required (missing Bearer token)' });
    }
    try {
      req.user = verifyRequestUser(token);
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired authentication token' });
    }
  }

  function optionalAuth(req, res, next) {
    const token = extractBearerToken(req);
    if (!token) {
      req.user = null;
      return next();
    }
    try {
      req.user = verifyRequestUser(token);
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired authentication token' });
    }
  }

  function requireRole(...allowedRoles) {
    return (req, res, next) => {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (!allowedRoles.includes(req.user.role)) {
        return res.status(403).json({
          error: `Forbidden: requires role ${allowedRoles.join(' or ')}`
        });
      }
      return next();
    };
  }

  return { requireAuth, optionalAuth, requireRole };
}
