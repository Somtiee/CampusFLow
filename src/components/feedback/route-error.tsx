"use client";

import { RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { StatePanel } from "./error-state";

/** Shared body for error.tsx files: no internals leak, always a way forward. */
export function RouteError({ error, retry, homeHref = "/" }: { error: unknown; retry: () => void; homeHref?: string }) {
  const digest = error instanceof Error && "digest" in error ? String((error as Error & { digest?: string }).digest ?? "") : "";
  useEffect(() => {
    console.error("[route] render failed", error);
  }, [error]);
  return (
    <StatePanel
      icon={TriangleAlert}
      tone="danger"
      title="This page couldn't load"
      actions={
        <>
          <Button size="lg" onClick={retry} leadingIcon={<RefreshCw className="size-4" />}>
            Try again
          </Button>
          <ButtonLink href={homeHref} size="lg" variant="secondary">
            Go home
          </ButtonLink>
        </>
      }
    >
      Something went wrong on our side. Your session and data are unaffected.
      {digest && <span className="mt-2 block font-mono text-xs text-ink-tertiary">Reference: {digest}</span>}
    </StatePanel>
  );
}
