import fs from "node:fs";
import { pathToFileURL } from "node:url";

// v1 is built with the private root's toolchain; its version is independent.
export function checkRelease(pkg, root, lock, ref) {
  if (root.private !== true || pkg.private !== false) throw new Error("Release blocked: keep root private and clear v1 only after owner approval");
  if (pkg.name !== "@compn3rd/pi-web-voice") throw new Error("Unexpected package name");
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version) || ref !== `refs/tags/v${pkg.version}`) throw new Error("A matching stable version tag is required");
  if (pkg.repository?.url !== "git+https://github.com/CompN3rd/pi-web-voice.git" || pkg.repository.directory !== "v1") throw new Error("Unexpected repository metadata");
  const plugins = pkg.piWeb?.plugins;
  if (plugins?.length !== 1 || plugins[0].id !== "compn3rd.dictation" || plugins[0].defaultEnabled !== false) throw new Error("Expected disabled dictation plugin only");
  if (lock.name !== root.name || lock.version !== root.version || lock.packages?.[""]?.version !== root.version) throw new Error("Root package/lock mismatch");
  const ws = pkg.dependencies?.ws;
  if (!ws || Object.keys(pkg.dependencies).length !== 1 || ws !== root.devDependencies.ws || ws !== lock.packages["node_modules/ws"]?.version) throw new Error("Runtime dependency differs from tested ws");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = path => JSON.parse(fs.readFileSync(path, "utf8"));
  checkRelease(read("v1/package.json"), read("package.json"), read("package-lock.json"), process.env.GITHUB_REF);
}
