// Stands in for a real CLI. The prompt on stdin is a JSON script of what to do.
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const prompt = readFileSync(0, "utf8");
const script = prompt.trim().startsWith("{") ? JSON.parse(prompt) : echoScript();
const args = process.argv.slice(2);

/** A prompt that is not a script is answered with what the CLI received. */
function echoScript() {
  const text = JSON.stringify({ prompt, attachmentsOff: process.env.CLAUDE_CODE_DISABLE_ATTACHMENTS });
  return {
    lines: [
      { type: "stream_event", event: { delta: { type: "text_delta", text } } },
      { type: "result", is_error: false, usage: { input_tokens: 1, output_tokens: 1 } },
    ],
  };
}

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
