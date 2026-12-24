export function BallFeed({ balls, loading }) {
  if (loading && balls.length === 0) {
    return (
      <div className="panel-body" aria-busy="true">
        <div className="skeleton-line md" />
        <div className="skeleton-line lg" />
        <div className="skeleton-line md" />
      </div>
    );
  }

  if (!balls || balls.length === 0) {
    return (
      <div className="empty-state">
        <strong>No deliveries bowled yet</strong>
        <p>Live ball-by-ball commentary will stream here automatically.</p>
      </div>
    );
  }

  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <div className="ball-feed-list" role="feed" aria-label="Ball by ball live commentary">
      {ordered.map((ball) => {
        const badgeText = ball.isWicket
          ? 'W'
          : ball.extraType === 'wide'
            ? `${ball.runsExtras}Wd`
            : ball.extraType === 'noball'
              ? `${ball.totalRuns}Nb`
              : String(ball.totalRuns);

        const badgeClass = ball.isWicket
          ? 'wicket'
          : ball.runsBat === 6
            ? 'six'
            : ball.runsBat === 4
              ? 'four'
              : '';

        return (
          <article key={`${ball.matchId}-${ball.seq}`} className="ball-row">
            <div className="ball-meta-col">
              <span className="over-pill">I{ball.innings} · {ball.overLabel}</span>
              <span className={`outcome-badge ${badgeClass}`}>{badgeText}</span>
              <span className="seq-tag">#{ball.seq}</span>
            </div>
            <div className="ball-content-col">
              <div className="matchup-line">
                <strong>{ball.bowler}</strong> to <strong>{ball.batsman}</strong>
                {ball.isWicket && (
                  <span className="wicket-tag"> · OUT ({ball.dismissalType})</span>
                )}
              </div>
              <p className="commentary-line">
                {ball.commentary || 'Generating AI ball commentary...'}
              </p>
            </div>
          </article>
        );
      })}
    </div>
  );
}
