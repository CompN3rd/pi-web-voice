# V1: editable dictation in ordinary Pi Web chat

[Operator guide](../v1/README.md) · [Manifest](../v1/package.json) · [Implementation](../src/v1)

## Decision

Use the existing host, not another phone app. The deliverable is a **disabled-by-default Pi package** with a browser entry, a paired server entry and a native Pi extension. V1 replaces neither the prompt editor nor the user's coding model. Its output is a removable text attachment by default, or an editable draft. No upstream change is required. The former local speech and worker project remains reproducible separately, not as a silent fallback.

The API4 `PluginRuntimeContext` for a palette action has a prompt but no peer. A message action and a workspace panel have both. **Dictate reply** works on saved user/assistant messages. The **Open dictation** palette action selects the plugin's own workspace tool using its runtime-qualified ID. It does not record. On small screens the editor might not be mounted behind that tool. Check the draft before copying the transcript. A session must already be hosted; no session is created, resumed, or sent a bootstrap message. API4 cannot provide a permanent composer button; a generic host action slot would be a convenience, not a prerequisite.

## Composer button decision — Pi Web 1.202612.5

The [new composer control slot](https://unpkg.com/@jmfederico/pi-web@1.202612.5/docs/plugins.md) is the preferred location for a compact microphone button, but it does not yet support the complete editable-draft flow on its own. In the [published declarations](https://unpkg.com/@jmfederico/pi-web@1.202612.5/dist/plugin-api.d.ts), `composerModelControls` belongs to browser API5 only. `ComposerModelControlContext` has target IDs, model, optional backend and abort signal, **not** `PluginPromptEditor`. The activation context does not supply an editor either. A standalone control could transcribe to a copy dialog, but could not read, check and insert into the current draft or attach a chip (`setChip` also belongs to `prompt`). Do not retain an editor from an unrelated invocation or reach into the host DOM.

**Small upstream request:** expose `readonly prompt?: PluginPromptEditor` on `ComposerModelControlContext`, using the same scoped editor as message actions. Invalidate retained editor access when the control signal aborts; test that switching sessions prevents an old control from editing the new draft. This also supports snippet, translation and text-cleanup plugins without adding any speech or provider logic to Pi Web.

Once an API5 migration is approved and this capability exists, prefer a compact accessible microphone button for any coding model. Use its captured workspace backend and abort signal, open the existing consent dialog, and keep the message action as a fallback. Until then, retain API4/3. A separate API5-only improvement would be direct palette dictation: `PluginRuntimeContextV5` supplies both `prompt` and `backend` without the workspace-tool detour.

## What is reused

- `@luan.sh/pi-voice@0.1.0` publicly exports its controller, not its headless transcriber. The controller's usual dictation path opens native devices and the phone interface owns a separate HTTPS/WebSocket listener. Instead of importing private package paths at runtime, `src/v1/luan/` tracks the **unmodified MIT transcription class** and its JSON type from the [published package](https://registry.npmjs.org/@luan.sh/pi-voice/-/pi-voice-0.1.0.tgz). [Source provenance and both upstream MIT licenses](../THIRD_PARTY.md#v1-dictation) are included, crediting Luan Santos for the vendored engine and Igor Warzocha for the earlier dictation implementation it adapted. `scripts/build-v1.mjs` verifies the transcriber digest. Its constructor accepts a socket connector; we supply one constrained to the upstream transcription URL. The shim normalizes terminal ASR failure events not handled by this pinned version. No monorepo install, native helper, LAN service or TUI shortcuts are used. Prefer a public transcriber export if upstream adds it.
- `pi-codex-voice@0.2.0` is **not wired in**. Its [extension](https://cdn.jsdelivr.net/npm/pi-codex-voice@0.2.0/extensions/voice.ts) targets TUI sessions. Its native path uses PipeWire, a Python audio worker and a pinned Codex CLI, and delegates requests into Pi. It is not a drop-in browser dictation engine. A future conversation mode needs separate audio ownership, playback, interruption, context-sharing and dispatch consent design. V1 does not start a voice conversation or send agent instructions.

## Trust boundary

```text
Record gesture → browser getUserMedia + 24 kHz mono AudioWorklet
 → API4 paired channel on selected machine and workspace
 → API3 pi-session-events connection to exact hosted session
 → native Pi companion → pi-voice transcriber → OpenAI Realtime
 ← final transcript only ← explicit chip attachment, editable insertion or copy fallback
```

This explicitly supersedes browser-only recognition **for v1 only**. Never use confidential speech without approval for this path. Use HTTPS, authenticated trusted hosts and trusted extensions. The channel includes base64 PCM; it is not end-to-end encrypted past intermediary hosts. The session's native event bus is not a security sandbox: other trusted extensions can observe events or emit their own. Avoid recording channel payloads in diagnostics. Neither the plugin nor its companion writes audio to disk, browser storage, the transcript or worker ledgers. Removing a draft cannot retract provider traffic. Host draft persistence, clipboard history, the provider's data policy and any gateway logging are outside this guarantee.

`provider.ts` resolves Pi's **built-in** `openai-codex` OAuth through the public SDK. The socket connects to `wss://api.openai.com/v1/realtime?intent=transcription` using `gpt-4o-mini-transcribe`, with no redirects, custom endpoint, API-key fallback or copied provider environment. Long-lived credentials never enter the browser, channel or event bus. The speech service sees the audio, OAuth identity, account and native session ID, not the source chat message or draft. The provider may reject the login, apply limits or charge for usage. No live entitlement or cost claim is made.

## Lifecycle and failure behavior

- Microphone acquisition starts only on Record. Only after capture starts does the client open `dictate` with `{sessionId}`. The host supplies project and workspace. One native stream at a time per session, identified by a server-generated UUID. Cancel is independent of closing the Pi session.
- `start → ready → audio(seq, pcm)* → finish(next seq) → result(text)` or a bounded error. The client can finish while connecting. Up to eight seconds of transient pre-roll coalesce into frames of at most 12,000 bytes. Both bridge boundaries independently check shape, order, canonical base64 and whole samples. Normal capture is 100 ms per frame with a possible 50 ms tail. There is no app-imposed total recording duration or audio budget: tap Finish to commit. Provider or host limits can still apply. The bridge expires after 15 seconds without PCM frames (silence still produces frames), and the provider socket fails if its unsent queue would exceed 1 MiB. Startup and transcription deadlines still apply. No failed or uncertain send is replayed.
- Abort, permission failure, input loss, view/context change and disposal stop capture and discard stale results. In addition to listeners, the client checks current context before sending or flushing audio. The server cancels streams synchronously on host shutdown before the pinned host revokes session events. Once the companion receives cancellation, pending SDK authentication cannot open a late socket. If the event connection was already lost, cancellation cannot be delivered: a provider socket may still open until the native audio watchdog or session shutdown releases it. Closing cannot retract accepted frames.
- When the captured prompt supports `setChip`, attachment mode is selected by default. Only **Attach transcript** stages the reviewed text, using a fresh ID so previous unsent chips remain intact. Pi appends it to the typed instruction on Send. Chips stay in the original conversation in browser memory across navigation, not reload. An unconfirmed attachment is never retried. No editor mount is needed for this path.
- In editable mode a result requires a committed stream. Text is trimmed, not interpreted as instructions. The editor must still match its original contents and have no selection; insertion is attempted at most once. The public API lacks a collapsed cursor offset, so review spacing. A missing editor, conflicting edit or unconfirmed insertion leaves a copyable result. Pi's Send remains the only dispatch path.

## Validation and release boundary

From the root on Node 24, after preparing locked development dependencies:

```sh
npm run verify             # typecheck, unit/asset suites, build v1 and smoke packed entries
npm run test:browser       # set VOICE_BROWSER_EXECUTABLE to Chromium or Edge
npm run pack:v1            # release .tgz from v1/, NOT npm pack at root
```

`npm run test:v1` runs focused unit tests. `npm run test:v1:browser` rebuilds and runs only the new browser flow. `test/v1-package.mjs` checks the tarball allowlist, loads the built server and companion with a simulated host, uses Pi's public ModelRuntime/ModelRegistry with memory-only synthetic OAuth, blocks network, and exercises the actual transcriber against a fake socket. `test/v1-browser.mjs` uses Chromium's synthetic mic and a real AudioWorklet on a phone-sized viewport against a fixture peer. Neither verifies the production host, real speech accuracy or provider access.

**1.0.0 acceptance:** The owner confirmed testing on the intended live host and devices with real Codex transcription, cancellation and review before Send. This is owner-reported, not an automated result. Specific host versions, devices, federation and billing details were not recorded.

For future live acceptance: arrange a maintenance window, verify plugin discovery and both actions in an isolated host, confirm Codex entitlement and cost, then test with a short non-sensitive phrase. Check Windows/Aura, Pixel over HTTPS, and a federated machine separately. Verify interruption during connection and transcription, permission denial, switch-away cancellation, draft conflicts, and that only a deliberate Send runs the coding agent. Do not publish, activate or restart a live daemon as part of automated verification.
