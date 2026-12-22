import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { startCapture } from "../src/capture.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

class FakeTrack extends EventTarget {
  readyState = "live";
  muted = false;
  stops = 0;
  throws = false;
  stop() { this.stops++; this.readyState = "ended"; if (this.throws) throw new Error("track.stop"); }
}
class FakeContext extends EventTarget {
  state = "suspended";
  sampleRate = 24000;
  destination = {};
  closes = 0;
  resumes = 0;
  sourceDisconnects = 0;
  sourceConnections: unknown[] = [];
  audioWorklet = { addModule: async (_url: string) => {} };
  resume = async () => { this.resumes++; this.state = "running"; };
  close = async () => { this.closes++; this.state = "closed"; };
  createMediaStreamSource = (_stream: MediaStream) => ({
    connect: (node: unknown) => { this.sourceConnections.push(node); },
    disconnect: () => { this.sourceDisconnects++; },
  });
}
function fakeCapture() {
  const tracks = [new FakeTrack(), new FakeTrack()];
  const stream = { getTracks: () => tracks } as unknown as MediaStream;
  const context = new FakeContext();
  const node = {
    port: {
      onmessage: null as ((event: { data: unknown }) => void) | null,
      acks: 0, closes: 0,
      postMessage() { this.acks++; },
      close() { this.closes++; },
    },
    onprocessorerror: null as (() => void) | null,
    connections: [] as unknown[], disconnects: 0,
    connect(destination: unknown) { this.connections.push(destination); },
    disconnect() { this.disconnects++; },
  };
  return {
    tracks, stream, context, node,
    media: { getUserMedia: async (_constraints: MediaStreamConstraints) => stream },
    blobs: [] as Blob[], revoked: [] as string[],
    contextOptions: [] as unknown[], nodeOptions: [] as unknown[],
  };
}
type Fixture = ReturnType<typeof fakeCapture>;
async function fixture(run: (f: Fixture) => Promise<void>) {
  const f = fakeCapture();
  const globals: Record<string, unknown> = {
    isSecureContext: true,
    navigator: { mediaDevices: f.media },
    AudioContext: function (options: unknown) { f.contextOptions.push(options); return f.context; },
    AudioWorkletNode: function (context: unknown, name: string, options: unknown) {
      assert.equal(context, f.context);
      assert.equal(name, "pi-web-dictation-capture");
      f.nodeOptions.push(options);
      return f.node;
    },
    URL: {
      createObjectURL: (blob: Blob) => { f.blobs.push(blob); return "blob:owned-capture"; },
      revokeObjectURL: (url: string) => { f.revoked.push(url); },
    },
  };
  const saved = new Map(Object.keys(globals).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true });
  try { await run(f); }
  finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

const noFrame = () => assert.fail("Unexpected audio frame");
const noFailure = () => assert.fail("Unexpected runtime failure");

test("startCapture resumes in the gesture, requests 24 kHz and streams bounded 100 ms frames", async () => {
  await fixture(async f => {
    const frames: Uint8Array[] = [];
    const opening = startCapture(new AbortController().signal, pcm => frames.push(pcm), noFailure);
    assert.equal(f.context.resumes, 1, "resume is synchronous, before the first await");
    const capture = await opening;
    assert.deepEqual(f.contextOptions, [{ sampleRate: 24000, latencyHint: "interactive" }]);
    assert.deepEqual(f.nodeOptions, [{ numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCountMode: "max" }]);
    assert.deepEqual(f.revoked, ["blob:owned-capture"]);
    assert.deepEqual(f.context.sourceConnections, [f.node]);
    assert.deepEqual(f.node.connections, [f.context.destination]);
    for (let i = 0; i < 20; i++) f.node.port.onmessage!({ data: new Uint8Array(2400).fill(i) });
    assert.equal(frames.length, 10);
    assert.ok(frames.every(pcm => pcm.byteLength === 4800 && pcm.byteLength <= 12000));
    assert.equal(frames[0][0], 0); assert.equal(frames[0][2400], 1);
    assert.equal(frames[9][0], 18); assert.equal(f.node.port.acks, 20);
    capture.stop();
  });
});

