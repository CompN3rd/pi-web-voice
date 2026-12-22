import { createRequire } from "node:module";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { CodexVoiceAuth } from "./luan/auth.js";
import { CodexDictationTranscriber } from "./luan/dictation/transcriber.js";
import type { WebSocketLike } from "./luan/transport.js";

const require = createRequire(import.meta.url);
const CODEX = "openai-codex";
const BACKEND = "https://chatgpt.com/backend-api";
const TRANSCRIPTION = "wss://api.openai.com/v1/realtime?intent=transcription";
// Bound unsent WebSocket data, not the total audio streamed to the provider.
const MAX_SOCKET_BACKLOG_BYTES = 1024 * 1024;

interface Socket {
  readonly bufferedAmount: number;
  on(event: "open" | "close" | "error", listener: () => void): void;
  off(event: "close" | "error", listener: () => void): void;
  emit(event: "error", error: Error): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  send(text: string, callback: (error?: Error) => void): void;
  removeAllListeners(): void;
  terminate(): void;
}
interface Provider {
  append(pcm: Uint8Array): void;
  finish(): Promise<string>;
  close(): void;
}

async function codexAuth(ctx: ExtensionContext): Promise<CodexVoiceAuth> {
  const registry = ctx.modelRegistry;
  const provider = registry.getProvider(CODEX);
  const status = registry.getProviderAuthStatus(CODEX);
  // The SDK exposes the built-in backend root on the provider, not necessarily on the credential.
  // Status is a snapshot: a fresh login can postdate this session. Reject
  // known overrides, but let getProviderAuth resolve a missing snapshot.
  if ((status.configured && status.source !== "stored") || registry.getRegisteredProviderIds().includes(CODEX)
    || provider?.id !== CODEX || (provider.baseUrl !== BACKEND && provider.baseUrl !== `${BACKEND}/codex`)) throw new Error();
  const sessionId = ctx.sessionManager.getSessionId();
  const result = await registry.getProviderAuth(CODEX);
  // Pi also returns ordinary API keys in auth.apiKey. Require the OAuth resolution itself.
  if (result?.source !== "OAuth") throw new Error();
  const { baseUrl, apiKey: token } = result.auth;
  if (baseUrl !== undefined && baseUrl !== `${BACKEND}/codex` && baseUrl !== `${BACKEND}/codex/`) throw new Error();
  if (!token || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw new Error();
  const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
  const account: unknown = claims?.["https://api.openai.com/auth"]?.chatgpt_account_id;
  if (typeof account !== "string" || !/^[\w-]{1,128}$/.test(account)) throw new Error();
  // Never forward configured provider headers or environment values to the audio endpoint.
  const headers = new Headers({
    authorization: `Bearer ${token}`,
    "chatgpt-account-id": account,
    originator: "pi",
    "x-session-id": sessionId,
    "user-agent": "pi-web-voice",
  });
  return { headers, baseUrl: `${BACKEND}/codex`, officialCodex: true };
}

function connect(url: string, headers: Headers, signal: AbortSignal, timeoutMs: number): Promise<WebSocketLike> {
  return new Promise((resolve, reject) => {
    if (signal.aborted || url !== TRANSCRIPTION) throw new Error();
    const { WebSocket } = require("ws") as { WebSocket: new (url: string, options: object) => Socket };
    const socket = new WebSocket(url, {
      headers: Object.fromEntries(headers), handshakeTimeout: timeoutMs, maxPayload: 72 * 1024,
      followRedirects: false, perMessageDeflate: false,
    });
    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      signal.removeEventListener("abort", cancel);
      socket.removeAllListeners();
      // Terminating a connecting ws can emit an asynchronous error.
      socket.on("error", () => {});
      try { socket.terminate(); } catch { /* Already disconnected. */ }
    }
    function cancel() { close(); reject(new Error()); }
    signal.addEventListener("abort", cancel, { once: true });
    socket.on("error", cancel);
    socket.on("close", cancel);
    socket.on("open", () => {
      signal.removeEventListener("abort", cancel);
      resolve({
        close,
        addEventListener(type, listener) {
          if (closed) throw new Error();
          socket.addEventListener(type, type !== "message" ? listener : event => {
            // pi-voice 0.1.0 handles generic errors but does not recognize the
            // distinct terminal ASR failure. Normalize it before a late final.
            if (event && typeof event === "object" && "data" in event && typeof event.data === "string") {
              let kind: unknown;
              try { kind = JSON.parse(event.data)?.type; } catch { /* upstream rejects invalid JSON */ }
              if (kind === "conversation.item.input_audio_transcription.failed" || kind === "input_audio_transcription.failed") {
                return listener({ data: '{"type":"error"}' });
              }
            }
            listener(event);
          });
          // Cover disconnects until the transcriber installs its own listeners.
          if (type === "error" || type === "close") socket.off(type, cancel);
        },
        send(data) {
          if (socket.bufferedAmount + Buffer.byteLength(data) > MAX_SOCKET_BACKLOG_BYTES) throw new Error();
          socket.send(data, error => { if (error && !closed) socket.emit("error", error); });
        },
      });
    });
  });
}

export async function openProvider(ctx: ExtensionContext, signal: AbortSignal, fail: () => void): Promise<Provider> {
  if (signal.aborted) throw new Error("Dictation cancelled");
  const opening = Promise.withResolvers<Provider>();
  let phase: "opening" | "recording" | "finishing" = "opening";
  let stopped: Error | undefined;
  const deadline = setTimeout(failed, 10_000);
  const transcriber = new CodexDictationTranscriber({ onError: failed, onStatus() {} }, connect);

  function stop(cancelled: boolean) {
    if (stopped) return;
    stopped = new Error(cancelled ? "Dictation cancelled" : "Codex dictation failed");
    clearTimeout(deadline);
    signal.removeEventListener("abort", close);
    void transcriber.close();
    if (phase === "opening") opening.reject(stopped);
    else if (phase === "recording" && !cancelled) fail();
  }
  function close() { stop(true); }
  function failed() { stop(false); }
  function append(pcm: Uint8Array) {
    if (stopped || phase !== "recording" || !pcm.byteLength) return;
    if (pcm.byteLength % 2) return failed();
    try { transcriber.append(Buffer.from(pcm)); } catch { failed(); }
  }
  async function finish(): Promise<string> {
    if (stopped || phase !== "recording") throw new Error("Dictation not recording");
    phase = "finishing";
    try {
      const text = await transcriber.finish().catch(() => undefined);
      if (stopped) throw stopped;
      if (!text) throw new Error("Codex dictation failed");
      return text;
    } finally { close(); }
  }

  signal.addEventListener("abort", close, { once: true });
  void codexAuth(ctx).then(async auth => {
    if (stopped) return;
    await transcriber.start(auth);
    if (stopped) return;
    phase = "recording";
    clearTimeout(deadline);
    opening.resolve({ append, finish, close });
  }).catch(failed);
  return opening.promise;
}
