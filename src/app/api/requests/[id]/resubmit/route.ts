import type { NextRequest } from "next/server";
import { handleResubmitRequest } from "@/lib/auth/requests";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJson(request);
  return runHandler(() => handleResubmitRequest(getAuthDeps(), requestContext(request), id, body));
}
