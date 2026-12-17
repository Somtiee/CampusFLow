import type { NextRequest } from "next/server";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";
import { handleStaffRequestMissingEvidence } from "@/lib/auth/staff";

/** Records that a configured requirement's evidence is missing (staff-only note). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJson(request);
  return runHandler(() => handleStaffRequestMissingEvidence(getAuthDeps(), requestContext(request), id, body));
}
