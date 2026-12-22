import type {
  EntryMessageActionContribution, MessageActionContext, PiWebPlugin, PluginPromptEditor,
  PluginSelectionService, PluginSelectionSnapshot,
} from "@jmfederico/pi-web/plugin-api";
import { startDictation } from "./client.ts";

function chatKey(snapshot: PluginSelectionSnapshot) {
  const { selectedMachine: machine, selectedProject: project, selectedWorkspace: workspace, selectedSession: session } = snapshot;
  if (!machine?.id || !workspace?.projectId || !workspace.id || !session?.id || session.pending || session.archived ||
    (project && project.id !== workspace.projectId)) return;
  return JSON.stringify([machine.id, workspace.projectId, workspace.id, session.id]);
}

// API4 exposes no collapsed cursor offset. Check that removing exactly the
// insertion at some position restores the whole draft, not just its length.
function confirmsInsertion(before: string, addition: string, after: string) {
  if (after.length !== before.length + addition.length) return false;
  let earliest = before.length;
  while (earliest && before[earliest - 1] === after[earliest - 1 + addition.length]) earliest--;
  const at = after.indexOf(addition, earliest);
  return at !== -1 && before.startsWith(after.slice(0, at));
}

export function insertTranscript(prompt: PluginPromptEditor, before: string, text: string) {
  try {
    if (prompt.getText() !== before || prompt.getSelection()) return "changed";
    // A collapsed cursor is opaque: trailing draft whitespace tells us
    // nothing about its neighbours. Insert exactly the returned text.
    prompt.insertText(text);
    if (confirmsInsertion(before, text, prompt.getText())) return "inserted";
  } catch { /* A throw may follow a successful edit. Never replay it. */ }
  return "uncertain";
}

const markup = `
<style>
  dialog {
    --accent: var(--pi-accent, #5285df);
    --surface: var(--pi-bg, Canvas);
    box-sizing: border-box; width: min(27rem, 100vw - 24px); max-width: none; max-height: calc(100dvh - 32px);
    padding: clamp(16px, 5vw, 24px); border: 1px solid var(--pi-border, #8888); border-radius: 20px;
    color: var(--pi-text, CanvasText); background: var(--surface); font: inherit; line-height: 1.45;
    overflow-wrap: anywhere; overscroll-behavior: contain; box-shadow: 0 16px 64px #0004;
  }
  dialog::backdrop { background: #080e1ca6 }
  h2 { margin: 0; font-size: 1.45em; line-height: 1.2; letter-spacing: -.025em }
  p { margin: 12px 0 }
  #route { font-size: .9em; border-inline-start: 3px solid var(--accent); padding-inline-start: 12px }
  section { border-radius: 12px; background: color-mix(in srgb, currentColor 6%, transparent); padding: 14px; margin-block: 16px }
  header, footer { display: flex; align-items: center; flex-wrap: wrap; gap: 10px }
  header { justify-content: space-between; font-weight: 600 }
  #mic::before { content: ''; display: inline-block; width: .65em; height: .65em; border-radius: 50%; background: #858b96; margin-inline-end: 8px }
  [data-recording] #mic::before { background: #e43939; box-shadow: 0 0 0 4px #e4393924 }
  [role=timer] { font-variant-numeric: tabular-nums }
  [role=status] { font-size: .92em; margin: 6px 0 0 }
  footer { position: sticky; bottom: 0; background: var(--surface); padding-block: 4px }
  button, textarea { font: inherit; color: inherit; box-sizing: border-box; background: transparent; border: 1px solid var(--pi-border, #888); border-radius: 12px }
  textarea { width: 100%; padding: 10px; resize: vertical; font-size: max(1em, 16px); margin-block: 4px 10px }
  button { flex: 1 1 6rem; padding: 10px; min-height: 50px; cursor: pointer; font-weight: 600 }
  button:first-child { flex-grow: 2; border: 2px solid var(--accent); background: color-mix(in srgb, var(--accent) 16%, transparent) }
  [data-recording] { --accent: var(--pi-danger, #df5050) }
  button:disabled { opacity: .6; cursor: default }
  button:active:not(:disabled) { background: color-mix(in srgb, var(--accent) 28%, transparent) }
  button:focus-visible, textarea:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px }
</style>
<dialog aria-labelledby="title" aria-describedby="route draft">
  <h2 id="title" tabindex="-1" autofocus>Dictate reply</h2>
  <p id="route"><strong>Cloud transcription.</strong> When you tap Record, audio leaves this device via the selected machine (<bdi></bdi>) and goes to OpenAI using Pi’s Codex login. Usage charges or limits may apply.</p>
  <label hidden><input type="checkbox" checked> Attach to prompt</label>
  <p id="draft"></p>
  <section>
    <header><span id="mic">Microphone off</span><span role="timer" aria-label="Recording time">0:00</span></header>
    <p role="status">Tap Finish when done.</p>
  </section>
  <textarea aria-label="Transcript" rows="4" readonly hidden></textarea>
  <footer><button type="button" id="primary">Record</button><button type="button" id="cancel">Cancel</button></footer>
</dialog>`;

