import { AlertTriangle, CheckCircle2, Info, OctagonAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

type AlertTone = "info" | "success" | "warning" | "danger";

const styles: Record<AlertTone, { box: string; icon: LucideIcon; iconClass: string }> = {
  info: { box: "border-info-line bg-info-soft", icon: Info, iconClass: "text-info" },
  success: { box: "border-success-line bg-success-soft", icon: CheckCircle2, iconClass: "text-success" },
  warning: { box: "border-warning-line bg-warning-soft", icon: AlertTriangle, iconClass: "text-warning" },
  danger: { box: "border-danger-line bg-danger-soft", icon: OctagonAlert, iconClass: "text-danger" },
};

export function Alert({
  tone = "info",
  title,
  children,
  action,
  className,
  live = false,
}: {
  tone?: AlertTone;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** Announce to screen readers when it appears. */
  live?: boolean;
}) {
  const { box, icon: Icon, iconClass } = styles[tone];
  return (
    <div
      role={live ? (tone === "danger" ? "alert" : "status") : undefined}
      className={cn("flex gap-3 rounded-lg border p-4 text-sm", box, className)}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", iconClass)} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-ink">{title}</p>
        {children && <div className="mt-1 text-ink-secondary">{children}</div>}
        {action && <div className="mt-3 flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  );
}
