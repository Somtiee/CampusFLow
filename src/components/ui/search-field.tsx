"use client";

import { Search, X } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils/cn";

export function SearchField({
  value,
  onValueChange,
  label,
  className,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (value: string) => void;
  /** Accessible label (visually hidden). */
  label: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-tertiary" aria-hidden />
      <input
        type="search"
        aria-label={label}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        className="h-11 w-full rounded-md border border-line-strong bg-surface pr-9 pl-9 text-[0.9375rem] shadow-xs placeholder:text-ink-tertiary focus:border-teal-500 focus:shadow-[var(--shadow-focus)] focus:outline-none sm:h-10 sm:text-sm [&::-webkit-search-cancel-button]:hidden"
        {...props}
      />
      {value && (
        <button
          type="button"
          onClick={() => onValueChange("")}
          aria-label="Clear search"
          className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded text-ink-tertiary hover:text-ink focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
