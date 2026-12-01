import { LitElement, css, html } from "lit";
import { chatReadingSections } from "./chat-reading.js";
import type { VoicePresentation } from "./presentation.js";
import { ModelSpeechOutput } from "./speech-output.js";
import { TTS_IMPORT_ONLY_REASON } from "./speech-pack-kind.js";
import { WorkerTtsRuntime } from "./tts-runtime.js";

/** A snapshot of one durable assistant entry. Only the exact preview can be passed to
 * synthesis, and only a fully finished section advances the cursor. No automatic replay. */
export class ChatReader extends LitElement {
  presentation?: VoicePresentation;
  onDisconnect?: () => void;
  private releaseStyles?: () => void;
  private bound = () => false;
  private reply?: () => Promise<void>;
  private sections: string[] = [];
  private index = 0;
  private status = "Nothing playing. Read the preview with English Heart on this device.";
  private epoch = 0;
  private busy = false;
  private speech?: ModelSpeechOutput;
  private file?: File;
  private picking = false;
  private get dialog() { return this.renderRoot.querySelector("dialog")!; }
  private current(epoch: number) { return this.epoch === epoch && this.isConnected && !document.hidden && this.bound(); }
  async open(text: string, bound: () => boolean, reply: () => Promise<void>) {
    this.bound = bound; this.reply = reply;
    try { this.sections = chatReadingSections(text); if (!this.sections.length) this.status = "No readable text in this message."; }
    catch (error) { this.status = String(error); }
    const epoch = this.epoch;
    this.requestUpdate(); await this.updateComplete;
    if (this.current(epoch)) this.dialog.showModal();
  }
  private teardown() {
    ++this.epoch; this.busy = false; this.picking = false; this.file = undefined;
    const output = this.speech; this.speech = undefined;
    return output?.dispose();
  }
  private hide = () => {
    if (!document.hidden) return;
    if (this.picking) { void this.teardown(); this.status = "Playback off."; this.requestUpdate(); }
    else this.remove();
  };
  connectedCallback() {
    super.connectedCallback();
    this.releaseStyles = this.presentation?.styles.registerRoot(this.shadowRoot!, { sharedUi: true });
    document.addEventListener("visibilitychange", this.hide);
  }
  disconnectedCallback() {
    void this.teardown(); this.reply = undefined;
    document.removeEventListener("visibilitychange", this.hide); this.releaseStyles?.();
    super.disconnectedCallback(); this.onDisconnect?.(); this.onDisconnect = undefined;
  }
  private async run(importFile?: File) {
    const epoch = this.epoch;
    if (this.busy || !this.current(epoch) || !this.dialog.open || (!importFile && !this.sections[this.index])) return;
    this.busy = true;
    const output = this.speech ??= new ModelSpeechOutput(() => this.requestUpdate(), () => new WorkerTtsRuntime());
    try {
      if (importFile) {
        await output.prepare({ source: "import", file: importFile });
        if (this.current(epoch)) { this.file = undefined; this.status = "Playback pack ready. Nothing has played."; }
      } else {
        // Read itself grants permission for this section; not a standing auto-read mode.
        output.setEnabled(true);
        await output.speak(this.sections[this.index], { prepareCached: true });
        if (this.current(epoch)) {
          this.index++;
          this.status = this.index === this.sections.length ? "End of reply." : "Section finished. Next section preview:";
        }
      }
    } catch (error) {
      if (this.current(epoch)) this.status = `${output.status.partialPlayback ? "Section played only in part. " : ""}${error instanceof Error ? error.message : String(error)}`;
    } finally { if (this.current(epoch)) { this.busy = false; this.requestUpdate(); } }
  }
  private async interrupt() {
    if (!this.current(this.epoch) || !this.dialog.open) return;
    const stopped = this.teardown(), epoch = this.epoch;
    this.busy = true; this.status = "Stopping playback…"; this.requestUpdate();
    const safe = await stopped;
    if (!this.current(epoch)) return;
    if (safe === false) { this.busy = false; this.status = "Audio unsafe; reload before recording. Text chat is still available."; this.requestUpdate(); return; }
    await this.reply?.(); // opens a bound editor dialog; a separate Record tap is required
  }
  static styles = css`
    dialog { font:inherit; background:var(--pi-bg,Canvas); color:var(--pi-text,CanvasText); border:1px solid var(--pi-border,#888); border-radius:12px; padding:16px; max-width:min(28em,calc(100vw - 48px)); max-height:80dvh; overflow:auto; overflow-wrap:anywhere }
    dialog::backdrop { background:#0008 } h2 { margin:0 } button, input, summary { color:inherit; font:inherit; min-height:44px; max-width:100% } button { margin:4px 4px 4px 0 }
    .stop { position:sticky; top:0; background:var(--pi-bg,Canvas) } pre { white-space:pre-wrap } label { display:block }
  `;
  render() {
    const state = this.speech?.state, active = this.busy && state && ["preparing", "synthesizing", "playing"].includes(state);
    return html`<dialog aria-labelledby="reader-heading" @cancel=${(e: Event) => { e.preventDefault(); this.remove(); }} @keydown=${(e: Event) => e.stopPropagation()}>
      <h2 id="reader-heading">Read reply aloud</h2>
      <div class="stop"><button class="ui-button" @click=${() => this.remove()}>Stop / close</button>
      <button class="ui-button" ?disabled=${this.busy && !this.speech} @click=${this.interrupt}>Stop and dictate reply</button></div>
      <p role="status">${active ? state === "preparing" ? "Preparing local playback pack…" : state === "playing" ? "Playing section…" : "Generating section…" : this.status}</p>
      ${this.sections[this.index] ? html`<p>Section ${this.index + 1} of ${this.sections.length} · exact spoken text</p>
      <pre aria-label="Spoken preview">${this.sections[this.index]}</pre>
      <button class="ui-button" ?disabled=${this.busy} @click=${() => this.run()}>${this.index ? "Continue reading" : "Read section"}</button>` : ""}
      <details><summary>English playback setup</summary>
      <p>Read uses the verified local cache. If missing, import the matching playback pack (~116 MB). ${TTS_IMPORT_ONLY_REASON}</p>
      <label>Playback pack (.pivoice)<input type="file" accept=".pivoice" ?disabled=${this.busy || this.speech?.ready}
        @click=${() => { this.picking = true; }} @cancel=${() => { this.picking = false; }}
        @change=${(e: Event) => { this.picking = false; this.file = (e.target as HTMLInputElement).files?.[0]; this.requestUpdate(); }}></label>
      <button class="ui-button" ?disabled=${this.busy || !this.file || this.speech?.ready} @click=${() => { if (this.file) void this.run(this.file); }}>Import playback pack</button></details></dialog>`;
  }
}
if (!customElements.get("compn3rd-chat-reader")) customElements.define("compn3rd-chat-reader", ChatReader);
