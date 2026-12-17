import { API_ERRORS, isApiErrorBody, type ApiErrorCode } from "@/lib/auth/api-errors";

/** Client-side JSON fetch with a hard timeout and typed CampusFlow errors. */
export class ApiRequestError extends Error {
  constructor(
    public readonly code: ApiErrorCode | "NETWORK" | "TIMEOUT",
    message: string,
    public readonly status: number,
    public readonly fields?: Record<string, string>,
    /** The parsed response body, when the server sent one (read-only details). */
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

/** Header carrying the wallet address Adena currently reports (see WALLET_MISMATCH). */
export const WALLET_HEADER = "X-CampusFlow-Wallet";

let activeWallet: string | null = null;

/**
 * Set by the WalletProvider. Not a credential: the server only uses it to
 * END a session whose address differs, never to grant anything.
 */
export function setActiveWalletAddress(address: string | null): void {
  activeWallet = address;
}

/** Header carrying the wallet Adena currently reports, for non-fetch transports (XHR uploads). */
export function activeWalletHeaders(): Record<string, string> {
  return activeWallet ? { [WALLET_HEADER]: activeWallet } : {};
}

export async function fetchJson<T>(
  url: string,
  init: { method?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 15_000);
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method ?? "GET",
      headers: {
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(activeWallet ? { [WALLET_HEADER]: activeWallet } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiRequestError("TIMEOUT", "CampusFlow didn't respond in time. Check your connection and try again.", 0);
    }
    throw new ApiRequestError("NETWORK", "Couldn't reach CampusFlow. Check your connection and try again.", 0);
  } finally {
    clearTimeout(timer);
  }

  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (isApiErrorBody(data)) {
      throw new ApiRequestError(data.error.code, data.error.message, response.status, data.error.fields, data);
    }
    throw new ApiRequestError("SERVICE_UNAVAILABLE", API_ERRORS.SERVICE_UNAVAILABLE, response.status);
  }
  return data as T;
}

/** Rejects if `promise` doesn't settle within `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(onTimeout()), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
