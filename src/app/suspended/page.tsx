import type { Metadata } from "next";
import { ShieldOff } from "lucide-react";
import { SiteHeader } from "@/components/layout/site-header";

export const metadata: Metadata = { title: "Account suspended" };

export default function SuspendedPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-xl flex-1 px-6 py-16">
        <ShieldOff className="size-6 text-danger" aria-hidden />
        <h1 className="mt-4 text-2xl font-semibold tracking-tight">Account access suspended</h1>
        <p className="mt-3 text-muted">
          Access for this wallet has been suspended by your institution. Contact your registry or
          student services office if you believe this is a mistake.
        </p>
      </main>
    </>
  );
}
