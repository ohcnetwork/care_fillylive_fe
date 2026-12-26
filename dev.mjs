import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { preview } from "vite";

// CARE loads plugins from a built remoteEntry.js, so developing means building
// again on each change. Each build gets its own process because the federation
// plugin writes a broken remoteEntry.js on a second build in the same one.
const build = () =>
  new Promise((resolve) => {
    spawn("npx", ["vite", "build"], { stdio: "inherit" }).on("exit", (code) =>
      resolve(code === 0),
    );
  });

if (!(await build())) process.exit(1);
(await preview()).printUrls();

let running = false;
let changed = false;
async function rebuild() {
  changed = true;
  if (running) return;
  running = true;
  while (changed) {
    changed = false;
    await build();
  }
  running = false;
}

let timer;
for (const folder of ["src", "public"]) {
  watch(folder, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(rebuild, 200);
  });
}
