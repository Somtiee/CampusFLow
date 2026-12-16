import type { IdentityStore, Membership } from "@/lib/identity/store";
import { RealmUnavailableError, type ChainAccount, type RealmReader } from "@/lib/gno/realm-reader";
import { hashSessionToken } from "@/lib/security/session-token";
import { principalFromSession, type ChainStatus, type Principal } from "./principal";

/**
 * Session token → Principal, with roles taken from the CampusFlow realm.
 * Framework-independent: `getPrincipal()` (Next.js) and the tests both use it.
 *
 * Roles are never read from the request and never from an editable table:
 * either from a realm read made now (FRESH) or from the mirror of one made
 * less than `roleCacheTtlSeconds` ago (CACHED). When the realm can't be read
 * the principal has no chain role at all (fail closed).
 */
export interface ResolverDeps {
  store: IdentityStore;
  realm: RealmReader | null;
  pepper: string;
  idleTtlSeconds: number;
  roleCacheTtlSeconds: number;
  /** The network this deployment serves; sessions for another chain are invalid. */
  chainId: string;
  now: () => Date;
}

export interface ResolveOptions {
  /** Always re-read the realm (required before sensitive operations). */
  fresh?: boolean;
}

export async function resolvePrincipal(
  deps: ResolverDeps,
  token: string | undefined,
  options: ResolveOptions = {},
): Promise<Principal | null> {
  if (!token || token.length > 128) return null;
  const session = await deps.store.resolveSession(await hashSessionToken(token, deps.pepper), deps.idleTtlSeconds);
  if (!session) return null;
  if (session.chain_id !== deps.chainId) return null;

  const { membership, status } = await currentMembership(deps, session.address, session.membership, options);
  return principalFromSession(session, membership, status);
}

function isUsable(deps: ResolverDeps, m: Membership | null, ttlSeconds: number): m is Membership {
  if (!m || !deps.realm) return false;
  if (m.realm_path !== deps.realm.realmPath || m.chain_id !== deps.realm.chainId) return false;
  return deps.now().getTime() - m.observed_at.getTime() < ttlSeconds * 1000;
}

export async function currentMembership(
  deps: ResolverDeps,
  address: string,
  cached: Membership | null,
  options: ResolveOptions = {},
): Promise<{ membership: Membership | null; status: ChainStatus }> {
  if (!deps.realm) return { membership: null, status: "UNCONFIGURED" };
  if (!options.fresh && isUsable(deps, cached, deps.roleCacheTtlSeconds)) {
    return { membership: cached, status: "CACHED" };
  }
  try {
    const { membership } = await readChainAccount(deps, address);
    return { membership, status: "FRESH" };
  } catch (error) {
    if (!(error instanceof RealmUnavailableError)) throw error;
    console.error("[auth] realm read failed:", error.message);
    return { membership: null, status: "UNAVAILABLE" };
  }
}

/**
 * Reads an account from the realm and records it in the mirror. Throws
 * RealmUnavailableError when the realm can't be read and Error when no realm
 * is configured.
 */
export async function readChainAccount(
  deps: Pick<ResolverDeps, "store" | "realm">,
  address: string,
): Promise<{ account: ChainAccount | null; membership: Membership }> {
  const realm = deps.realm;
  if (!realm) throw new Error("REALM_NOT_CONFIGURED");
  const account = await realm.getAccount(address);
  if (account && account.address !== address) throw new RealmUnavailableError("Realm returned another account");
  const membership = await deps.store.recordChainMembership(address, account, realm.realmPath, realm.chainId);
  return { account, membership };
}
