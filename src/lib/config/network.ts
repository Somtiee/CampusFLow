/**
 * Public Gno network configuration. Safe for both browser and server: every
 * value here is already public (it is embedded in the client bundle).
 */
export interface GnoNetworkConfig {
  chainId: string;
  rpcUrl: string;
  networkName: string;
  /** Empty until the realm is deployed (Prompt 04). */
  realmPath: string;
}

export const gnoNetwork: GnoNetworkConfig = {
  chainId: process.env.NEXT_PUBLIC_GNO_CHAIN_ID ?? "onyx-1",
  rpcUrl:
    process.env.NEXT_PUBLIC_GNO_RPC_URL ??
    "https://rpc.onyx.testnets.gno.land:443",
  networkName: process.env.NEXT_PUBLIC_GNO_NETWORK_NAME ?? "Gno Onyx Testnet",
  realmPath: process.env.NEXT_PUBLIC_CAMPUSFLOW_REALM_PATH ?? "",
};

export const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
