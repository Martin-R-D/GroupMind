import { PassThrough } from "node:stream";
import type { CliProcess } from "./cli-process.ts";

/** The server answered a request with an error. */
export class JsonRpcError extends Error {}

/** The process ended before answering a request. */
export class ConnectionClosedError extends Error {}

/** JSON-RPC over the stdin and stdout of a CLI. */
export class JsonRpcClient {
  /** Messages the server sends on its own, as { method, params }. Ends with the process. */
  readonly notifications = new PassThrough({ objectMode: true });
  private readonly cli: CliProcess;
  private readonly pending = new Map<number, PromiseWithResolvers<any>>();
  private nextId = 1;
  private closed = false;

  constructor(cli: CliProcess) {
    this.cli = cli;
    void this.read();
  }

  request(method: string, params: object): Promise<any> {
    if (this.closed) return Promise.reject(new ConnectionClosedError());
    const id = this.nextId++;
    const reply = Promise.withResolvers<any>();
    this.pending.set(id, reply);
    this.write({ id, method, params });
    return reply.promise;
  }

  notify(method: string): void {
    this.write({ method });
  }

  private write(message: object): void {
    this.cli.write(JSON.stringify(message) + "\n");
  }

  private async read(): Promise<void> {
    try {
      for await (const message of this.cli.lines()) this.handle(message);
    } catch {
      // stdout broke, which is the same as a closed connection
    }
    this.closed = true;
    for (const reply of this.pending.values()) reply.reject(new ConnectionClosedError());
    if (!this.notifications.destroyed) this.notifications.end();
  }

  private handle({ id, method, params, result, error }: any): void {
    if (method && id !== undefined) {
      // The server asks for something, for example approval to run a command. Always refused.
      this.write({ id, error: { code: -32601, message: "Not supported" } });
    } else if (method) {
      if (!this.notifications.destroyed) this.notifications.write({ method, params });
    } else {
      const reply = this.pending.get(id);
      this.pending.delete(id);
      if (error) reply?.reject(new JsonRpcError(error.message));
      else reply?.resolve(result);
    }
  }
}
