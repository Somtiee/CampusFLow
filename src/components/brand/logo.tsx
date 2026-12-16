import Link from "next/link";
import { cn } from "@/lib/utils/cn";

/**
 * CampusFlow mark: an open ring (a request moving through its lifecycle)
 * ending in a teal node (the verified, recorded outcome).
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8", className)} aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--color-navy-900)" />
      <path
        d="M21.6 10.4A8 8 0 1 0 24 16"
        fill="none"
        stroke="white"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path d="M16 16h8" stroke="white" strokeOpacity="0.35" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="24" cy="16" r="2.9" fill="var(--color-teal-400)" />
    </svg>
  );
}

export function Logo({ href = "/", className, inverted = false }: { href?: string; className?: string; inverted?: boolean }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center gap-2.5 rounded-md font-semibold tracking-tight focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]",
        inverted ? "text-white" : "text-navy-900 dark:text-ink",
        className,
      )}
      aria-label="CampusFlow home"
    >
      <LogoMark />
      <span className="text-[1.0625rem]">CampusFlow</span>
    </Link>
  );
}
