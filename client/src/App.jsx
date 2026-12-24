import { useCallback, useEffect, useState } from 'react';
import {
  apiRequest,
  clearStoredAuth,
  getStoredAuth,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
  saveStoredAuth
} from './api.js';
import { AdminPanel } from './components/AdminPanel.jsx';
import { AskMatch } from './components/AskMatch.jsx';
import { AuthModal } from './components/AuthModal.jsx';
import { BallFeed } from './components/BallFeed.jsx';
import { FanChat } from './components/FanChat.jsx';
import { LeaderboardPanel } from './components/LeaderboardPanel.jsx';
import { PredictionsPanel } from './components/PredictionsPanel.jsx';
import { Scoreboard } from './components/Scoreboard.jsx';
import { useMatchSocket } from './hooks/useMatchSocket.js';

const TABS = [
  { id: 'feed', label: 'Ball Feed' },
  { id: 'predict', label: 'Predict' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask AI' }
];

export default function App() {
  const [authState, setAuthState] = useState(() => getStoredAuth());
  const [authModalMode, setAuthModalMode] = useState(null);
  const [matches, setMatches] = useState([]);
  const [matchId, setMatchId] = useState('demo');
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [activeTab, setActiveTab] = useState('feed');
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [wicketToast, setWicketToast] = useState(null);
  const [alertsEnabled, setAlertsEnabled] = useState(() => {
    try {
      return typeof Notification !== 'undefined' && Notification.permission === 'granted';
    } catch {
      return false;
    }
  });

  const refreshMatchDetails = useCallback(async (id) => {
    try {
      const [matchRes, ballsRes, chatRes] = await Promise.all([
        apiRequest(`/api/matches/${encodeURIComponent(id)}`),
        apiRequest(`/api/matches/${encodeURIComponent(id)}/balls?since=0`),
        apiRequest(`/api/matches/${encodeURIComponent(id)}/chat`)
      ]);

      setMatch(matchRes.match);
      const currentCycle = matchRes.match.cycle;
      const cycleBalls = (ballsRes.balls || []).filter((b) => Number(b.cycle) === currentCycle);
      setBalls(cycleBalls);
      setChatMessages(chatRes.messages || []);
      setIsOffline(false);
      setLoadError('');

      saveOfflineSnapshot(id, {
        match: matchRes.match,
        balls: cycleBalls,
        chatMessages: chatRes.messages || [],
        cachedAt: Date.now()
      });
      return matchRes.match.scorecard?.lastBallSeq || 0;
    } catch (err) {
      const cached = loadOfflineSnapshot(id);
      if (cached && cached.match) {
        setMatch(cached.match);
        setBalls(cached.balls || []);
        setChatMessages(cached.chatMessages || []);
        setIsOffline(true);
        setLoadError('');
      } else {
        setLoadError(err.message || 'Unable to load match data');
      }
      return 0;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    apiRequest('/api/matches')
      .then((res) => {
        if (!cancelled && res.matches) setMatches(res.matches);
      })
      .catch(() => {})
      .finally(async () => {
        await refreshMatchDetails(matchId);
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [matchId, refreshMatchDetails]);

  useEffect(() => {
    const goOffline = () => setIsOffline(true);
    const goOnline = () => {
      setIsOffline(false);
      refreshMatchDetails(matchId);
    };
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, [matchId, refreshMatchDetails]);

  const showWicketNotification = useCallback(
    async (title, body) => {
      setWicketToast({ title, body, id: Date.now() });
      if (!alertsEnabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') {
        return;
      }
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready;
          await reg.showNotification(title, {
            body,
            icon: '/icon.svg',
            badge: '/icon.svg',
            tag: 'krikbuzz-wicket'
          });
          return;
        }
        new Notification(title, { body, icon: '/icon.svg' });
      } catch {
        // Fallback silently if notifications blocked by environment.
      }
    },
    [alertsEnabled]
  );

  useEffect(() => {
    if (!wicketToast) return undefined;
    const t = setTimeout(() => setWicketToast(null), 5000);
    return () => clearTimeout(t);
  }, [wicketToast]);

  const handleBall = useCallback(
    (ballMsg) => {
      setBalls((prev) => {
        if (prev.some((b) => b.seq === ballMsg.seq)) return prev;
        // Start clean cycle list if match looped.
        const sameCyclePrev = prev.filter((b) => Number(b.cycle) === Number(ballMsg.cycle));
        const next = [...sameCyclePrev, ballMsg];
        return next;
      });
      // Refresh scorecard/batting/bowling details cleanly in background.
      refreshMatchDetails(matchId);
    },
    [matchId, refreshMatchDetails]
  );

  const handleCommentary = useCallback(({ seq, commentary }) => {
    setBalls((prev) =>
      prev.map((b) => (Number(b.seq) === Number(seq) ? { ...b, commentary } : b))
    );
  }, []);

  const handleChat = useCallback((msg) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === msg.id)) return prev;
      return [...prev, msg];
    });
  }, []);

  const handleOverScored = useCallback(() => {
    setRefreshTrigger((n) => n + 1);
    refreshMatchDetails(matchId);
  }, [matchId, refreshMatchDetails]);

  const handleInningsSummary = useCallback(() => {
    refreshMatchDetails(matchId);
  }, [matchId, refreshMatchDetails]);

  const handleWicketAlert = useCallback(
    (alert) => {
      showWicketNotification(alert.title, alert.body);
    },
    [showWicketNotification]
  );

  const handleMatchReset = useCallback(() => {
    setBalls([]);
    setRefreshTrigger((n) => n + 1);
    refreshMatchDetails(matchId);
  }, [matchId, refreshMatchDetails]);

  const { connectionState, reconnectCount, simulateReconnect } = useMatchSocket({
    matchId,
    initialSeq: match?.scorecard?.lastBallSeq || 0,
    enabled: !isOffline,
    onBall: handleBall,
    onCommentary: handleCommentary,
    onChat: handleChat,
    onOverScored: handleOverScored,
    onInningsSummary: handleInningsSummary,
    onWicketAlert: handleWicketAlert,
    onMatchReset: handleMatchReset
  });

  async function enableWicketPushAlerts() {
    if (typeof Notification === 'undefined') return;
    const permission = await Notification.requestPermission();
    const granted = permission === 'granted';
    setAlertsEnabled(granted);

    if (granted) {
      await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/push-subscribe`, {
        method: 'POST',
        body: {
          subscription: {
            endpoint: `browser://krikbuzz/${authState.user?.id || 'guest'}/${matchId}`,
            permission
          }
        }
      }).catch(() => {});
      showWicketNotification('Wicket Alerts Enabled', 'You will get instant push alerts whenever a wicket falls.');
    }
  }

  function handleAuthSuccess(token, user) {
    saveStoredAuth(token, user);
    setAuthState({ token, user });
    setRefreshTrigger((n) => n + 1);
  }

  function handleLogout() {
    clearStoredAuth();
    setAuthState({ token: '', user: null });
    setRefreshTrigger((n) => n + 1);
  }

  const badgeLabel = isOffline
    ? 'Offline (Cached)'
    : connectionState === 'live'
      ? `Live WS${reconnectCount > 0 ? ` · Reconnects: ${reconnectCount}` : ''}`
      : connectionState === 'reconnecting'
        ? 'Reconnecting & catching up...'
        : 'Connecting...';

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to match centre</a>

      <header className="top-bar">
        <div className="brand-group">
          <img src="/icon.svg" alt="" className="brand-logo" width="30" height="30" />
          <div>
            <h1 className="brand-name">Krikbuzz Live</h1>
            <span className="brand-sub">AI Cricket Match Centre</span>
          </div>
        </div>

        <div className="header-actions">
          {matches.length > 1 && (
            <label className="match-select-wrap">
              <span className="sr-only">Select match</span>
              <select
                value={matchId}
                onChange={(e) => setMatchId(e.target.value)}
                aria-label="Select live cricket match"
              >
                {matches.map((m) => (
                  <option key={m.id} value={m.id}>{m.title}</option>
                ))}
              </select>
            </label>
          )}

          <button
            type="button"
            className={`status-pill state-${isOffline ? 'offline' : connectionState}`}
            onClick={simulateReconnect}
            title="Click to test WebSocket disconnect & catch-up replay"
          >
            <span className="dot" />
            <span>{badgeLabel}</span>
          </button>

          <button
            type="button"
            className={`btn-ghost btn-sm ${alertsEnabled ? 'active-pill' : ''}`}
            onClick={enableWicketPushAlerts}
            aria-label="Enable push notifications for wickets"
          >
            {alertsEnabled ? '🔔 Wicket Alerts On' : '🔕 Wicket Alerts'}
          </button>

          {authState.user ? (
            <div className="user-pill">
              <span className="user-name">{authState.user.name}</span>
              <span className="pill">{authState.user.role}</span>
              <button type="button" className="btn-ghost btn-sm" onClick={handleLogout}>
                Logout
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => setAuthModalMode('login')}
            >
              Sign In / Join
            </button>
          )}
        </div>
      </header>

      {wicketToast && (
        <div className="wicket-toast" role="status" aria-live="assertive">
          <strong>🚨 {wicketToast.title}</strong>
          <span>{wicketToast.body}</span>
        </div>
      )}

      {loadError && !match && (
        <div className="main-wrap">
          <div className="alert alert-error" role="alert">
            {loadError}
          </div>
        </div>
      )}

      <main id="main-content" className="main-wrap">
        <Scoreboard match={match} isOffline={isOffline} />

        {authState.user?.role === 'admin' && (
          <AdminPanel matchId={matchId} onActionDone={() => refreshMatchDetails(matchId)} />
        )}

        <nav className="tabs-bar" role="tablist" aria-label="Match sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={activeTab === t.id}
              aria-controls={`panel-${t.id}`}
              className={`tab-btn ${activeTab === t.id ? 'active' : ''}`}
              onClick={() => setActiveTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="workspace-grid">
          <section
            id={`panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`tab-${activeTab}`}
            className="primary-panel card"
          >
            {activeTab === 'feed' && <BallFeed balls={balls} loading={loading} />}
            {activeTab === 'predict' && (
              <PredictionsPanel
                match={match}
                user={authState.user}
                onRequireAuth={() => setAuthModalMode('login')}
                refreshTrigger={refreshTrigger}
                isOffline={isOffline}
              />
            )}
            {activeTab === 'leaderboard' && (
              <LeaderboardPanel
                matchId={matchId}
                currentUser={authState.user}
                refreshTrigger={refreshTrigger}
                isOffline={isOffline}
              />
            )}
            {activeTab === 'chat' && (
              <FanChat
                matchId={matchId}
                messages={chatMessages}
                setMessages={setChatMessages}
                user={authState.user}
                onRequireAuth={() => setAuthModalMode('login')}
                isOffline={isOffline}
              />
            )}
            {activeTab === 'ask' && <AskMatch matchId={matchId} isOffline={isOffline} />}
          </section>

          <aside className="desktop-side-col" aria-label="Live Fan Chat and Quick Predict">
            <div className="card side-chat-card">
              <FanChat
                matchId={matchId}
                messages={chatMessages}
                setMessages={setChatMessages}
                user={authState.user}
                onRequireAuth={() => setAuthModalMode('login')}
                isOffline={isOffline}
              />
            </div>
          </aside>
        </div>
      </main>

      {authModalMode && (
        <AuthModal
          initialMode={authModalMode}
          onClose={() => setAuthModalMode(null)}
          onSuccess={handleAuthSuccess}
        />
      )}
    </div>
  );
}
