import { html, svg } from "lit";
import type { MessageActionContext, PluginRuntimeContext, PluginRuntimeState, PluginSelectionSnapshot } from "@jmfederico/pi-web/plugin-api";
import plugin from "../src/browser/index.ts";

// Model API4 palette invocation, prompt selection/insertion and explicit host Send.
// This intentionally does not give the plugin a backend, worker, or Send helper.
export function mountChat() {
  const lifetime = new AbortController();
  const state: PluginRuntimeState = { mainView: "chat", selectedMachine: { id: "local", kind: "local", name: "Fixture" },
    selectedWorkspace: { id: "workspace-a", projectId: "project", path: "/test", isMain: true, label: "Fixture" },
    selectedSession: { id: "chat-a", pending: false, archived: false, cwd: "/test" } };
  const listeners = new Set<(snapshot: PluginSelectionSnapshot) => void>();
  const api = plugin.activate({ html, svg, pluginId: "compn3rd.voice", runtimePluginId: "compn3rd.voice", apiVersion: 4,
    signal: new AbortController().signal, lifetimeSignal: lifetime.signal,
    selection: { getSnapshot: () => structuredClone(state), subscribe: f => { listeners.add(f); return () => { listeners.delete(f); }; } } });
  const action = api.contributions.actions.find(a => a.id === "chat.dictate")!;
  const input = document.createElement("textarea"); input.setAttribute("aria-label", "Chat prompt");
  const context = () => ({ state: structuredClone(state), prompt: {
    getText: () => input.isConnected ? input.value : "",
    getSelection: () => input.isConnected && input.selectionStart !== input.selectionEnd ? { start: input.selectionStart, end: input.selectionEnd, text: input.value.substring(input.selectionStart, input.selectionEnd) } : null,
    insertText: (s: string) => { if (input.isConnected) { input.focus(); input.setRangeText(s, input.selectionStart, input.selectionEnd, "end"); } },
  } } as PluginRuntimeContext);
  const launch = document.createElement("button"); launch.textContent = action.title;
  launch.onclick = () => { if (action.enabled?.(context())) void action.run(context()); };
  const sent: string[] = [], send = document.createElement("button"); send.textContent = "Send";
  send.onclick = () => { sent.push(input.value); input.value = ""; };
  const reader = api.contributions.messageActions.find(a => a.id === "chat.listen")!;
  const message: { role: MessageActionContext["message"]["role"]; entryId: string; text: string } = {
    role: "assistant", entryId: "entry-1", text: "Warning: check your backup.\n```sh\ncommand example\n```\nDid the check pass?" };
  const source = () => ({ machine: state.selectedMachine, workspace: state.selectedWorkspace, session: { ...state.selectedSession, busy: false }, message: { ...message }, prompt: context().prompt } as MessageActionContext);
  const listen = document.createElement("button"); listen.textContent = reader.title;
  listen.onclick = () => { const invocation = source(); if (reader.visible?.(invocation)) void reader.run(invocation); };
  document.body.append(input, launch, send, listen);
  return { sent, message, invokeRead: (overrides = {}) => reader.run({ ...source(), ...overrides }), visible: () => reader.visible?.(source()), unmountPrompt: () => input.remove(), abort: () => lifetime.abort(),
    select(id: string) { state.selectedSession!.id = id; for (const f of listeners) f(structuredClone(state)); } };
}
