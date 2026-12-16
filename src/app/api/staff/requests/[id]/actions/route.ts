import type { NextRequest } from "next/server";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";
import { handleStaffAction } from "@/lib/auth/staff";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJson(request);
  return runHandler(() => handleStaffAction(getAuthDeps(), requestContext(request), id, body));
}
