import { useEffect, useRef, useState, useCallback } from 'react';

/**
 * Reconnecting WebSocket client that tracks highest seen `seq` for a match
 * and sends `?matchId=<id>&since=<lastSeq>` on every reconnect so no delivery is missed.
 */
export function useMatchSocket({
  matchId,
  initialSeq = 0,
  enabled = true,
  onBall,
  onCommentary,
  onChat,
  onOverScored,
  onInningsSummary,
  onWicketAlert,
  onMatchReset
}) {
  const [connectionState, setConnectionState] = useState('connecting');
  const [reconnectCount, setReconnectCount] = useState(0);
  const highestSeqRef = useRef(initialSeq);
  const wsRef = useRef(null);
  const retryTimerRef = useRef(null);
  const attemptRef = useRef(0);
  const manualClosedRef = useRef(false);

  const callbacksRef = useRef({
    onBall,
    onCommentary,
    onChat,
    onOverScored,
    onInningsSummary,
    onWicketAlert,
    onMatchReset
  });
  callbacksRef.current = {
    onBall,
    onCommentary,
    onChat,
    onOverScored,
    onInningsSummary,
    onWicketAlert,
    onMatchReset
  };

  useEffect(() => {
    if (initialSeq > highestSeqRef.current) {
      highestSeqRef.current = initialSeq;
    }
  }, [initialSeq]);

  const setBaselineSeq = useCallback((seq) => {
    if (Number.isFinite(seq) && seq >= 0) {
      highestSeqRef.current = seq;
    }
  }, []);

  const connectNow = useCallback(() => {
    if (!enabled || !matchId) return;
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const since = highestSeqRef.current || 0;
    const url = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
    setConnectionState(attemptRef.current > 0 ? 'reconnecting' : 'connecting');

    const socket = new WebSocket(url);
    wsRef.current = socket;

    socket.onopen = () => {
      attemptRef.current = 0;
      setConnectionState('live');
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'ball') {
          if (Number(msg.seq) > highestSeqRef.current) {
            highestSeqRef.current = Number(msg.seq);
          }
          callbacksRef.current.onBall?.(msg);
        } else if (msg.type === 'commentary') {
          callbacksRef.current.onCommentary?.(msg);
        } else if (msg.type === 'chat') {
          callbacksRef.current.onChat?.(msg.message);
        } else if (msg.type === 'over_scored') {
          callbacksRef.current.onOverScored?.(msg);
        } else if (msg.type === 'innings_summary') {
          callbacksRef.current.onInningsSummary?.(msg);
        } else if (msg.type === 'wicket_alert') {
          callbacksRef.current.onWicketAlert?.(msg);
        } else if (msg.type === 'match_reset') {
          callbacksRef.current.onMatchReset?.(msg);
        }
      } catch {
        // ignore malformed frame
      }
    };

    socket.onclose = () => {
      wsRef.current = null;
      if (manualClosedRef.current) return;
      if (!navigator.onLine) {
        setConnectionState('offline');
      } else {
        setConnectionState('reconnecting');
      }
      const delay = Math.min(8000, 500 * Math.pow(2, attemptRef.current));
      attemptRef.current += 1;
      setReconnectCount((c) => c + 1);
      retryTimerRef.current = setTimeout(() => {
        connectNow();
      }, delay);
    };

    socket.onerror = () => {
      socket.close();
    };
  }, [enabled, matchId]);

  useEffect(() => {
    manualClosedRef.current = false;
    highestSeqRef.current = initialSeq;
    attemptRef.current = 0;
    connectNow();

    const handleOnline = () => {
      attemptRef.current = 0;
      clearTimeout(retryTimerRef.current);
      connectNow();
    };
    const handleOffline = () => {
      setConnectionState('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      manualClosedRef.current = true;
      clearTimeout(retryTimerRef.current);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
    };
  }, [matchId, enabled, connectNow]);

  const simulateReconnect = useCallback(() => {
    if (wsRef.current) {
      attemptRef.current = 1;
      wsRef.current.close();
    } else {
      connectNow();
    }
  }, [connectNow]);

  return {
    connectionState,
    reconnectCount,
    highestSeqRef,
    setBaselineSeq,
    simulateReconnect
  };
}
