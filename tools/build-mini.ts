import { build } from "esbuild";
import { copyFile, mkdir, rm, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const output = "dist/mini-tool";
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await build({
  entryPoints: ["web/mini/app.ts"],
  outfile: `${output}/app.js`,
  bundle: true,
  format: "iife",
  target: ["es2017", "chrome61"],
  minify: true,
  legalComments: "none",
});
await copyFile("web/mini/index.html", `${output}/index.html`);
await copyFile("web/mini/style.css", `${output}/style.css`);
await rm("dist/shutter-mini-tool.zip", { force: true });
const zipped = spawnSync(
  "zip",
  ["-X", "-q", "../shutter-mini-tool.zip", "index.html", "app.js", "style.css"],
  { cwd: output, stdio: "inherit" }
);
if (zipped.status !== 0)
  throw new Error("ZIP packaging failed; install the zip command");
let total = 0;
for (const name of ["index.html", "app.js", "style.css"])
  total += (await stat(`${output}/${name}`)).size;
console.log(
  `Mini tool: ${total} bytes unpacked; ${(await stat("dist/shutter-mini-tool.zip")).size} bytes ZIP`
);
