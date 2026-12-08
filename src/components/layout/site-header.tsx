import Link from "next/link";
import { Wallet } from "lucide-react";
import { Logo } from "@/components/brand/logo";

export function SiteHeader() {
  return (
    <header className="border-b border-border bg-surface/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Logo />
        <Link
          href="/connect"
          className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-foreground transition hover:opacity-90"
        >
          <Wallet className="size-4" aria-hidden />
          Connect wallet
        </Link>
      </div>
    </header>
  );
}
