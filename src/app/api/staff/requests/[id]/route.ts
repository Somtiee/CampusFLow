import type { NextRequest } from "next/server";
import { getAuthDeps, requestContext, runHandler } from "@/lib/auth/route-adapter";
import { handleStaffGetRequest } from "@/lib/auth/staff";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return runHandler(() => handleStaffGetRequest(getAuthDeps(), requestContext(request), id));
}
