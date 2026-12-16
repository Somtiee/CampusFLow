import Link from "next/link";
import { LogoMark } from "@/components/brand/logo";
import { gnoNetwork } from "@/lib/config/network";

export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-surface">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-[1.5fr_1fr_1fr]">
        <div>
          <div className="flex items-center gap-2.5 font-semibold text-navy-900 dark:text-ink">
            <LogoMark className="size-7" /> CampusFlow
          </div>
          <p className="mt-3 max-w-xs text-sm text-ink-secondary">University services, without the queues.</p>
          <p className="mt-4 inline-flex items-center gap-2 text-xs text-ink-tertiary">
            <span className="size-1.5 rounded-full bg-teal-500" aria-hidden />
            Network: {gnoNetwork.networkName} · <span className="font-mono">{gnoNetwork.chainId}</span>
          </p>
        </div>
        <nav aria-label="Product" className="text-sm">
          <p className="font-medium text-ink">Product</p>
          <ul className="mt-3 space-y-2 text-ink-secondary">
            <li><Link className="hover:text-ink" href="/#services">Student services</Link></li>
            <li><Link className="hover:text-ink" href="/#staff">For staff</Link></li>
            <li><Link className="hover:text-ink" href="/#how-it-works">Wallet verification</Link></li>
          </ul>
        </nav>
        <nav aria-label="Trust" className="text-sm">
          <p className="font-medium text-ink">Trust</p>
          <ul className="mt-3 space-y-2 text-ink-secondary">
            <li><Link className="hover:text-ink" href="/#transparency">What&apos;s recorded on-chain</Link></li>
            <li><Link className="hover:text-ink" href="/verify">Verify a record</Link></li>
            <li><Link className="hover:text-ink" href="/login">Sign in</Link></li>
          </ul>
        </nav>
      </div>
      <div className="border-t border-line">
        <p className="mx-auto max-w-6xl px-4 py-5 text-xs text-ink-tertiary sm:px-6">
          © {2026} CampusFlow. Built on Gno.land.
        </p>
      </div>
    </footer>
  );
}
