import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

type StatTone = "brand" | "accent" | "warning" | "danger" | "pending" | "success";

const toneClass: Record<StatTone, string> = {
  brand: "bg-navy-50 text-navy-800 dark:text-ink",
  accent: "bg-teal-50 text-teal-700 dark:text-teal-300",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  pending: "bg-pending-soft text-pending",
  success: "bg-success-soft text-success",
};

/**
 * One headline number. `value: null` means the metric isn't live yet: it
 * renders an explicit "Not live yet" instead of a misleading zero.
 */
export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "brand",
  className,
}: {
  label: string;
  value: number | string | null;
  hint?: ReactNode;
  icon: LucideIcon;
  tone?: StatTone;
  className?: string;
}) {
  const live = value !== null;
  return (
    <div className={cn("rounded-xl border border-line bg-surface p-4 shadow-xs sm:p-5", className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-ink-secondary">{label}</p>
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", live ? toneClass[tone] : "bg-gray-100 text-gray-400 dark:text-ink-tertiary")}>
          <Icon className="size-4" aria-hidden />
        </span>
      </div>
      {live ? (
        <p className="mt-2 text-[1.75rem] leading-none font-semibold tracking-tight text-ink tabular">{value}</p>
      ) : (
        <p className="mt-2 flex items-baseline gap-2">
          <span className="text-[1.75rem] leading-none font-semibold text-gray-300 dark:text-ink-tertiary" aria-hidden>
            —
          </span>
          <span className="text-xs font-medium text-ink-tertiary">Not live yet</span>
        </p>
      )}
      {hint && <p className="mt-2 text-xs text-ink-tertiary">{hint}</p>}
    </div>
  );
}

export function StatGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4", className)}>{children}</div>;
}
