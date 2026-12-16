/**
 * The fee CampusFlow offers the network for a realm call: the chain's own
 * minimum gas price times the gas limit. There is no CampusFlow fee. When the
 * gas price can't be read, Adena estimates it; either way Adena shows the
 * final amount before the user approves.
 */
export interface Fee { gasWanted: number; gasFee: number; denom: string; known: boolean }

const GAS_WANTED = 1_000_000;

export function feeFor(gasPrice: { amount: number; denom: string; gas: number } | null): Fee {
  if (!gasPrice || gasPrice.gas <= 0) return { gasWanted: GAS_WANTED, gasFee: 1, denom: "ugnot", known: false };
  return {
    gasWanted: GAS_WANTED,
    gasFee: Math.max(1, Math.round((gasPrice.amount * GAS_WANTED) / gasPrice.gas)),
    denom: gasPrice.denom,
    known: true,
  };
}

