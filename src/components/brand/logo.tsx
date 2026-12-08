import Link from "next/link";
import { Workflow } from "lucide-react";

export function Logo() {
  return (
    <Link href="/" className="inline-flex items-center gap-2 font-semibold tracking-tight">
      <span className="grid size-8 place-items-center rounded-lg bg-brand text-brand-foreground">
        <Workflow className="size-4" aria-hidden />
      </span>
      <span>CampusFlow</span>
    </Link>
  );
}
