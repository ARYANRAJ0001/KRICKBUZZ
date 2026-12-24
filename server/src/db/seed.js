import bcrypt from 'bcryptjs';

export const DEMO_TEAM_A = {
  name: 'India',
  short: 'IND',
  players: [
    'Rohit Sharma',
    'Yashasvi Jaiswal',
    'Virat Kohli',
    'Suryakumar Yadav',
    'Rishabh Pant',
    'Hardik Pandya',
    'Ravindra Jadeja',
    'Axar Patel',
    'Kuldeep Yadav',
    'Jasprit Bumrah',
    'Arshdeep Singh'
  ]
};

export const DEMO_TEAM_B = {
  name: 'Australia',
  short: 'AUS',
  players: [
    'Travis Head',
    'Mitchell Marsh',
    'Steve Smith',
    'Glenn Maxwell',
    'Marcus Stoinis',
    'Tim David',
    'Josh Inglis',
    'Pat Cummins',
    'Mitchell Starc',
    'Adam Zampa',
    'Josh Hazlewood'
  ]
};

/**
 * Seeds default admin and fan accounts plus the always-live 'demo' cricket match if missing.
 */
export function seedDatabase(db, config) {
  const now = new Date().toISOString();

  const existingAdmin = db.prepare('SELECT id, role FROM users WHERE email = ?').get(config.adminEmail);
  if (!existingAdmin) {
    const hash = bcrypt.hashSync(config.adminPassword, 10);
    db.prepare(
      'INSERT INTO users (email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(config.adminEmail, hash, config.adminName, 'admin', now);
  } else if (existingAdmin.role !== 'admin') {
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run('admin', existingAdmin.id);
  }

  const existingFan = db.prepare('SELECT id FROM users WHERE email = ?').get(config.fanEmail);
  if (!existingFan) {
    const hash = bcrypt.hashSync(config.fanPassword, 10);
    db.prepare(
      'INSERT INTO users (email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(config.fanEmail, hash, config.fanName, 'fan', now);
  }

  const existingDemo = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo');
  if (!existingDemo) {
    db.prepare(
      `INSERT INTO matches (
        id, title, venue, team_a, team_b, team_a_short, team_b_short,
        team_a_players, team_b_players, max_overs, status,
        current_innings, current_cycle, next_seq, target, result_text, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'demo',
      'IND vs AUS · Krikbuzz T5 Live Classic',
      'Wankhede Stadium, Mumbai',
      DEMO_TEAM_A.name,
      DEMO_TEAM_B.name,
      DEMO_TEAM_A.short,
      DEMO_TEAM_B.short,
      JSON.stringify(DEMO_TEAM_A.players),
      JSON.stringify(DEMO_TEAM_B.players),
      5,
      'live',
      1,
      1,
      1,
      null,
      null,
      now
    );
  }
}
