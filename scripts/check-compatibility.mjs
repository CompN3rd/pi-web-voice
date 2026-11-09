import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// Compile against real, independently installed public package declarations.
// Never replace the release lockfile, node_modules, or bundled notice inventory.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const host = process.env.VOICE_COMPAT_PI_WEB ?? "1.202611.1";
const sdk = process.env.VOICE_COMPAT_PI_SDK ?? "1.5.0";
for (const version of [host, sdk]) if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Compatibility versions must be exact releases");
if (Number(process.versions.node.split(".")[0]) < 24) throw Error("Compatibility checks require Node 24+");
const temporary = await mkdtemp(join(tmpdir(), "pi-web-voice-compat-"));
const run = (command, args, cwd) => {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`${command} exited ${result.status ?? result.signal}`);
};
try {
  await writeFile(join(temporary, "package.json"), JSON.stringify({ private: true, type: "module", dependencies: {
    "@jmfederico/pi-web": host, "@earendil-works/pi-coding-agent": sdk,
  } }));
  run(process.platform === "win32" ? "npm.cmd" : "npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--package-lock=false"], temporary);
  const packageTypes = async name => {
    const directory = join(temporary, "node_modules", name);
    const pkg = JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
    return join(directory, pkg.types ?? pkg.typings ?? "dist/index.d.ts");
  };
  const config = {
    extends: join(root, "tsconfig.json"),
    compilerOptions: {
      baseUrl: root,
      typeRoots: [join(root, "node_modules/@types")],
      paths: {
        "@jmfederico/pi-web/plugin-api": [join(temporary, "node_modules/@jmfederico/pi-web/plugin-api.d.ts")],
        "@jmfederico/pi-web/server-plugin-api": [join(temporary, "node_modules/@jmfederico/pi-web/server-plugin-api.d.ts")],
        "@earendil-works/pi-coding-agent": [await packageTypes("@earendil-works/pi-coding-agent")],
      },
    },
    include: [join(root, "src/**/*.ts"), join(root, "test/**/*.ts")],
  };
  const path = join(temporary, "tsconfig.json");
  await writeFile(path, JSON.stringify(config));
  run(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", path], root);
  console.log(`PASS public package contracts: PI WEB ${host}; Pi SDK ${sdk}; Node ${process.versions.node}. No host activation/provider/device acceptance.`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
