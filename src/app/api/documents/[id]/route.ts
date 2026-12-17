import type { NextRequest } from "next/server";
import { handleDeleteDocument, handleGetDocument } from "@/lib/auth/documents";
import { getAuthDeps, requestContext, runHandler } from "@/lib/auth/route-adapter";

/**
 * A short-lived signed URL for a document the caller may read (audited).
 *   ?meta=1      metadata only (no URL)
 *   ?download=1  URL that forces Content-Disposition: attachment
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const query = Object.fromEntries(new URL(request.url).searchParams.entries());
  return runHandler(() => handleGetDocument(getAuthDeps(), requestContext(request), id, query));
}

/** Owner removes a draft or amendment-stage document. Committed evidence stays. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return runHandler(() => handleDeleteDocument(getAuthDeps(), requestContext(request), id));
}
