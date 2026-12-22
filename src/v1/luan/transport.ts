// Compatibility surface for the pinned upstream transcriber. The companion
// injects a bounded socket factory; never fall back to another transport.
export interface WebSocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
}
export async function connectWebSocket(_url: string, _headers: Headers, _signal: AbortSignal,
  _timeoutMs: number, _env?: Record<string, string>): Promise<WebSocketLike> {
  throw new Error("Missing dictation connector");
}
export function closeWebSocketSilently(socket: WebSocketLike) {
  try { socket.close(); } catch { /* disconnected */ }
}
export function extractWebSocketError(_event: unknown) {
  return new Error("Voice connection failed");
}
