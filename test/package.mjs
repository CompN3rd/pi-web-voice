// Smoke the actual packed entrypoints together, replacing only the host, SDK
// and transport. No login, network, microphone or agent execution is needed.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { setImmediate } from "node:timers/promises";
import { Socket } from "node:net";

const pkg = JSON.parse(await readFile("package.json", "utf8"));
const plugin = pkg.piWeb.plugins[0];
assert.equal(typeof pkg.private, "boolean");
assert.equal(pkg.repository.directory, undefined);
assert.equal(pkg.publishConfig.access, "public");
assert.equal(plugin.id, "voice");
assert.equal(plugin.defaultEnabled, true);
const pack = spawnSync(process.execPath, [process.env.npm_execpath, "pack", "--dry-run", "--json", "--ignore-scripts", "--offline"], { encoding: "utf8", timeout: 30_000 });
if (pack.error) throw pack.error;
assert.equal(pack.status, 0, pack.stderr);
const [report] = JSON.parse(pack.stdout);
assert.deepEqual(report.files.map(item => item.path).sort(), [...pkg.files, "LICENSE", "package.json"].sort());
assert.ok(report.unpackedSize < 1024 * 1024);
assert.ok(report.files.some(item => item.path === "dist/NOTICES.txt"));
const notices = await readFile("dist/NOTICES.txt", "utf8");
for (const [file, credit] of [["LUAN-LICENSE", "Luan Santos"], ["HOWABOUA-LICENSE", "Igor Warzocha"]]) {
  const license = await readFile(`src/luan/${file}`, "utf8");
  assert.ok(license.includes(`Copyright (c) 2026 ${credit}`));
  assert.ok(notices.includes(license), `Missing complete ${file} in package notices`);
}
const browser = await readFile(plugin.module, "utf8");
assert.doesNotMatch(browser, /api\.openai\.com|authorization|openai-codex|Bearer |getProviderAuth|speechSynthesis|transformers/);
const secrets = Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "fake-account" } })).toString("base64url");
const token = `test.${secrets}.test`;
let networkAttempts = 0;
Socket.prototype.connect = () => { networkAttempts++; throw new Error("No network permitted in package tests"); };
const sent = [], sockets = [];
class FakeSocket extends EventEmitter {
  constructor(url, options) {
    super(); sockets.push({ url, options }); queueMicrotask(() => this.emit("open"));
  }
  addEventListener(event, listener) { this.on(event, listener); }
  terminate() { this.terminated = true; }
  send(data, callback) {
    const event = JSON.parse(data); sent.push(event); callback?.();
    if (event.type === "input_audio_buffer.commit") queueMicrotask(() => this.emit("message", { data: JSON.stringify({
      type: "conversation.item.input_audio_transcription.completed", transcript: "  a trial draft  ",
    }) }));
  }
}
const require = createRequire(new URL("../dist/companion.js", import.meta.url));
require("ws").WebSocket = FakeSocket;
const { default: server } = await import(`../${plugin.serverModule}`);
const { default: companion } = await import(`../${pkg.pi.extensions[0]}`);
// Use the pinned public SDK, including its real account resolution. Explicit
// memory-only credentials, no model files/catalog refresh and no network.
process.env.PI_OFFLINE = "1";
const { ModelRuntime, ModelRegistry } = await import("@earendil-works/pi-coding-agent");
const synthetic = { type: "oauth", access: token, refresh: "fake", expires: Date.now() + 3_600_000, accountId: "fake-account" };
const credentials = {
  async read(id) { return id === "openai-codex" ? synthetic : undefined; },
  async list() { return [{ providerId: "openai-codex", type: "oauth" }]; },
  async modify(id, fn) { const current = await this.read(id); return (await fn(current)) ?? current; },
  async delete() { throw new Error("Unexpected credential change"); },
};
const registry = new ModelRegistry(await ModelRuntime.create({ credentials, modelsPath: null, refreshOnCreate: false, allowModelNetwork: false }));
assert.equal(registry.getProviderAuthStatus("openai-codex").configured, false);
const handlers = new Map(), bus = new EventEmitter(), frames = [], observed = [];
const events = {
  on(name, fn) { bus.on(name, fn); return () => bus.off(name, fn); },
  emit(name, data) { observed.push(data); bus.emit(name, structuredClone(data)); },
};
companion({ on: (name, fn) => handlers.set(name, fn), events });
handlers.get("session_start")({}, { modelRegistry: registry, sessionManager: { getSessionId: () => "native-s" } });
const lifetime = new AbortController();
const api = server.activate({ lifetimeSignal: lifetime.signal });
const targets = [], connections = [];
// Capability creation follows activation. Revocation is a direct host
// listener; the channel here also shares the host's lifetime signal.
lifetime.signal.addEventListener("abort", () => { for (const connection of connections) connection.abort(); });
await api.start({ capabilities: { resolve: () => ({ version: 1, connect: async selection => {
  targets.push(selection); const connection = new AbortController(); connections.push(connection);
  return { ...events, signal: connection.signal, close() { connection.abort(); } };
} }) } });
const first = Promise.withResolvers();
const ctx = { operation: "dictate", input: { sessionId: "s" }, project: { id: "p" }, workspace: { id: "w" },
  signal: lifetime.signal, send: frame => { frames.push(frame); first.resolve(); } };
const channel = await api.peer.openChannel(ctx);
const receive = async data => { await channel.receive(data, lifetime.signal); await setImmediate(); };
await receive({ type: "start" });
await first.promise;
assert.deepEqual(targets, [{ projectId: "p", workspaceId: "w", sessionId: "s" }]);
assert.deepEqual(frames, [{ type: "ready" }]);
const pcm = Buffer.alloc(4800, 7).toString("base64");
await receive({ type: "audio", pcm, seq: 0 });
await receive({ type: "finish", seq: 1 });
assert.deepEqual(frames.at(-1), { type: "result", text: "a trial draft" });
await channel.closed;
assert.equal(sockets.length, 1);
assert.equal(sockets[0].url, "wss://api.openai.com/v1/realtime?intent=transcription");
assert.equal(sockets[0].options.headers.authorization, `Bearer ${token}`);
assert.equal(sockets[0].options.headers["chatgpt-account-id"], "fake-account");
assert.equal(sent[0].session.audio.input.format.rate, 24000);
assert.equal(sent[0].session.audio.input.transcription.model, "gpt-4o-mini-transcribe");
assert.deepEqual(sent.slice(1), [{ type: "input_audio_buffer.append", audio: pcm }, { type: "input_audio_buffer.commit" }]);
// Stop the host during OAuth, then release valid credentials. Even before
// session_shutdown the companion must not open another authenticated socket.
const auth = Promise.withResolvers();
const resolved = await registry.getProviderAuth("openai-codex");
let authenticating = false;
registry.getProviderAuth = () => { authenticating = true; return auth.promise; };
const pending = await api.peer.openChannel(ctx);
await pending.receive({ type: "start" }, lifetime.signal);
await setImmediate();
assert.ok(authenticating);
lifetime.abort();
auth.resolve(resolved);
await pending.closed;
await setImmediate();
assert.equal(sockets.length, 1);
assert.equal(frames.length, 2);
assert.ok(!JSON.stringify({ observed, frames }).includes(token));
assert.equal(networkAttempts, 0);
handlers.get("session_shutdown")(); await api.dispose();
console.log(`Package passed: ${report.files.length} files, ${report.unpackedSize} bytes; bundled server → companion → pi-voice → simulated WebSocket → draft`);
