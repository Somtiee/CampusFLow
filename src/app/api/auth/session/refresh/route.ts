import type { NextRequest } from "next/server";
import { handleRefresh } from "@/lib/auth/handlers";
import { getAuthDeps, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** Rotates the session token (absolute lifetime unchanged). */
export async function POST(request: NextRequest) {
  return runHandler(() => handleRefresh(getAuthDeps(), requestContext(request)));
}
