# Pi Web Voice

**Dictate into an existing Pi Web chat.** Review your words as a removable attachment or edit them in the draft. Only Pi’s normal **Send** submits the prompt.

[Setup and usage](v1/README.md) · [Architecture and privacy](docs/dictation-v1.md) · [Release checklist](docs/releasing.md)

> **Privacy:** Audio travels through the selected Pi machine to OpenAI using that machine’s Pi Codex login. Check access and billing before recording. The plugin is disabled by default.

In a hosted chat choose **Dictate reply**, tap **Record**, speak, then **Finish**. Review and **Attach transcript**, then type a short instruction and use Pi's ordinary Send. Uncheck **Attach to prompt** before recording for editable insertion. A workspace tool also supports ready chats without a saved message. No Pi Web patch or separate phone server. Dictation only, not a full voice call.

**Credits:** v1 uses the transcription engine from Luan Santos’s [`@luan.sh/pi-voice`](https://pi.luan.sh/packages/pi-voice/). That project adapted its dictation from Igor Warzocha’s [`howaboua-pi-stuff`](https://github.com/IgorWarzocha/howaboua-pi-stuff/tree/a88a72bc68d133b6648da133ea9056cda70cf0c5/packages/pi-codex-conversion) voice work. Both MIT notices are preserved; see [source and license details](THIRD_PARTY.md#v1-dictation).

## Install v1

Once [the npm release](https://www.npmjs.com/package/@compn3rd/pi-web-voice) is available, run `pi install npm:@compn3rd/pi-web-voice` on the selected machine. Enable `compn3rd.dictation` and its Pi companion. Schedule any required session-daemon restart outside active work: **it interrupts sessions and terminals**. See [operator setup](v1/README.md#operator-setup) for prerequisites and rollback.

## Development (v1)

From the repository root with Node 24 and locked development dependencies: `npm run verify`, `npm run test:browser` (set `VOICE_BROWSER_EXECUTABLE`), `npm run pack:v1`. **For local builds, install only the inspected v1 tarball**, not the checkout or a root `npm pack`. The root manifest and `dist/` are retained for legacy reproducibility; v1 builds to `v1/dist/` and ships no legacy code, models or workers.

---

<details>
<summary>Archived 0.1 prototype — browser-local speech, not included in v1</summary>

## Archived 0.1 prototype — not the v1 workflow

Everything below describes the frozen local-only experiment. In a TTS source distribution, work from `application/` and use the legacy commands below, not the v1 commands above. The archive excludes v1 sources, build and test scripts. For historical instructions substitute `npm run build:legacy` for the previous `npm run build`. Its privacy guarantees, capabilities, acceptance results and installation steps do not apply to v1.

> **ADR 0002 implemented; qualification is incomplete.** English Whisper recognition and Kokoro `af_heart` synthesis execute in browser workers. OS `speechSynthesis` and cloud/system/alternate-voice fallbacks are removed. Pack acquisition and playback require user action; in ordinary chat Read can prepare the verified cache in the same tap. Synthetic desktop full-model TTS/Whisper and an [installed isolated-host test release](docs/isolated-test-release.md) have passed; listening and Pixel acceptance remain **unrun**; complete combined-source/dependency delivery and GPL obligations still block release/conveyance. The former opaque phonemizer has been replaced by a reproducible source-built engine. See [ADR 0002](docs/adr/0002-browser-model-tts.md) and [qualification](docs/tts-qualification.md).

Experimental **browser-local voice desk** for `@jmfederico/pi-web`. Talk through a task, approve the exact instruction, and manage concurrent workers through a workspace attention inbox. Read or locally hear results and saved questions, then reply to the exact worker without carrying context between conversations.

**Target device: Google Pixel 8. Real-device acceptance is not yet performed.** Speech recognition and synthesis run on the device running the browser, not the Pi Web server. There is no OpenAI Realtime API, separately billed speech service or remote speech fallback. Ordinary text workers still use their configured Pi provider/authentication and its usage limits/costs.

The source repository is public; the npm package remains private, experimental, and not driving-validated. Local installation and server activation are explicit operator steps; repository validation alone does not establish live-host acceptance. See [design](docs/design.md), [security](docs/security.md), and [validation](docs/validation.md).

## Guiding star

Reach Claude Voice Mode–level vocal interaction fidelity in Pi Web, using open-source speech models on the browser device. Go beyond a single conversation: become a vocal orchestration plane for delegating across projects/workspace sessions, hearing feedback and answering workers that need input, with eventual exploration of Pi Web's first-party multi-machine federation.

This is the long-term goal, not current capability. See [the product vision](docs/vision.md); the prototype's present scope and safety limits remain below.

## Architecture

```text
Phone mic → local Whisper worker → editable transcript → exact approval
                                                              ↓
                         Pi Web → ordinary Pi text worker / existing auth
                                                              ↓
Phone speaker ← Web Audio PCM ← local Kokoro worker ← result / saved question
```

- English-only quantized Whisper tiny.en is the initial recognition model, using a browser WASM worker. No Ollama server is needed.
- Speech assets are acquired explicitly by the browser: verified cache or local `.pivoice` file import; recognition additionally supports pinned public download. No additional host route or inference service is required. Downloads need bandwidth/storage; local computation uses phone battery/memory.
- Separately prepare the pinned Kokoro TTS pack, enable English Heart playback, then tap Speak. Only `af_heart` at normal speed is supported. Missing assets, unsupported text or runtime failure leave text usable without an alternate engine/voice. Preparation never speaks.
- Recognition produces text, not autonomous tool calls. Choose a new task or exact worker follow-up and approve the exact instruction before it leaves the browser for dispatch.
- Microphone audio is transient: it is not uploaded to Pi Web/an inference provider or persisted by the plugin.

## Talk in an existing chat

In a ready conversation’s **Chat** view, open Pi’s action palette and choose **Dictate into chat**. Tap **Record question** and grant microphone access if prompted. **Finish dictation** (or the 20-second limit) stops capture; local recognition inserts text at the cursor. Review or edit it, then use **Pi’s normal Send**. There is no worker creation, model selection, or automatic submission. The action does not replace selected text. If the editor changes or insertion cannot be confirmed, check your draft; the dialog keeps the transcript available to copy instead of retrying.

Record uses the verified recognition cache, preparing it as needed. If missing, use **English microphone setup** in the same dialog to download or import the pack, then tap Record. Setup alone never opens the mic. Cancel / voice off, hiding the page, or leaving the conversation discards active dictation. A completed insertion is an ordinary Pi draft.

On a saved assistant message, choose **Read reply aloud**. The dialog previews one listening section at a time. Tap **Read section**, then **Continue reading** for the next preview. The exact preview goes to local English Heart; code blocks and other omissions are labelled in the spoken text. Pi keeps the full original. Read unlocks audio in the tap and prepares the verified playback cache if necessary. If the cache is missing, **English playback setup** accepts a matching local TTS pack; file selection does not import it, and import does not play it. There is no TTS download or alternate voice.

**Stop / close** interrupts immediately without stopping Pi’s work. **Stop and dictate reply** tears down playback before opening dictation in the same chat, with the mic still off. Tap Record when ready. Each audio mode stays local and switching can incur model initialization time even when both packs are cached. A [full-model desktop chat trial](docs/chat-voice-qualification.md) measured 5.83 s from Finish to draft and 23.56 s from Read to the first playback source start after recognition. This synthetic input and fixture host exercise real mode switches, not real listening, Pixel latency or installed-host chat acceptance. The separate Voice desk workflow is below.

## Foreground voice desk workflow

1. **Prepare once for the current audio mode.** Cached recognition preparation stays beside the microphone. On first use, open **Speech setup & storage** for explicit download or file import. Nothing records during preparation. Text always works without speech assets.
2. **Talk, pause, refine.** Choose New task or an exact worker. Tap Start recording, then Finish. Optional **Finish on a pause** ends capture after speech energy and 1.2 seconds of quiet; it is an energy heuristic, not intent recognition. Noise can prevent ending and pauses can cut a thought short. The 20-second cap remains. Further recordings append thoughts to the editable draft; they never replace it silently or send it.
3. **Review, then approve.** Propose exact instruction shows the route, worker/revision, model, title and exact text. An empty title gets a deterministic suggestion from the instruction, so typing is not required. Approve exact instruction is still a separate tap. An admission receipt is not proof of delivery or success; uncertain attempts have no replay button.
4. **Work across the workspace.** The attention count and **Review next update** prioritize unreviewed questions, uncertain work, failures and settled results. **Review and reply** reads a fresh saved question and selects that exact worker/revision, with the question beside the composer. Changing target/model discards the old draft and audio. Other workers keep running.
5. **Listen deliberately.** Prepare cached TTS, enable English Heart, then Speak worker status or a selected result/question. Briefings use deterministic status wording, workspace identity and numbered workers (including duplicate titles); no new model/provider is called to summarize. Exact spoken prefixes are visible. Switching back to the microphone requires explicit recognition preparation, not another download if cached.

Updates are metadata checks every five seconds while the panel is visible, not streaming tool progress. Full results/questions are read only on request. **Mark reviewed** applies only to that revision in this panel: it neither answers a worker nor changes its status, and resets on context change/remount. New revisions reappear as updates. Worker numbers distinguish cards within this workspace; exact IDs, not numbers or names, route instructions. No automatic spoken announcements, background notifications or cross-project access are added.

## Operating limits

- Use authenticated **HTTPS** on the phone. Plain `http://192.168…` does not qualify for browser microphone access.
- Foreground use only. Hiding the page, switching context, closing the panel or turning voice off cancels audio work. No wake word, background recording, locked-screen guarantee or native mobile integration is included.
- Transcription can be wrong or hallucinate on noise/silence. Review exact text. Speech finishing is not dispatch approval.
- There is no free-form conversational intent controller. Routing, exact approval and playback use explicit controls; pause ending only creates an editable draft.
- This controls only the selected workspace. Public API4/server API3 is retained; no private routes or API5-only catalogs.
- Stop speaking/off does **not** stop coding workers. Use the ordinary session UI for worker control.
- Core `ask_user`, other extensions' dialogs and ordinary prose questions are not automatically bridged. The companion `voice_request_input` saves a bounded question; an approved follow-up answers it.
- A completed status means the agent turn settled, not proof that its task succeeded.

## Playback and recovery

Recognition and Playback have separate cached preparation, file selection/import and cache inspection/clear controls. Recognition supports explicit download; TTS is import-only with a visible download-unavailable reason until an approved source-aware distribution exists. Selecting a file alone does nothing; tap the matching Import action after returning from the picker. Recognition is about **65 MB**; TTS is about **116 MB**, including its own runtime copy. These are acquisition sizes, not RAM estimates.

Only one heavyweight speech runtime is resident per document. Preparing one releases the other's idle runtime, preserving cached assets, typed drafts and workers. Recording/transcription blocks TTS preparation. **Stop speaking** cancels TTS preparation/synthesis/playback and releases its weights; explicitly prepare again before speaking. Full voice off, context changes and hiding the page revoke playback enablement and instruction allowances. Nothing resumes automatically.

In the desk, playback is an explicitly labelled prefix of at most 1,000 UTF-16 code units, including its workspace/worker introduction; full text remains visible. Conservative unsupported-text rejection is intentional: unsupported scripts/symbols, signed numbers/ranges, malformed numeric forms, numeric spans over 15 digits and words/identifiers over 32 characters reject before audio. Synthesis chunks are capped at 128 tokens within the model's 512-token capacity; an oversized indivisible number/abbreviation rejects rather than being split. Supported text can still be mispronounced. No text is sent to another speech engine.

Clear recognition/TTS cache cancels this page's selected pack use under the audio coordinator, then deletes only that pack's exact compiled cache identity. It does not clear the other pack, old revisions, host data or worker ledgers, and is not cross-tab cancellation. Cache presence is not initialized readiness. If audio teardown cannot be certified within five seconds, a document-level unsafe latch blocks audio until page reload; recreating the panel or clearing cache does not reset it.

## Worker safety and recovery

The existing durable worker ledger, exact IDs, payload hashes, revision/sequence fences and conservative `unknown` outcomes are retained. Workers survive panel closure. No uncertain creation or prompt delivery is automatically retried. A companion delivery exception after admission is `unknown`, even if it appears to throw before sending; its saved receipt blocks duplicate delivery and new voice follow-ups.

Admission is saved before session creation and identity before kickoff. A crash between host publication and identity save can still leave an unrecorded published session. Inspect uncertain work instead of submitting a replacement. On backend restart, records become unknown until an already-hosted companion can reconcile them; no saved session is silently resumed.

Ledgers live in the host-provided plugin `dataDirectory`, partitioned by hashed project/workspace IDs. They contain worker/session IDs, statuses, bounded final text/questions, revisions and request hashes—not raw audio. Original task text lives in the ordinary Pi conversation. Worker-provider retention policies still apply.

Prototype limits remain three active/uncertain workers, 30 records and 1000 admission receipts per workspace, and 128 accepted instructions per companion worker. Never clear uncertain work to evade limits. There is no safe retention/cleanup UI yet; offline manual archival loses deduplication history.

## Development

Minimum host: Pi Web **`1.202610.5`**, public browser API 4 / server API 3 plus `stylesheet-integration@1`; Pi companion `1.2.0`; Node 24+. CI checks public declarations from both Pi Web `1.202610.5` / Pi SDK `1.2.0` and Pi Web `1.202611.1` / Pi SDK `1.5.0`. API5 migration is not required. See [compatibility and acceptance](docs/compatibility.md).

```sh
npm ci --ignore-scripts
npm run verify:legacy
node test/browser.mjs
npm run test:runtime
npm run test:compatibility
```

`verify:legacy` runs strict typechecking, the included unit/contract tests and the local-only build. Browser checks use Playwright Core with installed Chromium/Edge, fake media/local inference/host and intercepted networking. Set `VOICE_BROWSER_EXECUTABLE` if needed. They do not establish Pixel performance, real microphone behavior, actual model accuracy, TTS intelligibility or device privacy.

`test:compatibility` installs exact public host/SDK packages into a temporary directory with lifecycle scripts disabled, then typechecks without replacing the release lockfile or build dependencies. It defaults to the current tested pair above; set `VOICE_COMPAT_PI_WEB` and `VOICE_COMPAT_PI_SDK` to exact releases to check another pair. It requires network/package-registry access, not provider credentials, and is not live acceptance.

The panel registers its shadow root for host shared controls and theme styles, releasing it on disconnect and re-registering on reconnect. Localization-capable hosts can translate its UI through `plugin:compn3rd.voice:desk`; older hosts retain English. No translation catalog ships yet. Operational/runtime diagnostics and the qualified spoken prefixes remain English; UI language changes never translate instruction payloads or saved results and never start audio or dispatch.

`test:runtime` exercises the actual pinned ONNX glue/WASM, including cache eviction/corruption and refusal of its XHR fallback. It does not download model weights or establish transcription accuracy.

### CI and publishing

GitHub Actions runs Node 24 verification and Chromium browser/runtime checks on main pushes and pull requests. A matching stable version tag can run the OIDC npm publishing pipeline, but publication is deliberately blocked while this prototype remains private and unqualified. See [release setup and gates](docs/releasing.md); no token-based fallback or automatic live activation is included.

### Speech packs: no custom host routes

Pi Web's pinned plugin-artifact limit is **16 MiB**, so the approximately **65 MB recognition pack** and **116 MB TTS pack** are acquired separately by the phone, not bundled in the plugin. The current build is approximately **5.50 MB uncompressed**, including two Transformers worker bundles, excluding external weights/runtime packs. Choose **cached preparation**, an **explicit pinned public download for recognition**, or **import a `.pivoice` file** from the phone's files. No reverse-proxy mapping or additional server route is required.

Downloads contact Hugging Face/CDN and jsDelivr for software files—not an inference API—and omit credentials/referrer. Import offers a no-distribution-network alternative when direct downloads are blocked. Every file is checked against compiled byte lengths and SHA-256 hashes before use. Cached preparation and import never silently download missing files.

Inference is cache-only; evicted/corrupted assets fail closed. Browser storage can be evicted and the host shell itself is not made offline. No service worker or background recording is installed. See [ADR 0001](docs/adr/0001-browser-owned-speech-pack-acquisition.md) and [installation/pack instructions](docs/deployment.md).

## Installation boundary

Do not activate the prototype in a live instance without a deliberate acceptance window. Install the checked tarball as a **Pi package**, not merely a web-plugin symlink, so `dist/companion.js` is discovered; enable `compn3rd.voice` and trust/enable its companion for worker sessions. Do not put the speech pack inside the installed package or install a development checkout containing oversized generated assets.

New server plugins require a session-daemon restart arranged outside its hosted sessions. **Restart interrupts active sessions and terminals.** No repository script performs this. Browser reload or Pi `/reload` alone does not activate a new server plugin.

Use a separate data directory, daemon address and web port for isolated acceptance. No OpenAI audio API key or Realtime settings are needed. Text workers retain normal Pi authentication. Keep the package private until live-host, model-asset, Pixel, license and release-owner gates pass. `private: true` is not an exemption from licensing obligations when conveying code/assets to others. Reload the full page when replacing an older OS-synthesis build; do not hot-swap its audio controller.

## Community discovery

This package declares `piWeb.plugins` and the `pi-web.dev-plugin`, `pi-package`,
and `pi-web-plugin` npm keywords required by the
[PI WEB community directory](https://pi-web.dev/community-plugins). No separate
registration or submission is needed. Discovery requires publishing a new public
npm version containing this metadata; npm search indexing may take time. Source
changes alone do not update the directory. The compatibility and installation
requirements above still apply.

These keywords only prepare future discovery. This prototype remains
`private: true`; do not publish until the acceptance, licensing, and owner-release
gates above pass. Source is hosted in the public GitHub repository
[`CompN3rd/pi-web-voice`](https://github.com/CompN3rd/pi-web-voice). Add its confirmed
repository URL to release metadata before any npm release. Original contributions
use MIT; third-party code/assets retain their own terms. See [third-party notices](THIRD_PARTY.md)
and the [licensing audit](docs/licensing-audit.md). Public source does not clear
redistribution of the unqualified speech packs. A [new source-built English phonemizer candidate](docs/phonemizer-candidate.md)
now replaces the untraceable production phonemizer pin and supplies traceable native/build sources and real browser checks. TTS is import-only; old packs require re-export/re-import. Source-aware assembly includes application sources, pinned dependency package archives and [full immutable upstream source/build archives](docs/dependency-sources.md), with checked source comparisons and explicit native-source/combined-work/release gates. No live deployment or release is approved.

</details>
