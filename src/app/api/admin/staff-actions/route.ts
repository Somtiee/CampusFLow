import type { NextRequest } from "next/server";
import { handleAdminStaffAction } from "@/lib/auth/administration";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** Staff governance: grant, revoke, suspend, reactivate (prepare → wallet → confirm). */
export async function POST(request: NextRequest) {
  const body = await readJson(request);
  return runHandler(() => handleAdminStaffAction(getAuthDeps(), requestContext(request), body));
}
