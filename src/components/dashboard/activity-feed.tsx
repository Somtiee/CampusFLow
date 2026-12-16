import type { LucideIcon } from "lucide-react";
import { History } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDateTime } from "@/lib/format/date";
import { cn } from "@/lib/utils/cn";

export interface ActivityItem {
  id: string;
  icon: LucideIcon;
  title: string;
  detail?: string;
  at: string;
  tone?: "brand" | "success" | "warning" | "danger";
}

const tones = {
  brand: "bg-navy-50 text-navy-700 dark:text-ink",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};

export function ActivityFeed({ items, emptyTitle = "No activity yet" }: { items: ActivityItem[]; emptyTitle?: string }) {
  if (items.length === 0) return <EmptyState icon={History} title={emptyTitle} compact />;
  return (
    <ol className="divide-y divide-line">
      {items.map(({ id, icon: Icon, title, detail, at, tone = "brand" }) => (
        <li key={id} className="flex gap-3 px-5 py-3.5">
          <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-full", tones[tone])}>
            <Icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-ink">{title}</p>
            {detail && <p className="mt-0.5 text-sm text-ink-secondary">{detail}</p>}
          </div>
          <time dateTime={at} className="shrink-0 pt-0.5 text-xs text-ink-tertiary">
            {formatDateTime(at)}
          </time>
        </li>
      ))}
    </ol>
  );
}
