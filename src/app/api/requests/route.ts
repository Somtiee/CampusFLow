import type { NextRequest } from "next/server";
import { handleListOwnRequests, handleSubmitRequest } from "@/lib/auth/requests";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** The authenticated student's own requests. */
export async function GET(request: NextRequest) {
  return runHandler(() => handleListOwnRequests(getAuthDeps(), requestContext(request)));
}

/** Submits a new request: stores the private payload, returns the realm call to sign. */
export async function POST(request: NextRequest) {
  const body = await readJson(request);
  return runHandler(() => handleSubmitRequest(getAuthDeps(), requestContext(request), body));
}
