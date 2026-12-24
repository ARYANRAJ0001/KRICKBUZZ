import { createServerInstance } from './app.js';

const instance = await createServerInstance();
const { port } = await instance.start();

console.log(
  `Krikbuzz Live server running on http://localhost:${port} (bus=${instance.bus.getMode()}, demoLoop=${instance.simulator.isDemoRunning()})`
);

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down Krikbuzz Live cleanly...`);
  await instance.stop();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
