import { useState } from 'react';
import { apiRequest } from '../api.js';

export function AdminPanel({ matchId, onActionDone }) {
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  async function trigger(body) {
    setBusy(true);
    setStatusMsg('');
    try {
      const res = await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
        method: 'POST',
        body
      });
      setStatusMsg(
        res.ball
          ? `Simulated #${res.ball.seq}: ${res.ball.batsman} ${res.ball.isWicket ? 'OUT' : `${res.ball.totalRuns} runs`}`
          : `Action '${res.action}' executed`
      );
      onActionDone?.();
    } catch (err) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-bar" aria-label="Admin simulator controls">
      <div className="admin-title-row">
        <strong>Match Referee (Admin) Controls · <code>{matchId}</code></strong>
        {statusMsg && <span className="muted">{statusMsg}</span>}
      </div>
      <div className="admin-btn-group">
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => trigger({ action: 'step' })}>
          Random Ball
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={busy}
          onClick={() => trigger({ action: 'step', ball: { runsBat: 4 } })}
        >
          Bowl 4
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={busy}
          onClick={() => trigger({ action: 'step', ball: { runsBat: 6 } })}
        >
          Bowl 6
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={busy}
          onClick={() => trigger({ action: 'step', ball: { isWicket: true, dismissalType: 'bowled' } })}
        >
          Bowl Wicket
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={busy}
          onClick={() => trigger({ action: 'step', ball: { extraType: 'wide', runsExtras: 1 } })}
        >
          Bowl Wide
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={busy}
          onClick={() => trigger({ action: 'start' })}
        >
          Start Loop
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={busy}
          onClick={() => trigger({ action: 'stop' })}
        >
          Pause Loop
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={busy}
          onClick={() => trigger({ action: 'reset' })}
        >
          Reset Match
        </button>
      </div>
    </section>
  );
}
