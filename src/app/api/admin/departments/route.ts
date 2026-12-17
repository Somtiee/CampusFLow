import type { NextRequest } from "next/server";
import { handleAdminDepartments } from "@/lib/auth/administration";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** Department management: create (CreateDepartment), update details, activate/deactivate (SetDepartmentActive). */
export async function POST(request: NextRequest) {
  const body = await readJson(request);
  return runHandler(() => handleAdminDepartments(getAuthDeps(), requestContext(request), body));
}
