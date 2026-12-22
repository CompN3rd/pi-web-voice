import { test } from "node:test";
import assert from "node:assert/strict";
import type { JsonValue, PluginPeer, PluginPeerChannel, PluginPeerChannelOptions } from "@jmfederico/pi-web/plugin-api";
import { startDictation } from "../src/v1/client.ts";

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function fixture() {
  const abort = new AbortController();
  const sent: JsonValue[] = [];
  let receive!: PluginPeerChannelOptions["onData"], frame!: (pcm: Uint8Array) => void;
  let disconnect!: () => void, connect!: (channel: PluginPeerChannel) => void;
  let stops = 0, closed = 0, opened = 0, started = 0;
  const channel: PluginPeerChannel = {
    send(data) { sent.push(data); }, close() { closed++; },
    closed: new Promise(resolve => { disconnect = () => resolve({ code: 1006, reason: "secret", wasClean: false }); }),
  };
  const peer: PluginPeer = { openChannel(operation, input, options) {
    assert.equal(operation, "dictate"); assert.deepEqual(input, { sessionId: "s" });
    opened++; receive = options.onData;
    return new Promise(resolve => { connect = resolve; });
  } };
  const run = startDictation(peer, "s", abort.signal, () => { started++; }, {
    capture: async (_, emit) => { frame = emit; return { stop() { stops++; } }; },
    onStopped: () => { assert.equal(stops, 1, "show mic off only after capture stops"); },
  });
  return { ...run, sent, abort, audio(size = 4800) { frame(new Uint8Array(size).fill(7)); },
    async connect() { await tick(); connect(channel); await tick(); },
    receive(value: JsonValue) { receive(value); }, disconnect() { disconnect(); },
    state() { return { stops, closed, opened, started }; } };
}

test("pre-roll preserves audio, including Finish before ready; commit exactly once", async () => {
  const f = fixture(); await f.connect();
  f.audio(8000); f.audio(8000); f.finish(); f.finish(); f.audio();
  assert.deepEqual(f.sent, [{ type: "start" }]);
  assert.equal(f.state().stops, 1);
  f.receive({ type: "ready" });
  assert.deepEqual(f.sent.slice(1), [
    { type: "audio", seq: 0, pcm: Buffer.alloc(12000, 7).toString("base64") },
    { type: "audio", seq: 1, pcm: Buffer.alloc(4000, 7).toString("base64") },
    { type: "finish", seq: 2 },
  ]);
  f.receive({ type: "result", text: " hello " });
  assert.equal(await f.result, "hello"); assert.equal(f.state().closed, 1);
});
test("streaming past the former duration cap still requires an explicit Finish", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(); await f.connect(); f.receive({ type: "ready" });
  for (let i = 0; i < 700; i++) { t.mock.timers.tick(100); f.audio(); }
  assert.equal(f.state().stops, 0);
  assert.equal(f.sent.length, 701);
  assert.deepEqual(f.sent.at(-1), { type: "audio", seq: 699, pcm: Buffer.alloc(4800, 7).toString("base64") });
  f.finish(); f.finish(); assert.equal(f.state().stops, 1);
  assert.equal(f.sent.length, 702);
  assert.deepEqual(f.sent.at(-1), { type: "finish", seq: 700 });
  f.receive({ type: "result", text: "done" }); assert.equal(await f.result, "done");
});
test("stream frames in order; hide while finishing invalidates any late result", async () => {
  const f = fixture(); await f.connect(); f.receive({ type: "ready" }); f.audio(); f.audio(); f.finish();
  assert.deepEqual(f.sent.at(-1), { type: "finish", seq: 2 });
  f.abort.abort(); f.receive({ type: "result", text: "late" });
  await assert.rejects(f.result, { name: "AbortError" }); assert.equal(f.state().closed, 1);
});
test("a late channel is closed, never started", async () => {
  const f = fixture(); await tick(); f.abort.abort(); await assert.rejects(f.result, { name: "AbortError" });
  await f.connect(); assert.deepEqual(f.sent, []); assert.equal(f.state().closed, 1);
});
test("reject early results, invalid audio, provider errors and disconnects without reflecting private errors", async () => {
  for (const kind of ["early", "audio", "error", "close", "short", "backlog"]) {
    const f = fixture(); await f.connect();
    if (kind === "early") f.receive({ type: "result", text: "secret" });
    if (kind === "audio") f.audio(3);
    if (kind === "error") f.receive({ type: "error", code: "secret" });
    if (kind === "close") f.disconnect();
    if (kind === "short") f.finish();
    if (kind === "backlog") for (let i = 0; i < 33; i++) f.audio(12000);
    await assert.rejects(f.result, e => e instanceof Error && !e.message.includes("secret"));
    assert.ok(f.state().stops); assert.equal(f.state().opened, 1); assert.equal(f.state().closed, 1);
  }
});
test("denied mic never contacts provider; missing channel never opens mic", async () => {
  const denied = new AbortController(); let opens = 0, attempts = 0;
  const capture = async () => { attempts++; throw new Error("secret"); };
  const peer = { openChannel: async () => { opens++; throw new Error(); } };
  await assert.rejects(startDictation(peer, "s", denied.signal, () => {}, { capture }).result, /Microphone unavailable/);
  await assert.rejects(startDictation({ request: async () => null }, "s", denied.signal, () => {}, { capture }).result, /connection failed/);
  assert.equal(attempts, 1); assert.equal(opens, 0);
});
