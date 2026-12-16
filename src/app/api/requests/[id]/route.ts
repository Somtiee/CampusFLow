import type { NextRequest } from "next/server";
import { handleGetOwnRequest } from "@/lib/auth/requests";
import { getAuthDeps, requestContext, runHandler } from "@/lib/auth/route-adapter";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return runHandler(() => handleGetOwnRequest(getAuthDeps(), requestContext(request), id));
}
