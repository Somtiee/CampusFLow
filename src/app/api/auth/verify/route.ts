import type { NextRequest } from "next/server";
import { handleVerify } from "@/lib/auth/handlers";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** Verifies an ADR-036 wallet proof and opens a session. */
export async function POST(request: NextRequest) {
  const body = await readJson(request);
  return runHandler(() => handleVerify(getAuthDeps(), requestContext(request), body));
}
