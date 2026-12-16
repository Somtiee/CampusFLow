import type { NextRequest } from "next/server";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";
import { handleStaffAddNote } from "@/lib/auth/staff";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJson(request);
  return runHandler(() => handleStaffAddNote(getAuthDeps(), requestContext(request), id, body));
}
