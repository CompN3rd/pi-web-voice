import assert from "node:assert/strict";
import test from "node:test";
import type { TestContext } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { PI_WEB_HOST_PI_SESSION_EVENTS_CAPABILITY } from "@jmfederico/pi-web/server-plugin-api";
import type { JsonValue, PiWebHostPiSessionEventsV1, PiWebHostPiSessionSelection, ServerPluginActivationContext, ServerPluginPeerChannelOpenContext, ServerPluginStartContext } from "@jmfederico/pi-web/server-plugin-api";
import { AUDIO_IDLE_MS, FINISH_MS, REPLY, REQUEST, START_MS } from "../src/v1/bridge-protocol.ts";
import plugin from "../src/v1/server.ts";
import { registerDictation } from "../src/v1/companion.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => { resolve = res; });
  return { promise, resolve };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const ready = { type: "ready" };
const error = (code: string) => ({ type: "error", code });
const audio = (seq = 0, pcm = "EjQ=") => ({ type: "audio", seq, pcm });
const finish = (seq = 1) => ({ type: "finish", seq });
function fixture(t: TestContext) {
  const opened = deferred<void>();
  const finished = deferred<string>();
  const connected = deferred<void>();
  const appends: number[][] = [];
  const signals: AbortSignal[] = [];
  const connections: AbortController[] = [];
  const selections: PiWebHostPiSessionSelection[] = [];
  let closes = 0, finishes = 0;
  let providerFail!: () => void;
  const throws = { append: false, connect: false, open: false, finish: false };
  const injected = () => new Error("sensitive raw diagnostic");
  const lifecycle = new Map<string, () => void>();
  const context = { sessionManager: { getSessionId: () => "native-id" } } as ExtensionContext;
  const events = new Map<string, Set<(v: unknown) => void>>();
  const emit = (key: string, value: unknown) => { for (const fn of [...events.get(key) ?? []]) fn(structuredClone(value)); };
  const on = (key: string, fn: (v: unknown) => void) => {
    const set = events.get(key) ?? new Set(); set.add(fn); events.set(key, set); return () => { set.delete(fn); };
  };
  // No prompt, tool, auth, persistence, logger, or dataDirectory interfaces in these fakes.
  registerDictation({ events: { emit, on }, on: (key: string, fn: Function) => lifecycle.set(key, () => fn({}, context)) } as unknown as ExtensionAPI,
    async (ctx, signal, fail) => {
      assert.equal(ctx, context); signals.push(signal); providerFail = fail;
      await opened.promise;
      if (throws.open) throw injected();
      return { append(pcm) { if (throws.append) throw injected(); appends.push([...pcm]); },
        async finish() { finishes++; if (throws.finish) throw injected(); return finished.promise; }, close() { closes++; } };
    });
  const event = (name: string) => lifecycle.get(name)!();
  event("session_start");
  const sessionEvents: PiWebHostPiSessionEventsV1 = { version: 1, async connect(selection) {
    selections.push(selection);
    await connected.promise;
    if (throws.connect || selection.sessionId !== "hosted") throw injected();
    const ctrl = new AbortController(); connections.push(ctrl);
    const listeners: (() => void)[] = [];
    return { signal: ctrl.signal, emit, on(key, fn) { const off = on(key, fn); listeners.push(off); return off; },
      close() { for (const off of listeners) off(); ctrl.abort(); } };
  } };
  const host = new AbortController();
  const activation = plugin.activate({ lifetimeSignal: host.signal } as ServerPluginActivationContext);
  // Pi Web creates the capability after activate, before start. Its direct
  // lifetime listener revokes every connection before native session shutdown.
  host.signal.addEventListener("abort", () => {
    for (const connection of connections) connection.abort();
  }, { once: true });
  assert.deepEqual(plugin.requires, [PI_WEB_HOST_PI_SESSION_EVENTS_CAPABILITY]);
  activation.start({ capabilities: { resolve(key: unknown) { assert.equal(key, PI_WEB_HOST_PI_SESSION_EVENTS_CAPABILITY); return sessionEvents; } } } as unknown as ServerPluginStartContext);
  t.after(() => { activation.dispose(); event("session_shutdown"); });
  function channel(input: JsonValue = { sessionId: "hosted" }, operation = "dictate") {
    const ctrl = new AbortController();
    const frames: JsonValue[] = [];
    const api = activation.peer.openChannel({ operation, input, signal: ctrl.signal, project: { id: "p", path: "/p", name: "p" }, workspace: { id: "w", projectId: "p", path: "/p", label: "w", isMain: true }, send: (frame: JsonValue) => { frames.push(frame); } } satisfies ServerPluginPeerChannelOpenContext);
    const send = (frame: JsonValue) => api.receive(frame, new AbortController().signal);
    return { frames, ctrl, send, close: () => api.close!({ code: 1000, reason: "", signal: ctrl.signal }), closed: api.closed! };
  }
  return { opened, finished, connected, channel, appends, event, emit, on, host, selections, connections, signals, throws,
    fail: () => providerFail(), get closes() { return closes; }, get finishes() { return finishes; },
    async start() { const c = channel(); connected.resolve(); opened.resolve(); c.send({ type: "start" }); await tick(); assert.deepEqual(c.frames, [ready]); return c; } };
}

