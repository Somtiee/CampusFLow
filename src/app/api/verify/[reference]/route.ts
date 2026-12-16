import type { NextRequest } from "next/server";
import { handlePublicVerify } from "@/lib/auth/requests";
import { getAuthDeps, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** Public verification of a request reference. No session needed, no PII returned. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ reference: string }> }) {
  const { reference } = await params;
  return runHandler(() => handlePublicVerify(getAuthDeps(), requestContext(request), reference));
}
