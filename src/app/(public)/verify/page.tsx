import type { Metadata } from "next";
import { VerifyLookupForm } from "@/components/verify/verify-lookup-form";

export const metadata: Metadata = { title: "Verify a record" };

export default function VerifyIndexPage() {
  return (
    <div className="mx-auto max-w-xl px-4 py-14 sm:px-6 md:py-20">
      <p className="text-sm font-medium text-teal-700 dark:text-teal-300">Public verification</p>
      <h1 className="mt-2 font-display text-[1.75rem] leading-tight font-semibold tracking-tight text-navy-900 dark:text-ink sm:text-[2rem]">
        Verify a CampusFlow record
      </h1>
      <p className="mt-3 text-ink-secondary">
        Enter the reference printed on a CampusFlow document to check it against the public record. You don&apos;t need to
        sign in, and the check reveals nothing personal about the holder.
      </p>
      <VerifyLookupForm />
    </div>
  );
}
