import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer } from "better-auth/plugins";
import type { Database } from "./database.ts";
import * as schema from "./schema.ts";

/** Where the app runs: development, Windows, Linux. */
export const APP_ORIGINS = ["http://localhost:1420", "http://tauri.localhost", "tauri://localhost"];

/** Set by the server itself, never taken from the client. Used to limit sign-in attempts. */
export const CLIENT_IP_HEADER = "x-groupmind-client-ip";

const DAY_SECONDS = 24 * 60 * 60;

export function createAuth(db: Database, secret: string, baseURL: string) {
  return betterAuth({
    secret,
    baseURL,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    trustedOrigins: APP_ORIGINS,
    emailAndPassword: { enabled: true },
    session: { expiresIn: 30 * DAY_SECONDS },
    // The app is not on the server's domain, so it sends a token instead of a cookie
    plugins: [bearer({ requireSignature: true })],
    rateLimit: { enabled: true },
    advanced: { ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
