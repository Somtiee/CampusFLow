import type { NextRequest } from "next/server";
import { handleListApplications } from "@/lib/auth/administration";
import { getAuthDeps, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** Reviewer console: applications to review (open or decided) within the caller's scope. */
export async function GET(request: NextRequest) {
  const query = Object.fromEntries(request.nextUrl.searchParams.entries());
  return runHandler(() => handleListApplications(getAuthDeps(), requestContext(request), query));
}
