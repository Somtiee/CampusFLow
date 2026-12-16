import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils/cn";

/**
 * Honest placeholder for a capability whose backend isn't built yet. It says
 * so plainly; it never shows sample data as if it were real.
 */
export function FeaturePending({
  icon: Icon,
  title,
  description,
  action,
  compact = false,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center text-center", compact ? "px-4 py-8" : "px-6 py-14", className)}>
      <div className="grid size-12 place-items-center rounded-xl border border-dashed border-line-strong bg-surface-muted text-navy-500 dark:text-ink-tertiary">
        <Icon className="size-5" aria-hidden />
      </div>
      <Badge tone="neutral" className="mt-4">
        Coming soon
      </Badge>
      <h3 className="mt-2 text-sm font-semibold text-ink">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-ink-secondary">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
