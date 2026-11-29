import { copyFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const { values } = (await import("node:util")).parseArgs({
  options: { ibox: { type: "string" }, write: { type: "boolean" } },
});
const ibox = resolve(values.ibox ?? join(import.meta.dirname, "..", "..", "ibox"));
const bridge = join(import.meta.dirname, "..", "bridge");

for (const name of ["bridge.js", "parse.js"]) {
  const source = join(bridge, name);
  const destination = join(ibox, "src-tauri", "src", "music", name);
  if (values.write) copyFileSync(source, destination);
  const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  if (read(source) !== read(destination)) {
    console.error(`La copie iBox de ${name} diffère du pont distribué.`);
    process.exitCode = 1;
  }
}
