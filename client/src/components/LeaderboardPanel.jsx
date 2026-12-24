import { useEffect, useState } from 'react';
import { apiRequest } from '../api.js';

export function LeaderboardPanel({ matchId, currentUser, refreshTrigger, isOffline }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!matchId || isOffline) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`)
      .then((res) => {
        if (!cancelled) setRows(res.leaderboard || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [matchId, refreshTrigger, isOffline]);

  if (loading && rows.length === 0) {
    return (
      <div className="panel-body" aria-busy="true">
        <div className="skeleton-line md" />
        <div className="skeleton-line lg" />
      </div>
    );
  }

  return (
    <div className="panel-body">
      <h3>Live Match Leaderboard</h3>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {rows.length === 0 ? (
        <div className="empty-state">
          <strong>No leaderboard scores yet</strong>
          <p>Place an over prediction — points update as soon as an over completes.</p>
        </div>
      ) : (
        <table className="stats-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Fan</th>
              <th>Pts</th>
              <th>Exact</th>
              <th>Picks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isMe = currentUser && r.userId === currentUser.id;
              return (
                <tr key={r.userId} className={isMe ? 'highlight-row' : ''}>
                  <td><strong>{r.rank}</strong></td>
                  <td>
                    {r.name} {isMe && <span className="pill">You</span>}
                  </td>
                  <td><strong>{r.totalPoints}</strong></td>
                  <td>{r.exactHits}</td>
                  <td>{r.predictionsCount}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
