import type { NextRequest } from "next/server";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";
import { handleStaffReviewDocument } from "@/lib/auth/staff";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; documentId: string }> }) {
  const { id, documentId } = await params;
  const body = await readJson(request);
  return runHandler(() => handleStaffReviewDocument(getAuthDeps(), requestContext(request), id, documentId, body));
}