type Target = Pick<MessageActionContext, "peer" | "prompt" | "machine" | "workspace"> & { session: { readonly id: string } };

function showDialog({ peer, prompt, machine, session }: Target, selection: PluginSelectionService, key: string, owner: AbortController) {
  const container = document.createElement("div");
  const root = container.attachShadow({ mode: "open" });
  root.innerHTML = markup; // Static template only. Host and transcript data are plain text.
  const dialog = root.querySelector("dialog")!;
  const primary = root.querySelector<HTMLButtonElement>("#primary")!;
  const cancel = root.querySelector<HTMLButtonElement>("#cancel")!;
  const transcript = root.querySelector("textarea")!;
  const attach = root.querySelector("input")!;
  const draft = root.querySelector("#draft")!;
  attach.checked = !!prompt.setChip;
  attach.parentElement!.hidden = !attach.checked;
  function describeMode() {
    draft.textContent = attach.checked
      ? "Review the transcript, attach it, then type a short prompt in Chat and send both together."
      : "Review the draft and spacing before sending. If Chat isn't open, you may need to copy the transcript. Nothing is sent to chat automatically.";
  }
  attach.onchange = describeMode;
  describeMode();
  const mic = root.querySelector("#mic")!;
  const clock = root.querySelector("[role=timer]")!;
  const status = root.querySelector("[role=status]")!;
  root.querySelector("bdi")!.textContent = machine.name || machine.id;

  const { signal } = owner;
  const url = location.href;
  const close = () => owner.abort();
  function current(requireOpen = true) {
    if (signal.aborted) return false;
    if (document.hidden || !dialog.isConnected || (requireOpen && !dialog.open) || location.href !== url || chatKey(selection.getSnapshot()) !== key) {
      close();
      return false;
    }
    return true;
  }

  let started: number | undefined;
  function stopTimer() {
    started = undefined;
    dialog.removeAttribute("data-recording");
    primary.disabled = true;
    mic.textContent = "Microphone off";
  }
  function transcribing() {
    stopTimer();
    status.textContent = "Transcribing with OpenAI… Cancel discards the result but can’t recall audio already sent.";
  }
  function recording() {
    if (!current()) return;
    started = performance.now();
    dialog.setAttribute("data-recording", "");
    mic.textContent = "Recording";
    status.textContent = "Recording now. Tap Finish when done.";
    primary.textContent = "Finish";
    primary.disabled = false;
  }

  function recover(text: string, changed: boolean) {
    status.textContent = changed ? "Draft changed or text selected. Nothing inserted. Copy the transcript if needed."
      : "Could not confirm insertion. Check Pi’s draft before pasting to avoid duplicates.";
    transcript.value = text;
    transcript.hidden = false;
    primary.textContent = "Copy transcript";
    primary.disabled = false;
    primary.onclick = async () => {
      if (!current()) return;
      try {
        await navigator.clipboard.writeText(text);
        if (current()) status.textContent = "Copied. Check Pi’s draft before pasting.";
      } catch {
        if (!current()) return;
        transcript.focus();
        transcript.select();
        status.textContent = "Copy the selected transcript manually. Check Pi’s draft before pasting.";
      }
    };
    if (!dialog.open) dialog.showModal();
  }

  async function record() {
    if (!peer || !current() || primary.disabled) return;
    const asChip = attach.checked && !!prompt.setChip;
    let before = "";
    try {
      if (!asChip && prompt.getSelection()) {
        status.textContent = "Deselect the draft text before recording. Dictation never replaces a selection.";
        return;
      }
      if (!asChip) before = prompt.getText();
    } catch {
      status.textContent = "Draft unavailable. Reopen this chat before recording.";
      return;
    }
    attach.disabled = true;
    primary.disabled = true;
    mic.textContent = "Starting microphone…";
    status.textContent = "Allow microphone access if prompted.";
    let text: string;
    try {
      // Keep microphone acquisition in the Record gesture, before any await.
      const capture = startDictation(peer, session.id, signal, recording, { isCurrent: current, onStopped: transcribing });
      primary.onclick = () => {
        if (current() && started !== undefined) capture.finish();
      };
      text = await capture.result;
      if (!text.trim()) throw new Error("No speech detected. No text inserted.");
    } catch (error) {
      if (!current()) return;
      stopTimer();
      status.textContent = error instanceof Error ? error.message : "Dictation failed. No text inserted.";
      primary.hidden = true;
      return;
    }
    if (!current()) return;
    stopTimer();
    if (asChip) {
      transcript.value = text;
      transcript.hidden = false;
      status.textContent = "Attach this transcript to the current chat? You can remove it before sending.";
      primary.textContent = "Attach transcript";
      primary.disabled = false;
      primary.onclick = () => {
        if (!current() || primary.disabled) return;
        primary.disabled = true;
        try {
          // Unique per recording: never replace an earlier unsent attachment.
          prompt.setChip!({ id: `voice-${crypto.randomUUID()}`, label: "Voice transcript", text });
          close();
        } catch {
          if (!current()) return;
          recover(text, false);
          status.textContent = "Attachment unconfirmed. Check Chat before copying to avoid duplicates.";
        }
      };
      return;
    }
    // Release modal focus before insertText focuses Pi's editor. Recheck the
    // draft after the synchronous focus change, and never retry an uncertain edit.
    dialog.close();
    if (!current(false)) return;
    const outcome = insertTranscript(prompt, before, text);
    if (outcome === "inserted") close();
    else if (current(false)) recover(text, outcome === "changed");
  }

  if (!peer?.openChannel) {
    primary.disabled = true;
    status.textContent = "Dictation is unavailable on this machine. You can still type in Pi’s draft.";
  }
  primary.onclick = record;
  cancel.onclick = close;
  dialog.addEventListener("keydown", event => event.stopPropagation());
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  dialog.addEventListener("close", () => { if (!dialog.open) close(); });
  const unsubscribe = selection.subscribe(snapshot => { if (chatKey(snapshot) !== key) close(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) close(); }, { signal });
  for (const event of ["pagehide", "popstate", "hashchange"]) window.addEventListener(event, close, { signal });
  (window as Window & { navigation?: EventTarget }).navigation?.addEventListener("navigate", close, { signal });
  // Also catch pushState in browsers without the Navigation API and detached UI.
  const timer = window.setInterval(() => {
    if (!dialog.isConnected || location.href !== url) return close();
    if (started === undefined) return;
    const elapsed = Math.floor((performance.now() - started) / 1000);
    clock.textContent = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
  }, 250);
  signal.addEventListener("abort", () => {
    clearInterval(timer);
    unsubscribe();
    dialog.close();
    container.remove();
  }, { once: true });
  document.body.append(container);
  dialog.showModal();
}

