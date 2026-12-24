import { useState } from 'react';

export function Scoreboard({ match, isOffline }) {
  const [showCards, setShowCards] = useState(false);

  if (!match) {
    return (
      <section className="scoreboard-card skeleton-card" aria-busy="true" aria-label="Loading scorecard">
        <div className="skeleton-line lg" />
        <div className="skeleton-line md" />
        <div className="skeleton-line sm" />
      </section>
    );
  }

  const sc = match.scorecard;
  const activeInningsData = match.currentInnings === 1 ? match.innings1 : match.innings2;

  return (
    <section className="scoreboard-card" aria-label="Live cricket scoreboard">
      <div className="score-top-row">
        <div>
          <div className="match-kicker">
            <span className={`pill pill-${match.status === 'completed' ? 'done' : 'live'}`}>
              {match.status === 'completed' ? 'FINAL' : `LIVE · INN ${match.currentInnings}`}
            </span>
            <span className="venue-text">{match.venue}</span>
            {isOffline && <span className="pill pill-warn">OFFLINE CACHED</span>}
          </div>
          <h2 className="match-title">{match.title}</h2>
        </div>

        <button
          type="button"
          className="btn-ghost"
          onClick={() => setShowCards((v) => !v)}
          aria-expanded={showCards}
        >
          {showCards ? 'Hide Full Scorecard' : 'Full Scorecard'}
        </button>
      </div>

      <div className="score-hero" aria-live="polite" aria-atomic="true">
        <div className="score-main">
          <div className="batting-label">{sc.battingTeam}</div>
          <div className="score-figure">
            {sc.runs}/{sc.wickets}
            <span className="overs-inline"> ({sc.overs} ov)</span>
          </div>
        </div>

        <div className="score-metrics">
          <div className="metric-box">
            <span className="metric-label">CRR</span>
            <strong className="metric-val">{sc.runRate.toFixed(2)}</strong>
          </div>
          {sc.target !== null && (
            <div className="metric-box">
              <span className="metric-label">Target</span>
              <strong className="metric-val">{sc.target}</strong>
            </div>
          )}
          {sc.requiredRunRate !== null && match.status !== 'completed' && (
            <div className="metric-box">
              <span className="metric-label">RRR</span>
              <strong className="metric-val">{sc.requiredRunRate.toFixed(2)}</strong>
            </div>
          )}
          <div className="metric-box">
            <span className="metric-label">Top Bat</span>
            <strong className="metric-val">
              {match.topScorer ? `${match.topScorer.name.split(' ').slice(-1)[0]} ${match.topScorer.runs}` : '—'}
            </strong>
          </div>
        </div>
      </div>

      {match.resultText ? (
        <div className="chase-banner result-banner">{match.resultText}</div>
      ) : sc.target !== null ? (
        <div className="chase-banner">
          {sc.battingTeam} need <strong>{sc.runsNeeded}</strong> runs from{' '}
          <strong>{sc.ballsRemaining}</strong> legal balls
          {match.innings1 ? ` · ${match.innings1.battingTeam} ${match.innings1.runs}/${match.innings1.wickets}` : ''}
        </div>
      ) : null}

      <div className="recent-strip" aria-label="Last 6 deliveries">
        <span className="recent-label">Recent:</span>
        {sc.recentBalls.length === 0 ? (
          <span className="muted">Waiting for first ball...</span>
        ) : (
          sc.recentBalls.map((b) => (
            <span
              key={b.seq}
              className={`ball-chip ${b.isWicket ? 'wicket' : b.isBoundary ? 'boundary' : ''}`}
            >
              {b.label}
            </span>
          ))
        )}
      </div>

      {match.inningsSummaries && match.inningsSummaries.length > 0 && (
        <div className="summary-banner" aria-label="AI innings summary highlights">
          {match.inningsSummaries.map((sum) => (
            <div key={sum.innings} className="summary-item">
              <div className="summary-title">
                ✨ Innings {sum.innings} AI Summary — {sum.summaryText}
              </div>
              <ul className="summary-highlights">
                {sum.highlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {showCards && (
        <div className="full-scorecard-drawer">
          <div className="card-table-wrap">
            <h3>{activeInningsData.battingTeam} Batting (Innings {match.currentInnings})</h3>
            {activeInningsData.battingCard.length === 0 ? (
              <p className="muted">No batting records yet.</p>
            ) : (
              <table className="stats-table">
                <thead>
                  <tr>
                    <th>Batter</th>
                    <th>R</th>
                    <th>B</th>
                    <th>4s</th>
                    <th>6s</th>
                    <th>SR</th>
                  </tr>
                </thead>
                <tbody>
                  {activeInningsData.battingCard.map((bat) => (
                    <tr key={bat.name}>
                      <td>
                        <strong>{bat.name}</strong>
                        <div className="dismissal-sub">{bat.dismissal}</div>
                      </td>
                      <td><strong>{bat.runs}</strong></td>
                      <td>{bat.balls}</td>
                      <td>{bat.fours}</td>
                      <td>{bat.sixes}</td>
                      <td>{bat.strikeRate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="card-table-wrap">
            <h3>{activeInningsData.bowlingTeam} Bowling</h3>
            {activeInningsData.bowlingCard.length === 0 ? (
              <p className="muted">No bowling records yet.</p>
            ) : (
              <table className="stats-table">
                <thead>
                  <tr>
                    <th>Bowler</th>
                    <th>O</th>
                    <th>R</th>
                    <th>W</th>
                    <th>Econ</th>
                  </tr>
                </thead>
                <tbody>
                  {activeInningsData.bowlingCard.map((bowl) => (
                    <tr key={bowl.name}>
                      <td><strong>{bowl.name}</strong></td>
                      <td>{bowl.overs}</td>
                      <td>{bowl.runs}</td>
                      <td><strong>{bowl.wickets}</strong></td>
                      <td>{bowl.economy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
