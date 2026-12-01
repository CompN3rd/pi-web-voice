import { LitElement, html, css } from "lit";
import { chatVoice } from "./chat-voice.js";
import { repeat } from "lit/directives/repeat.js";
import { appendDictation, attentionOrder, instructionTitle, needsAttention, replyEligible, statusLabel, targetKey, workerBriefing, workerCounts } from "./voice-desk.js";
import type { PiWebPlugin, WorkspacePanelContext, JsonValue } from "@jmfederico/pi-web/plugin-api";
import { text, MAX_MODEL, type Command, type Lease, type Worker, type ModelOption } from "../protocol.ts";
import { LocalRecognizer } from "./audio.ts";
import type { SpeechPreparation } from "./recognition-runtime.ts";
import { TTS_IMPORT_ONLY_REASON, type SpeechPackKind } from "./speech-pack-kind.js";
import { inspectSpeechCache, clearSpeechCache, type SpeechPackInfo, type SpeechCacheState } from "./speech-cache.js";
declare const __VOICE_PACKS__: Record<SpeechPackKind, SpeechPackInfo>;
import { ModelSpeechOutput, type ModelSpeechStatus } from "./speech-output.ts";
import { WorkerTtsRuntime } from "./tts-runtime.js";
import { pageSpeechCoordinator } from "./speech-coordinator.js";
import { ttsPrefix } from "./tts-contract.js";
import { createPresentation, english, stylesheetIntegration, type OptionalLocalization, type VoicePresentation } from "./presentation.js";
import type { MessageId } from "./ui-messages.js";

const SPEECH_CANCELLATION_FAILURE = "Audio teardown is uncertain. Microphone and playback blocked; reload this page to recover.";

