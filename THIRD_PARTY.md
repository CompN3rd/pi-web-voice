# Third-party notices

The root MIT license covers original Pi Web Voice contributions. The package includes upstream licenses in `dist/NOTICES.txt`.

- **Luan Santos — [`@luan.sh/pi-voice@0.1.0`](https://pi.luan.sh/packages/pi-voice/).** The Pi companion uses the unmodified `src/dictation/transcriber.ts` and `src/wire-value.ts` from the [published release](https://registry.npmjs.org/@luan.sh/pi-voice/-/pi-voice-0.1.0.tgz). Luan’s MIT license is retained in [`src/luan/LUAN-LICENSE`](src/luan/LUAN-LICENSE).
- **Igor Warzocha — [`howaboua-pi-stuff`](https://github.com/IgorWarzocha/howaboua-pi-stuff/tree/a88a72bc68d133b6648da133ea9056cda70cf0c5).** Luan’s release credits this pinned revision for its adapted dictation. See the [earlier transcriber](https://github.com/IgorWarzocha/howaboua-pi-stuff/blob/a88a72bc68d133b6648da133ea9056cda70cf0c5/packages/pi-codex-conversion/src/voice/dictation/transcriber.ts) and the [MIT notice carried by Luan’s release](src/luan/HOWABOUA-LICENSE).

Pi Web Voice supplies its own browser UI, capture, host bridge and provider compatibility shims; neither upstream extension is bundled in full.