test("startCapture stop drops all tracks synchronously, flushes only received tail, and fences late callbacks", async () => {
  await fixture(async f => {
    const closing = deferred<void>();
    f.context.close = () => { f.context.closes++; return closing.promise; };
    const frames: Uint8Array[] = [];
    const capture = await startCapture(new AbortController().signal, pcm => {
      assert.ok(f.tracks.every(track => track.stops === 1), "tracks stop before tail delivery");
      frames.push(pcm);
    }, noFailure);
    const lateMessage = f.node.port.onmessage!, lateError = f.node.onprocessorerror!;
    lateMessage({ data: new Uint8Array(2400).fill(42) });
    assert.equal(capture.stop(), undefined);
    assert.equal(frames.length, 1); assert.equal(frames[0].length, 2400); assert.equal(frames[0][0], 42);
    assert.equal(f.context.closes, 1);
    assert.equal(f.context.sourceDisconnects, 1); assert.equal(f.node.disconnects, 1); assert.equal(f.node.port.closes, 1);
    assert.equal(f.node.port.onmessage, null); assert.equal(f.node.onprocessorerror, null);
    lateMessage({ data: new Uint8Array(2400) }); lateError(); capture.stop();
    f.tracks[0].dispatchEvent(new Event("ended"));
    f.context.dispatchEvent(new Event("statechange"));
    assert.equal(frames.length, 1); assert.equal(f.tracks[0].stops, 1);
    closing.resolve();
  });
});

test("startCapture abort silently discards tails and never resumes recording", async () => {
  await fixture(async f => {
    const controller = new AbortController();
    const capture = await startCapture(controller.signal, noFrame, noFailure);
    const late = f.node.port.onmessage!;
    late({ data: new Uint8Array(2400) });
    controller.abort();
    assert.ok(f.tracks.every(track => track.stops === 1));
    late({ data: new Uint8Array(2400) }); capture.stop();
    assert.equal(f.context.resumes, 1);
  });
});

test("startCapture cancellation rejects promptly and stops a late permission grant", async () => {
  await fixture(async f => {
    const permission = deferred<MediaStream>();
    f.media.getUserMedia = () => permission.promise;
    const controller = new AbortController();
    const opening = startCapture(controller.signal, noFrame, noFailure);
    controller.abort();
    await assert.rejects(opening, { name: "AbortError" });
    assert.equal(f.context.closes, 1); assert.equal(f.nodeOptions.length, 0);
    permission.resolve(f.stream); await tick();
    assert.ok(f.tracks.every(track => track.stops === 1));
    assert.deepEqual(f.revoked, ["blob:owned-capture"]);
  });
});

test("startCapture cancellation while module or resume is pending cleans up without late setup", async () => {
  for (const pending of ["module", "resume"]) await fixture(async f => {
    const blocked = deferred<void>();
    if (pending === "module") f.context.audioWorklet.addModule = () => blocked.promise;
    else f.context.resume = () => blocked.promise;
    const controller = new AbortController();
    const opening = startCapture(controller.signal, noFrame, noFailure);
    await tick(); controller.abort();
    assert.ok(f.tracks.every(track => track.stops === 1));
    await assert.rejects(opening, { name: "AbortError" });
    blocked.reject(new Error("late setup rejection")); await tick();
    assert.equal(f.nodeOptions.length, 0); assert.equal(f.context.closes, 1);
  });
});

test("startCapture rejects permission/setup errors without calling fail and releases resources", async () => {
  for (const failure of ["denied", "module", "resume", "rate", "source", "dead-track", "muted-track"]) await fixture(async f => {
    if (failure === "denied") f.media.getUserMedia = async () => { throw new DOMException("Denied", "NotAllowedError"); };
    if (failure === "module") f.context.audioWorklet.addModule = async () => { throw new Error("Module blocked"); };
    if (failure === "resume") f.context.resume = async () => { throw new Error("Resume failed"); };
    if (failure === "rate") f.context.sampleRate = 48000;
    if (failure === "source") f.context.createMediaStreamSource = () => { throw new Error("Source failed"); };
    if (failure === "dead-track") f.tracks[0].readyState = "ended";
    if (failure === "muted-track") f.tracks[0].muted = true;
    await assert.rejects(startCapture(new AbortController().signal, noFrame, noFailure));
    await tick();
    assert.equal(f.context.closes, 1, failure);
    if (!["denied", "rate"].includes(failure)) assert.ok(f.tracks.every(track => track.stops === 1), failure);
    assert.ok(f.revoked.length <= 1);
  });
});

