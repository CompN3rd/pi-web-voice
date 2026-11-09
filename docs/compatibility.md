# PI WEB compatibility and qualification

## Supported contracts

- Minimum host: **PI WEB 1.202610.5**. Browser API4 and server API3 remain intentional; PI WEB 1.202611.1 supports them with deprecation diagnostics and no announced removal date.
- The browser requires public `pi-web/stylesheet-integration@1`. This is why 1.202610.3 is no longer the minimum: the resolver exposes declared requirements only, without an optional capability lookup.
- Development/build pins: PI WEB 1.202610.5 and Pi SDK 1.2.0. CI separately typechecks real public packages for that pair and PI WEB 1.202611.1 / Pi SDK 1.5.0, on Node 24. Compatibility checks do not replace build dependencies or license/source pins.
- SDK peer range is now `>=1.2.0 <2`; TypeBox is `>=1.1.38 <2`. The host peer is optional `^1.202610.5` to describe compatibility without installing another host into an ordinary Pi profile. Exact pairs above are tested; ranges are not a claim of acceptance on every intervening/future release.

No private host imports, session HTTP routes, databases, provider credential access or API5-only contributions are introduced. Worker storage remains plugin-owned and workspace-partitioned. Exact IDs, durable admission, payload hashes, revision/sequence fences and conservative unknown outcomes are unchanged. Config remains host-owned; this plugin does not add config-file readers or generic secret settings.

## Presentation integration

`src/browser/presentation.ts` requests and validates the public stylesheet capability. Each panel registers its retained shadow root with `sharedUi: true`, releases registrations/locale observers when replaced or disconnected, and registers again on reconnect. Native shared buttons/selects retain plugin-specific responsive layout and 44px minimum targets. Semantic `--pi-text` and `--pi-danger` properties retain legacy fallbacks. Contributed theme/plugin styles can now reach the registered root; host styling remains experimental and needs upgrade testing.

Newer hosts' optional public localization field is feature-detected using a structural subset because the minimum host declarations predate it. Source descriptors live in `src/browser/ui-messages.ts`, under **`plugin:compn3rd.voice:desk`**. Host language changes rerender labels, help text, counts, accessible names, status labels and guidance without modifying audio/dispatch state. No translation catalog is bundled; missing translations and minimum hosts retain English. The tab's registered title, runtime/backend errors, progress/cache diagnostics and qualified spoken prefixes remain English. Recognition/TTS remains English-only, regardless of interface language.

Translations and interpolated worker identities are Lit text bindings, never HTML. Approved instruction strings, model IDs, saved results/questions and visible exact spoken-prefix previews are not translated. No automatic announcement, microphone activation, approval or mutation occurs on a language/theme change.

## Running checks

```sh
npm ci --ignore-scripts
npm run verify
VOICE_BROWSER_EXECUTABLE=/path/to/chromium npm run test:browser
VOICE_BROWSER_EXECUTABLE=/path/to/chromium npm run test:runtime
VOICE_COMPAT_PI_WEB=1.202610.5 VOICE_COMPAT_PI_SDK=1.2.0 npm run test:compatibility
npm run test:compatibility # defaults to 1.202611.1 / 1.5.0
```

The contract checker downloads exact public software dependencies into a disposable temporary directory with installation lifecycle scripts disabled. It checks source and typed test fixtures against their public declarations; it is not a second build or live-host test. Browser fixtures intercept all networking and fake media/inference/host services. Runtime tests use actual pinned ONNX glue/WASM without model weights. None establishes physical microphone behavior, Pixel performance, model accuracy or listening quality.

## Executed qualification

On portable Node **24.22.2**, the final implementation passed:

