import type { NextRequest } from "next/server";
import { handleSession } from "@/lib/auth/handlers";
import { getAuthDeps, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** The current session as the browser may see it. Never cached. */
export async function GET(request: NextRequest) {
  return runHandler(() => handleSession(getAuthDeps(), requestContext(request)));
}
