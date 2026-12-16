import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

/** Full-panel state for errors, denials and blocking conditions. */
export function StatePanel({
  icon: Icon,
  tone = "neutral",
  eyebrow,
  title,
  children,
  actions,
  className,
}: {
  icon: LucideIcon;
  tone?: "neutral" | "danger" | "warning" | "success" | "info" | "pending";
  eyebrow?: string;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const ring = {
    neutral: "bg-gray-100 text-navy-700 dark:text-ink",
    danger: "bg-danger-soft text-danger",
    warning: "bg-warning-soft text-warning",
    success: "bg-success-soft text-success",
    info: "bg-info-soft text-info",
    pending: "bg-pending-soft text-pending",
  }[tone];
  return (
    <div className={cn("mx-auto flex max-w-md flex-col items-center px-4 py-12 text-center sm:py-16", className)}>
      <div className={cn("grid size-12 place-items-center rounded-full", ring)}>
        <Icon className="size-5" aria-hidden />
      </div>
      {eyebrow && <p className="mt-5 text-xs font-medium tracking-wide text-ink-tertiary uppercase">{eyebrow}</p>}
      <h1 className={cn("text-xl font-semibold tracking-tight text-ink", eyebrow ? "mt-1" : "mt-5")}>{title}</h1>
      {children && <div className="mt-2 text-sm text-ink-secondary">{children}</div>}
      {actions && <div className="mt-6 flex w-full flex-col justify-center gap-2 sm:w-auto sm:flex-row">{actions}</div>}
    </div>
  );
}
