import { Router } from 'express';

/**
 * Health check routes: /api/health returns strict { status: "ok" } contract.
 */
export function createHealthRouter({ bus, wsHub, simulator, config }) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  router.get('/health/details', (_req, res) => {
    res.json({
      status: 'ok',
      instanceId: config.instanceId,
      busMode: bus.getMode(),
      wsStats: wsHub ? wsHub.getStats() : { totalClients: 0, byMatch: {} },
      demoLoopRunning: simulator.isDemoRunning()
    });
  });

  return router;
}
