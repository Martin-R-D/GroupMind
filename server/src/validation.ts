import { z } from "zod";

const MAX_QUESTION_LENGTH = 100_000;
const MAX_ANSWER_LENGTH = 1_000_000;

const provider = z.enum(["claude", "codex"]);
// PostgreSQL cannot store the null character
const text = (maxLength: number) => z.string().max(maxLength).transform((value) => value.replaceAll("\0", ""));

export const uuid = z.uuid();
export const before = z.coerce.number().int().positive().optional();

export const deleteAccount = z.strictObject({ password: z.string().min(1).max(200) });

export const chatSettings = z.strictObject({
  title: text(200).refine((title) => title.trim() !== "", "The title is empty"),
  provider,
  model: z.string().max(200).optional(),
  effort: z.string().max(50).optional(),
});

const submitBase = {
  schemaVersion: z.literal(1),
  clientMessageId: z.string().min(1).max(100),
  chatId: uuid,
  clientSentAt: z.iso.datetime(),
  content: z.strictObject({
    type: z.literal("text"),
    text: text(MAX_QUESTION_LENGTH).refine((value) => value.trim() !== "", "The message is empty"),
  }),
};

// Strict, so fields that are not supported yet are rejected instead of ignored
export const submitChatMessage = z.discriminatedUnion("mode", [
  z.strictObject({ ...submitBase, mode: z.literal("human_only") }),
  z.strictObject({
    ...submitBase,
    mode: z.literal("ask_ai"),
    context: z.strictObject({ strategy: z.enum(["full", "summary", "skip"]) }),
  }),
]);

export const answer = z
  .strictObject({
    provider,
    status: z.enum(["done", "stopped", "error"]),
    text: text(MAX_ANSWER_LENGTH),
    errorKind: z.string().max(50).optional(),
  })
  .refine((value) => (value.status === "error") === (value.errorKind !== undefined), "errorKind is only for errors");
