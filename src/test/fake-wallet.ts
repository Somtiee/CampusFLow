import { vi } from "vitest";
import type { SessionSummary } from "@/lib/auth/principal";
import type { AdenaDetection } from "@/lib/wallet/adena-detect";
import type { ConnectResult, ProbeResult, SwitchResult, WalletAdapter, WalletEvents } from "@/lib/wallet/adena-adapter";

export const ONYX = { chainId: "onyx-1", networkName: "Gno Onyx Testnet", rpcUrl: "https://rpc.onyx.testnets.gno.land:443" };
export const OTHER = { chainId: "test5", networkName: "Gno Testnet 5", rpcUrl: "https://rpc.test5.gno.land:443" };

export function connected(address: string, network = ONYX): ProbeResult {
  return { kind: "connected", account: { address, chainId: network.chainId }, network };
}

/** Scriptable stand-in for Adena. Tests only. */
export function createFakeAdapter(init: { detection?: AdenaDetection; probe?: ProbeResult; connect?: ConnectResult; switch?: SwitchResult } = {}) {
  const state = {
    detection: init.detection ?? ({ status: "ready", version: "2.0.0" } as AdenaDetection),
    probe: init.probe ?? ({ kind: "not-connected" } as ProbeResult),
    connect: init.connect ?? null,
    switch: init.switch ?? ("switched" as SwitchResult),
  };
  const listeners = new Set<WalletEvents>();
  const adapter: WalletAdapter = {
    detect: () => state.detection,
    probe: vi.fn(async () => state.probe),
    connect: vi.fn(async () => state.connect ?? state.probe),
    disconnect: vi.fn(),
    switchNetwork: vi.fn(async () => state.switch),
    addNetwork: vi.fn(async () => "added" as const),
    signArbitrary: vi.fn(async () => ({ ok: false as const, reason: "rejected" as const })),
    doContract: vi.fn(async () => ({ ok: false as const, reason: "rejected" as const })),
    subscribe: (events) => {
      listeners.add(events);
      return () => listeners.delete(events);
    },
  };
  return {
    adapter,
    state,
    emitAccountChange: (address: string) => listeners.forEach((l) => l.onAccountChange?.(address)),
    emitNetworkChange: (chainId: string) => listeners.forEach((l) => l.onNetworkChange?.(chainId)),
    emitConnection: (event: "connect" | "disconnect") => listeners.forEach((l) => l.onConnectionChange?.(event)),
  };
}

/** Minimal fake of CampusFlow's session endpoints. */
export function installFakeSessionApi(initial: SessionSummary) {
  let session = initial;
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.startsWith("/api/auth/session")) return Response.json(session);
    if (url.startsWith("/api/auth/logout")) {
      session = { authenticated: false };
      return Response.json(session);
    }
    return Response.json({ error: { code: "INVALID_REQUEST", message: "unexpected" } }, { status: 400 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, setSession: (s: SessionSummary) => (session = s) };
}

export function signedInAs(address: string, accessState: Extract<SessionSummary, { authenticated: true }>["accessState"] = "VERIFIED_STUDENT"): SessionSummary {
  return {
    authenticated: true,
    address,
    chainId: "onyx-1",
    accessState,
    homePath: "/student",
    chainStatus: "FRESH",
    onboarding: { open: null, lastDecision: null },
    expiresAt: "2026-12-08T10:00:00.000Z",
    absoluteExpiresAt: "2026-12-08T17:00:00.000Z",
  };
}
