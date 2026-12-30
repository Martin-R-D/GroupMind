import type { HttpBindings } from "@hono/node-server";
import { isAPIError } from "better-auth/api";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { APP_ORIGINS, CLIENT_IP_HEADER, type Auth } from "./auth.ts";
import { ChatError, type Chats } from "./chats.ts";
import type { ErrorCode, Failure } from "./protocol.ts";
import { answer, before, chatSettings, deleteAccount, submitChatMessage, uuid } from "./validation.ts";

const MAX_BODY_BYTES = 5 * 1024 * 1024;

const STATUS = { unauthorized: 401, invalid: 400, not_found: 404, conflict: 409, failed: 500 } as const;

type Env = { Bindings: HttpBindings; Variables: { userId: string } };

export function createApp(auth: Auth, chats: Chats) {
  const app = new Hono<Env>();

  app.use(cors({ origin: APP_ORIGINS, exposeHeaders: ["set-auth-token"] }));
  app.use(bodyLimit({ maxSize: MAX_BODY_BYTES }));

  app.on(["GET", "POST"], "/api/auth/*", (c) => {
    const headers = new Headers(c.req.raw.headers);
    headers.set(CLIENT_IP_HEADER, c.env.incoming.socket.remoteAddress ?? "");
    return auth.handler(new Request(c.req.raw, { headers }));
  });

  // Everything below needs a signed-in person
  app.use("/api/*", async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) throw new ChatError("unauthorized", "You are not signed in");
    c.set("userId", session.user.id);
    await next();
  });

  app.post("/api/account/delete", async (c) => {
    const body = deleteAccount.parse(await c.req.json());
    try {
      await auth.api.verifyPassword({ headers: c.req.raw.headers, body });
    } catch (error) {
      if (isAPIError(error) && error.body?.code === "INVALID_PASSWORD") {
        throw new ChatError("invalid", "The password is wrong");
      }
      throw error;
    }
    await chats.deletePerson(c.var.userId);
    return c.body(null, 204);
  });

  app.get("/api/chats", async (c) => c.json(await chats.list(c.var.userId)));

  app.put("/api/chats/:chatId", async (c) => {
    await chats.save(c.var.userId, uuid.parse(c.req.param("chatId")), chatSettings.parse(await c.req.json()));
    return c.body(null, 204);
  });

  app.delete("/api/chats/:chatId", async (c) => {
    await chats.delete(c.var.userId, uuid.parse(c.req.param("chatId")));
    return c.body(null, 204);
  });

  app.get("/api/chats/:chatId/messages", async (c) => {
    const chatId = uuid.parse(c.req.param("chatId"));
    return c.json(await chats.history(c.var.userId, chatId, before.parse(c.req.query("before"))));
  });

  app.post("/api/messages", async (c) => {
    const message = submitChatMessage.parse(await c.req.json());
    try {
      return c.json(await chats.submit(c.var.userId, message));
    } catch (error) {
      const failure = toFailure(error);
      return c.json({ ...failure, clientMessageId: message.clientMessageId }, STATUS[failure.error.code]);
    }
  });

  app.put("/api/messages/:messageId/answer", async (c) => {
    const messageId = uuid.parse(c.req.param("messageId"));
    return c.json(await chats.saveAnswer(c.var.userId, messageId, answer.parse(await c.req.json())));
  });

  app.notFound((c) => c.json(failure("not_found", "Not found"), 404));
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    const body = toFailure(error);
    return c.json(body, STATUS[body.error.code]);
  });

  return app;
}

function toFailure(error: unknown): Failure {
  if (error instanceof ChatError) return failure(error.code, error.message);
  if (error instanceof z.ZodError) return failure("invalid", z.prettifyError(error));
  if (error instanceof SyntaxError) return failure("invalid", "The request is not valid JSON");
  console.error(error); // details can be private, so they stay in the log
  return failure("failed", "Something went wrong on the server");
}

function failure(code: ErrorCode, message: string): Failure {
  return { ok: false, error: { code, message, retryable: code === "failed" } };
}