test("dictate uses just the scoped hosted-session connection, opens only after start and delivers one ordered result", async t => {
  const f = fixture(t); const c = f.channel();
  f.connected.resolve(); await tick(); assert.deepEqual(f.selections, []);
  c.send({ type: "start" }); await tick();
  assert.deepEqual(f.selections, [{ projectId: "p", workspaceId: "w", sessionId: "hosted" }]);
  assert.deepEqual(c.frames, []); assert.equal(f.signals.length, 1);
  f.opened.resolve(); await tick(); assert.deepEqual(c.frames, [ready]);
  c.send(audio()); c.send(audio(1, "qrvM3Q==")); c.send(finish(2));
  assert.deepEqual(f.appends, [[0x12, 0x34], [0xaa, 0xbb, 0xcc, 0xdd]]); assert.equal(f.finishes, 1);
  f.finished.resolve(" editable draft "); await c.closed;
  c.send(finish(2)); assert.deepEqual(c.frames, [ready, { type: "result", text: " editable draft " }]);
  assert.equal(f.closes, 1); assert.ok(f.connections[0].signal.aborted);
});

test("open scope cannot be supplied in the browser payload and failed connection has no fallback", async t => {
  const f = fixture(t);
  const invalid: JsonValue[] = [{ sessionId: "hosted", projectId: "elsewhere" }, { sessionId: " hosted" }, { sessionId: "" }, null];
  for (const input of invalid) {
    assert.throws(() => f.channel(input), /^Error: invalid_request$/);
  }
  assert.throws(() => f.channel({ sessionId: "hosted" }, "prompt"), /^Error: invalid_request$/);
  const c = f.channel({ sessionId: "offline" }); c.send({ type: "start" }); f.connected.resolve(); await c.closed;
  assert.deepEqual(c.frames, [error("session_unavailable")]); assert.equal(f.selections.length, 1); assert.deepEqual(f.signals, []);
});

test("early, empty, malformed, noncanonical and out-of-order frames fail closed", async t => {
  const f = fixture(t);
  for (const bad of [audio(), finish(), { type: "start", key: "x" }]) {
    const c = f.channel(); c.send(bad); await c.closed; assert.deepEqual(c.frames, [error("invalid_request")]);
  }
  const early = f.channel(); early.send({ type: "start" }); early.send(audio()); f.connected.resolve(); await tick();
  assert.deepEqual(early.frames, [error("invalid_request")]); assert.deepEqual(f.signals, []);
  for (const bad of [audio(1), audio(-1), finish(0), audio(0.5), audio(0, ""), audio(0, "EjR="), audio(0, "-___"),
    audio(0, "Eg=="), audio(0, "EjQ"), audio(0, "EjQ=\n"), audio(0, "A".repeat(16_004)), { ...audio(), auth: "x" }, { type: "start" }]) {
    const c = await f.start(); c.send(bad); await c.closed; assert.deepEqual(c.frames, [ready, error("invalid_request")]);
  }
  assert.deepEqual(f.appends, []); assert.equal(f.finishes, 0);
  for (const bad of [audio(0), finish(0), finish(2)]) {
    const c = await f.start(); c.send(audio()); c.send(bad); await c.closed; assert.deepEqual(c.frames, [ready, error("invalid_request")]);
  }
});

test("both bridges stream 70 seconds of ordered PCM and wait for an explicit Finish", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t); const frame = Buffer.alloc(4_800).toString("base64");
  const c = await f.start();
  for (let seq = 0; seq < 700; seq++) { t.mock.timers.tick(100); c.send(audio(seq, frame)); }
  assert.deepEqual(c.frames, [ready]);
  assert.equal(f.appends.length, 700); assert.equal(f.finishes, 0);
  c.send(finish(700)); f.finished.resolve("long dictation"); await c.closed;
  assert.deepEqual(c.frames, [ready, { type: "result", text: "long dictation" }]);
  assert.equal(f.finishes, 1);
});

test("two channels cannot mix same-session audio, cancel another owner, or consume its replies", async t => {
  const f = fixture(t); const owner = await f.start(); const other = f.channel();
  other.send({ type: "start" }); await other.closed;
  assert.deepEqual(other.frames, [error("busy")]); assert.equal(f.signals.length, 1); assert.equal(f.closes, 0);
  const stale = "00000000-0000-0000-0000-000000000000";
  f.emit(REQUEST, { streamId: stale, frame: audio() }); f.emit(REQUEST, { streamId: stale, frame: { type: "cancel" } });
  f.emit(REPLY, { streamId: stale, frame: { type: "result", text: "wrong" } });
  assert.deepEqual(f.appends, []); assert.deepEqual(owner.frames, [ready]);
  owner.close(); await owner.closed; assert.equal(f.closes, 1);
});

