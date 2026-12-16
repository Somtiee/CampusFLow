import type { NextRequest } from "next/server";
import { handleGetOwnApplication, handleSubmitVerification, handleWithdrawVerification } from "@/lib/auth/applications";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** The caller's open application, its commitment and the realm call to register it. */
export async function GET(request: NextRequest) {
  return runHandler(() => handleGetOwnApplication(getAuthDeps(), requestContext(request)));
}

/** Submits institutional verification details (stored off-chain only). */
export async function POST(request: NextRequest) {
  const body = await readJson(request);
  return runHandler(() => handleSubmitVerification(getAuthDeps(), requestContext(request), body));
}

/** Withdraws the caller's open application (before on-chain registration). */
export async function DELETE(request: NextRequest) {
  return runHandler(() => handleWithdrawVerification(getAuthDeps(), requestContext(request)));
}
