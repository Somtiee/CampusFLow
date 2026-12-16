import type { NextRequest } from "next/server";
import { handleGetDocument } from "@/lib/auth/documents";
import { getAuthDeps, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** A 60-second signed URL for a document the caller may read (audited). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return runHandler(() => handleGetDocument(getAuthDeps(), requestContext(request), id));
}
