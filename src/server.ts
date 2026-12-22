import { randomUUID } from "node:crypto";
import { PI_WEB_HOST_PI_SESSION_EVENTS_CAPABILITY } from "@jmfederico/pi-web/server-plugin-api";
import type { PiWebHostPiSessionConnection, PiWebHostPiSessionEventsV1, PiWebServerPlugin, ServerPluginPeerChannel, ServerPluginPeerChannelOpenContext } from "@jmfederico/pi-web/server-plugin-api";
import { AUDIO_IDLE_MS, FINISH_MS, PcmSequence, REPLY, REQUEST, START_MS, control, fields, isCode, transcript } from "./bridge-protocol.ts";
import type { ErrorCode, Response } from "./bridge-protocol.ts";

function dictate(ctx: ServerPluginPeerChannelOpenContext, events: PiWebHostPiSessionEventsV1, lifetime: AbortSignal): ServerPluginPeerChannel {
  const { signal } = ctx;
  if (signal.aborted || lifetime.aborted) throw new Error("session_unavailable");
  if (ctx.operation !== "dictate" || !fields(ctx.input, "sessionId") || typeof ctx.input.sessionId !== "string"
    || !ctx.input.sessionId.trim() || ctx.input.sessionId !== ctx.input.sessionId.trim() || ctx.input.sessionId.length > 512) throw new Error("invalid_request");
  const selection = { projectId: ctx.project.id, workspaceId: ctx.workspace.id, sessionId: ctx.input.sessionId };
  const streamId = randomUUID();
  const sequence = new PcmSequence();
  let phase: "idle" | "opening" | "ready" | "finishing" | "closed" = "idle";
  let connection: PiWebHostPiSessionConnection | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let resolveClosed!: () => void;
  const closed = new Promise<void>(resolve => { resolveClosed = resolve; });
  const cancel = () => end();
  const disconnected = () => fail("session_unavailable");
  const arm = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => fail("timeout"), ms); timer.unref(); };
  function end(final?: Response) {
    if (phase === "closed") return;
    phase = "closed";
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    lifetime.removeEventListener("abort", cancel);
    if (connection) {
      connection.signal.removeEventListener("abort", disconnected);
      if (!connection.signal.aborted) {
        try { connection.emit(REQUEST, { streamId, frame: { type: "cancel" } }); } catch { /* Disconnected. Native deadline also releases the provider. */ }
      }
      try { connection.close(); } catch { /* Already revoked. */ }
    }
    try { if (final && !signal.aborted && !lifetime.aborted) ctx.send(final); } catch { /* Closed channel; never replay a terminal frame. */ }
    resolveClosed();
  }
  function fail(code: ErrorCode) { end({ type: "error", code }); }
  function reply(value: unknown) {
    if (phase === "closed" || !fields(value, "streamId", "frame") || value.streamId !== streamId) return;
    const frame = value.frame;
    if (fields(frame, "type", "code") && frame.type === "error" && isCode(frame.code)) return fail(frame.code);
    if (phase === "opening" && control(frame, "ready")) {
      phase = "ready"; arm(AUDIO_IDLE_MS);
      try { ctx.send({ type: "ready" }); } catch { cancel(); }
    } else if (phase === "finishing" && fields(frame, "type", "text") && frame.type === "result" && transcript(frame.text)) {
      end({ type: "result", text: frame.text });
    } else fail("session_unavailable");
  }
  async function connect() {
    try {
      // connect addresses an already-hosted conversation; it cannot start or resume one.
      const opened = await events.connect(selection);
      if (phase !== "opening") { opened.close(); return; }
      connection = opened;
      if (opened.signal.aborted) return disconnected();
      opened.signal.addEventListener("abort", disconnected, { once: true });
      opened.on(REPLY, reply);
      opened.emit(REQUEST, { streamId, frame: { type: "start" } });
    } catch { fail("session_unavailable"); }
  }
  signal.addEventListener("abort", cancel, { once: true });
  lifetime.addEventListener("abort", cancel, { once: true });
  arm(START_MS);
  return {
    closed, close: cancel,
    receive(frame, invocation) {
      if (signal.aborted || invocation.aborted) return cancel();
      if (phase === "closed") return;
      if (phase === "idle" && control(frame, "start")) {
        phase = "opening"; arm(START_MS); void connect(); return;
      }
      if (phase !== "ready" || !connection) return fail("invalid_request");
      const chunk = sequence.accept(frame);
      if ("error" in chunk) return fail(chunk.error);
      if ("finish" in chunk) { phase = "finishing"; arm(FINISH_MS); }
      else arm(AUDIO_IDLE_MS);
      try { connection.emit(REQUEST, { streamId, frame }); } catch { fail("session_unavailable"); }
    },
  };
}

export default {
  apiVersion: 3, name: "Cloud dictation", requires: [PI_WEB_HOST_PI_SESSION_EVENTS_CAPABILITY],
  activate(host) {
    let events: PiWebHostPiSessionEventsV1 | undefined;
    // Register before the host creates the session-events capability. A
    // dependent AbortSignal.any listener runs after direct host listeners,
    // by which time the connection needed to send cancel is already revoked.
    const lifetime = new AbortController();
    const shutdown = () => { lifetime.abort(); events = undefined; };
    if (host.lifetimeSignal.aborted) shutdown();
    else host.lifetimeSignal.addEventListener("abort", shutdown, { once: true });
    return {
      start({ capabilities }) {
        lifetime.signal.throwIfAborted();
        events = capabilities.resolve(PI_WEB_HOST_PI_SESSION_EVENTS_CAPABILITY);
      },
      peer: { openChannel(ctx) {
        if (!events) throw new Error("session_unavailable");
        return dictate(ctx, events, lifetime.signal);
      } },
      dispose() {
        host.lifetimeSignal.removeEventListener("abort", shutdown);
        shutdown();
      },
    };
  },
} satisfies PiWebServerPlugin;
