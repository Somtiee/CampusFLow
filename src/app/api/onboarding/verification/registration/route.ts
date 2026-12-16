import type { NextRequest } from "next/server";
import { handleConfirmRegistration } from "@/lib/auth/applications";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** Confirms RegisterStudent/RegisterStaff on chain by reading the realm. */
export async function POST(request: NextRequest) {
  const body = await readJson(request);
  return runHandler(() => handleConfirmRegistration(getAuthDeps(), requestContext(request), body));
}
