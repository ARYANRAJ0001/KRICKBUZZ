import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { ROOT_DIR, loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { seedDatabase } from './db/seed.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createAiService } from './services/ai.js';
import { createRealtimeBus } from './services/bus.js';
import { createRateLimiter } from './services/rateLimiter.js';
import { createSimulatorService } from './services/simulator.js';
import { attachWebSocketHub } from './ws/hub.js';
import { createAskRouter } from './routes/ask.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatRouter } from './routes/chat.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import { createPredictionsRouter } from './routes/predictions.js';

/**
 * Boots a complete self-contained Krikbuzz Live server instance (DB, Redis/memory bus, HTTP API, WS hub, simulator).
 * Exported as a factory so automated contract & multi-instance Redis tests can spawn isolated instances cleanly.
 */
export async function createServerInstance(overrides = {}) {
  const config = loadConfig(overrides);
  const db = openDatabase(config.dbPath);
  seedDatabase(db, config);

  const bus = await createRealtimeBus({
    redisUrl: config.redisUrl,
    instanceId: config.instanceId
  });
  const ai = createAiService(config);
  const rateLimiter = createRateLimiter({ limit: 5, windowMs: 10000, redis: bus.getPublishClient() });
  const auth = createAuthMiddleware({ db, jwtSecret: config.jwtSecret });
  const simulator = createSimulatorService({ db, bus, ai, config });

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  const httpServer = http.createServer(app);
  const wsHub = attachWebSocketHub({ server: httpServer, db, bus });

  app.use('/api', createHealthRouter({ bus, wsHub, simulator, config }));
  app.use('/api/auth', createAuthRouter({ db, config, auth }));
  app.use('/api/matches', createMatchesRouter({ db, auth, simulator }));
  app.use('/api/matches', createPredictionsRouter({ db, auth }));
  app.use('/api/matches', createChatRouter({ db, auth, bus, ai, rateLimiter }));
  app.use('/api/matches', createAskRouter({ db, auth, ai }));

  const clientDistDir = path.join(ROOT_DIR, 'client', 'dist');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
        return next();
      }
      return res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  // Centralized error handler returning clean JSON without leaking internals.
  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    const message = err.message || 'Internal server error';
    res.status(status).json({ error: message });
  });

  async function start() {
    await new Promise((resolve) => {
      httpServer.listen(config.port, config.host, resolve);
    });
    const addr = httpServer.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : config.port;
    if (config.enableDemoLoop) {
      simulator.startDemoLoop();
    }
    return {
      port: actualPort,
      baseUrl: `http://127.0.0.1:${actualPort}`,
      wsUrl: `ws://127.0.0.1:${actualPort}/ws`
    };
  }

  async function stop() {
    simulator.stopDemoLoop();
    await wsHub.close();
    await bus.close();
    await new Promise((resolve) => httpServer.close(resolve));
    db.close();
  }

  return {
    app,
    httpServer,
    db,
    bus,
    ai,
    simulator,
    wsHub,
    config,
    start,
    stop
  };
}