test("startCapture rejects pre-aborted/insecure/unsupported starts without opening the microphone", async () => {
  for (const unavailable of ["aborted", "insecure", "context", "worklet", "media"]) await fixture(async f => {
    const controller = new AbortController();
    if (unavailable === "aborted") controller.abort();
    if (unavailable === "insecure") Object.defineProperty(globalThis, "isSecureContext", { value: false, configurable: true });
    if (unavailable === "context") Object.defineProperty(globalThis, "AudioContext", { value: undefined, configurable: true });
    if (unavailable === "worklet") Object.defineProperty(globalThis, "AudioWorkletNode", { value: undefined, configurable: true });
    if (unavailable === "media") Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
    await assert.rejects(startCapture(controller.signal, noFrame, noFailure));
    assert.equal(f.contextOptions.length, 0); assert.equal(f.context.resumes, 0);
  });
});

test("startCapture fences track interruption during setup", async () => {
  await fixture(async f => {
    const loading = deferred<void>();
    f.context.audioWorklet.addModule = () => loading.promise;
    const opening = startCapture(new AbortController().signal, noFrame, noFailure);
    await tick();
    f.tracks[0].dispatchEvent(new Event("ended"));
    await assert.rejects(opening, /interrupted/);
    loading.resolve(); await tick();
    assert.equal(f.nodeOptions.length, 0); assert.ok(f.tracks.every(track => track.stops === 1));
  });
});

test("startCapture rejects a context interruption during module setup and stops tracks immediately", async () => {
  for (const state of ["suspended", "interrupted", "closed"]) await fixture(async f => {
    const loading = deferred<void>();
    f.context.audioWorklet.addModule = () => loading.promise;
    const opening = startCapture(new AbortController().signal, noFrame, noFailure);
    await tick();
    f.context.state = state; f.context.dispatchEvent(new Event("statechange"));
    assert.ok(f.tracks.every(track => track.stops === 1));
    await assert.rejects(opening, /interrupted/);
    loading.resolve(); await tick();
    assert.equal(f.nodeOptions.length, 0);
  });
});

test("startCapture frame callbacks can stop reentrantly without a later frame", async () => {
  await fixture(async f => {
    let frames = 0;
    const capture = await startCapture(new AbortController().signal, () => {
      frames++; capture.stop();
    }, noFailure);
    const late = f.node.port.onmessage!;
    for (let i = 0; i < 10; i++) late({ data: new Uint8Array(2400) });
    assert.equal(frames, 1); assert.ok(f.tracks.every(track => track.stops === 1));
  });
});

test("startCapture stops and reports runtime interruptions once, never auto-resuming or delivering tails", async () => {
  for (const failure of ["ended", "mute", "suspended", "interrupted", "closed", "processor", "overflow", "malformed"]) await fixture(async f => {
    let failures = 0;
    const capture = await startCapture(new AbortController().signal, noFrame, () => { failures++; });
    const lateMessage = f.node.port.onmessage!, lateError = f.node.onprocessorerror!;
    lateMessage({ data: new Uint8Array(2400) });
    if (failure === "ended" || failure === "mute") f.tracks[0].dispatchEvent(new Event(failure));
    else if (["suspended", "interrupted", "closed"].includes(failure)) {
      f.context.state = failure; f.context.dispatchEvent(new Event("statechange"));
    } else if (failure === "processor") lateError();
    else lateMessage({ data: failure === "overflow" ? null : new Uint8Array(12002) });
    assert.equal(failures, 1, failure);
    assert.ok(f.tracks.every(track => track.stops === 1));
    lateError(); lateMessage({ data: new Uint8Array(2400) }); capture.stop();
    assert.equal(failures, 1); assert.equal(f.context.resumes, 1);
  });
});

test("startCapture independently attempts cleanup even when a track and context close throw", async () => {
  await fixture(async f => {
    const capture = await startCapture(new AbortController().signal, noFrame, noFailure);
    f.tracks[0].throws = true;
    f.context.close = () => { f.context.closes++; throw new Error("close failed"); };
    capture.stop();
    assert.ok(f.tracks.every(track => track.stops === 1));
    assert.equal(f.node.port.closes, 1); assert.equal(f.node.disconnects, 1);
    assert.equal(f.context.sourceDisconnects, 1); assert.equal(f.context.closes, 1);
  });
});

