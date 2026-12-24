import { useState } from 'react';
import { apiRequest } from '../api.js';

export function AuthModal({ initialMode = 'login', onClose, onSuccess }) {
  const [mode, setMode] = useState(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const body = mode === 'signup' ? { email, password, name } : { email, password };
      const data = await apiRequest(endpoint, { method: 'POST', body, token: '' });
      onSuccess(data.token, data.user);
      onClose();
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  function fillPreset(preset) {
    setMode('login');
    if (preset === 'fan') {
      setEmail('fan@krikbuzz.live');
      setPassword('FanPass123!');
    } else {
      setEmail('admin@krikbuzz.live');
      setPassword('AdminPass123!');
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="auth-dialog-title">
      <div className="modal-card">
        <div className="modal-header">
          <h2 id="auth-dialog-title">{mode === 'signup' ? 'Create Fan Account' : 'Sign In to Krikbuzz Live'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close authentication modal">
            ✕
          </button>
        </div>

        <div className="auth-switch" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'active' : ''}
            onClick={() => { setMode('login'); setError(''); }}
          >
            Login
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={mode === 'signup' ? 'active' : ''}
            onClick={() => { setMode('signup'); setError(''); }}
          >
            Sign Up (Fan)
          </button>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="stack-form">
          {mode === 'signup' && (
            <label className="field">
              <span>Full Name</span>
              <input
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Rohit Fan"
              />
            </label>
          )}
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@krikbuzz.live"
            />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
            />
          </label>
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? 'Please wait...' : mode === 'signup' ? 'Create Account' : 'Sign In'}
          </button>
        </form>

        <div className="demo-hints">
          <span>Quick Fill Seeded Accounts:</span>
          <div className="demo-btn-row">
            <button type="button" className="btn-ghost" onClick={() => fillPreset('fan')}>
              Demo Fan
            </button>
            <button type="button" className="btn-ghost" onClick={() => fillPreset('admin')}>
              Match Referee (Admin)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
