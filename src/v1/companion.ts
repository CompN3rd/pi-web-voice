import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { AUDIO_IDLE_MS, FINISH_MS, PcmSequence, REPLY, REQUEST, START_MS, control, fields, transcript } from "./bridge-protocol.ts";
import type { ErrorCode, Response } from "./bridge-protocol.ts";
import { openProvider } from "./provider.ts";

type Provider = Awaited<ReturnType<typeof openProvider>>;
interface Stream {
  id: string;
  nativeSessionId: string;
  abort: AbortController;
  sequence: PcmSequence;
  phase: "opening" | "ready" | "finishing";
  provider?: Provider;
  timer?: ReturnType<typeof setTimeout>;
}
function release(provider?: Provider) {
  try { provider?.close(); } catch { /* No provider diagnostics go on the bus. */ }
}

export function registerDictation(pi: ExtensionAPI, open: typeof openProvider): void {
  let context: ExtensionContext | undefined;
  let active: Stream | undefined;
  function reply(streamId: string, frame: Response) {
    try { pi.events.emit(REPLY, { streamId, frame }); return true; } catch { return false; }
  }
  function stop(s: Stream, final?: Response) {
    if (s !== active) return;
    active = undefined;
    clearTimeout(s.timer);
    s.abort.abort();
    release(s.provider);
    if (final) reply(s.id, final);
  }
  function fail(s: Stream, code: ErrorCode) { stop(s, { type: "error", code }); }
  function arm(s: Stream, ms: number) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => fail(s, "timeout"), ms);
    s.timer.unref();
  }
  function current(s: Stream) {
    if (active !== s) return false;
    if (context?.sessionManager.getSessionId() === s.nativeSessionId) return true;
    fail(s, "session_unavailable"); return false;
  }
  async function begin(s: Stream, ctx: ExtensionContext) {
    try {
      const provider = await open(ctx, s.abort.signal, () => fail(s, "provider_failed"));
      if (!current(s)) { release(provider); return; }
      s.provider = provider; s.phase = "ready"; arm(s, AUDIO_IDLE_MS);
      if (!reply(s.id, { type: "ready" })) stop(s);
    } catch { fail(s, "provider_failed"); }
  }
  async function finish(s: Stream, provider: Provider) {
    try {
      const text = await provider.finish();
      if (!current(s)) return;
      if (!transcript(text)) return fail(s, "provider_failed");
      stop(s, { type: "result", text });
    } catch { fail(s, "provider_failed"); }
  }
  function replace(next?: ExtensionContext) {
    context = next;
    if (active) fail(active, "session_unavailable");
  }
  pi.on("session_start", (_event, ctx) => replace(ctx));
  pi.on("session_tree", (_event, ctx) => replace(ctx));
  pi.on("session_shutdown", () => replace());
  pi.events.on(REQUEST, data => {
    if (!fields(data, "streamId", "frame") || typeof data.streamId !== "string"
      || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(data.streamId)) return;
    const { streamId, frame } = data;
    const s = active;
    if (control(frame, "start")) {
      if (s?.id === streamId) return fail(s, "invalid_request");
      if (!context || s) { reply(streamId, { type: "error", code: s ? "busy" : "session_unavailable" }); return; }
      const stream: Stream = { id: streamId, nativeSessionId: context.sessionManager.getSessionId(), abort: new AbortController(), sequence: new PcmSequence(), phase: "opening" };
      active = stream; arm(stream, START_MS); void begin(stream, context); return;
    }
    if (!s || s.id !== streamId || !current(s)) return;
    if (control(frame, "cancel")) return stop(s);
    if (s.phase !== "ready" || !s.provider) return fail(s, "invalid_request");
    const chunk = s.sequence.accept(frame);
    if ("error" in chunk) return fail(s, chunk.error);
    if ("finish" in chunk) {
      s.phase = "finishing"; arm(s, FINISH_MS); void finish(s, s.provider);
    } else {
      arm(s, AUDIO_IDLE_MS);
      try { s.provider.append(chunk.pcm); } catch { fail(s, "provider_failed"); }
    }
  });
}

export default function companion(pi: ExtensionAPI): void { registerDictation(pi, openProvider); }
