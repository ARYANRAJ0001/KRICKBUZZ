import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Opens the SQLite database in WAL mode and ensures all schema tables and indexes exist.
 */
export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('fan', 'admin')) DEFAULT 'fan',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      venue TEXT NOT NULL DEFAULT 'Wankhede Stadium, Mumbai',
      team_a TEXT NOT NULL,
      team_b TEXT NOT NULL,
      team_a_short TEXT NOT NULL,
      team_b_short TEXT NOT NULL,
      team_a_players TEXT NOT NULL,
      team_b_players TEXT NOT NULL,
      max_overs INTEGER NOT NULL DEFAULT 5,
      status TEXT NOT NULL DEFAULT 'live',
      current_innings INTEGER NOT NULL DEFAULT 1,
      current_cycle INTEGER NOT NULL DEFAULT 1,
      next_seq INTEGER NOT NULL DEFAULT 1,
      target INTEGER,
      result_text TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL DEFAULT 1,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_number INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      is_legal INTEGER NOT NULL,
      batsman TEXT NOT NULL,
      bowler TEXT NOT NULL,
      runs_bat INTEGER NOT NULL DEFAULT 0,
      runs_extras INTEGER NOT NULL DEFAULT 0,
      total_runs INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      dismissal_type TEXT,
      player_out TEXT,
      commentary TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq
      ON balls(match_id, seq);

    CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_innings
      ON balls(match_id, cycle, innings, seq);

    CREATE TABLE IF NOT EXISTS predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL DEFAULT 1,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      innings INTEGER NOT NULL,
      over INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
      points INTEGER,
      actual_runs INTEGER,
      actual_bucket TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, cycle, user_id, innings, over)
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_lookup
      ON predictions(match_id, cycle, innings, over);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_id
      ON chat_messages(match_id, id DESC);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL,
      summary_text TEXT NOT NULL,
      highlights_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, cycle, innings)
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      match_id TEXT NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      subscription_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  return db;
}

/**
 * Runs a function inside a synchronous SQLite IMMEDIATE transaction.
 */
export function runTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback error if transaction already closed.
    }
    throw err;
  }
}

/**
 * Maps a raw balls table row into a normalized JSON-friendly API/WS payload.
 */
export function serializeBall(row) {
  if (!row) return null;
  return {
    type: 'ball',
    id: row.id,
    matchId: row.match_id,
    cycle: row.cycle,
    seq: Number(row.seq),
    innings: Number(row.innings),
    over: Number(row.over_number),
    ballInOver: Number(row.ball_in_over),
    overLabel: `${row.over_number - 1}.${row.ball_in_over}`,
    isLegal: Boolean(row.is_legal),
    batsman: row.batsman,
    bowler: row.bowler,
    runsBat: Number(row.runs_bat),
    runsExtras: Number(row.runs_extras),
    totalRuns: Number(row.total_runs),
    extraType: row.extra_type || null,
    isWicket: Boolean(row.is_wicket),
    dismissalType: row.dismissal_type || null,
    playerOut: row.player_out || null,
    commentary: row.commentary || null,
    createdAt: row.created_at
  };
}
