import { build } from "esbuild";
import { copyFile, readFile, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// Keep the dictation package wholly separate from the frozen speech-pack build.
const pkg = JSON.parse(await readFile("v1/package.json", "utf8"));
assert.equal(typeof pkg.private, "boolean");
assert.equal(pkg.piWeb.plugins[0].id, "compn3rd.dictation");
assert.equal(pkg.piWeb.plugins[0].defaultEnabled, false);
assert.equal(pkg.dependencies.ws, JSON.parse(await readFile("node_modules/ws/package.json", "utf8")).version);
await rm("v1/dist", { recursive: true, force: true });
const libraries = new Set(["ws"]);
for (const name of ["browser", "server", "companion"]) {
  const browser = name === "browser";
  const result = await build({
    entryPoints: [`src/v1/${name}.ts`], outfile: `v1/dist/${browser ? "browser/index" : name}.js`,
    format: "esm", bundle: true, platform: browser ? "browser" : "node", target: browser ? "es2022" : "node24",
    metafile: true, external: ["@earendil-works/pi-coding-agent", "ws"],
  });
  for (const input of Object.keys(result.metafile.inputs)) {
    if (input.startsWith("src/v1/")) continue;
    const library = /^node_modules\/(lit|lit-html|lit-element|@lit\/reactive-element|@jmfederico\/pi-web)\//.exec(input)?.[1];
    assert.ok(library, `Unexpected v1 input: ${input}`);
    libraries.add(library);
  }
  for (const output of Object.values(result.metafile.outputs)) {
    assert.ok(output.bytes < 512 * 1024, `Oversized ${name} bundle`);
    if (browser) assert.deepEqual(output.imports, [], "Browser must be self-contained");
  }
}
const upstream = await readFile("src/v1/luan/dictation/transcriber.ts", "utf8");
assert.equal(createHash("sha256").update(upstream.replaceAll("\r\n", "\n")).digest("hex"),
  "b56afb9f4f76df73152f4d7cb9132f69dae41440919526286686555f92ded4fc", "Review the pinned pi-voice source before updating");
const notices = await Promise.all(["NOTICE.txt", "LUAN-LICENSE", "HOWABOUA-LICENSE"].map(name => readFile(`src/v1/luan/${name}`, "utf8")));
for (const name of libraries) {
  const root = `node_modules/${name}`;
  const { version } = JSON.parse(await readFile(`${root}/package.json`, "utf8"));
  notices.push(`${name} ${version}\n${await readFile(`${root}/LICENSE`, "utf8")}`);
}
await copyFile("LICENSE", "v1/dist/LICENSE");
await writeFile("v1/dist/NOTICES.txt", notices.join("\n\n"));
console.log(`Built ${pkg.name}@${pkg.version} in v1/dist`);
