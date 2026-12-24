import { useEffect, useState } from 'react';
import { apiRequest } from '../api.js';

const BUCKETS = [
  { id: '0-5', label: '0–5 runs', hint: 'Quiet / Defensive' },
  { id: '6-10', label: '6–10 runs', hint: 'Balanced' },
  { id: '11+', label: '11+ runs', hint: 'Big Over' }
];

export function PredictionsPanel({ match, user, onRequireAuth, refreshTrigger, isOffline }) {
  const [myPredictions, setMyPredictions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  const targetInnings = match?.scorecard?.nextPredictableInnings ?? null;
  const targetOver = match?.scorecard?.nextPredictableOver ?? null;

  useEffect(() => {
    if (!match?.id || !user || isOffline) {
      if (!user) setMyPredictions([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    apiRequest(`/api/matches/${encodeURIComponent(match.id)}/predictions/me`)
      .then((res) => {
        if (!cancelled) setMyPredictions(res.predictions || []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [match?.id, user, refreshTrigger, isOffline]);

  const existingForTarget = myPredictions.find(
    (p) => p.innings === targetInnings && p.over === targetOver
  );

  async function submitBucket(bucketId) {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!targetInnings || !targetOver || isOffline) return;

    setSubmitting(true);
    setFeedback({ type: '', text: '' });
    try {
      const res = await apiRequest(`/api/matches/${encodeURIComponent(match.id)}/predictions`, {
        method: 'POST',
        body: { innings: targetInnings, over: targetOver, bucket: bucketId }
      });
      setMyPredictions((prev) => [res.prediction, ...prev]);
      setFeedback({
        type: 'success',
        text: `Locked in "${bucketId}" for Innings ${targetInnings}, Over ${targetOver}!`
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="panel-body">
      <div className="predict-header">
        <div>
          <h3>Predict Runs Next Over</h3>
          <p className="muted">
            Exact bucket = <strong>+10 pts</strong> · Adjacent bucket = <strong>+3 pts</strong>
          </p>
        </div>
        {targetOver && (
          <span className="pill pill-open">
            Inn {targetInnings} · Over {targetOver} Open
          </span>
        )}
      </div>

      {feedback.text && (
        <div className={`alert ${feedback.type === 'error' ? 'alert-error' : 'alert-success'}`} role="alert">
          {feedback.text}
        </div>
      )}

      {!targetOver || match?.status === 'completed' ? (
        <div className="empty-state">
          <strong>Predictions closed</strong>
          <p>All overs in this match cycle have started or finished.</p>
        </div>
      ) : (
        <div className="bucket-grid">
          {BUCKETS.map((b) => {
            const picked = existingForTarget?.bucket === b.id;
            const disabled = submitting || Boolean(existingForTarget) || isOffline;
            return (
              <button
                key={b.id}
                type="button"
                className={`bucket-btn ${picked ? 'picked' : ''}`}
                disabled={disabled}
                onClick={() => submitBucket(b.id)}
              >
                <strong>{b.label}</strong>
                <span>{picked ? '✓ Your Pick' : b.hint}</span>
              </button>
            );
          })}
        </div>
      )}

      {!user && (
        <div className="inline-cta">
          <span>Sign in to save predictions &amp; climb the leaderboard.</span>
          <button type="button" className="btn-primary btn-sm" onClick={onRequireAuth}>
            Sign In
          </button>
        </div>
      )}

      <div className="sub-section">
        <h4>Your Predictions ({myPredictions.length})</h4>
        {loading && myPredictions.length === 0 ? (
          <div className="skeleton-line md" />
        ) : myPredictions.length === 0 ? (
          <p className="muted">No predictions placed in this innings cycle yet.</p>
        ) : (
          <ul className="pred-list">
            {myPredictions.map((p) => (
              <li key={p.id} className="pred-item">
                <span>
                  Inn {p.innings} · Over {p.over} · Picked <strong>{p.bucket}</strong>
                </span>
                {p.points === null || p.points === undefined ? (
                  <span className="pill">Pending</span>
                ) : (
                  <span className={`pill ${p.points === 10 ? 'pill-live' : p.points === 3 ? 'pill-open' : ''}`}>
                    +{p.points} pts ({p.actualRuns} runs · {p.actualBucket})
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
