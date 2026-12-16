import "server-only";
import { z } from "zod";

/**
 * Server-only configuration. Validated lazily so that the public marketing
 * pages can build and run before Supabase is provisioned; any code path that
 * needs these values calls `getServerEnv()` and fails closed when they are
 * missing.
 */
const serverEnvSchema = z
  .object({
    SUPABASE_URL: z.url(),
    /**
     * Supabase secret API key (`sb_secret_…`). Bypasses RLS: server only.
     * SUPABASE_SERVICE_ROLE_KEY is the legacy JWT equivalent, accepted until
     * Supabase retires it.
     */
    SUPABASE_SECRET_KEY: z.string().min(20).optional(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),
    /** Optional server-side RPC override (e.g. a private node); defaults to NEXT_PUBLIC_GNO_RPC_URL. */
    GNO_RPC_URL: z.url().optional(),
    /** How long a chain role read may be reused before the realm is queried again. */
    ROLE_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(600).default(60),
    /** Lifetime of signed document download URLs. */
    SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(10).max(600).default(60),
    /** Per-file upload limit (bytes); the buckets enforce 10 MiB as a ceiling. */
    DOCUMENT_MAX_BYTES: z.coerce.number().int().min(1024).max(10_485_760).default(10_485_760),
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
    /** Optional comma-separated list, e.g. "uni.edu,staff.uni.edu". Empty = any domain. */
    INSTITUTION_EMAIL_DOMAINS: z
      .string()
      .optional()
      .transform((v) =>
        (v ?? "")
          .split(",")
          .map((d) => d.trim().toLowerCase())
          .filter(Boolean),
      ),
  })
  .refine((env) => Boolean(env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY), {
    message: "Set SUPABASE_SECRET_KEY (or the legacy SUPABASE_SERVICE_ROLE_KEY)",
    path: ["SUPABASE_SECRET_KEY"],
  })
  .transform((env) => ({
    ...env,
    /** The key the server-only Supabase client uses. */
    supabaseServerKey: (env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY) as string,
  }));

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
