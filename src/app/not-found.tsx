import { Compass } from "lucide-react";
import { StatePanel } from "@/components/feedback/error-state";
import { ButtonLink } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main id="main" className="flex flex-1 items-center justify-center">
      <StatePanel
        icon={Compass}
        eyebrow="404"
        title="We couldn't find that page"
        actions={
          <>
            <ButtonLink href="/" size="lg">
              Go home
            </ButtonLink>
            <ButtonLink href="/login" size="lg" variant="secondary">
              Sign in
            </ButtonLink>
          </>
        }
      >
        The link may be out of date, or the page may have moved.
      </StatePanel>
    </main>
  );
}
