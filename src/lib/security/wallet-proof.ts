import "server-only";
import { verifyArbitrarySignature, type SignedArbitraryData } from "@adena-wallet/sdk";
import { z } from "zod";

/**
 * Server-side verification of a wallet sign-in proof.
 *
 * The cryptography is delegated to the official Adena SDK's
 * `verifyArbitrarySignature`, which:
 *   - requires the canonical ADR-036 document (single `sign/MsgSignData`
 *     message, zero account number/sequence/gas, empty fee and memo),
 *   - checks the public key derives the claimed signer address,
 *   - checks a low-S secp256k1 signature over the canonical sign bytes, and
 *   - pins signer, chain id and exact message text when given.
 *
 * This module adds the application policy around it: the challenge must have
 * been issued by us, for this origin and chain, must be unexpired and unused,
 * and the proof must cover exactly the stored message.
 */

/** Untrusted proof as received from the browser. */
export const walletProofSchema = z.object({
  signed: z.record(z.string(), z.unknown()),
  signature: z.object({
    pubKey: z.object({
      typeUrl: z.string().max(64),
      value: z.string().max(128),
    }),
    signature: z.string().max(128),
  }),
});

export type WalletProofInput = z.infer<typeof walletProofSchema>;

/** A sign-in challenge as persisted by the server when it was issued. */
export interface StoredChallenge {
  nonce: string;
  address: string;
  chainId: string;
  domain: string;
  /** The exact message text the server issued. */
  message: string;
  issuedAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
}

export type WalletProofFailure =
  | "MALFORMED_PROOF"
  | "CHALLENGE_CONSUMED"
  | "CHALLENGE_EXPIRED"
  | "DOMAIN_MISMATCH"
  | "CHAIN_MISMATCH"
  | "INVALID_SIGNATURE";

export type WalletProofResult =
  | { ok: true; address: string; chainId: string }
  | { ok: false; reason: WalletProofFailure };

export interface VerifyWalletProofInput {
  challenge: StoredChallenge;
  proof: unknown;
  /** The origin this server instance serves; must equal the challenge's domain. */
  expectedDomain: string;
  /** The chain CampusFlow is configured for. */
  expectedChainId: string;
  now: Date;
}

/**
 * Pure policy + signature check. Does NOT mark the challenge consumed: the
 * caller must do that atomically (single conditional UPDATE) and treat a lost
 * race as `CHALLENGE_CONSUMED`.
 */
export async function verifyWalletProof(input: VerifyWalletProofInput): Promise<WalletProofResult> {
  const { challenge, expectedDomain, expectedChainId, now } = input;

  const parsed = walletProofSchema.safeParse(input.proof);
  if (!parsed.success) return { ok: false, reason: "MALFORMED_PROOF" };

  if (challenge.consumedAt !== null) return { ok: false, reason: "CHALLENGE_CONSUMED" };
  if (now.getTime() >= challenge.expiresAt.getTime()) return { ok: false, reason: "CHALLENGE_EXPIRED" };
  if (challenge.domain !== expectedDomain) return { ok: false, reason: "DOMAIN_MISMATCH" };
  if (challenge.chainId !== expectedChainId) return { ok: false, reason: "CHAIN_MISMATCH" };

  const valid = await verifyArbitrarySignature(parsed.data as unknown as SignedArbitraryData, {
    signer: challenge.address,
    chainId: challenge.chainId,
    data: challenge.message,
  });
  if (!valid) return { ok: false, reason: "INVALID_SIGNATURE" };

  return { ok: true, address: challenge.address, chainId: challenge.chainId };
}
