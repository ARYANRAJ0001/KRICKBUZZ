import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api.js';

export function FanChat({ matchId, messages, setMessages, user, onRequireAuth, isOffline }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  async function handleSend(e) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const clean = text.trim();
    if (!clean || isOffline) return;

    setError('');
    setSending(true);
    try {
      const res = await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: 'POST',
        body: { text: clean }
      });
      setText('');
      // Deduplicate in case WebSocket echo already delivered it first.
      setMessages((prev) => {
        if (prev.some((m) => m.id === res.message.id)) return prev;
        return [...prev, res.message];
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="chat-container">
      <div className="chat-header-bar">
        <h3>Fan Stand Chat</h3>
        <span className="muted">Limit: 5 msgs / 10s · AI moderated</span>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      <div className="chat-messages" role="log" aria-live="polite" aria-label="Fan chat messages">
        {messages.length === 0 ? (
          <div className="empty-state">
            <strong>Stand is quiet right now</strong>
            <p>Start the cheer for your team!</p>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`chat-bubble ${user && m.userId === user.id ? 'mine' : ''}`}>
              <div className="chat-meta">
                <strong>{m.userName}</strong>
                {m.userRole === 'admin' && <span className="pill">Admin</span>}
                <span className="chat-time">
                  {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
              <div className="chat-text">{m.text}</div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={handleSend} className="chat-input-row">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
          disabled={sending || isOffline}
          aria-label="Send fan chat message"
          placeholder={user ? 'Cheer respectfully (5 msgs / 10s)...' : 'Sign in to join fan chat...'}
        />
        <button type="submit" className="btn-primary" disabled={sending || isOffline}>
          {user ? (sending ? '...' : 'Send') : 'Sign In'}
        </button>
      </form>
    </div>
  );
}
