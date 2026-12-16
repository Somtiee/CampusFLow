import type { NextRequest } from "next/server";
import { handleChallenge } from "@/lib/auth/handlers";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** Issues a single-use, domain- and chain-bound sign-in challenge. */
export async function POST(request: NextRequest) {
  const body = await readJson(request);
  return runHandler(() => handleChallenge(getAuthDeps(), requestContext(request), body));
}
