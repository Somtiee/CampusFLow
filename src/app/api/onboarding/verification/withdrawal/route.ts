import type { NextRequest } from "next/server";
import { handleWithdrawRegistration } from "@/lib/auth/administration";
import { getAuthDeps, readJson, requestContext, runHandler } from "@/lib/auth/route-adapter";

/** Withdraws a chain-registered application: prepare the WithdrawRegistration call, then confirm from realm state. */
export async function POST(request: NextRequest) {
  const body = await readJson(request);
  return runHandler(() => handleWithdrawRegistration(getAuthDeps(), requestContext(request), body));
}
