"use client";

import { RouteError } from "@/components/feedback/route-error";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main id="main" className="flex flex-1 items-center justify-center">
      <RouteError error={error} retry={retry} />
    </main>
  );
}
