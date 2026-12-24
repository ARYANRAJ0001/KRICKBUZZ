import { EventEmitter } from 'node:events';
import Redis from 'ioredis';

const CHANNEL_NAME = 'krikbuzz:match:events';

/**
 * Abstracts realtime event fan-out using Redis Pub/Sub across instances when configured,
 * or zero-dependency in-process EventEmitter when running single-node.
 */
export async function createRealtimeBus({ redisUrl = '', instanceId = 'local' } = {}) {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);

  let mode = 'memory';
  let pub = null;
  let sub = null;

  if (redisUrl) {
    pub = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableReadyCheck: true
    });
    sub = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableReadyCheck: true
    });

    pub.on('error', () => {
      // Errors are surfaced on connect or logged cleanly without crashing event loop.
    });
    sub.on('error', () => {
      // Errors are surfaced on connect or logged cleanly without crashing event loop.
    });

    await pub.connect();
    await sub.connect();

    sub.on('message', (channel, raw) => {
      if (channel !== CHANNEL_NAME) return;
      try {
        const parsed = JSON.parse(raw);
        emitter.emit('match_event', parsed);
      } catch {
        // Ignore malformed pub/sub messages.
      }
    });

    await sub.subscribe(CHANNEL_NAME);
    mode = 'redis';
  }

  async function publish(matchId, payload) {
    const envelope = {
      originInstanceId: instanceId,
      matchId,
      payload,
      publishedAt: Date.now()
    };
    if (mode === 'redis' && pub) {
      await pub.publish(CHANNEL_NAME, JSON.stringify(envelope));
    } else {
      emitter.emit('match_event', envelope);
    }
  }

  function subscribe(handler) {
    emitter.on('match_event', handler);
    return () => emitter.off('match_event', handler);
  }

  async function close() {
    if (sub) {
      try {
        await sub.unsubscribe(CHANNEL_NAME);
        await sub.quit();
      } catch {
        sub.disconnect();
      }
    }
    if (pub) {
      try {
        await pub.quit();
      } catch {
        pub.disconnect();
      }
    }
    emitter.removeAllListeners();
  }

  return {
    getMode: () => mode,
    getPublishClient: () => pub,
    publish,
    subscribe,
    close
  };
}
