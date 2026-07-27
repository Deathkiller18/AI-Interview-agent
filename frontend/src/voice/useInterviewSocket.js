import { useCallback, useEffect, useRef, useState } from "react";
import { wsUrl } from "../api";

/** WebSocket client for the voice interview.
 *
 * Reconnects with backoff and re-sends `hello`, which makes the server replay
 * the full state + transcript -- so a dropped connection mid-interview resumes
 * instead of losing the conversation.
 */
export function useInterviewSocket(sessionId, onMessage) {
  const [connected, setConnected] = useState(false);
  const wsRef = useRef(null);
  const onMessageRef = useRef(onMessage);
  const attemptsRef = useRef(0);
  const closedRef = useRef(false);
  const retryRef = useRef(null);

  useEffect(() => {
    onMessageRef.current = onMessage;
  });

  useEffect(() => {
    if (!sessionId) return undefined;
    closedRef.current = false;

    const connect = () => {
      if (closedRef.current) return;
      const ws = new WebSocket(wsUrl(sessionId));
      wsRef.current = ws;

      ws.onopen = () => {
        attemptsRef.current = 0;
        setConnected(true);
        // Ask for a fresh state snapshot; on a reconnect this restores the
        // transcript we may have missed while offline.
        ws.send(JSON.stringify({ type: "hello" }));
      };

      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        onMessageRef.current?.(msg);
      };

      ws.onclose = () => {
        setConnected(false);
        wsRef.current = null;
        if (closedRef.current) return;
        const delay = Math.min(8000, 500 * 2 ** attemptsRef.current++);
        retryRef.current = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      };
    };

    connect();

    return () => {
      closedRef.current = true;
      if (retryRef.current) clearTimeout(retryRef.current);
      try {
        wsRef.current?.close();
      } catch {
        /* ignore */
      }
      wsRef.current = null;
    };
  }, [sessionId]);

  const send = useCallback((msg) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }, []);

  return { connected, send };
}
