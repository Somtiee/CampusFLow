import type { NextRequest } from "next/server";
import { handleLogout } from "@/lib/auth/handlers";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** Ends this session, or every session for the wallet with ?scope=all. Body: { reason? }. */
export async function POST(request: NextRequest) {
  const body = await readJson(request);
  const everywhere = request.nextUrl.searchParams.get("scope") === "all";
  return runHandler(() => handleLogout(getAuthDeps(), requestContext(request), body, { everywhere }));
}
