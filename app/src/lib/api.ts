import type {
  Answer,
  ChatMessage,
  ChatSettings,
  ChatSummary,
  ErrorCode,
  Failure,
  HistoryPage,
  SubmitAccepted,
  SubmitChatMessage,
  User,
} from "../../../server/src/protocol.ts";

// Another address also has to be allowed in the "csp" of tauri.conf.json
const SERVER_URL: string = import.meta.env.VITE_SERVER_URL ?? "http://localhost:3000";
const TIMEOUT_MS = 20_000;
const TOKEN_KEY = "session-token";

export class ApiError extends Error {
  readonly code: ErrorCode | "offline";
  readonly retryable: boolean;

  constructor(code: ErrorCode | "offline", message: string, retryable: boolean) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

async function fetchFromServer(method: string, path: string, body?: object): Promise<Response> {
  const token = localStorage.getItem(TOKEN_KEY);
  try {
    return await fetch(SERVER_URL + path, {
      method,
      credentials: "omit", // the session is the token, not a cookie
      headers: {
        ...(body && { "content-type": "application/json" }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError("offline", "Can't reach the GroupMind server. Check your connection, then try again.", true);
  }
}

async function request<T>(method: string, path: string, body?: object): Promise<T> {
  const response = await fetchFromServer(method, path, body);
  const data = await response.json().catch(() => undefined); // empty for 204
  if (response.ok) return data;
  const error = (data as Failure | undefined)?.error;
  throw new ApiError(error?.code ?? "failed", error?.message ?? "The server didn't answer", error?.retryable ?? true);
}

export const api = {
  deleteAccount: (password: string) => request<void>("POST", "/api/account/delete", { password }),
  listChats: () => request<ChatSummary[]>("GET", "/api/chats"),
  saveChat: (chatId: string, settings: ChatSettings) => request<void>("PUT", `/api/chats/${chatId}`, settings),
  deleteChat: (chatId: string) => request<void>("DELETE", `/api/chats/${chatId}`),
  history: (chatId: string, before?: number) =>
    request<HistoryPage>("GET", `/api/chats/${chatId}/messages${before ? `?before=${before}` : ""}`),
  submit: (message: SubmitChatMessage) => request<SubmitAccepted>("POST", "/api/messages", message),
  saveAnswer: (questionId: string, answer: Answer) =>
    request<ChatMessage>("PUT", `/api/messages/${questionId}/answer`, answer),
};

/** Better Auth has its own form of errors. */
async function authRequest(method: string, path: string, body?: object): Promise<any> {
  const response = await fetchFromServer(method, `/api/auth/${path}`, body);
  const data = await response.json().catch(() => undefined);
  if (response.status === 429) throw new ApiError("failed", "Too many attempts. Wait a few seconds, then try again.", true);
  if (!response.ok) throw new ApiError("failed", data?.message ?? "The server didn't answer", true);
  const token = response.headers.get("set-auth-token");
  if (token) localStorage.setItem(TOKEN_KEY, token);
  return data;
}

export const session = {
  /** The signed-in person, or undefined. */
  async current(): Promise<User | undefined> {
    if (!localStorage.getItem(TOKEN_KEY)) return undefined;
    return (await authRequest("GET", "get-session"))?.user;
  },
  async signIn(email: string, password: string): Promise<User> {
    return (await authRequest("POST", "sign-in/email", { email, password })).user;
  },
  async signUp(name: string, email: string, password: string): Promise<User> {
    return (await authRequest("POST", "sign-up/email", { name, email, password })).user;
  },
  /** Always signs out on this computer, also without a connection. */
  async signOut(): Promise<void> {
    const signedOut = authRequest("POST", "sign-out", {}).catch(console.error); // reads the token first
    localStorage.removeItem(TOKEN_KEY);
    await signedOut;
  },
  forget: () => localStorage.removeItem(TOKEN_KEY),
};
