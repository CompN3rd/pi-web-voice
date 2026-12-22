const processorName = "pi-web-dictation-capture";

// The worklet has no imports: the browser loads only this owned, transient blob.
const workletSource = `
class DictationCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bytes = new Uint8Array(2400);
    this.view = new DataView(this.bytes.buffer);
    this.offset = 0;
    this.pending = 0;
    this.failed = false;
    this.port.onmessage = () => { if (this.pending > 0) this.pending--; };
  }
  process(inputs) {
    if (this.failed) return false;
    const channels = inputs[0];
    if (!channels || !channels.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let value = 0;
      for (const channel of channels) value += channel[i] / channels.length;
      value = Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
      this.view.setInt16(this.offset, Math.round(value * (value < 0 ? 32768 : 32767)), true);
      this.offset += 2;
      if (this.offset === this.bytes.length) {
        // Bound the port backlog to two 50 ms packets, rather than queueing audio indefinitely.
        if (this.pending === 2) {
          this.failed = true;
          this.port.postMessage(null);
          return false;
        }
        this.pending++;
        this.port.postMessage(this.bytes, [this.bytes.buffer]);
        this.bytes = new Uint8Array(2400);
        this.view = new DataView(this.bytes.buffer);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor(${JSON.stringify(processorName)}, DictationCapture);
`;

/**
 * Call directly from a user gesture. Setup failures reject; later failures stop and call fail once.
 * Frames are mono s16le at 24 kHz, normally 100 ms (4,800 bytes), never over 12,000 bytes.
 * stop() releases tracks synchronously and flushes an already-received 50 ms tail, if any.
 * Abort/failure discard all tails. No callbacks arrive after stop/abort; the worklet's unfinished
 * (<50 ms) packet is discarded. The caller owns consent and foreground lifetime.
 */
export async function startCapture(
  signal: AbortSignal,
  frame: (pcm: Uint8Array) => void,
  fail: () => void,
): Promise<{ stop(): void }> {
  const abortError = () => new DOMException("Microphone capture canceled", "AbortError");
  if (signal.aborted) throw abortError();
  if (!globalThis.isSecureContext || !globalThis.navigator?.mediaDevices?.getUserMedia
      || typeof AudioContext === "undefined" || typeof AudioWorkletNode === "undefined") {
    throw new Error("Secure microphone access and Web Audio worklets are required");
  }

  let context: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let node: AudioWorkletNode | undefined;
  let blobUrl: string | undefined;
  let stopped = false;
  let started = false;
  let wasRunning = false;
  let packet = new Uint8Array(4800);
  let used = 0;
  const tracks: MediaStreamTrack[] = [];
  let rejectSetup!: (error: unknown) => void;
  const interrupted = new Promise<never>((_, reject) => { rejectSetup = reject; });
  // A synchronous setup exception can happen before the race below is attached.
  void interrupted.catch(() => {});

  const attempt = (action: () => void) => { try { action(); } catch { /* Continue independent cleanup. */ } };
  const revokeBlob = () => {
    if (blobUrl === undefined) return;
    const url = blobUrl;
    blobUrl = undefined;
    attempt(() => URL.revokeObjectURL(url));
  };
  const stop = (flush: boolean) => {
    if (stopped) return;
    stopped = true;
    // Fence callbacks before stopping tracks; track/context events can fire during cleanup.
    for (const track of tracks) attempt(() => track.stop());
    signal.removeEventListener("abort", onAbort);
    for (const track of tracks) {
      attempt(() => track.removeEventListener("ended", onInterruption));
      attempt(() => track.removeEventListener("mute", onInterruption));
    }
    if (context) attempt(() => context!.removeEventListener("statechange", onStateChange));
    if (node) {
      node.port.onmessage = null;
      node.onprocessorerror = null;
      attempt(() => node!.port.close());
      attempt(() => node!.disconnect());
    }
    if (source) attempt(() => source!.disconnect());
    if (context) attempt(() => { void context!.close().catch(() => {}); });
    revokeBlob();
    const tail = flush && started && !signal.aborted && used ? packet.slice(0, used) : undefined;
    packet = new Uint8Array(0);
    used = 0;
    if (tail) frame(tail);
  };
  const onAbort = () => {
    if (stopped) return;
    stop(false);
    rejectSetup(abortError());
  };
  const interrupt = (error: unknown) => {
    if (stopped) return;
    stop(false);
    if (started) fail();
    else rejectSetup(error);
  };
  const onInterruption = () => interrupt(new Error("Microphone capture interrupted"));
  const onStateChange = () => {
    if (!context) return;
    if (context.state === "running") wasRunning = true;
    else if (wasRunning || context.state === "closed" || String(context.state) === "interrupted") onInterruption();
  };
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    context = new AudioContext({ sampleRate: 24000, latencyHint: "interactive" });
    if (context.sampleRate !== 24000 || !context.audioWorklet) {
      throw new Error("24 kHz AudioWorklet capture is unavailable");
    }
    context.addEventListener("statechange", onStateChange);
    // Resume before the first await so user activation is not lost to permission/module loading.
    const resumed = context.resume().then(() => {
      if (stopped) return;
      if (context!.state !== "running") throw new Error("Audio context did not resume");
      wasRunning = true;
    });
    void resumed.catch(() => {});
    blobUrl = URL.createObjectURL(new Blob([workletSource], { type: "text/javascript" }));
    const loaded = context.audioWorklet.addModule(blobUrl);
    void loaded.catch(() => {});
    const granted = navigator.mediaDevices.getUserMedia({
      audio: { channelCount: { ideal: 1 }, sampleRate: { ideal: 24000 } }, video: false,
    }).then(value => {
      if (stopped) {
        for (const track of value.getTracks()) attempt(() => track.stop());
        return;
      }
      stream = value;
      tracks.push(...value.getTracks());
      if (!tracks.length) throw new Error("Microphone has no tracks");
      for (const track of tracks) {
        track.addEventListener("ended", onInterruption);
        track.addEventListener("mute", onInterruption);
        if (track.readyState !== "live" || track.muted) throw new Error("Microphone is not live");
      }
    });
    await Promise.race([Promise.all([resumed, loaded, granted]), interrupted]);
    if (stopped || signal.aborted) throw abortError();
    if (context.state !== "running" || !stream) throw new Error("Microphone capture did not start");
    node = new AudioWorkletNode(context, processorName, {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCountMode: "max",
    });
    node.onprocessorerror = onInterruption;
    node.port.onmessage = event => {
      if (stopped || !started) return;
      const bytes: unknown = event.data;
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== 2400) {
        onInterruption();
        return;
      }
      try {
        node!.port.postMessage(null);
        packet.set(bytes, used);
        used += bytes.length;
        if (used === packet.length) {
          const complete = packet;
          packet = new Uint8Array(4800);
          used = 0;
          frame(complete);
        }
      } catch (error) { interrupt(error); }
    };
    source = context.createMediaStreamSource(stream);
    source.connect(node);
    // The processor leaves its output silent: connect to render, never monitor the microphone.
    node.connect(context.destination);
    started = true;
    return { stop: () => stop(true) };
  } catch (error) {
    stop(false);
    throw error;
  } finally {
    revokeBlob();
  }
}
