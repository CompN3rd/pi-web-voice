import fs from "node:fs";
import { pathToFileURL } from "node:url";

export function checkRelease(pkg, lock, ref) {
  if (pkg.private !== false) throw new Error("Release blocked: clear package privacy only after owner approval");
  if (pkg.name !== "@compn3rd/pi-web-voice") throw new Error("Unexpected package name");
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version) || ref !== `refs/tags/v${pkg.version}`) throw new Error("A matching stable version tag is required");
  if (pkg.repository?.url !== "git+https://github.com/CompN3rd/pi-web-voice.git" || pkg.repository.directory !== undefined) throw new Error("Unexpected repository metadata");
  const plugins = pkg.piWeb?.plugins;
  if (plugins?.length !== 1 || plugins[0].id !== "voice" || plugins[0].defaultEnabled !== true) throw new Error("Expected dictation plugin enabled by default");
  const locked = lock.packages?.[""];
  if (lock.name !== pkg.name || lock.version !== pkg.version || locked?.name !== pkg.name || locked.version !== pkg.version) throw new Error("Package/lock mismatch");
  const ws = pkg.dependencies?.ws;
  if (!ws || Object.keys(pkg.dependencies).length !== 1 || ws !== locked.dependencies?.ws || ws !== lock.packages["node_modules/ws"]?.version) throw new Error("Runtime dependency differs from tested ws");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = path => JSON.parse(fs.readFileSync(path, "utf8"));
  checkRelease(read("package.json"), read("package-lock.json"), process.env.GITHUB_REF);
}
