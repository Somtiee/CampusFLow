import type { NextRequest } from "next/server";
import { handleGetApplication } from "@/lib/auth/applications";
import { getAuthDeps, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** One application with its private details, for an authorised reviewer (audited). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return runHandler(() => handleGetApplication(getAuthDeps(), requestContext(request), id));
}