export default {
  apiVersion: 4, name: "Voice",
  activate(host) {
    let active: AbortController | undefined;
    let disposed = false;
    const dispose = () => {
      disposed = true;
      active?.abort();
      host.lifetimeSignal.removeEventListener("abort", dispose);
    };
    host.lifetimeSignal.addEventListener("abort", dispose, { once: true });
    function launch(context: Target) {
      const { selection } = host;
      if (!selection || disposed || host.lifetimeSignal.aborted || document.hidden) return;
      const snapshot = selection.getSnapshot(), key = chatKey(snapshot);
      const { machine, session, workspace } = context;
      if (!key || machine.id !== snapshot.selectedMachine?.id || session.id !== snapshot.selectedSession?.id ||
        !workspace || workspace.id !== snapshot.selectedWorkspace?.id || workspace.projectId !== snapshot.selectedWorkspace?.projectId) return;
      active?.abort();
      active = new AbortController();
      showDialog(context, selection, key, active);
    }
    const action: EntryMessageActionContribution = {
      id: "chat.dictate", title: "Dictate reply", target: "entry",
      icon: host.svg`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6"/></svg>`,
      visible: ({ message, session }) => !!host.selection && !!message.entryId && (message.role === "user" || message.role === "assistant") && !session.archived && !session.pending,
      run(context) { if (action.visible!(context)) launch(context); },
    };
    // API4 palette actions have no peer. A normal workspace tool supplies
    // both a bound channel and the prompt, even without a saved message.
    const panelId = "dictation";
    return { contributions: {
      messageActions: [action],
      actions: [{ id: "open.dictation", title: "Open dictation", group: "Voice",
        enabled: ({ state }) => !!host.selection && !!state.selectedWorkspace,
        run: context => context.selectWorkspaceTool(`${host.runtimePluginId}:${panelId}`) }],
      workspacePanels: [{ id: panelId, title: "Dictation", icon: action.icon,
        render(context) {
          const { state, machine, workspace, prompt, peer } = context;
          const session = state?.selectedSession;
          const ready = !!session && !!state && !!chatKey(state) && !!peer?.openChannel && !!host.selection;
          return host.html`<section style="padding:16px;max-width:32rem;overflow-wrap:anywhere">
            <h2>Dictation</h2>
            <p>${ready ? `Dictate on ${machine.name || machine.id}. If the chat editor isn't open, copy the transcript and paste it into Chat.`
              : "Select a ready conversation on a machine with dictation enabled."}</p>
            <button type="button" style="min-height:48px;padding:8px 16px" ?disabled=${!ready}
              @click=${() => { if (ready && session) launch({ machine, workspace, session, peer, prompt }); }}>Dictate into chat</button>
            <p>Microphone off until you choose Record. Audio goes to OpenAI through the selected machine.</p>
          </section>`;
        } }],
    }, dispose };
  },
} satisfies PiWebPlugin;
