import type { NextRequest } from "next/server";
import { handleAdminServices } from "@/lib/auth/administration";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** Service catalogue management: create (CreateService), edit metadata, requirements, activate/deactivate (SetServiceActive). */
export async function POST(request: NextRequest) {
  const body = await readJson(request);
  return runHandler(() => handleAdminServices(getAuthDeps(), requestContext(request), body));
}
