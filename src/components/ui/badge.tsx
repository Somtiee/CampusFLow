import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

export type Tone = "neutral" | "info" | "success" | "warning" | "danger" | "pending" | "brand" | "accent";

const tones: Record<Tone, { badge: string; dot: string }> = {
  neutral: { badge: "bg-gray-100 text-gray-700 ring-gray-200 dark:text-ink-secondary", dot: "bg-gray-500 dark:bg-ink-tertiary" },
  info: { badge: "bg-info-soft text-info ring-info-line", dot: "bg-info" },
  success: { badge: "bg-success-soft text-success ring-success-line", dot: "bg-success" },
  warning: { badge: "bg-warning-soft text-warning ring-warning-line", dot: "bg-warning" },
  danger: { badge: "bg-danger-soft text-danger ring-danger-line", dot: "bg-danger" },
  pending: { badge: "bg-pending-soft text-pending ring-pending-line", dot: "bg-pending" },
  brand: { badge: "bg-navy-50 text-navy-800 ring-navy-100 dark:text-ink", dot: "bg-navy-700 dark:bg-teal-400" },
  accent: { badge: "bg-teal-50 text-teal-700 ring-teal-100 dark:text-teal-300", dot: "bg-teal-500" },
};

export function Badge({
  tone = "neutral",
  dot = false,
  className,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium ring-1 ring-inset",
        tones[tone].badge,
        className,
      )}
    >
      {dot && <span className={cn("size-1.5 rounded-full", tones[tone].dot)} aria-hidden />}
      {children}
    </span>
  );
}

export function toneDot(tone: Tone) {
  return tones[tone].dot;
}
