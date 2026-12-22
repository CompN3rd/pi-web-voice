import type { JsonValue, PluginPeer, PluginPeerChannel } from "@jmfederico/pi-web/plugin-api";
import { startCapture } from "./capture.ts";

const unavailable = "Dictation connection failed. Check the Pi Web plugin and companion on the selected machine.";
const interrupted = "Microphone interrupted. Check your input device and try again.";
const provider = "Transcription unavailable. Check your Pi Codex login and voice access on the selected machine.";
const timedOut = "Dictation timed out. Nothing was inserted.";

// Capture starts in the Record gesture. A short in-memory pre-roll protects the
// first words while the selected machine negotiates its provider connection.
export function startDictation(peer: PluginPeer, sessionId: string, signal: AbortSignal,
  onRecording: () => void, { capture = startCapture, isCurrent = () => true, onStopped = () => {} }: {
    capture?: typeof startCapture; isCurrent?: () => boolean; onStopped?: () => void;
  } = {}) {
  const lifetime = new AbortController();
  let mic: Awaited<ReturnType<typeof startCapture>> | undefined;
  let channel: PluginPeerChannel | undefined;
  let startup: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let ready = false, finishing = false, committed = false, settled = false;
  let next = 0, pendingBytes = 0, minimumAudioBytes = 0;
  const pending: Uint8Array[] = [];
  let resolve!: (text: string) => void, reject!: (error: Error) => void;
  const result = new Promise<string>((ok, fail) => { resolve = ok; reject = fail; });

  function settle(outcome: string | Error) {
    if (settled) return;
    settled = true;
    clearTimeout(deadline); clearTimeout(startup);
    signal.removeEventListener("abort", cancel);
    pending.length = 0;
    lifetime.abort();
    try { mic?.stop(); } catch { /* independently close the transport */ }
    try { channel?.close(); } catch { /* signal already aborted */ }
    if (outcome instanceof Error) reject(outcome); else resolve(outcome);
  }
  function fail(message: string) { settle(new Error(message)); }
  function cancel() { settle(new DOMException("Dictation cancelled", "AbortError")); }
  // pushState does not fire popstate. Never rely on the UI's periodic
  // cleanup alone to fence outgoing frames or a late pre-roll flush.
  function active() {
    if (settled) return false;
    try { if (!signal.aborted && isCurrent()) return true; } catch { /* stale host */ }
    cancel();
    return false;
  }
  function send(data: JsonValue) {
    if (!active()) return;
    try { channel!.send(data); } catch { fail(unavailable); }
  }
  function audio(pcm: Uint8Array) {
    send({ type: "audio", seq: next++, pcm: btoa(String.fromCharCode(...pcm)) });
  }
  function frame(pcm: Uint8Array) {
    if (!active() || finishing) return;
    if (!pcm.length || pcm.length > 12_000 || pcm.length % 2) return fail(interrupted);
    minimumAudioBytes = Math.min(4_800, minimumAudioBytes + pcm.length);
    if (ready) audio(pcm);
    else if (pendingBytes + pcm.length > 8 * 48_000 || pending.length >= 400) fail(timedOut);
    else { pendingBytes += pcm.length; pending.push(pcm.slice()); }
  }
  function commit() {
    if (!ready || committed || settled) return;
    committed = true;
    send({ type: "finish", seq: next });
  }
  function finish() {
    if (!active() || finishing || !mic) return;
    // A normal stop may synchronously flush a final short packet.
    try { mic.stop(); } catch { return fail(interrupted); }
    finishing = true;
    mic = undefined;
    if (settled) return;
    onStopped();
    if (minimumAudioBytes < 4_800) return fail("Recording too short. Speak for a moment before finishing.");
    clearTimeout(deadline);
    deadline = setTimeout(() => fail(timedOut), 20_000);
    commit();
  }
  function receive(data: JsonValue) {
    if (!active()) return;
    if (!channel || !data || typeof data !== "object" || Array.isArray(data) || !("type" in data)) return fail(unavailable);
    if (data.type === "ready" && !ready) {
      ready = true;
      clearTimeout(startup);
      // Coalesce pre-roll so a slow connection cannot overflow the host's
      // bounded channel queue with hundreds of short audio frames.
      const buffered = new Uint8Array(pendingBytes);
      pendingBytes = 0;
      let offset = 0;
      for (const pcm of pending) { buffered.set(pcm, offset); offset += pcm.length; }
      for (let i = 0; !settled && i < offset; i += 12_000) audio(buffered.subarray(i, i + 12_000));
      pending.length = 0;
      if (finishing) commit();
    } else if (data.type === "result" && committed && typeof data.text === "string" && data.text.trim() && data.text.length <= 16_000) {
      settle(data.text.trim());
    } else if (data.type === "error") {
      switch (data.code) {
        case "busy": return fail("Another dictation is active in this session. Finish or cancel it first.");
        case "timeout": return fail(timedOut);
        case "provider_failed": return fail(provider);
        default: return fail(unavailable);
      }
    } else fail(unavailable);
  }
  async function connect() {
    try {
      const opened = await peer.openChannel!("dictate", { sessionId }, { signal: lifetime.signal, onData: receive });
      if (settled) { opened.close(); return; }
      channel = opened;
      void opened.closed.then(() => fail(unavailable), () => fail(unavailable));
      send({ type: "start" });
    } catch { fail(unavailable); }
  }
  async function record() {
    try {
      const handle = await capture(lifetime.signal, frame, () => fail(interrupted));
      if (settled) { handle.stop(); return; }
      mic = handle;
      clearTimeout(deadline);
      startup = setTimeout(() => fail(timedOut), 15_000);
      onRecording();
      if (active()) void connect();
    } catch { fail("Microphone unavailable. Use HTTPS and allow microphone access for Pi Web."); }
  }
  if (signal.aborted) cancel();
  else if (!peer.openChannel || !sessionId) fail(unavailable);
  else {
    signal.addEventListener("abort", cancel, { once: true });
    deadline = setTimeout(() => fail(timedOut), 30_000);
    void record();
  }
  return { finish, result };
}
