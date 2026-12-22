// Native session events are private to the server/companion bridge, not browser operations.
export const REQUEST = "compn3rd.dictation:request:v1";
export const REPLY = "compn3rd.dictation:reply:v1";
export const START_MS = 15_000;
export const AUDIO_IDLE_MS = 15_000;
export const FINISH_MS = 20_000;
const MAX_FRAME_BYTES = 12_000;

const codes = ["invalid_request", "busy", "session_unavailable", "provider_failed", "timeout"] as const;
export type ErrorCode = typeof codes[number];
export type Response = { type: "ready" } | { type: "result"; text: string } | { type: "error"; code: ErrorCode };
export function isCode(value: unknown): value is ErrorCode { return codes.some(code => code === value); }
export function fields(value: unknown, ...keys: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
export function control(frame: unknown, type: "start" | "cancel" | "ready"): boolean {
  return fields(frame, "type") && frame.type === type;
}
export function transcript(value: unknown): value is string {
  return typeof value === "string" && value.length <= 16_000 && !!value.trim()
    && Buffer.byteLength(JSON.stringify(value)) <= 48_000;
}

/** Each trust boundary independently validates order, canonical base64 and whole samples. */
export class PcmSequence {
  private next = 0;
  accept(frame: unknown): { pcm: Uint8Array } | { finish: true } | { error: ErrorCode } {
    if (fields(frame, "type", "seq") && frame.type === "finish" && frame.seq === this.next && this.next > 0) return { finish: true };
    if (!fields(frame, "type", "seq", "pcm") || frame.type !== "audio" || frame.seq !== this.next
      || typeof frame.pcm !== "string" || !frame.pcm.length || frame.pcm.length > MAX_FRAME_BYTES / 3 * 4) return { error: "invalid_request" };
    const pcm = Buffer.from(frame.pcm, "base64");
    if (!pcm.length || pcm.length % 2 !== 0 || pcm.toString("base64") !== frame.pcm) return { error: "invalid_request" };
    this.next++;
    return { pcm };
  }
}
