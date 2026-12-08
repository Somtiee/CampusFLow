/**
 * Browser-only Adena detection. Detection never prompts the user, never
 * connects and never signs anything.
 *
 * Adena injects `window.adena` (typed by @adena-wallet/sdk's global
 * augmentation). `SignArbitrary` is optional in the SDK's types: it is absent
 * on extensions that predate the feature. CampusFlow sign-in depends on it,
 * so an older extension must be reported as "update required" rather than
 * silently falling back to something weaker.
 */
export type AdenaDetection =
  | { status: "not-installed" }
  | { status: "unsupported"; version: string }
  | { status: "ready"; version: string };

export const ADENA_INSTALL_URL = "https://adena.app/";

export function detectAdena(): AdenaDetection {
  if (typeof window === "undefined" || !window.adena) return { status: "not-installed" };
  const version = typeof window.adena.version === "string" ? window.adena.version : "unknown";
  if (typeof window.adena.SignArbitrary !== "function") return { status: "unsupported", version };
  return { status: "ready", version };
}
