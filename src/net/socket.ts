import { WS_PATH } from '../../shared/protocol';

export interface Socket {
  send(data: string): void;
  close(): void;
}

export interface SocketEvents {
  open(): void;
  message(data: string): void;
  closed(): void;
}

/** How the client reaches the server; tests connect it to a server in the same process. */
export type OpenSocket = (events: SocketEvents) => Socket;

/**
 * The game server's address: the one the page came from, or VITE_SERVER_URL for clients hosted
 * elsewhere (static hosting, the phone apps).
 */
export function serverUrl(configured: string | undefined, page: { protocol: string; host: string }): string {
  const base = configured?.trim() || `${page.protocol}//${page.host}`;
  return base.replace(/\/+$/, '').replace(/^http/, 'ws') + WS_PATH;
}

export const openWebSocket: OpenSocket = events => {
  const ws = new WebSocket(serverUrl(import.meta.env.VITE_SERVER_URL, location));
  ws.onopen = () => events.open();
  ws.onmessage = e => events.message(String(e.data));
  ws.onclose = () => events.closed();
  return {
    send: data => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    },
    close: () => ws.close(),
  };
};
