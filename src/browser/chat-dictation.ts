import { LitElement, css, html } from "lit";
import type { PluginAction, PluginActivationContext, PluginPromptEditor, PluginSelectionSnapshot } from "@jmfederico/pi-web/plugin-api";
import { LocalRecognizer, type SpeechPreparation } from "./audio.ts";
import type { VoicePresentation } from "./presentation.js";

// A prompt editor from a palette action is not a permanent handle to a session.
// Compare a fresh public selection at the effect, not just at action invocation.
export function chatKey(s: PluginSelectionSnapshot): string | undefined {
  const session = s.selectedSession, w = s.selectedWorkspace;
  if (!s.selectedMachine?.id || !w?.projectId || !w.id || !session?.id || session.pending || session.archived) return;
  return JSON.stringify([s.selectedMachine.id, w.projectId, w.id, session.id]);
}

class ChatDictation extends LitElement {
  private recognizer?: LocalRecognizer;
  private prompt?: PluginPromptEditor;
  private bound = () => false;
  private epoch = 0;
  private status = "Microphone off. Record a short question, then review it in Pi’s prompt.";
  private base?: string;
  private recovery = "";
  private file?: File;
  private picking = false;
  private releaseStyles?: () => void;
  presentation?: VoicePresentation;
  onDisconnect?: () => void;
  private get dialog() { return this.renderRoot.querySelector("dialog")!; }
  private current(epoch: number) {
    return this.epoch === epoch && this.isConnected && !document.hidden && this.bound();
  }
  async open(prompt: PluginPromptEditor, bound: () => boolean) {
    this.bound = bound;
    this.prompt = prompt;
    const epoch = this.epoch;
    await this.updateComplete;
    if (!this.current(epoch)) return;
    if (!this.dialog.open) this.dialog.showModal();
  }
  private off() {
    ++this.epoch;
    this.recognizer?.dispose(); this.recognizer = undefined;
    this.base = undefined; this.recovery = ""; this.file = undefined; this.picking = false;
  }
  private hide = () => {
    if (!document.hidden) return;
    // Android may hide this document for its file picker. Keep only the scoped
    // input; a later selection is inert until a fresh visible Import click.
    if (this.picking) { this.off(); this.status = "Microphone off."; this.requestUpdate(); }
    else this.remove();
  };
  connectedCallback() {
    super.connectedCallback();
    this.releaseStyles = this.presentation?.styles.registerRoot(this.shadowRoot!, { sharedUi: true });
    document.addEventListener("visibilitychange", this.hide);
  }
  disconnectedCallback() {
    this.off(); this.prompt = undefined;
    this.releaseStyles?.(); document.removeEventListener("visibilitychange", this.hide);
    super.disconnectedCallback();
    this.onDisconnect?.(); this.onDisconnect = undefined;
  }
  private recognized(epoch: number, text: string) {
    if (!this.current(epoch) || !this.dialog.open || this.base === undefined || !this.prompt) return;
    const before = this.base, prompt = this.prompt;
    this.base = undefined;
    // Never overwrite a selection or race a restored/edited draft. The public
    // API cannot distinguish an empty editor from an unmounted one on read.
    if (prompt.getText() !== before || prompt.getSelection()) {
      this.recovery = text; this.status = "Prompt changed. Nothing inserted; copy the transcript if wanted.";
    } else {
      const addition = before ? ` ${text}` : text;
      this.dialog.close(); // release modal focus before insertText focuses Pi's editor
      if (!this.current(epoch)) return;
      try {
        prompt.insertText(addition); // no dispatch/worker/provider capability here
        if (prompt.getText() === before) throw new Error("Prompt unavailable");
        this.status = "Microphone off. Review the draft and use Pi’s Send.";
      } catch {
        // Do not assume a thrown insertion did nothing. Never replay it.
        this.status = "Could not confirm insertion. Check Pi’s prompt before copying.";
        this.recovery = text;
        if (this.current(epoch)) this.dialog.showModal();
      }
    }
    this.requestUpdate();
  }
  private async start(options: SpeechPreparation, record: boolean) {
    const epoch = this.epoch;
    if (!this.current(epoch) || !this.dialog.open || (this.recognizer && !["unprepared", "ready"].includes(this.recognizer.state))) return;
    try {
      if (record && this.prompt?.getSelection()) throw new Error("Deselect the prompt text before recording; dictation does not replace selected text.");
      this.base = record ? this.prompt?.getText() : undefined;
      this.recovery = "";
      const r = this.recognizer ??= new LocalRecognizer({
        status: message => { if (this.current(epoch)) { this.status = message; this.requestUpdate(); } },
        transcript: text => this.recognized(epoch, text),
      });
      if (!r.ready) await r.prepare(options);
      if (record && this.current(epoch) && this.dialog.open) await r.start();
    } catch (error) { if (this.current(epoch)) this.status = error instanceof Error ? error.message : String(error); }
    this.requestUpdate();
  }
  private async finish() {
    const epoch = this.epoch;
    try { await this.recognizer?.finish(); }
    catch (error) { if (this.current(epoch)) this.status = error instanceof Error ? error.message : String(error); }
    this.requestUpdate();
  }
  static styles = css`
    dialog { font:inherit; background:var(--pi-bg,Canvas); color:var(--pi-text,CanvasText); border:1px solid var(--pi-border,#888); border-radius:12px; padding:16px; max-width:min(28em,calc(100vw - 48px)); max-height:80dvh; overflow:auto; overflow-wrap:anywhere }
    dialog::backdrop { background:#0008 } h2 { margin:0 } button, input, summary { color:inherit; font:inherit; min-height:44px; max-width:100% } button { margin:4px 4px 4px 0 } details { margin-top:12px } label { display:block } pre { white-space:pre-wrap }
  `;
  render() {
    const state = this.recognizer?.state ?? "unprepared", idle = ["unprepared", "ready"].includes(state);
    return html`<dialog aria-labelledby="dictation-heading" @cancel=${(e: Event) => { e.preventDefault(); this.remove(); }} @keydown=${(e: Event) => e.stopPropagation()}>
      <h2 id="dictation-heading">Dictate into chat</h2>
      <p>English · on this device · inserts at the cursor. Only Pi’s Send submits the draft.</p>
      <p role="status">${this.status}</p>
      ${this.recovery ? html`<pre aria-label="Unconfirmed transcript">${this.recovery}</pre>` : ""}
      ${state === "recording" ? html`<button class="ui-button" @click=${this.finish}>Finish dictation</button>` : html`<button class="ui-button" ?disabled=${!idle} @click=${() => this.start({ source: "cache" }, true)}>Record question</button>`}
      <button class="ui-button" @click=${() => this.remove()}>Cancel / voice off</button>
      <details><summary>English microphone setup</summary>
        <p>Record uses the verified local cache. If missing, download once or import the matching recognition pack. Setup never records.</p>
        <button class="ui-button" ?disabled=${state !== "unprepared"} @click=${() => this.start({ source: "download" }, false)}>Download English recognition pack · ~65 MB</button>
        <label>Recognition pack (.pivoice)<input type="file" accept=".pivoice" ?disabled=${state !== "unprepared"}
          @click=${() => { this.picking = true; }} @cancel=${() => { this.picking = false; }}
          @change=${(e: Event) => { this.picking = false; this.file = (e.target as HTMLInputElement).files?.[0]; this.requestUpdate(); }}></label>
        <button class="ui-button" ?disabled=${state !== "unprepared" || !this.file} @click=${() => { if (this.file) void this.start({ source: "import", file: this.file }, false); }}>Import recognition pack</button>
      </details></dialog>`;
  }
}
if (!customElements.get("compn3rd-chat-dictation")) customElements.define("compn3rd-chat-dictation", ChatDictation);

