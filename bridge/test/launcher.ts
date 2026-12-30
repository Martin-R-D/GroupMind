import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The same kind of launcher npm creates: a .cmd shim on Windows, a shell script elsewhere. */
export function launcher(dir: string, script: string): string {
  const windows = process.platform === "win32";
  const target = join(import.meta.dirname, script);
  const command = join(dir, windows ? `${script}.cmd` : script);
  writeFileSync(
    command,
    windows
      ? `@"${process.execPath}" "${target}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${target}" "$@"\n`,
  );
  chmodSync(command, 0o755);
  return command;
}
