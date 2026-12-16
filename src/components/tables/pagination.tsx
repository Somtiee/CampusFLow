"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils/cn";

function pageWindow(page: number, count: number): (number | "…")[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const pages = new Set([1, count, page - 1, page, page + 1].filter((p) => p >= 1 && p <= count));
  const sorted = [...pages].sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) out.push("…");
    out.push(p);
  });
  return out;
}

export function Pagination({
  page,
  pageCount,
  onPageChange,
  totalLabel,
}: {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  totalLabel?: string;
}) {
  if (pageCount <= 1) return null;
  const nav = "inline-flex h-9 min-w-9 items-center justify-center rounded-md px-2 text-sm transition-colors focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]";
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-4 border-t border-line px-5 py-3">
      <p className="text-sm text-ink-secondary">
        Page <span className="tabular font-medium text-ink">{page}</span> of <span className="tabular">{pageCount}</span>
        {totalLabel && <span className="hidden sm:inline"> · {totalLabel}</span>}
      </p>
      <div className="flex items-center gap-1">
        <button
          type="button"
          className={cn(nav, "border border-line-strong bg-surface hover:bg-gray-50 disabled:opacity-40")}
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
        >
          <ChevronLeft className="size-4" />
        </button>
        <ul className="hidden items-center gap-1 sm:flex">
          {pageWindow(page, pageCount).map((p, i) =>
            p === "…" ? (
              <li key={`gap-${i}`} className="px-1 text-ink-tertiary" aria-hidden>
                …
              </li>
            ) : (
              <li key={p}>
                <button
                  type="button"
                  onClick={() => onPageChange(p)}
                  aria-current={p === page ? "page" : undefined}
                  className={cn(nav, "tabular", p === page ? "bg-brand font-medium text-ink-inverse" : "text-ink-secondary hover:bg-gray-100")}
                >
                  {p}
                </button>
              </li>
            ),
          )}
        </ul>
        <button
          type="button"
          className={cn(nav, "border border-line-strong bg-surface hover:bg-gray-50 disabled:opacity-40")}
          onClick={() => onPageChange(page + 1)}
          disabled={page >= pageCount}
          aria-label="Next page"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
    </nav>
  );
}