test("cancel pending connect/open/finish disposes late resources and withholds stale frames", async t => {
  const f = fixture(t); const connecting = f.channel(); connecting.send({ type: "start" }); connecting.ctrl.abort();
  f.connected.resolve(); await tick(); assert.ok(f.connections[0].signal.aborted); assert.equal(f.signals.length, 0);
  const opening = f.channel(); opening.send({ type: "start" }); await tick(); opening.close(); await opening.closed;
  assert.ok(f.signals[0].aborted); f.opened.resolve(); await tick(); assert.equal(f.closes, 1);
  const finishing = await f.start(); finishing.send(audio()); finishing.send(finish()); finishing.ctrl.abort();
  f.finished.resolve("stale"); await tick(); assert.deepEqual(finishing.frames, [ready]); assert.equal(f.closes, 2);
  assert.deepEqual(opening.frames, []); assert.deepEqual(connecting.frames, []);
});

test("host shutdown cancels pending native authentication before session-event revocation", async t => {
  const f = fixture(t); const c = f.channel();
  f.connected.resolve(); c.send({ type: "start" }); await tick();
  assert.equal(f.signals[0].aborted, false);
  f.host.abort();
  assert.equal(f.signals[0].aborted, true);
  assert.ok(f.connections[0].signal.aborted);
  assert.throws(() => f.channel(), /session_unavailable/);
  f.opened.resolve(); await c.closed; await tick();
  assert.deepEqual(c.frames, []); assert.equal(f.closes, 1);
});

test("session lifecycle and host revocation release providers without leaking a late transcript", async t => {
  const f = fixture(t);
  for (const event of ["session_start", "session_tree", "session_shutdown"]) {
    const c = await f.start(); c.send(audio()); c.send(finish()); f.event(event); await c.closed;
    assert.deepEqual(c.frames, [ready, error("session_unavailable")]);
  }
  f.event("session_start"); const c = await f.start(); f.host.abort(); await c.closed;
  assert.deepEqual(c.frames, [ready]); assert.equal(f.closes, 4);
  f.finished.resolve("stale"); await tick();
});

test("provider errors only yield a fixed code; appended audio or raw diagnostics are never echoed", async t => {
  const f = fixture(t); f.throws.open = true; f.connected.resolve(); f.opened.resolve();
  const opening = f.channel(); opening.send({ type: "start" }); await opening.closed; assert.deepEqual(opening.frames, [error("provider_failed")]); f.throws.open = false;
  for (const phase of ["append", "finish", "async", "oversized-result"]) {
    const c = await f.start(); f.throws.append = phase === "append"; f.throws.finish = phase === "finish";
    c.send(audio()); if (phase === "async") f.fail(); else if (phase !== "append") c.send(finish());
    if (phase === "oversized-result") f.finished.resolve("X".repeat(16_001));
    await c.closed; assert.deepEqual(c.frames, [ready, error("provider_failed")]);
  }
});

test("native validation and server reply projection fail closed on invalid matching-stream events", async t => {
  const f = fixture(t); let id: string | undefined;
  f.on(REQUEST, v => { id = (v as { streamId: string }).streamId; });
  const a = await f.start(); f.emit(REQUEST, { streamId: id, frame: audio(1) }); await a.closed;
  assert.deepEqual(a.frames, [ready, error("invalid_request")]); assert.deepEqual(f.appends, []);
  const b = await f.start(); f.emit(REPLY, { streamId: id, frame: { type: "error", code: "raw diagnostic" } }); await b.closed;
  assert.deepEqual(b.frames, [ready, error("session_unavailable")]); assert.equal(f.closes, 2);
});

test("hosted connection loss closes the channel; native audio watchdog cleans up when cancel cannot reach it", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] }); const f = fixture(t); const c = await f.start();
  f.connections[0].abort(); await c.closed; assert.deepEqual(c.frames, [ready, error("session_unavailable")]);
  t.mock.timers.tick(AUDIO_IDLE_MS); assert.ok(f.signals[0].aborted); assert.equal(f.closes, 1);
});

test("startup, missing audio and final deadlines bound hung channels", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] }); const f = fixture(t);
  const idle = f.channel(); t.mock.timers.tick(START_MS); await idle.closed; assert.deepEqual(idle.frames, [error("timeout")]);
  const opening = f.channel(); opening.send({ type: "start" }); f.connected.resolve(); await tick();
  t.mock.timers.tick(START_MS); await opening.closed; assert.deepEqual(opening.frames, [error("timeout")]); assert.ok(f.signals[0].aborted);
  const capturing = await f.start(); t.mock.timers.tick(AUDIO_IDLE_MS - 1); capturing.send(audio()); t.mock.timers.tick(1);
  assert.deepEqual(capturing.frames, [ready]);
  t.mock.timers.tick(AUDIO_IDLE_MS - 1); await capturing.closed; assert.deepEqual(capturing.frames, [ready, error("timeout")]);
  const finishing = await f.start(); finishing.send(audio()); finishing.send(finish()); t.mock.timers.tick(FINISH_MS);
  await finishing.closed; assert.deepEqual(finishing.frames, [ready, error("timeout")]);
  f.finished.resolve("late"); await tick();
});
