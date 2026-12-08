import { encodeSecp256k1Pubkey, pubkeyToAddress } from "@cosmjs/amino";
import { Secp256k1, sha256 } from "@cosmjs/crypto";
import { toBase64 } from "@cosmjs/encoding";
import { getArbitrarySignBytes, makeArbitrarySignDoc, type SignedArbitraryData } from "@adena-wallet/sdk";
import { Secp256k1PubKeyType } from "@gnolang/tm2-js-client";

/**
 * Test-only signer that produces exactly what Adena's `SignArbitrary`
 * returns: the ADR-036 document from the SDK's own `makeArbitrarySignDoc`,
 * signed with a real secp256k1 key over the SDK's canonical sign bytes.
 */
export async function createTestSigner(seed: number) {
  const privkey = new Uint8Array(32).fill(seed);
  const { pubkey } = await Secp256k1.makeKeypair(privkey);
  const compressed = Secp256k1.compressPubkey(pubkey);
  const address = pubkeyToAddress(encodeSecp256k1Pubkey(compressed), "g");

  async function signArbitrary(chainId: string, data: string, signer = address): Promise<SignedArbitraryData> {
    const signed = makeArbitrarySignDoc(chainId, signer, data);
    const sig = await Secp256k1.createSignature(sha256(getArbitrarySignBytes(signed)), privkey);
    const rs = new Uint8Array([...sig.r(32), ...sig.s(32)]);
    return {
      signed,
      signature: {
        pubKey: { typeUrl: Secp256k1PubKeyType, value: toBase64(compressed) },
        signature: toBase64(rs),
      },
    };
  }

  return { address, signArbitrary };
}
