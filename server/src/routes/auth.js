import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { serializeUser, signToken } from '../middleware/auth.js';

/**
 * Auth endpoints: signup (always creates 'fan' role server-side), login, and /me.
 */
export function createAuthRouter({ db, config, auth }) {
  const router = Router();

  const findByEmailStmt = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)');
  const insertUserStmt = db.prepare(
    'INSERT INTO users (email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  const findByIdStmt = db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?');

  router.post('/signup', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();

    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    if (!name || name.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters' });
    }

    const existing = findByEmailStmt.get(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const now = new Date().toISOString();

    // Role is strictly fixed to 'fan' on public signup to prevent privilege escalation.
    const info = insertUserStmt.run(email, passwordHash, name, 'fan', now);
    const created = findByIdStmt.get(info.lastInsertRowid);
    const user = serializeUser(created);
    const token = signToken(user, config.jwtSecret);

    return res.status(201).json({ token, user });
  });

  router.post('/login', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const row = findByEmailStmt.get(email);
    if (!row) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const valid = await bcrypt.compare(password, row.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = serializeUser(row);
    const token = signToken(user, config.jwtSecret);
    return res.json({ token, user });
  });

  router.get('/me', auth.requireAuth, (req, res) => {
    return res.json({ user: req.user });
  });

  return router;
}
