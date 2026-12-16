import { cn } from "@/lib/utils/cn";

export function NetworkBadge({
  name,
  chainId,
  matches,
  className,
}: {
  name: string;
  chainId: string;
  matches: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium",
        matches ? "border-success-line bg-success-soft text-success" : "border-warning-line bg-warning-soft text-warning",
        className,
      )}
      title={`Chain ID ${chainId}`}
    >
      <span className={cn("size-1.5 rounded-full", matches ? "bg-success" : "bg-warning")} aria-hidden />
      <span className="max-w-32 truncate">{name}</span>
      {!matches && <span className="sr-only">(wrong network)</span>}
    </span>
  );
}
