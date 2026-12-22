import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { checkRelease } from "../scripts/check-release.mjs";

const read = file => JSON.parse(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
const root = read("package.json");
const lock = read("package-lock.json");
const candidate = read("v1/package.json");
const pkg = { ...candidate, version: "1.0.0", private: false };
const ref = "refs/tags/v1.0.0";

test("only explicitly cleared stable v1 can ship, never the legacy root", () => {
  assert.equal(root.private, true);
  assert.doesNotThrow(() => checkRelease(pkg, root, lock, ref));
  for (const value of [true, undefined, "false", 0]) {
    assert.throws(() => checkRelease({ ...pkg, private: value }, root, lock, ref), /Release blocked/);
  }
  for (const badRef of [undefined, "refs/heads/main", "refs/tags/v1.0.1", "refs/tags/v1.0.0-beta"]) {
    assert.throws(() => checkRelease(pkg, root, lock, badRef), /matching stable/);
  }
  assert.throws(() => checkRelease({ ...pkg, version: "1.0.0-rc.2" }, root, lock, `${ref}-rc.2`), /matching stable/);
  assert.throws(() => checkRelease(pkg, { ...root, private: false }, lock, ref), /Release blocked/);
  assert.throws(() => checkRelease({ ...pkg, piWeb: root.piWeb }, root, lock, ref), /dictation/);
  assert.throws(() => checkRelease({ ...pkg, name: "other" }, root, lock, ref), /package name/);
  assert.throws(() => checkRelease({ ...pkg, repository: { ...pkg.repository, directory: "." } }, root, lock, ref), /repository metadata/);
  assert.throws(() => checkRelease(pkg, root, { ...lock, packages: {} }, ref), /lock mismatch/);
  assert.throws(() => checkRelease({ ...pkg, dependencies: { ws: "latest" } }, root, lock, ref), /tested ws/);
});
