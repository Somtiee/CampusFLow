import type { NextRequest } from "next/server";
import { getAuthDeps, requestContext, runHandler } from "@/lib/auth/route-adapter";
import { handleStaffListRequests } from "@/lib/auth/staff";

export async function GET(request: NextRequest) {
  const query = Object.fromEntries(request.nextUrl.searchParams.entries());
  return runHandler(() => handleStaffListRequests(getAuthDeps(), requestContext(request), query));
}
