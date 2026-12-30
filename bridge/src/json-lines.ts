// Not node:readline, which also splits on U+2028/U+2029 - both are valid inside JSON strings.
export async function* readJsonLines(stream: NodeJS.ReadableStream): AsyncGenerator<any> {
  stream.setEncoding("utf8");
  let buffer = "";
  for await (const chunk of stream) {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) yield* parseJson(line);
  }
  yield* parseJson(buffer);
}

function* parseJson(line: string): Generator<any> {
  if (!line.startsWith("{")) return; // CLIs sometimes print plain-text warnings
  try {
    yield JSON.parse(line);
  } catch {
    // Truncated line from a killed process
  }
}