type Processor = { process(inputs: Float32Array[][]): boolean; port: { onmessage: () => void } };
async function worklet(f: Fixture, receive: (bytes: Uint8Array | null) => void) {
  let Constructor!: new () => Processor;
  let transferCount = 0;
  vm.runInNewContext(await f.blobs[0].text(), {
    Uint8Array, DataView,
    AudioWorkletProcessor: class {
      port = {
        onmessage: null,
        postMessage(bytes: Uint8Array | null, transfer?: ArrayBuffer[]) {
          if (bytes) {
            assert.equal(bytes.byteLength, 2400);
            assert.equal(transfer?.length, 1);
            assert.equal(transfer[0], bytes.buffer);
            transferCount++;
            receive(structuredClone(bytes, { transfer: [bytes.buffer] }));
          } else receive(null);
        },
      };
    },
    registerProcessor(name: string, value: typeof Constructor) {
      assert.equal(name, "pi-web-dictation-capture"); Constructor = value;
    },
  });
  return { processor: new Constructor(), transfers: () => transferCount };
}

test("startCapture blob worklet is self-contained and mixes/clamps mono s16le at 24 kHz", async () => {
  await fixture(async f => {
    const frames: Uint8Array[] = [];
    const capture = await startCapture(new AbortController().signal, pcm => frames.push(pcm), noFailure);
    const packets: Uint8Array[] = [];
    const { processor } = await worklet(f, bytes => {
      assert.ok(bytes); packets.push(bytes);
      f.node.port.onmessage!({ data: bytes });
    });
    assert.equal(processor.process([]), true);
    const left = [1, -1, 0, 0.5, -0.5, 2, -2, NaN, Infinity, 0.75];
    const right = [1, -1, 0, 0.5, -0.5, 2, -2, 0, 0, 0.25];
    for (let offset = 0; offset < 2400;) {
      const count = Math.min(128, 2400 - offset);
      const channels = [left, right].map(values => Float32Array.from({ length: count }, (_, i) => values[(offset + i) % values.length]));
      assert.equal(processor.process([channels]), true);
      // The real port ACK is asynchronous; deliver it between render calls in this fake.
      while (f.node.port.acks > 0) { processor.port.onmessage(); f.node.port.acks--; }
      offset += count;
    }
    assert.equal(packets.length, 2); assert.equal(frames.length, 1);
    const decoded = new DataView(frames[0].buffer);
    assert.deepEqual(Array.from({ length: 10 }, (_, i) => decoded.getInt16(i * 2, true)), [32767, -32768, 0, 16384, -16384, 32767, -32768, 0, 0, 16384]);
    capture.stop();
  });
});

test("startCapture blob worklet bounds unacknowledged audio and fails rather than queueing indefinitely", async () => {
  await fixture(async f => {
    const capture = await startCapture(new AbortController().signal, noFrame, noFailure);
    const messages: (Uint8Array | null)[] = [];
    const { processor, transfers } = await worklet(f, bytes => messages.push(bytes));
    const input = [[new Float32Array(1200).fill(0.25)]];
    assert.equal(processor.process(input), true);
    assert.equal(processor.process(input), true);
    assert.equal(processor.process(input), false);
    assert.equal(processor.process(input), false);
    assert.equal(transfers(), 2); assert.equal(messages.length, 3); assert.equal(messages[2], null);
    capture.stop();
  });
});

test("startCapture stop flushes at most 50 ms and discards an unfinished worklet packet", async () => {
  await fixture(async f => {
    const frames: Uint8Array[] = [];
    const capture = await startCapture(new AbortController().signal, pcm => frames.push(pcm), noFailure);
    const { processor } = await worklet(f, bytes => f.node.port.onmessage!({ data: bytes }));
    processor.process([[new Float32Array(1200).fill(0.25)]]);
    processor.process([[new Float32Array(1199).fill(0.5)]]);
    capture.stop();
    assert.equal(frames.length, 1); assert.equal(frames[0].length, 2400);
  });
});
