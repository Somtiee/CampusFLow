import { FlaskConical } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "Design gallery (development)", robots: { index: false, follow: false } };

/**
 * Development-only visual gallery. Returns 404 in production builds. It shows
 * components and states with labelled sample data; it has no session, reads
 * no real data and opens no protected route.
 */
export default function DesignLayout({ children }: LayoutProps<"/design">) {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <>
      <div role="note" className="flex items-center justify-center gap-2 bg-warning-soft px-4 py-2 text-center text-xs font-medium text-warning">
        <FlaskConical className="size-3.5 shrink-0" aria-hidden />
        Development preview · sample data only · not real, not on-chain, no access granted
      </div>
      {children}
    </>
  );
}
