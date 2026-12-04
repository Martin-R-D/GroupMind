// Stands in for a real CLI. The prompt on stdin is a JSON script of what to do.
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const script = JSON.parse(readFileSync(0, "utf8"));
const args = process.argv.slice(2);

for (const chunk of script.chunks ?? []) {
  process.stdout.write(Buffer.from(chunk, "base64"));
  await sleep(20);
}
for (const line of script.lines ?? []) {
  console.log(JSON.stringify(line).replace('"$ARGS"', () => JSON.stringify(JSON.stringify(args))));
}
if (script.stderr) console.error(script.stderr);
if (script.hang) await sleep(60_000);
process.exitCode = script.exit ?? 0;