const scope = (c?: WorkspacePanelContext) => c ? JSON.stringify([c.machine.id, c.workspace.projectId, c.workspace.id, c.state?.selectedSession?.id]) : "";
export class VoicePanel extends LitElement {
  static properties = { presentation: { attribute: false }, context: { attribute: false }, status: { state: true }, workers: { state: true }, drafts: { state: true }, transcript: { state: true }, taskTitle: { state: true }, model: { state: true }, target: { state: true }, models: { state: true }, detail: { state: true }, error: { state: true }, approving: { state: true }, selectedPack: { state: true }, selectedTtsPack: { state: true }, finishOnPause: { state: true }, receipt: { state: true } };
  context?: WorkspacePanelContext;
  presentation?: VoicePresentation;
  private boundPresentation?: VoicePresentation;
  private releaseStyles?: () => void;
  private unsubscribeLanguage?: () => void;
  private t(id: MessageId, values?: Record<string, string | number>) { return this.presentation?.t(id, values) ?? english(id, values); }
  private releasePresentation() {
    const unsubscribe = this.unsubscribeLanguage, release = this.releaseStyles;
    this.unsubscribeLanguage = undefined; this.releaseStyles = undefined;
    this.boundPresentation = undefined;
    try { unsubscribe?.(); } finally { release?.(); }
  }
  private bindPresentation() {
    if (!this.isConnected || !this.shadowRoot || this.boundPresentation === this.presentation) return;
    this.releasePresentation();
    const presentation = this.presentation;
    if (!presentation) { this.removeAttribute("dir"); return; }
    this.releaseStyles = presentation.styles.registerRoot(this.shadowRoot, { sharedUi: true });
    this.boundPresentation = presentation;
    const update = () => { this.dir = presentation.direction; this.requestUpdate(); };
    this.unsubscribeLanguage = presentation.subscribe(update);
    update();
  }
  private status = "Microphone off · prepare local speech or type below";
  private workers: Worker[] = [];
  private drafts: Command[] = [];
  private transcript = "";
  private taskTitle = "";
  private model = "";
  private target = "new";
  private models: ModelOption[] = [];
  private detail?: Worker;
  private detailSequence = 0;
  private reviewed = new Map<string, number>();
  private finishOnPause = false;
  private dictationBase = "";
  private receipt?: { command: Command; outcome: "admitted" | "unknown"; workerId?: string };
  private lastRefreshed = "";
  private refreshError = false;
  private error = "";
  private approving = false;
  private recognizer?: LocalRecognizer;
  private pickerSequence = 0;
  private picker?: { id: number; scope: string; kind: SpeechPackKind; input: HTMLInputElement };
  private selectedPack?: File;
  private selectedTtsPack?: File;
  private cacheStates: Partial<Record<SpeechPackKind, SpeechCacheState>> = {};
  private cacheAction?: SpeechPackKind;
  private speech?: ModelSpeechOutput;
  private playback?: { kind: "detail" | "status"; text: string; revisions: Map<string, number>; detailSequence: number };
  private captureTicket?: object;
  private get cancellationSafe() { return pageSpeechCoordinator().safe; }
  private get stopping() { return pageSpeechCoordinator().stopping; }
  private get speechBusy() { return !!this.speech && ["preparing", "synthesizing", "playing", "stopping"].includes(this.speech.state); }
  private get preparationBlocked() { return !this.cancellationSafe || this.stopping || !!this.cacheAction || this.approving || this.busy; }
  private timer?: ReturnType<typeof setInterval>;
  private unsubscribeAudio?: () => void;
  private generation = 0;
  private permissionEpoch = 0;
  private lastScope = "";
  private activeContext?: WorkspacePanelContext;
  private refreshing = false;
  private hide = () => {
    if (document.hidden) {
      // Android's Files picker may hide the page. Retain only its scoped selection
      // ticket, never audio/permission authority. Import still needs a fresh tap.
      this.shutdown(true);
      this.status = "Page hidden · microphone off; speech stop requested. Workers continue.";
    }
    else { this.requestUpdate(); this.run(() => this.refresh()); }
  };
  private pageExit = () => this.shutdown();
  private pageReturn = (event: PageTransitionEvent) => { if (event.persisted) this.shutdown(); };
  static styles = css`
    :host { display:block; color:var(--pi-text,var(--pi-fg,inherit)); padding:16px; max-width:960px; margin:auto; font:inherit; overflow-wrap:anywhere }
    h2,h3 { margin:.5em 0 } p { line-height:1.45 } .muted { opacity:.75 } .toolbar { display:flex; flex-wrap:wrap; gap:8px; margin:12px 0 }
    button,select,input,textarea { font:inherit; color:inherit; background:var(--pi-bg,transparent); border:1px solid var(--pi-border,#888); border-radius:6px; padding:10px; min-height:44px; max-width:100%; box-sizing:border-box }
    button { cursor:pointer } button:disabled { opacity:.5; cursor:default } button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible { outline:2px solid var(--pi-accent,#5b9aff); outline-offset:2px }
    .primary { border:2px solid var(--pi-accent,#5b9aff) } .danger { border-color:var(--pi-danger,var(--pi-error,#c66)) } section,article { border:1px solid var(--pi-border,#888); border-radius:8px; padding:12px; margin:12px 0 }
    label { display:block; margin:8px 0 } input,textarea,select { width:100% } input[type=checkbox] { width:auto; min-height:auto } textarea { min-height:110px } pre { white-space:pre-wrap; overflow-wrap:anywhere; max-height:24em; overflow:auto }
    .error { color:var(--pi-danger,var(--pi-error,#e77)); border-inline-start:3px solid currentColor; padding:12px } .id { overflow-wrap:anywhere; font-size:.85em } .state { font-weight:600 }
    :host { max-width:840px; padding:clamp(12px,3vw,24px); line-height:1.5; --voice-accent:var(--pi-accent,#4979d3) }
    h2 { font-size:1.7em; letter-spacing:-.025em } h4 { font-size:1.1em; margin:4px 0 10px } header { margin-bottom:18px }
    .eyebrow { font-size:.78em; text-transform:uppercase; letter-spacing:.08em; opacity:.8 }
    .route { margin:6px 0 } .compact { font-size:.88em; margin:8px 0 }
    section { margin:18px 0; padding:clamp(12px,2vw,20px); border-radius:16px }
    article { border-radius:12px; margin:10px 0 } .section-heading { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px }
    .overview { border-block:1px solid var(--pi-border,#888); padding:10px 0; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px }
    .overview p { margin:4px 0 } .badge { display:inline-block; border:1px solid var(--pi-border,#888); border-radius:100px; padding:4px 10px; font-size:.8em }
    .composer { border-color:var(--voice-accent) } .capture { border-block:1px solid var(--pi-border,#888); margin:14px 0; padding:8px 0 }
    .primary { border-color:var(--voice-accent); background:color-mix(in srgb,var(--voice-accent) 12%,transparent); font-weight:600 }
    .microphone { flex:1; min-height:56px } .microphone[aria-pressed=true] { border-color:var(--pi-danger,var(--pi-error,#c66)); background:color-mix(in srgb,var(--pi-danger,var(--pi-error,#c66)) 15%,transparent) }
    .check { display:flex; align-items:center; gap:10px; min-height:44px } .check input { flex-shrink:0; width:20px; height:20px }
    .task-options { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px }
    .question,.receipt { border-inline-start:3px solid var(--voice-accent); padding:8px 12px; margin:12px 0 }
    .proposal,.detail { border:2px solid var(--voice-accent) } .unreviewed { border-inline-start:4px solid var(--voice-accent) }
    .worker-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr)); gap:12px }
    .worker-grid article { min-width:0; margin:0; display:flex; flex-direction:column; align-items:flex-start }
    .worker-grid .toolbar { margin-top:auto; padding-top:12px } .setup { border:1px solid var(--pi-border,#888); border-radius:12px; padding:12px; margin:12px 0 }
    summary { cursor:pointer; min-height:44px; align-content:center } summary:focus-visible { outline:2px solid var(--voice-accent) }
    pre { font:inherit; line-height:1.55; border-radius:8px; padding:8px; background:color-mix(in srgb,var(--voice-accent) 5%,transparent) }
    button { transition:background .12s } button:hover:not(:disabled) { background:color-mix(in srgb,var(--voice-accent) 15%,transparent) }
    @media(max-width:480px) { .task-options { grid-template-columns:1fr; gap:0 } .toolbar>button { flex-grow:1 } .capture .toolbar>button:first-child { flex-basis:100% } }
    @media(prefers-reduced-motion:reduce) { button { transition:none } }
  `;
  connectedCallback() {
    super.connectedCallback();
    void this.updateComplete.then(() => { if (this.isConnected) this.bindPresentation(); });
    this.unsubscribeAudio = pageSpeechCoordinator().subscribe(() => this.requestUpdate());
    document.addEventListener("visibilitychange", this.hide);
    window.addEventListener("pagehide", this.pageExit);
    window.addEventListener("pageshow", this.pageReturn);
    this.timer = setInterval(() => {
      const generation = this.generation;
      void this.refresh().catch(error => { if (this.current(generation)) this.showError(error); });
    }, 5000);
  }
  disconnectedCallback() { this.shutdown(); this.unsubscribeAudio?.(); this.unsubscribeAudio = undefined; clearInterval(this.timer); document.removeEventListener("visibilitychange", this.hide); window.removeEventListener("pagehide", this.pageExit); window.removeEventListener("pageshow", this.pageReturn); super.disconnectedCallback(); this.releasePresentation(); }
  protected updated() {
    this.bindPresentation();
    const key = scope(this.context);
    if (key !== this.lastScope) {
      this.shutdown(); this.activeContext = this.context; this.lastScope = key;
      this.workers = []; this.models = []; this.reviewed.clear(); this.receipt = undefined; this.lastRefreshed = ""; this.refreshError = false; this.taskTitle = ""; this.model = ""; this.target = "new"; this.error = "";
      this.run(() => this.refresh());
    }
    if (!this.speech && this.isConnected && !document.hidden) {
      const generation = this.generation;
      this.speech = new ModelSpeechOutput(() => {
        if (this.current(generation)) this.requestUpdate();
      }, () => new WorkerTtsRuntime());
      this.requestUpdate();
    }
  }
  private current(generation: number, epoch = this.permissionEpoch) {
    return generation === this.generation && epoch === this.permissionEpoch && this.isConnected && !document.hidden && this.lastScope === scope(this.context);
  }
  private showError(error: unknown) { this.error = error instanceof Error ? error.message : String(error); }
  private async request(operation: string, input: unknown = {}) {
    const context = this.context; const generation = this.generation;
    if (!context?.peer?.request) throw new Error("Paired Voice backend unavailable. Text drafts remain local until exact approval.");
    const result = await context.peer.request(operation, input as JsonValue);
    if (!this.current(generation) || scope(context) !== scope(this.context)) throw new Error("Selection changed; stale result discarded. Accepted work may continue.");
    return result;
  }
  private async refresh() {
    if (!this.context || !this.isConnected || document.hidden || this.refreshing) return;
    this.refreshing = true;
    const generation = this.generation;
    try {
      const value = await this.request("list");
      if (!Array.isArray(value)) throw new Error("Invalid worker list");
      this.acceptWorkers(value as unknown as Worker[]);
      this.lastRefreshed = new Date().toLocaleTimeString(); this.refreshError = false;
    } catch (error) { if (generation === this.generation) this.refreshError = true; throw error; }
    finally { if (generation === this.generation) { this.refreshing = false; this.requestUpdate(); } }
  }
  private acceptWorkers(incoming: Worker[]) {
    // A list started before a detail read can arrive later. Never roll a known revision back.
    this.workers = incoming.map(worker => {
      const known = this.workers.find(w => w.id === worker.id);
      return known && known.revision > worker.revision ? known : worker;
    });
    if (this.playback && [...this.playback.revisions].some(([id, revision]) => {
      const current = this.workers.find(w => w.id === id);
      return !current || current.revision > revision;
    })) this.stopPlayback();
    const detail = this.detail;
    if (detail) {
      const current = this.workers.find(w => w.id === detail.id);
      if (!current || current.revision > detail.revision) this.closeDetail();
    }
    if (this.target && this.target !== "new" && !this.replyTarget()) {
      this.shutdown(); this.target = "";
      this.status = "Worker revision changed · draft discarded. Select an exact target again.";
    }
  }
  private closeDetail() {
    this.detailSequence++;
    this.detail = undefined;
    if (this.playback?.kind === "detail") this.stopPlayback();
  }
  private async readDetail(worker: Worker, reply = false) {
    const sequence = ++this.detailSequence;
    if (this.playback?.kind === "detail") this.stopPlayback();
    try {
      const detail = await this.request("read", { workerId: worker.id }) as unknown as Worker;
      if (sequence !== this.detailSequence) return;
      if (detail.id !== worker.id || !Number.isSafeInteger(detail.revision)) throw new Error("Invalid worker detail");
      const current = this.workers.find(w => w.id === worker.id);
      if (!current || detail.revision < current.revision) {
        this.closeDetail();
        this.error = "Worker changed; read its latest result again.";
        return;
      }
      // The user may have started playback of the old detail while this read was pending.
      if (this.playback?.kind === "detail") this.stopPlayback();
      // Read may return a newer revision than list. Reconcile metadata before binding a reply.
      this.acceptWorkers(this.workers.map(w => w.id === detail.id ? { ...detail, text: "", question: detail.question ? "Input requested; read worker for details." : undefined } : w));
      if (reply) {
        if (!replyEligible(detail)) throw new Error("Worker is no longer ready for a reply. Inspect its conversation.");
        this.changeTarget(targetKey(detail));
      }
      this.detail = detail;
      const generation = this.generation;
      await this.updateComplete;
      if (this.current(generation) && this.detail === detail) {
        if (reply) await this.focusComposer();
        else this.renderRoot.querySelector<HTMLElement>(".detail h3")?.focus();
      }
    } catch (error) {
      if (sequence === this.detailSequence) throw error;
    }
  }
  private async focusComposer() {
    const generation = this.generation;
    await this.updateComplete;
    if (this.current(generation)) this.renderRoot.querySelector<HTMLElement>(".composer h3")?.focus();
  }
  private markReviewed(worker: Worker) {
    if (this.workers.some(w => targetKey(w) === targetKey(worker))) this.reviewed.set(worker.id, worker.revision);
    this.requestUpdate();
  }
  private async nextAttention() {
    const worker = attentionOrder(this.workers, this.reviewed).find(w => needsAttention(w) && this.reviewed.get(w.id) !== w.revision);
    if (worker) await this.readDetail(worker);
  }
  private revoke() {
    this.permissionEpoch++;
    // Capture the old peer: selection changes must revoke the old scope, not the new one.
    void this.activeContext?.peer?.request?.("disarm", {}).catch(() => {});
  }
  private shutdown(preservePicker = false) {
    this.revoke(); this.generation++; this.refreshing = false;
    this.closeDetail();
    if (!preservePicker || this.picker?.scope !== scope(this.context)) this.invalidatePicker();
    this.captureTicket = undefined;
    try { this.recognizer?.dispose(); } catch { pageSpeechCoordinator().latchUnsafe(); }
    this.recognizer = undefined; this.selectedPack = undefined; this.selectedTtsPack = undefined;
    this.playback = undefined;
    const speech = this.speech; this.speech = undefined;
    // The page coordinator owns unfinished teardown even after this wrapper is gone.
    speech?.setEnabled(false);
    if (speech) void speech.dispose().finally(() => this.requestUpdate());
    this.transcript = ""; this.dictationBase = ""; this.drafts = []; this.approving = false;
    this.status = "Microphone off · prepare local speech again. Workers continue.";
  }
  private async inspectPack(kind: SpeechPackKind) {
    const generation = this.generation;
    const state = await inspectSpeechCache(__VOICE_PACKS__[kind], new URL(kind === "tts" ? "./tts-cache/" : "./speech-cache/", import.meta.url));
    if (this.current(generation)) { this.cacheStates = { ...this.cacheStates, [kind]: state }; this.requestUpdate(); }
  }
  private async clearPack(kind: SpeechPackKind) {
    if (!this.cancellationSafe || this.stopping || this.cacheAction || this.approving || document.hidden || !this.isConnected) return;
    const generation = this.generation;
    const speech = this.speech;
    this.cacheAction = kind;
    this.invalidatePicker();
    if (kind === "tts") { this.selectedTtsPack = undefined; this.playback = undefined; }
    else { this.selectedPack = undefined; this.captureTicket = undefined; }
    this.requestUpdate();
    try {
      await pageSpeechCoordinator().clearPack(kind, async () => { await clearSpeechCache(__VOICE_PACKS__[kind]); });
      if (kind === "tts") speech?.setEnabled(false);
      if (this.current(generation)) await this.inspectPack(kind);
    } finally { this.cacheAction = undefined; this.requestUpdate(); }
  }
  private packBytes(kind: SpeechPackKind) { return __VOICE_PACKS__[kind].assets.reduce((total, asset) => total + asset.bytes, 0); }
  private cacheDescription(kind: SpeechPackKind) {
    const state = this.cacheStates[kind];
    return state ? `${state.state} · ${state.presentFiles}/${state.totalFiles} entries present (not integrity or initialized readiness)` : "Cache presence not inspected";
  }
  private invalidatePicker() {
    this.pickerSequence++;
    this.picker?.input.remove();
    this.picker = undefined;
  }
  private choosePack(kind: SpeechPackKind) {
    if (document.hidden || !this.isConnected || this.preparationBlocked
      || (kind === "tts" ? this.speechBusy || this.speech?.ready : this.speech?.state === "preparing" || this.recognizer?.ready)) return;
    this.invalidatePicker();
    if (kind === "recognition") this.selectedPack = undefined; else this.selectedTtsPack = undefined;
    // One physical input per ticket: a late native picker event can never inherit
    // a newer ticket from a reused input, including same-scope ABA transitions.
    const input = document.createElement("input");
    input.type = "file"; input.accept = ".pivoice"; input.hidden = true;
    const ticket = this.picker = { id: this.pickerSequence, scope: scope(this.context), kind, input };
    const finish = () => {
      const current = this.picker === ticket && ticket.id === this.pickerSequence && this.isConnected
        && ticket.scope === scope(this.context) && ticket.scope === this.lastScope;
      const file = input.files?.[0];
      input.remove();
      if (this.picker === ticket) this.picker = undefined;
      if (current && file) {
        if (kind === "recognition") this.selectedPack = file; else this.selectedTtsPack = file;
        this.requestUpdate();
      }
    };
    input.addEventListener("change", finish, { once: true });
    input.addEventListener("cancel", finish, { once: true });
    document.body.append(input);
    try { input.click(); } catch { this.invalidatePicker(); this.error = "File picker unavailable; use cached preparation (recognition also supports explicit download)."; }
  }
  private replyTarget() { return this.workers.find(w => targetKey(w) === this.target); }
  private changeTarget(value: string) { this.shutdown(); this.target = value; this.status = "Target changed · microphone work and drafts discarded. Prepare again or type below."; }
  private changeModel(value: string) { this.shutdown(); this.model = value; this.status = "Model changed · microphone work and drafts discarded. Prepare again or type below."; }
  private get busy() { return !!this.recognizer && ["preparing", "starting", "recording", "transcribing"].includes(this.recognizer.state); }
  private async prepare(options: SpeechPreparation = { source: "cache" }) {
    if (!this.cancellationSafe) throw new Error(SPEECH_CANCELLATION_FAILURE);
    if (document.hidden || !this.isConnected || this.preparationBlocked || this.speech?.state === "preparing" || this.recognizer?.ready) return;
    const generation = this.generation;
    const recognizer = new LocalRecognizer({
      status: message => { if (this.current(generation) && this.recognizer === recognizer) { this.status = message; this.requestUpdate(); } },
      transcript: message => {
        if (this.current(generation) && this.recognizer === recognizer) {
          try { this.transcript = appendDictation(this.dictationBase, message); }
          catch (error) { this.showError(error); }
          this.dictationBase = ""; this.drafts = [];
          this.status = "Untrusted local transcript · edit and propose; nothing submitted";
        }
      },
    });
    this.recognizer?.dispose(); this.recognizer = recognizer;
    try { await recognizer.prepare(options); }
    catch (error) {
      if (this.current(generation) && this.recognizer === recognizer) this.status = "Microphone off · local preparation failed; prepare explicitly to retry.";
      throw error;
    } finally { if (this.current(generation)) this.requestUpdate(); }
  }
  private async toggleRecording() {
    const recognizer = this.recognizer;
    if (!recognizer || document.hidden) return;
    if (recognizer.state === "recording") { await recognizer.finish(); return; }
    if (!recognizer.ready || this.approving || this.captureTicket || this.cacheAction || this.stopping) return;
    const generation = this.generation, epoch = this.permissionEpoch, target = this.target;
    const ticket = this.captureTicket = {};
    try {
      if (!this.cancellationSafe || await this.speech?.stop() === false) throw new Error(SPEECH_CANCELLATION_FAILURE);
      // Recheck every authority/source condition after asynchronous audio teardown.
      if (!this.current(generation, epoch) || this.captureTicket !== ticket || this.recognizer !== recognizer
        || this.target !== target || !recognizer.ready || this.approving || this.cacheAction || this.stopping) return;
      const worker = this.replyTarget();
      if (!target || (target !== "new" && (!worker || !replyEligible(worker)))) throw new Error("Select a new task or an exact settled worker revision first.");
      if (!this.cancellationSafe) throw new Error(SPEECH_CANCELLATION_FAILURE);
      this.revoke(); this.dictationBase = this.transcript; this.drafts = []; this.playback = undefined;
      await recognizer.start({ finishOnPause: this.finishOnPause });
    } catch (error) {
      if (this.recognizer === recognizer) this.status = "Microphone off · local capture failed; prepare explicitly to retry.";
      throw error;
    } finally { if (this.captureTicket === ticket) this.captureTicket = undefined; }
  }
  private async requestAllowance(): Promise<Lease> {
    const context = this.context; const peer = context?.peer;
    const epoch = this.permissionEpoch; const generation = this.generation;
    if (!peer?.request) throw new Error("Voice backend unavailable");
    const lease = await peer.request("arm", { count: 1 }) as unknown as Lease;
    if (!this.current(generation, epoch) || scope(context) !== scope(this.context)) {
      await peer.request("disarm", { token: lease.token }).catch(() => {});
      throw new Error("Approval was revoked while awaiting the server; instruction was not sent.");
    }
    return lease;
  }
  private async execute(command: Command) {
    if (this.approving || !this.drafts.includes(command) || this.busy) return;
    const generation = this.generation; const epoch = this.permissionEpoch; const peer = this.context?.peer;
    // Consume the proposal before awaiting anything. An uncertain attempt has no retry button.
    this.drafts = []; this.approving = true;
    let lease: Lease | undefined;
    let attempted = false;
    try {
      lease = await this.requestAllowance();
      if (!this.current(generation, epoch)) return;
      attempted = true;
      const admitted = await this.request("execute", { command, token: lease.token }) as unknown as Worker;
      this.receipt = { command, outcome: "admitted", workerId: admitted.id };
      this.transcript = "";
      if (command.kind === "start") this.taskTitle = "";
      await this.refresh();
    } catch (error) {
      if (attempted && this.current(generation, epoch) && this.receipt?.command !== command) {
        this.receipt = { command, outcome: "unknown", workerId: command.workerId ?? command.requestId };
        this.transcript = "";
      }
      if (this.receipt?.command === command && this.receipt.outcome === "admitted") throw new Error("Instruction admitted, but status refresh failed. Inspect workers; do not resubmit. " + (error instanceof Error ? error.message : String(error)));
      if (attempted) throw new Error("Instruction outcome may be unknown. Inspect workers/conversation; do not blindly resubmit. " + (error instanceof Error ? error.message : String(error)));
      throw error;
    } finally {
      if (lease) void peer?.request?.("disarm", { token: lease.token }).catch(() => {});
      if (this.current(generation, epoch)) this.approving = false;
    }
  }
  private propose(event: SubmitEvent) {
    event.preventDefault();
    this.run(() => {
      if (this.busy || this.approving) return;
      if (workerCounts(this.workers, this.reviewed).active >= 3) throw new Error("All three active or uncertain worker slots are occupied. Wait or inspect uncertain conversations; do not resubmit them.");
      const prompt = text(this.transcript, "instruction");
      const worker = this.replyTarget();
      if (this.target !== "new" && (!worker || !replyEligible(worker))) throw new Error("Select an exact settled worker revision first.");
      this.revoke();
      this.drafts = [worker
        ? { kind: "reply", requestId: crypto.randomUUID(), workerId: worker.id, expectedRevision: worker.revision, prompt }
        : { kind: "start", requestId: crypto.randomUUID(), title: text(this.taskTitle.trim() || instructionTitle(prompt), "title", 100), prompt, ...(this.model.trim() ? { model: text(this.model, "model", MAX_MODEL) } : {}) }];
    });
  }
  private run(action: () => unknown | Promise<unknown>) {
    const generation = this.generation; const context = scope(this.context);
    this.error = "";
    void Promise.resolve().then(() => { if (this.current(generation)) return action(); }).catch(error => { if (this.current(generation) && context === scope(this.context)) this.showError(error); });
  }
  private async prepareTts(options: SpeechPreparation = { source: "cache" }) {
    if (options.source === "download") throw new Error(TTS_IMPORT_ONLY_REASON);
    if (document.hidden || !this.isConnected || this.preparationBlocked || this.speechBusy || this.speech?.ready) return;
    const speech = this.speech;
    if (!speech) throw new Error("Playback controller unavailable; reload this page.");
    await speech.prepare(options);
    this.requestUpdate();
  }
  private stopPlayback() {
    this.playback = undefined;
    if (this.speech) void this.speech.stop().finally(() => this.requestUpdate());
  }
  private speechMessage(status?: ModelSpeechStatus) {
    if (!this.cancellationSafe) return SPEECH_CANCELLATION_FAILURE;
    if (this.stopping) return "Stopping audio · microphone and playback blocked until teardown settles";
    if (!status) return "Playback unprepared · text remains usable";
    if (status.state === "preparing" && status.progress?.phase === "checking") return `Checking TTS pack · ${status.progress.checkedBytes ?? 0} / ${status.progress.totalBytes ?? this.packBytes("tts")} bytes`;
    const messages: Record<ModelSpeechStatus["code"], string> = {
      unprepared: "Playback unprepared · prepare the TTS pack explicitly", preparing: "Preparing local TTS · no audio or microphone",
      ready: "Local TTS ready · enable Heart and tap Speak", synthesizing: "Synthesizing locally · microphone off", playing: "Playing local model audio",
      finished: "Speech finished", stopping: "Stopping audio · microphone and playback blocked until teardown settles",
      stopped: "Speech stopped · prepare TTS explicitly to speak again", failed: "Local TTS failed · prepare explicitly to retry; no fallback",
      "partial-playback": "Partial playback · remaining text was not spoken; prepare explicitly to retry", unsafe: SPEECH_CANCELLATION_FAILURE,
      disposed: "Playback off · prepare explicitly to speak again",
    };
    return messages[status.code];
  }
  private speak(kind: "detail" | "status") {
    const speech = this.speech;
    if (!speech?.ready || !speech.enabled || !this.cancellationSafe || this.stopping || this.busy || this.cacheAction || document.hidden || !this.isConnected) return;
    const detail = this.detail;
    if (kind === "detail" && !detail) return;
    const source = kind === "detail" ? [detail!] : this.workers;
    const value = kind === "detail" ? this.detailSpeech(detail!) : this.briefing();
    const job = this.playback = { kind, text: ttsPrefix(value), revisions: new Map(source.map(w => [w.id, w.revision])), detailSequence: this.detailSequence };
    const generation = this.generation;
    this.error = "";
    // Deliberately not run(): Web Audio create/resume must occur in this gesture stack.
    void speech.speak(job.text).catch(() => {
      if (this.current(generation) && this.playback === job) this.error = "Local playback did not complete. No fallback or automatic replay was attempted.";
    }).finally(() => { if (this.playback === job) this.playback = undefined; this.requestUpdate(); });
  }
  private workerNumber(worker: Worker) { return this.workers.findIndex(w => w.id === worker.id) + 1; }
  private briefing() { return `${this.context?.workspace.label ?? "Selected workspace"}. ${workerBriefing(this.workers, this.reviewed)}`; }
  private detailSpeech(worker: Worker) {
    return `${this.context?.workspace.label ?? "Selected workspace"}. Worker ${this.workerNumber(worker)}, ${worker.title}. ${statusLabel[worker.status]}. ${worker.question ?? worker.text}`;
  }
  private openConversation(worker: Worker) {
    const c = this.context;
    if (c && worker.sessionId) return c.navigate({ machineId: c.machine.id, projectId: c.workspace.projectId, workspaceId: c.workspace.id, sessionId: worker.sessionId, view: "chat" });
  }
  render() {
    const c = this.context, worker = this.replyTarget(), detail = this.detail;
    const recording = this.recognizer?.state === "recording";
    const microphoneState = this.t(!this.cancellationSafe ? "micUncertain"
      : this.stopping ? "micStopping" : this.recognizer?.state === "starting" ? "micOpening"
      : recording ? "micOn" : "micOff");
    const result = detail?.question ?? detail?.text ?? "";
    const statuses = this.playback?.kind === "status" ? this.playback.text : this.briefing();
    const counts = workerCounts(this.workers, this.reviewed);
    const ordered = attentionOrder(this.workers, this.reviewed);
    const canSpeak = this.cancellationSafe && !this.stopping && !this.busy && !this.cacheAction && this.speech?.ready && this.speech.enabled;
    return html`
      <header>
        <div class="eyebrow">${this.t("experimental")}</div>
        <h2>${this.t("heading")}</h2>
        <p class="route"><strong>${c?.machine.name} / ${c?.state?.selectedProject?.name ?? c?.workspace.projectId} / ${c?.workspace.label}</strong></p>
        <p class="muted compact">${this.t("limits")}</p>
      </header>
      <nav class="overview" aria-label=${this.t("attention")}>
        <p role="status" aria-live="polite"><strong>${this.t("updates", { count: counts.attention })}</strong> · ${this.t("questions", { count: counts.questions })} · ${this.t("active", { count: counts.active })}</p>
        <button class="ui-button" ?disabled=${!counts.attention} @click=${() => this.run(() => this.nextAttention())}>${this.t("reviewNext")}</button>
      </nav>
      <section class="composer" aria-label=${this.t("instruction")}>
        <div class="section-heading"><h3 tabindex="-1">${worker ? this.t("replyHeading", { number: this.workerNumber(worker) }) : this.t("taskHeading")}</h3><span class="badge" role="status">${microphoneState}</span></div>
        <form @submit=${(event: SubmitEvent) => this.propose(event)}>
          <label>${this.t("target")}<select class="ui-select" .value=${this.target} @change=${(event: Event) => this.changeTarget((event.target as HTMLSelectElement).value)}>
            <option value="">${this.t("selectTarget")}</option><option value="new">${this.t("newTask")}</option>
            ${this.workers.map(w => html`<option value=${targetKey(w)} ?disabled=${!replyEligible(w)}>${this.t("replyOption", { title: w.title, number: this.workerNumber(w), id: w.id, revision: w.revision, status: w.status })}</option>`)}
          </select></label>
          <p class="muted compact">${this.t("changeWarning")}</p>
          ${worker ? html`<p class="id">${this.t("replyIdentity", { id: worker.id, session: worker.sessionId, revision: worker.revision, model: worker.model })}</p>
            ${detail && targetKey(detail) === targetKey(worker) && detail.question ? html`<aside class="question"><strong>${this.t("savedQuestion")}</strong><pre>${detail.question}</pre></aside>` : html`<button class="ui-button" type="button" @click=${() => this.run(() => this.readDetail(worker))}>${this.t("readContext")}</button>`}` : ""}
          <div class="capture" aria-label=${this.t("speechControls")}>
            <p class="state" role="status">${this.cancellationSafe ? this.status : SPEECH_CANCELLATION_FAILURE}</p>
            <div class="toolbar">
              <button class="ui-button" type="button" ?disabled=${this.preparationBlocked || this.speech?.state === "preparing" || this.recognizer?.ready} @click=${() => this.run(() => this.prepare())}>${this.t("prepareRecognition")}</button>
              <button type="button" class="ui-button ui-button--primary primary microphone" aria-pressed=${recording ? "true" : "false"} ?disabled=${!this.cancellationSafe || this.stopping || this.cacheAction || this.approving || !!this.captureTicket || (!recording && !this.recognizer?.ready) || !this.target || (!!worker && !replyEligible(worker))} @click=${() => this.run(() => this.toggleRecording())}>${this.t(recording ? "finishRecording" : "startRecording")}</button>
              <button type="button" class="ui-button danger" @click=${() => this.shutdown()}>${this.t("voiceOff")}</button>
            </div>
            <label class="check"><input type="checkbox" .checked=${this.finishOnPause} ?disabled=${this.busy} @change=${(event: Event) => { this.finishOnPause = (event.target as HTMLInputElement).checked; }}>${this.t("pause")}</label>
            <p class="muted compact">${this.transcript ? this.t("append") : ""} ${this.t("recordingLimit")} ${this.t(this.finishOnPause ? "pauseLimit" : "tapFinish")} ${this.t("approvalRequired")}</p>
          </div>
          <label>${this.t("transcript")}<textarea name="prompt" required maxlength="16000" placeholder=${this.t(worker ? "replyPlaceholder" : "taskPlaceholder")} ?disabled=${this.busy || this.approving} .value=${this.transcript} @input=${(event: Event) => { this.transcript = (event.target as HTMLTextAreaElement).value; this.drafts = []; this.revoke(); }}></textarea></label>
          ${!worker ? html`<div class="task-options">
            <label>${this.t("title")}<input name="title" ?disabled=${this.approving} maxlength="100" placeholder=${this.t("titlePlaceholder")} .value=${this.taskTitle} @input=${(event: Event) => { this.taskTitle = (event.target as HTMLInputElement).value; this.drafts = []; this.revoke(); }}></label>
            <label>${this.t("model")}<input name="model" list="voice-models" maxlength="512" .value=${this.model} @input=${(event: Event) => this.changeModel((event.target as HTMLInputElement).value)}><datalist id="voice-models">${this.models.map(m => html`<option value=${m.id}>${m.name}</option>`)}</datalist></label>
          </div>` : ""}
          <button class="ui-button ui-button--primary primary" type="submit" ?disabled=${this.busy || this.approving || counts.active >= 3 || !this.transcript.trim() || !this.target || (!!worker && !replyEligible(worker))}>${this.t("propose")}</button>
          ${counts.active >= 3 ? html`<p class="state">${this.t("full")}</p>` : ""}
          <p class="muted compact">${this.t("costs")}</p>
        </form>
        ${this.drafts.map(d => html`<article class="proposal" aria-label=${this.t("proposal")}><h3>${this.t("proposalHeading", { title: d.kind === "start" ? d.title! : this.t("followUp") })}</h3>
          <p>${c?.machine.name} / ${c?.workspace.projectId} / ${c?.workspace.label}</p>
          <p class="id">${d.workerId ? this.t("replyIdentity", { id: d.workerId, session: worker?.sessionId ?? "", revision: d.expectedRevision!, model: worker?.model ?? "" }) : this.t("newWorker", { model: d.model ?? this.t("piDefault") })} · ${this.t("requestSuffix", { id: d.requestId })}</p><pre>${d.prompt}</pre>
          <div class="toolbar"><button class="ui-button ui-button--primary primary" ?disabled=${this.busy || this.approving} @click=${() => this.run(() => this.execute(d))}>${this.t("approve")}</button><button class="ui-button" @click=${() => { this.drafts = []; this.revoke(); }}>${this.t("dismiss")}</button></div></article>`)}
        ${this.approving ? html`<p role="status">${this.t("approvalPending")}</p>` : ""}
        ${this.receipt ? html`<aside class="receipt" aria-label=${this.t("receipt")}><p role="status"><strong>${this.t(this.receipt.outcome === "admitted" ? "admitted" : "uncertain")}</strong> · ${this.t(this.receipt.outcome === "admitted" ? "admissionNotice" : "uncertaintyNotice")}</p><p class="id">${this.t("receiptIdentity", { request: this.receipt.command.requestId, worker: this.receipt.workerId ?? "" })}</p><details><summary>${this.t("attempted")}</summary><pre>${this.receipt.command.prompt}</pre></details></aside>` : ""}
      </section>
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ""}
      <section aria-label=${this.t("workerAttention")} class="workers">
        <div class="section-heading"><h3>${this.t("workers")}</h3><button class="ui-button" @click=${() => this.run(() => this.refresh())}>${this.t("refresh")}</button></div>
        <p class="muted compact">${this.refreshError ? this.t("stale") : this.lastRefreshed ? this.t("lastChecked", { time: this.lastRefreshed }) : this.t("checking")}</p>
        ${detail ? html`<article class="detail" aria-label=${this.t("detail")}><div class="eyebrow">${this.t("workerHeading", { number: this.workerNumber(detail), status: this.t(detail.status) })}</div><h3 tabindex="-1">${detail.title}</h3><p class="id">${this.t("exactIdentity", { id: detail.id, session: detail.sessionId, revision: detail.revision, model: detail.model })}</p><pre>${result || this.t("noText")}</pre>
          <p>${this.t(`guidance.${detail.status}`)}</p>
          <div class="toolbar">
            <button class="ui-button ui-button--primary primary" ?disabled=${!replyEligible(detail)} @click=${() => this.run(() => this.readDetail(detail, true))}>${this.t("reply")}</button>
            <button class="ui-button" ?disabled=${!canSpeak || !result} @click=${() => this.speak("detail")}>${this.t("speakResult")}</button>
            <button class="ui-button" @click=${() => this.markReviewed(detail)}>${this.t("reviewed")}</button><button class="ui-button" @click=${() => this.closeDetail()}>${this.t("closeDetail")}</button>
          </div>
          <details><summary>${this.t("resultPrefix", { count: ttsPrefix(this.detailSpeech(detail)).length })}</summary><pre>${ttsPrefix(this.detailSpeech(detail))}</pre></details>
          <p class="muted compact">${this.t(this.detailSpeech(detail).length > 1000 ? "truncated" : "playbackLimit")}</p>
        </article>` : ""}
        <div class="worker-grid">${this.workers.length ? repeat(ordered, w => w.id, w => html`<article aria-label=${this.t("workerLabel", { number: this.workerNumber(w), title: w.title })} class=${needsAttention(w) && this.reviewed.get(w.id) !== w.revision ? "unreviewed" : ""}>
          <div class="eyebrow">${this.t("workerCard", { number: this.workerNumber(w) })} ${needsAttention(w) && this.reviewed.get(w.id) !== w.revision ? this.t("newUpdate") : ""}</div><h4>${w.title}</h4><span class="badge">${this.t(w.status)}</span><p class="muted compact">${this.t(`guidance.${w.status}`)}</p>
          <details><summary>${this.t("workerIdentity")}</summary><p class="id">${this.t("exactIdentity", { id: w.id, session: w.sessionId || this.t("notRecorded"), revision: w.revision, model: w.model })}</p></details>
          <div class="toolbar">${w.status === "needs-input" ? html`<button class="ui-button ui-button--primary primary" @click=${() => this.run(() => this.readDetail(w, true))}>${this.t("reviewReply")}</button>` : ""}<button class="ui-button" @click=${() => this.run(() => this.readDetail(w))}>${this.t("read")}</button><button class="ui-button" ?disabled=${!w.sessionId} @click=${() => this.run(() => this.openConversation(w))}>${this.t("open")}</button></div>
        </article>`) : html`<p>${this.t("noWorkers")}</p>`}</div>
        <p class="muted compact">${this.t("reviewNotice")}</p>
      </section>
      <section aria-label=${this.t("playback")}>
        <h3>${this.t("listen")}</h3>
        <p role="status" class=${this.cancellationSafe ? "state" : "error"}>${this.speechMessage(this.speech?.status)}</p>
        <div class="toolbar"><button class="ui-button" ?disabled=${this.preparationBlocked || this.speechBusy || this.speech?.ready} @click=${() => this.run(() => this.prepareTts())}>${this.t("prepareTts")}</button><button class="ui-button" ?disabled=${!canSpeak || !this.workers.length} @click=${() => this.speak("status")}>${this.t("speakStatus")}</button><button class="ui-button" @click=${() => this.stopPlayback()}>${this.t("stopSpeaking")}</button></div>
        <label class="check"><input type="checkbox" aria-label=${this.t("enablePlayback")} .checked=${this.speech?.enabled ?? false} ?disabled=${!this.cancellationSafe || this.stopping} @change=${(event: Event) => { this.speech?.setEnabled((event.target as HTMLInputElement).checked); this.requestUpdate(); }}>${this.t("enableNotice")}</label>
        <details><summary>${this.t("statusPrefix", { count: ttsPrefix(statuses).length })}</summary><pre>${ttsPrefix(statuses)}</pre><p>${this.t("snapshot")}</p></details>
        <p class="muted compact">${this.t("playbackNotice")}</p>
      </section>
      <details class="setup" aria-label=${this.t("setup")}><summary>${this.t("storage")}</summary>
        <p>${this.t("setupNotice")}</p>
        <section aria-label=${this.t("recognitionPack")}><h3>${this.t("recognition")}</h3>
          <p>${this.t("recognitionSize", { bytes: this.packBytes("recognition").toLocaleString() })}</p>
          <button class="ui-button" ?disabled=${this.preparationBlocked || this.speech?.state === "preparing" || this.recognizer?.ready} @click=${() => this.run(() => this.prepare({ source: "download" }))}>${this.t("downloadRecognition")}</button>
        <button class="ui-button" aria-label=${this.t("importRecognitionLabel")} ?disabled=${this.preparationBlocked || this.speech?.state === "preparing" || this.recognizer?.ready} @click=${() => this.choosePack("recognition")}>${this.t("chooseRecognition")}</button>
        ${this.selectedPack ? html`<p>${this.t("selectedRecognition", { name: this.selectedPack.name, bytes: this.selectedPack.size.toLocaleString() })}</p>
          <button class="ui-button" ?disabled=${this.preparationBlocked || this.speech?.state === "preparing" || this.recognizer?.ready} @click=${() => {
            const file = this.selectedPack; this.selectedPack = undefined;
            if (file) this.run(() => this.prepare({ source: "import", file }));
          }}>${this.t("importRecognition")}</button>` : ""}
        <p>${this.cacheDescription("recognition")}</p><button class="ui-button" @click=${() => this.run(() => this.inspectPack("recognition"))}>${this.t("inspectRecognition")}</button><button class="ui-button" ?disabled=${!this.cancellationSafe || this.stopping || this.cacheAction || this.approving} @click=${() => this.run(() => this.clearPack("recognition"))}>${this.t("clearRecognition")}</button>
        <p>${this.t("captureNotice")}</p>
        </section>
        <section aria-label=${this.t("playbackPack")}><h3>${this.t("kokoro")}</h3>
          <p>${this.t("ttsSize", { bytes: this.packBytes("tts").toLocaleString() })}</p>
          <p role="note">${TTS_IMPORT_ONLY_REASON}</p>
          <div class="toolbar"><button class="ui-button" disabled title=${TTS_IMPORT_ONLY_REASON}>${this.t("downloadTts")}</button><button class="ui-button" aria-label=${this.t("importTtsLabel")} ?disabled=${this.preparationBlocked || this.speechBusy || this.speech?.ready} @click=${() => this.choosePack("tts")}>${this.t("chooseTts")}</button></div>
          ${this.selectedTtsPack ? html`<p>${this.t("selectedTts", { name: this.selectedTtsPack.name, bytes: this.selectedTtsPack.size.toLocaleString() })}</p><button class="ui-button" ?disabled=${this.preparationBlocked || this.speechBusy || this.speech?.ready} @click=${() => {
            const file = this.selectedTtsPack; this.selectedTtsPack = undefined;
            if (file) this.run(() => this.prepareTts({ source: "import", file }));
          }}>${this.t("importTts")}</button>` : ""}
          <p>${this.t("unsupported")}</p>
          <p>${this.cacheDescription("tts")}</p><button class="ui-button" @click=${() => this.run(() => this.inspectPack("tts"))}>${this.t("inspectTts")}</button><button class="ui-button" ?disabled=${!this.cancellationSafe || this.stopping || this.cacheAction || this.approving} @click=${() => this.run(() => this.clearPack("tts"))}>${this.t("clearTts")}</button>
          <details><summary>${this.t("diagnostics")}</summary><pre aria-label=${this.t("diagnosticsOutput")}>${JSON.stringify({ pack: __VOICE_PACKS__.tts.cacheName, state: this.speech?.state ?? "unprepared", enabled: this.speech?.enabled ?? false, safe: this.cancellationSafe, stopping: this.stopping, checkedBytes: this.speech?.status.progress?.checkedBytes ?? 0 }, null, 2)}</pre><p>${this.t("diagnosticsNotice")}</p></details>
        </section>
      </details>
      <details class="setup"><summary>${this.t("fallback")}</summary><p>${this.t("fallbackNotice")}</p>
        <button class="ui-button" @click=${() => this.run(async () => { const id = c?.state?.selectedSession?.id; if (!id) throw new Error("Select a hosted conversation first, or enter exact provider/model ID manually."); this.models = await this.request("models", { sessionId: id }) as unknown as ModelOption[]; })}>${this.t("loadModels")}</button>
      </details>`;
  }
}
if (!customElements.get("compn3rd-voice-panel")) customElements.define("compn3rd-voice-panel", VoicePanel);
export default {
  apiVersion: 4, name: "Voice",
  requires: [stylesheetIntegration],
  activate(host) {
    let presentation: VoicePresentation | undefined;
    const localization = (host as typeof host & { localization?: OptionalLocalization }).localization;
    const chat = chatVoice(host, () => presentation);
    return {
      dispose: chat.dispose,
      start({ capabilities }) { presentation = createPresentation(capabilities.resolve(stylesheetIntegration), localization); },
      contributions: { actions: [chat.action], messageActions: [chat.read], workspacePanels: [{ id: "voice", title: "Voice", order: 27,
        render: context => host.html`<compn3rd-voice-panel .context=${context} .presentation=${presentation}></compn3rd-voice-panel>`,
      }] },
    };
  },
} satisfies PiWebPlugin;
