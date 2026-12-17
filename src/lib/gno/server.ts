import "server-only";
import { GnoJSONRPCProvider } from "@gnolang/gno-js-client";
import { gnoNetwork } from "@/lib/config/network";
import { getServerEnv } from "@/lib/config/server-env";
import { createRealmReader, type RealmReader } from "./realm-reader";

let reader: RealmReader | null | undefined;
let providerPromise: Promise<GnoJSONRPCProvider> | undefined;

function provider(rpcUrl: string): Promise<GnoJSONRPCProvider> {
  providerPromise ??= GnoJSONRPCProvider.create(rpcUrl).catch((error: unknown) => {
    providerPromise = undefined; // retry on the next call
    throw error;
  });
  return providerPromise;
}

/**
 * The realm reader for this deployment, or null when no realm path is
 * configured (then nobody holds a chain role: fail closed).
 */
export function getRealmReader(): RealmReader | null {
  if (reader !== undefined) return reader;
  if (!gnoNetwork.realmPath) {
    reader = null;
    return reader;
  }
  const rpcUrl = getServerEnv().GNO_RPC_URL ?? gnoNetwork.rpcUrl;
  reader = createRealmReader({
    realmPath: gnoNetwork.realmPath,
    chainId: gnoNetwork.chainId,
    qeval: async (pkgPath, expression) => (await provider(rpcUrl)).evaluateExpression(pkgPath, expression),
    gasPrice: async () => (await provider(rpcUrl)).getGasPrice(),
    tx: {
      async block(height) {
        const p = await provider(rpcUrl);
        const [info, results] = await Promise.all([p.getBlock(height), p.getBlockResult(height)]);
        return { txs: info.block.data.txs ?? [], results: results.results.deliver_tx ?? [] };
      },
      async tx(hexHash) {
        const p = await provider(rpcUrl);
        try {
          const res = await p.getTransaction(hexHash);
          return { height: Number(res.height), result: res.tx_result };
        } catch (error) {
          // The node answers an unknown hash with an error, not an empty result.
          // tm2's message is "Could not find tx result for hash #<hex>" (state.NoTxResultForHashError).
          if (error instanceof Error && /not found|no result|unable to get|key does not exist|could not find tx result/i.test(error.message)) return null;
          throw error;
        }
      },
    },
  });
  return reader;
}
