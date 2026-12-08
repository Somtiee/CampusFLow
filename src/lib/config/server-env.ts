import "server-only";
import { z } from "zod";

/**
 * Server-only configuration. Validated lazily so that the public marketing
 * pages can build and run before Supabase is provisioned; any code path that
 * needs these values calls `getServerEnv()` and fails closed when they are
 * missing.
 */
const serverEnvSchema = z.object({
  SUPABASE_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  SUPABASE_DOCUMENTS_BUCKET: z.string().min(1).default("campusflow-private-documents"),
  SESSION_TOKEN_PEPPER: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length >= 32, {
      message: "SESSION_TOKEN_PEPPER must be at least 32 bytes, base64 encoded",
    }),
  AUTH_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  SESSION_IDLE_TTL_SECONDS: z.coerce.number().int().min(300).max(86_400).default(1800),
  SESSION_ABSOLUTE_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(900)
    .max(7 * 86_400)
    .default(28_800),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export class ServerConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Server configuration is incomplete: ${issues.join("; ")}`);
    this.name = "ServerConfigError";
  }
}

let cached: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new ServerConfigError(
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    );
  }
  cached = parsed.data;
  return cached;
}
