# Pi Web Voice v1 — editable Codex dictation

Private release candidate. **Audio goes to OpenAI.** This is not the previous local Whisper/Kokoro prototype. It runs an unmodified transcriber from Luan Santos’s [@luan.sh/pi-voice 0.1.0](https://www.npmjs.com/package/@luan.sh/pi-voice/v/0.1.0) inside a Pi companion, not its TUI, Rust helper or LAN page. No Pi Web patch, second listener or separate speech API key is required. The coding model is unchanged. An existing Codex login does **not** establish transcription entitlement or price; check your account before recording.

**Credits:** Luan’s extension adapted its dictation from Igor Warzocha’s [howaboua-pi-stuff voice work](https://github.com/IgorWarzocha/howaboua-pi-stuff/tree/a88a72bc68d133b6648da133ea9056cda70cf0c5/packages/pi-codex-conversion). This package includes both authors’ MIT licenses in `dist/NOTICES.txt` ([source and license details](https://github.com/CompN3rd/pi-web-voice/blob/main/THIRD_PARTY.md#v1-dictation)).

## Use

1. Open a ready, non-archived chat on the machine with the package. Choose **Dictate reply** on a saved assistant or user message. For an empty hosted chat, open the dictation workspace tool from the action palette. A new, not-yet-hosted conversation cannot supply a companion.
2. Check the machine name and privacy notice. Tap **Record** and allow microphone access. Speak after the recording indicator appears. Tap **Finish** when done. The app does not set a maximum recording duration; host or provider limits may still apply. **Cancel** or Escape discards the result; audio already transmitted cannot be recalled.
3. **Attach to prompt** is selected by default where supported. Review the text and tap **Attach transcript**. In Chat, type a short instruction such as “Implement this” and use **Send**. Pi appends the transcript as text after the instruction. Remove the chip to discard it. Each recording gets a separate chip in that conversation; chips survive navigation, not page reload.
4. For editable dictation instead, uncheck **Attach to prompt** before recording. This is also the fallback on hosts without chip support. Check and edit the inserted draft before using Pi's ordinary **Send**. If the editor changed, has a selection, isn't mounted, or insertion cannot be confirmed, check the draft and copy the transcript only if needed. No automatic sending, prompt creation, transcription retry or voice delegation.

Closing the dialog, hiding the page or changing context cancels dictation. Returning does not restart the mic. Another active dictation in the same hosted session must finish first. The plugin does not retain raw audio. Pi Web and any federation hops, the selected machine, trusted Pi extensions sharing its session event bus, and OpenAI are in the audio trust boundary. Usual host draft storage and provider policies apply. No background or driving use.

## Operator setup — only during an approved test window

- Use Node 24+, Pi Web with browser API 4 / server API 3 (target `1.202610.5`), and Pi SDK `1.2.0` or compatible. Use an authenticated HTTPS origin on phones. A plain `http://192.168…` address will not unlock microphone access. The selected machine needs outbound TLS/WebSocket access to `api.openai.com` and Pi's built-in `openai-codex` OAuth login. No `OPENAI_API_KEY` fallback.
- Build the tarball from the repository root with `npm run pack:v1`. **Do not install the repository root**: it retains legacy metadata. Inspect the tarball, extract it to a new dedicated directory, and from the extracted `package` folder run `npm install --omit=dev --ignore-scripts --no-audit --no-fund` to obtain the pinned `ws` dependency. Register that absolute folder with `pi install <absolute-folder>` in the intended Pi profile. Don't enable the old package alongside it.
- Enable the disabled-by-default `compn3rd.dictation` plugin and allow the native Pi companion in the same profile. A new server plugin requires a separately scheduled session-daemon restart, **interrupting active sessions and terminals**. Use an isolated host first. Reload the page and open a fresh test chat. For remote use, the selected machine needs the package and login, not just the gateway.
- If no action appears, check package discovery, enabled state, workspace and session readiness. If the action appears but the channel fails, confirm that the companion is loaded in that exact session and that both gateway and remote support paired channels. If transcription fails, check OAuth, entitlement and outbound connectivity. No provider error payloads are exposed. A missing plugin, denied mic or failed transcription never prevents typing.
- To roll back, disable the plugin and remove the test package registration in the same profile during a maintenance window. No database or credential changes are needed. Do not delete the legacy worker ledger.

## Scope

Dictation only. No live call, speech playback, terminal microphone, `pi-codex-voice` integration or always-visible composer button. The public API4 palette has no peer itself; the workspace tool and message action do. No provider credentials are passed into the browser. The packaged notices cover the upstream transcriber and third-party components.

The automated checks use synthetic media and fake host/provider interfaces. They do not prove live Codex access, subscription billing, installed-host compatibility, Windows, federation or Pixel behavior. Keep the package private until separately accepted.
