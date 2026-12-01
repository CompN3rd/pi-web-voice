# Chat voice: where the time goes

**The ordinary chat path runs with both real local models. It is not qualified for Pixel 8.** On a shared desktop CPU even the first 2.05 seconds of speech took 18.07 seconds to generate and schedule, *after* verifying/loading the cached playback runtime and planning the sentence. Removing setup taps does not remove that cost.

## One synthetic desktop exchange

Linux x64 headless Chromium 156.0.8078.4, 390×844 viewport, production build of `8f61001`, English Whisper tiny q8 and Kokoro q8 `af_heart`, normal speed, single-thread WASM. A local API4 host fixture supplied the selected chat, prompt, explicit Send and a fixed assistant entry. A synthetic MediaStream fed the known “Hello world. This is local English speech.” sentence through the real worklet. No physical mic, live provider, OS speech or network model route. The test permitted only the fixture page and exact local JS modules; the two pinned packs came from explicit local files. No user audio was stored. This is one run, not a distribution or phone estimate.

| Observation | Elapsed |
| --- | ---: |
| Cold playback file import → ready, empty cache | 8.44 s |
| Cold recognition file import → ready, empty cache | 6.45 s |
| Record (recognition still resident after import) → Finish control visible | 0.74 s |
| Finish click → editable prompt insertion | 5.83 s |
| Read click after recognition → first Web Audio `source.start()` | **23.56 s** |
| ↳ Read → first PCM request (includes cache prepare and text plan) | 5.49 s |
| ↳ PCM request → source start, “Warning: check your backup.” | 18.07 s for 2.05 s audio (**0.11× real time**) |
| Stop and dictate reply click → `source.stop()` call / Record control visible | 1 ms / 29 ms |
| Next explicit Record (recognition no longer resident) → Finish control visible | **5.37 s** |
| Second Finish → editable reply in original chat | 5.88 s |

Both drafts matched the known words ignoring punctuation/case. Only one host Send occurred; interrupt did not open the mic. Cold numbers exclude obtaining files and time in the file picker. Control-visible times include test observation overhead; draft insertion and source calls use in-page monotonic timestamps. A source start/stop call is **not** first audible phoneme or final silence. The duration ratio is for a single generated sentence, not sustained playback across ten turns. These timing targets are not asserted in CI: a functional pass does not imply a performance pass.

### Repeat locally

Requires the external verified packs and exact synthetic fixture identified in [model validation](model-validation.md#exact-reusable-local-artifacts), installed Node 24 and Chromium. Nothing is downloaded or installed by this command. No external files are served to other machines.

```sh
VOICE_BROWSER_EXECUTABLE=/absolute/path/to/chrome \
VOICE_RECOGNITION_PACK_FILE=/external/english-recognition.pivoice \
VOICE_TTS_PACK_FILE=/external/english-tts.pivoice \
VOICE_SYNTHETIC_SPEECH_FILE=/external/hello-kokoro.json npm run test:chat-model
```

## Missing evidence: owner-operated Pixel trial

Use an owner-approved **isolated authenticated HTTPS test chat** running this build, with an already configured local Pi text model and cleared-for-use local speech assets. No credentials or conversation contents are needed in the report. Don't publish the packs, reconfigure a production instance, or use a live account for this test. If those prerequisites aren't available, report the missing prerequisite rather than substituting a desktop run.

- Record phone, Android/Chrome versions, output routes, build, model/pack versions and whether caches were empty. Time first file import/download and initialization separately from the warm turns. Don't pre-prepare each mode between turns.
- Use ten consecutive short English question/answer turns in **one existing chat**, covering speaker and headset (note the route for each turn). Review/edit the draft; use only normal Send. Include a coding reply with prose, a fenced block, a warning/error and a question. Listen for intelligibility, usefulness and an audible omission matching the exact preview. Try Continue; interrupt an actively audible section to reply. Check the mic stays off until Record and no other chat gets a draft.
- For each turn record **Record → listening**, **Finish → editable draft** (target ≤2 s), **Read → first audible speech** (≤2 s) and, when interrupted, **Stop → last audible sound** (≤250 ms). Include cache reinitialization after each mode switch. Measure acoustically with a synchronized tap/visual and output reference of adequate resolution, including at the headset; UI state or a JS stop timestamp alone cannot pass audible Stop. Use non-sensitive test material; share only timings and observations.
- For sustained generation, compare generated audio seconds with elapsed synthesis seconds over multiple consecutive sections/chunks (target ≥1 audio second per synthesis second). Exclude deliberate pauses before Continue and record gaps/stalls separately. Without generation timing or an acoustic measurement, mark the corresponding metric **unmeasured**, not pass. Report individual turns, range and misses, not just an average. Note any misrecognitions requiring edits, heat, reloads or model-readiness steps.

The desktop misses make the device trial and same-device comparison especially important. If the incumbent misses there, compare an accelerated **browser-local** path or a smaller locally sourced model against the same inputs and routes. A network speech service, OS voice fallback or subscription is not an implicit remedy.
