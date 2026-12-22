# Development guardrails

- Read README.md and docs/design.md before expanding scope. This plugin is for foreground dictation, not driving.
- Use only public Pi Web package entrypoints matching the pinned API4/3 target. Do not copy API5 examples from sibling main or add private session routes/database access.
- Keep dictation separate from the coding model. Never persist raw audio or pass provider secrets to the browser.
- Never start or resume sessions or send prompts from the plugin. Preserve exact session routing and sequence checks; do not retry failed transcription or uncertain draft writes automatically.
- Keep the microphone off until **Record**, require explicit transcript attachment, and cancel audio and discard stale results when the context changes.
- Run npm run verify and npm run test:browser (requires an installed Chromium/Edge executable). Tests use fake media/provider/host; do not describe them as live acceptance.
- Do not install, activate, publish, push, or restart a live daemon without explicit authorization. A session-daemon restart interrupts active sessions and terminals.
- Keep the package private until owner release approval. Avoid paid provider requests by default; never scan credential files to make tests pass.
