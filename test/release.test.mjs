import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { checkRelease } from "../scripts/check-release.mjs";

const read = file => JSON.parse(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
const lock = read("package-lock.json");
const pkg = { ...read("package.json"), private: false };
const ref = `refs/tags/v${pkg.version}`;

test("release requires owner clearance, a stable tag and the locked dictation package", () => {
  assert.doesNotThrow(() => checkRelease(pkg, lock, ref));
  for (const value of [true, undefined, "false", 0]) {
    assert.throws(() => checkRelease({ ...pkg, private: value }, lock, ref), /Release blocked/);
  }
  for (const badRef of [undefined, "refs/heads/main", "refs/tags/v0.0.0", `${ref}-beta`]) {
    assert.throws(() => checkRelease(pkg, lock, badRef), /matching stable/);
  }
  assert.throws(() => checkRelease({ ...pkg, version: `${pkg.version}-rc.1` }, lock, `${ref}-rc.1`), /matching stable/);
  for (const plugin of [{ id: "compn3rd.voice", defaultEnabled: true }, { id: "voice", defaultEnabled: false }]) {
    assert.throws(() => checkRelease({ ...pkg, piWeb: { plugins: [plugin] } }, lock, ref), /dictation/);
  }
  assert.throws(() => checkRelease({ ...pkg, name: "other" }, lock, ref), /package name/);
  assert.throws(() => checkRelease({ ...pkg, repository: { ...pkg.repository, directory: "v1" } }, lock, ref), /repository metadata/);
  assert.throws(() => checkRelease(pkg, { ...lock, packages: {} }, ref), /lock mismatch/);
  assert.throws(() => checkRelease({ ...pkg, dependencies: { ws: "latest" } }, lock, ref), /tested ws/);
});
