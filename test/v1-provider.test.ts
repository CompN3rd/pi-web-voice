import assert from "node:assert/strict";
import { EventEmitter, getEventListeners } from "node:events";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { openProvider } from "../src/v1/provider.ts";

const completed = "conversation.item.input_audio_transcription.completed";
const failure = { message: "Codex dictation failed" };
const cancelled = { message: "Dictation cancelled" };
const audio = new Uint8Array(4_800);
function token(account: unknown) {
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: account } };
  return `fake.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
}
class FakeSocket extends EventEmitter {
  sent: unknown[] = [];
  bufferedAmount = 0;
  terminated = 0;
  constructor(readonly url: string, readonly options: object) { super(); }
  addEventListener(type: string, listener: (event: unknown) => void) {
    if (type === "message") this.on(type, (data: Buffer, binary: boolean) => listener({ data: binary ? data : data.toString() }));
    else this.on(type, listener);
  }
  send(data: string, callback: (error?: Error) => void) { this.sent.push(JSON.parse(data)); callback(); }
  message(event: object) { this.emit("message", Buffer.from(JSON.stringify(event)), false); }
  terminate() { this.terminated++; this.emit("error", new Error("private termination detail")); }
}
const ws: { WebSocket(url: string, options: object): FakeSocket } = createRequire(import.meta.url)("ws");

function fixture(t: TestContext) {
  const sockets: FakeSocket[] = [];
  t.mock.method(ws, "WebSocket", function (url: string, options: object) {
    const socket = new FakeSocket(url, options);
    sockets.push(socket);
    return socket;
  });
  const auth = { source: "OAuth", auth: { apiKey: token("account-1"), baseUrl: undefined as string | undefined,
    headers: { authorization: "private", "x-custom": "private" } }, env: { HTTPS_PROXY: "private" } };
  const calls: string[] = [];
  const registry = {
    getProvider: (id: string) => ({ id, baseUrl: "https://chatgpt.com/backend-api" }),
    getRegisteredProviderIds: (): string[] => [],
    getProviderAuthStatus: () => ({ configured: true, source: "stored" }),
    getProviderAuth: async (id: string) => { calls.push(id); return auth; },
  };
  const ctx = { modelRegistry: registry, sessionManager: { getSessionId: () => "test-session" } } as unknown as ExtensionContext;
  const controller = new AbortController();
  const fail = t.mock.fn(() => {});
  const open = () => openProvider(ctx, controller.signal, fail);
  const connect = async () => {
    const opening = open();
    await setImmediate();
    const socket = sockets.at(-1)!;
    socket.emit("open");
    return { provider: await opening, socket };
  };
  const cleaned = (failures = 0) => {
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    assert.equal(fail.mock.callCount(), failures);
    for (const socket of sockets) {
      assert.equal(socket.terminated, 1);
      assert.equal(socket.listenerCount("message"), 0);
    }
  };
  return { registry, auth, controller, calls, sockets, open, connect, cleaned };
}

test("openProvider uses only Pi Codex OAuth, sends manual PCM24 transcription and returns only a committed final", async t => {
  const f = fixture(t);
  for (const type of [completed, "input_audio_transcription.completed"]) {
    const { provider, socket } = await f.connect();
    assert.equal(socket.url, "wss://api.openai.com/v1/realtime?intent=transcription");
    assert.deepEqual(socket.options, {
      headers: { authorization: `Bearer ${token("account-1")}`, "chatgpt-account-id": "account-1", originator: "pi",
        "x-session-id": "test-session", "user-agent": "pi-web-voice" },
      handshakeTimeout: 10_000, maxPayload: 72 * 1024, perMessageDeflate: false, followRedirects: false,
    });
    const pcm = new Uint8Array(4_802).fill(7).subarray(2);
    provider.append(pcm);
    socket.message({ type: completed, transcript: "uncommitted" });
    const finishing = provider.finish();
    provider.append(audio);
    await assert.rejects(provider.finish(), /not recording/);
    socket.message({ type: "conversation.item.input_audio_transcription.delta", delta: "wrong" });
    socket.message({ type, transcript: "  final text  " });
    assert.equal(await finishing, "final text");
    provider.close();
    assert.deepEqual(socket.sent, [
      { type: "session.update", session: { type: "transcription", audio: { input: {
        format: { type: "audio/pcm", rate: 24_000 }, transcription: { model: "gpt-4o-mini-transcribe" },
        noise_reduction: { type: "near_field" }, turn_detection: null,
      } } } },
      { type: "input_audio_buffer.append", audio: Buffer.from(pcm).toString("base64") },
      { type: "input_audio_buffer.commit" },
    ]);
    f.cleaned();
  }
  assert.deepEqual(f.calls, ["openai-codex", "openai-codex"]);
});

test("openProvider rejects overrides, non-OAuth credentials and malformed identity before any connection", async t => {
  const f = fixture(t);
  const original = { ...f.registry };
  f.registry.getRegisteredProviderIds = () => ["openai-codex"];
  await assert.rejects(f.open(), failure);
  f.registry.getRegisteredProviderIds = original.getRegisteredProviderIds;
  f.registry.getProvider = id => ({ id, baseUrl: "https://chatgpt.com.evil/backend-api" });
  await assert.rejects(f.open(), failure);
  f.registry.getProvider = original.getProvider;
  f.registry.getProviderAuthStatus = () => ({ configured: true, source: "runtime" });
  await assert.rejects(f.open(), failure);
  assert.deepEqual(f.calls, []);
  f.registry.getProviderAuthStatus = original.getProviderAuthStatus;
  f.auth.source = "stored credential";
  await assert.rejects(f.open(), failure);
  f.auth.source = "OAuth";
  f.auth.auth.baseUrl = "https://chatgpt.com/backend-api/codex?forward=private";
  await assert.rejects(f.open(), failure);
  f.auth.auth.baseUrl = undefined;
  for (const value of ["sk-private", "bad.payload.signature", token(null), token(""), token("invalid\r\nheader")]) {
    f.auth.auth.apiKey = value;
    await assert.rejects(f.open(), failure);
  }
  f.registry.getProviderAuth = async () => { throw new Error("private SDK details"); };
  await assert.rejects(f.open(), failure);
  assert.equal(f.sockets.length, 0);
  f.cleaned();
});

test("a terminal ASR failure closes immediately and discards a late completion", async t => {
  const f = fixture(t);
  for (const type of ["conversation.item.input_audio_transcription.failed", "input_audio_transcription.failed"]) {
    const { provider, socket } = await f.connect();
    provider.append(audio);
    const finishing = provider.finish();
    socket.message({ type, error: { message: "private" } });
    assert.equal(socket.terminated, 1);
    socket.message({ type: completed, transcript: "too late" });
    await assert.rejects(finishing, failure);
    f.cleaned();
  }
});

test("openProvider bounds unresolved auth and never connects after cancellation or timeout", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  let release!: () => void;
  f.registry.getProviderAuth = () => new Promise(resolve => { release = () => resolve(f.auth); });
  const timeout = f.open();
  t.mock.timers.tick(10_000);
  await assert.rejects(timeout, failure);
  release();
  await setImmediate();
  const opening = f.open();
  f.controller.abort(new Error("private abort reason"));
  await assert.rejects(opening, cancelled);
  release();
  await assert.rejects(f.open(), cancelled);
  await setImmediate();
  assert.equal(f.sockets.length, 0);
  f.cleaned();
});

test("openProvider tears down failed, expired or aborted handshakes without calling fail", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  for (const action of ["error", "close", "handoff", "timeout", "abort"]) {
    const opening = f.open();
    await setImmediate();
    const socket = f.sockets.at(-1)!;
    if (action === "timeout") t.mock.timers.tick(10_000);
    else if (action === "abort") f.controller.abort();
    else if (action === "handoff") { socket.emit("open"); socket.emit("close"); }
    else socket.emit(action, new Error("private handshake details"));
    await assert.rejects(opening, action === "abort" ? cancelled : failure);
    socket.emit("open");
    assert.deepEqual(socket.sent, []);
    f.cleaned();
  }
});

test("openProvider streams past the former byte and recording deadlines", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t); const { provider, socket } = await f.connect();
  for (let i = 0; i < 700; i++) { t.mock.timers.tick(100); provider.append(audio); }
  assert.equal(socket.sent.length, 701);
  const finishing = provider.finish();
  assert.deepEqual(socket.sent.at(-1), { type: "input_audio_buffer.commit" });
  socket.message({ type: completed, transcript: "long dictation" });
  assert.equal(await finishing, "long dictation");
  f.cleaned();
});

test("openProvider notifies exactly once on recording faults and never after close", async t => {
  const f = fixture(t);
  let failures = 0;
  for (const action of ["backlog", "odd", "send", "error", "close"]) {
    const { provider, socket } = await f.connect();
    if (action === "backlog") { socket.bufferedAmount = 1024 * 1024; provider.append(audio); }
    if (action === "odd") provider.append(new Uint8Array(3));
    if (action === "send") {
      socket.send = () => { throw new Error("private send details"); };
      provider.append(audio);
    }
    if (action === "error") socket.message({ type: "error", message: "private" });
    if (action === "close") socket.emit("close", 4000, "private");
    socket.emit("error", new Error("late event"));
    provider.append(audio);
    provider.close();
    assert.equal(socket.sent.length, 1);
    f.cleaned(++failures);
  }
  const { provider } = await f.connect();
  f.controller.abort();
  provider.close();
  f.cleaned(failures);
});

test("openProvider rejects short audio, invalid finals, remote faults, stalled completion and cancellation", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  const short = await f.connect();
  short.provider.append(audio.subarray(2));
  await assert.rejects(short.provider.finish(), failure);
  assert.equal(short.socket.sent.length, 2);
  for (const action of ["binary", "oversized", "malformed", "empty", "long", "remote", "send", "timeout", "close", "abort"]) {
    const { provider, socket } = await f.connect();
    provider.append(audio);
    if (action === "send") socket.send = (_, callback) => callback(new Error("private"));
    const finishing = provider.finish();
    if (action === "binary") socket.emit("message", Buffer.from("{}"), true);
    if (action === "oversized") socket.emit("message", Buffer.alloc(72 * 1024 + 1), false);
    if (action === "malformed") socket.emit("message", Buffer.from("private"), false);
    if (action === "empty") socket.message({ type: completed, transcript: "  " });
    if (action === "long") socket.message({ type: completed, transcript: "é".repeat(32_769) });
    if (action === "remote") socket.message({ type: "error", error: { message: "private" } });
    if (action === "timeout") t.mock.timers.tick(10_000);
    if (action === "close") provider.close();
    if (action === "abort") {
      socket.message({ type: completed, transcript: "queued before abort" });
      f.controller.abort();
    }
    socket.message({ type: completed, transcript: "late" });
    await assert.rejects(finishing, action === "close" || action === "abort" ? cancelled : failure);
    f.cleaned();
  }
});
