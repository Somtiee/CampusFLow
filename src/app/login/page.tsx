import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthShell } from "@/components/layout/auth-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { LoginFlow } from "@/components/wallet/login-flow";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthShell step={1}>
          <div className="space-y-4" role="status" aria-label="Loading sign-in">
            <Skeleton className="size-11 rounded-xl" />
            <Skeleton className="h-7 w-2/3" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        </AuthShell>
      }
    >
      <LoginFlow />
    </Suspense>
  );
}