export function chatDictation(host: PluginActivationContext, presentation: () => VoicePresentation | undefined) {
  let element: ChatDictation | undefined, key: string | undefined, url = "";
  const close = () => { element?.remove(); element = undefined; key = undefined; };
  const valid = () => !!key && !host.lifetimeSignal.aborted && url === location.href && chatKey(host.selection!.getSnapshot()) === key;
  const unsubscribe = host.selection?.subscribe(snapshot => { if (chatKey(snapshot) !== key) close(); });
  // Basic selection does not include view changes. In Android Chromium even
  // same-document push/replaceState navigations emit a Navigation API event.
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  const events = new AbortController(), options = { signal: events.signal };
  const dispose = () => { close(); unsubscribe?.(); events.abort(); };
  navigation?.addEventListener("navigate", event => {
    if ((event as Event & { destination?: { url: string } }).destination?.url !== url) close();
  }, options);
  for (const event of ["pagehide", "popstate", "hashchange"]) window.addEventListener(event, close, options);
  host.lifetimeSignal.addEventListener("abort", dispose, options);
  const action: PluginAction = {
    id: "chat.dictate", title: "Dictate into chat", description: "Use the local microphone to edit the selected chat’s prompt", group: "Voice",
    enabled: c => !!host.selection && !!chatKey(c.state) && c.state.mainView === "chat",
    disabledReason: () => "Open a ready conversation in Chat with selection support.",
    run: async c => {
      const target = chatKey(c.state);
      if (!target || target !== chatKey(host.selection?.getSnapshot() ?? {}) || c.state.mainView !== "chat" || host.lifetimeSignal.aborted || document.hidden) return;
      if (!element?.isConnected || key !== target || !valid()) {
        close(); key = target; url = location.href;
        element = document.createElement("compn3rd-chat-dictation") as ChatDictation;
        element.onDisconnect = () => { element = undefined; key = undefined; };
        element.presentation = presentation(); document.body.append(element);
      }
      await element.open(c.prompt, valid);
    },
  };
  return { action, dispose };
}