| Check | Result |
| --- | --- |
| `npm run verify` | Typecheck, **177** unit/contract tests, **39** asset/release tests, build |
| `npm run test:browser` | **157** fake-media/model/host checks, all browser networking intercepted |
| `npm run test:runtime` | Actual ONNX cached, evicted and corrupt scenarios; XHR fallback denied |
| `npm run test:compatibility` | Both exact host/SDK pairs above; independently installed public declarations |
| Offline dependency source verification | All recorded upstream archive/source-map/artifact checks passed; not native reproduction or license clearance |
| Installed current-host sandbox | **8** worker/host, **2** live presentation and **5** actual speech smoke checks passed |

The installed-host checks used a **real separately installed PI WEB 1.202611.1 / Pi SDK 1.5.0** with a fresh profile, loopback ports 19864/19865, isolated data/config/HOME/session paths, offline catalogs and a deterministic local OpenAI-compatible provider fixture. The package was registered through public `pi install`; projects and all worker actions used the actual browser UI. No hosting-instance config, daemon, package activation or credentials were changed. Owned sandbox processes were stopped and their PIDs checked afterward.

The final tested private tarball is retained at:

- `/data/pi-web-voice-compat-acceptance/final/compn3rd-pi-web-voice-0.1.0.tgz`
- SHA-256 `9e75a26a449204dd4964726fc34063f1ab0db7858536a7ce5bc6c09c231c9a4b`
- 43 files, 5,534,977 uncompressed bytes; 904,402-byte tarball.
- Reports/screenshots/scripts are in that sandbox's `final/` directory; source archive/artifact evidence is in `final/source-evidence/`.

The tested workflow created a worker only after exact approval, read its result, saved a companion question, approved a reply to that exact worker, and retained workers across reload. Real shared UI styles were adopted; changing the actual host theme updated the danger colour. A test-only public Spanish catalog changed the panel heading and approval label without changing the exact instruction or dispatching it. The fixture catalog is outside this repository/package, not a shipped translation claim.

Actual Whisper and TTS packs were imported through native file chooser + explicit Import controls. Recognition initialized in 6,063 ms and transcribed the known synthetic sentence in 6,444 ms: `Hello World, this is local English speech.` The fake native microphone track ended after Finish; no instruction was dispatched. TTS initialized in 8,126 ms, retained the draft and left playback disabled until explicitly enabled. Speak began actual local synthesis and Stop deliberately cancelled/released it. **This run does not establish full-playback completion or human-perceived intelligibility.** Voice off revoked playback and retained the workers. All three installed-host suites observed zero external browser requests and zero page errors.

Only documentation/evidence reporting was updated after packing that final artifact; no production JavaScript changed afterward. Rebuilding/repacking may produce a different artifact identity. Earlier isolated 1.202610.3/full-model playback evidence remains historical in `isolated-test-release.md`, not acceptance of this new host minimum. Physical Pixel/microphone/headset/listening tests, federation/mixed-version hosts, nested reverse-proxy deployment, complete current-build source distribution and production acceptance remain unverified.

## Provenance and release boundary

The 1.202610.5 public API package is pinned with its immutable source revision `cb199ca4800e0053e2b0c7ab18a7354661eb6e5f`. Both `server-plugin-api.js` and its public catalog helper were independently transpiled from that source with TypeScript 5.9.3 (ES2022/ESNext) and matched the published bytes. The archive hash, source/build evidence, both artifact hashes and actual bundle-input inventory are updated together; browser presentation imports are type-only.

Package privacy, disabled-by-default activation, device/listening acceptance and source/license/release-owner gates remain unchanged. Do not install this candidate in a production host, publish it, or restart the hosting daemon as a consequence of repository checks. A separate sandbox may exercise an installed package with a deterministic loopback provider; that is transport/integration acceptance, not coding-model quality or device acceptance.

A dependency audit during this update reported seven advisories (four moderate, three high) in the development tree, involving the pinned SDK, Transformers/sharp, Fastify/static/glob, minimatch and undici. `npm audit --omit=dev` reported no production dependency advisories for this package's empty runtime dependency set; this does **not** prove the bundled JavaScript or separately supplied host/SDK is vulnerability-free. Do not use automatic audit fixes to change qualified speech/runtime pins. Security triage and any dependency/model requalification remain separate release work.
