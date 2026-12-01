import type { EntryMessageActionContribution, PluginAction, PluginActivationContext, PluginPromptEditor, PluginSelectionSnapshot } from "@jmfederico/pi-web/plugin-api";
import "./chat-dictation.js";
import "./chat-reader.js";
import type { ChatDictation } from "./chat-dictation.js";
import type { ChatReader } from "./chat-reader.js";
import type { VoicePresentation } from "./presentation.js";

function chatKey(s: PluginSelectionSnapshot): string | undefined {
  const session = s.selectedSession, w = s.selectedWorkspace;
  if (!s.selectedMachine?.id || !w?.projectId || !w.id || !session?.id || session.pending || session.archived) return;
  return JSON.stringify([s.selectedMachine.id, w.projectId, w.id, session.id]);
}

/** One foreground chat voice surface per activation. The host editor handle is scoped to the
 * invocation; compare a fresh public selection at effects, not only when creating the dialog. */
export function chatVoice(host: PluginActivationContext, presentation: () => VoicePresentation | undefined) {
  let element: ChatDictation | ChatReader | undefined, key: string | undefined, url = "";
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

  function mount(next: ChatDictation | ChatReader, target: string) {
    close(); element = next; key = target; url = location.href;
    next.onDisconnect = () => { if (element === next) { element = undefined; key = undefined; } };
    next.presentation = presentation(); document.body.append(next);
  }
  async function dictate(prompt: PluginPromptEditor, target: string) {
    if (element?.localName !== "compn3rd-chat-dictation" || !valid() || key !== target) {
      mount(document.createElement("compn3rd-chat-dictation") as ChatDictation, target);
    }
    await (element as ChatDictation).open(prompt, valid);
  }
  const action: PluginAction = {
    id: "chat.dictate", title: "Dictate into chat", description: "Use the local microphone to edit the selected chat’s prompt", group: "Voice",
    enabled: c => !!host.selection && !!chatKey(c.state) && c.state.mainView === "chat",
    disabledReason: () => "Open a ready conversation in Chat with selection support.",
    run: async c => {
      const target = chatKey(c.state);
      if (!target || target !== chatKey(host.selection?.getSnapshot() ?? {}) || c.state.mainView !== "chat" || host.lifetimeSignal.aborted || document.hidden) return;
      await dictate(c.prompt, target);
    },
  };
  const read: EntryMessageActionContribution = {
    id: "chat.listen", title: "Read reply aloud", target: "entry",
    visible: c => !!host.selection && c.message.role === "assistant" && !!c.message.entryId && !!c.message.text && !c.session.archived && !c.session.pending,
    run: async c => {
      const s = host.selection?.getSnapshot() ?? {}, target = chatKey(s);
      if (!target || !read.visible!(c) || c.machine.id !== s.selectedMachine?.id || c.session.id !== s.selectedSession?.id ||
        (c.workspace && (c.workspace.id !== s.selectedWorkspace?.id || c.workspace.projectId !== s.selectedWorkspace?.projectId)) || document.hidden || host.lifetimeSignal.aborted) return;
      const reader = document.createElement("compn3rd-chat-reader") as ChatReader; mount(reader, target);
      await reader.open(c.message.text, valid, () => dictate(c.prompt, target));
    },
  };
  return { action, read, dispose };
}
