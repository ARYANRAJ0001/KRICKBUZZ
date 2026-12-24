import { WebSocketServer, WebSocket } from 'ws';
import { serializeBall } from '../db/database.js';

/**
 * Attaches a native 'ws' WebSocket hub on /ws?matchId=<id>&since=<seq>.
 * Guarantees race-free ordered replay of missed balls BEFORE forwarding live balls.
 */
export function attachWebSocketHub({ server, db, bus }) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  const clientsByMatch = new Map();
  const findMatchStmt = db.prepare('SELECT id FROM matches WHERE id = ?');
  const getMissedBallsStmt = db.prepare(
    'SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC'
  );

  function addClient(client) {
    let set = clientsByMatch.get(client.matchId);
    if (!set) {
      set = new Set();
      clientsByMatch.set(client.matchId, set);
    }
    set.add(client);
  }

  function removeClient(client) {
    const set = clientsByMatch.get(client.matchId);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) {
      clientsByMatch.delete(client.matchId);
    }
  }

  function sendRaw(client, encoded) {
    if (client.ws.readyState !== WebSocket.OPEN) return;
    // Drop extremely backpressured slow consumers safely without blocking healthy peers.
    if (client.ws.bufferedAmount > 2 * 1024 * 1024) return;
    client.ws.send(encoded);
  }

  function deliverLiveEvent(client, payload, encoded) {
    if (client.replaying) {
      client.pendingLiveBuffer.push({ payload, encoded });
      return;
    }
    if (payload.type === 'ball') {
      const seqNum = Number(payload.seq);
      if (seqNum <= client.lastBallSeq) return;
      client.lastBallSeq = seqNum;
    }
    sendRaw(client, encoded);
  }

  const unsubscribeBus = bus.subscribe(({ matchId, payload }) => {
    const set = clientsByMatch.get(matchId);
    if (!set || set.size === 0) return;
    const encoded = JSON.stringify(payload);
    for (const client of set) {
      deliverLiveEvent(client, payload, encoded);
    }
  });

  wss.on('connection', (ws, context) => {
    const { matchId, since, invalidMatch } = context;

    if (invalidMatch) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'error', error: `Match '${matchId}' not found` }));
      }
      ws.close(4004, 'Match not found');
      return;
    }

    const client = {
      ws,
      matchId,
      lastBallSeq: since,
      replaying: true,
      pendingLiveBuffer: [],
      isAlive: true
    };

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      removeClient(client);
    });

    ws.on('error', () => {
      removeClient(client);
    });

    // 1. Register subscriber first so concurrent live balls queue into pendingLiveBuffer.
    addClient(client);

    // 2. Synchronously replay all persisted balls strictly after `since` in ascending seq order.
    const missedRows = getMissedBallsStmt.all(matchId, since);
    for (const row of missedRows) {
      const ball = serializeBall(row);
      if (ball.seq > client.lastBallSeq) {
        client.lastBallSeq = ball.seq;
        sendRaw(client, JSON.stringify(ball));
      }
    }

    // 3. Drain any live events emitted while DB replay was executing, deduplicating by seq.
    while (client.pendingLiveBuffer.length > 0) {
      const { payload, encoded } = client.pendingLiveBuffer.shift();
      if (payload.type === 'ball') {
        const seqNum = Number(payload.seq);
        if (seqNum <= client.lastBallSeq) continue;
        client.lastBallSeq = seqNum;
      }
      sendRaw(client, encoded);
    }

    // 4. Transition smoothly into live streaming.
    client.replaying = false;
  });

  function handleUpgrade(request, socket, head) {
    let parsedUrl;
    try {
      parsedUrl = new URL(request.url, 'http://localhost');
    } catch {
      socket.destroy();
      return;
    }

    if (parsedUrl.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const matchId = parsedUrl.searchParams.get('matchId') || 'demo';
    const sinceParam = parsedUrl.searchParams.get('since');
    const parsedSince = sinceParam !== null && sinceParam !== '' ? Number(sinceParam) : 0;
    const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;
    const matchExists = Boolean(findMatchStmt.get(matchId));

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, { matchId, since, invalidMatch: !matchExists });
    });
  }

  server.on('upgrade', handleUpgrade);

  const heartbeatInterval = setInterval(() => {
    for (const set of clientsByMatch.values()) {
      for (const client of set) {
        if (!client.isAlive) {
          removeClient(client);
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, 25000);
  heartbeatInterval.unref?.();

  function getStats() {
    let totalClients = 0;
    const byMatch = {};
    for (const [mId, set] of clientsByMatch.entries()) {
      byMatch[mId] = set.size;
      totalClients += set.size;
    }
    return { totalClients, byMatch };
  }

  async function close() {
    clearInterval(heartbeatInterval);
    unsubscribeBus();
    server.off('upgrade', handleUpgrade);
    for (const set of clientsByMatch.values()) {
      for (const client of set) {
        try {
          client.ws.terminate();
        } catch {
          // Ignore close errors during shutdown.
        }
      }
    }
    clientsByMatch.clear();
    await new Promise((resolve) => wss.close(resolve));
  }

  return { getStats, close };
}
