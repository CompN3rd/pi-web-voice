# Pi Web Voice

**Talk instead of typing in Pi Web.** Dictate a reply and review it as an attachment or in the composer. Only Pi’s normal **Send** submits it. This is dictation, not a voice call or speech playback.

## Install

In **Settings → Pi packages** on the machine that hosts your chats, install [`npm:@compn3rd/pi-web-voice`](https://www.npmjs.com/package/@compn3rd/pi-web-voice), or run there:

```sh
pi install npm:@compn3rd/pi-web-voice
```

You need Node 24+, Pi Web `1.202610.5` or compatible (browser API 4 / server API 3), and Pi’s `openai-codex` login on the chat host. Use HTTPS on phones. To load the server plugin, restart the target session daemon when no work is active (**the restart interrupts sessions and terminals**), reload the page, and open a fresh chat.

## Dictate a reply

1. In a hosted chat, choose **Dictate reply** on a saved message. In a ready chat with no saved messages, choose **Open dictation** from the action palette, then **Dictate into chat** in the panel.
2. Tap **Record**, speak, then tap **Finish**. **Cancel** discards the result.
3. Review the text and choose **Attach transcript**. Pi adds it to your prompt when you send. For editable text instead, uncheck **Attach to prompt** before recording, then review the inserted draft before sending. If insertion couldn’t be confirmed, check your draft before using **Copy transcript**.

**Privacy:** The mic stays off until you tap **Record**. Audio goes through the chat host to OpenAI using that machine’s Pi Codex login. Check transcription access and billing before recording. Your coding model is unchanged.

## Develop

With Node 24, run `npm ci --ignore-scripts`, `npm run verify`, and `npm run test:browser` (uses Playwright’s installed Chromium unless `VOICE_BROWSER_EXECUTABLE` points to another Chromium or Edge). Source lives in `src/`; `npm run build` writes the package bundles to `dist/`. Tests use simulated media, host, and provider interfaces.

[Architecture and privacy](docs/design.md) · [Credits and licenses](THIRD_PARTY.md) · [Releasing](docs/releasing.md)
