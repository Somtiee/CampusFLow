import type { NextRequest } from "next/server";
import { handleDecideApplication } from "@/lib/auth/applications";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

/**
 * Review decision. `prepare` returns the realm call for the reviewer to sign
 * in Adena (or decides off-chain); `confirm` records it once the realm shows it.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJson(request);
  return runHandler(() => handleDecideApplication(getAuthDeps(), requestContext(request), id, body));
}
