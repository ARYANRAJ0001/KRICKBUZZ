import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '../..');

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

/**
 * Resolves runtime configuration from environment variables with safe development defaults.
 */
export function loadConfig(overrides = {}) {
  const dbRaw = overrides.DB_PATH ?? process.env.DB_PATH ?? path.join(ROOT_DIR, 'server', 'data', 'krikbuzz.db');
  const dbPath = dbRaw === ':memory:' ? ':memory:' : path.resolve(ROOT_DIR, dbRaw);

  return {
    port: Number(overrides.PORT ?? process.env.PORT ?? 3001),
    host: overrides.HOST ?? process.env.HOST ?? '0.0.0.0',
    jwtSecret: overrides.JWT_SECRET ?? process.env.JWT_SECRET ?? 'krikbuzz-live-dev-secret-change-in-production',
    dbPath,
    redisUrl: overrides.REDIS_URL ?? process.env.REDIS_URL ?? '',
    geminiApiKey: overrides.GEMINI_API_KEY ?? process.env.GEMINI_API_KEY ?? '',
    geminiModel: overrides.GEMINI_MODEL ?? process.env.GEMINI_MODEL ?? 'gemini-2.0-flash',
    groqApiKey: overrides.GROQ_API_KEY ?? process.env.GROQ_API_KEY ?? '',
    groqModel: overrides.GROQ_MODEL ?? process.env.GROQ_MODEL ?? 'llama-3.1-8b-instant',
    openRouterApiKey: overrides.OPENROUTER_API_KEY ?? process.env.OPENROUTER_API_KEY ?? '',
    openRouterModel: overrides.OPENROUTER_MODEL ?? process.env.OPENROUTER_MODEL ?? 'openrouter/free',
    demoBallIntervalMs: Number(overrides.DEMO_BALL_INTERVAL_MS ?? process.env.DEMO_BALL_INTERVAL_MS ?? 2500),
    enableDemoLoop: String(overrides.ENABLE_DEMO_LOOP ?? process.env.ENABLE_DEMO_LOOP ?? 'true') !== 'false',
    adminEmail: overrides.ADMIN_EMAIL ?? process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.live',
    adminPassword: overrides.ADMIN_PASSWORD ?? process.env.ADMIN_PASSWORD ?? 'AdminPass123!',
    adminName: overrides.ADMIN_NAME ?? process.env.ADMIN_NAME ?? 'Match Referee',
    fanEmail: overrides.FAN_EMAIL ?? process.env.FAN_EMAIL ?? 'fan@krikbuzz.live',
    fanPassword: overrides.FAN_PASSWORD ?? process.env.FAN_PASSWORD ?? 'FanPass123!',
    fanName: overrides.FAN_NAME ?? process.env.FAN_NAME ?? 'Aryan Fan',
    instanceId: overrides.INSTANCE_ID ?? process.env.INSTANCE_ID ?? `krikbuzz-${process.pid}`
  };
}
