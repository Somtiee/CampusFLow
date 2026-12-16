import { DesignGallery } from "@/components/design/design-gallery";
import { Logo } from "@/components/brand/logo";

export default function DesignPage() {
  return (
    <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6">
      <Logo />
      <h1 className="mt-6 text-2xl font-semibold tracking-tight text-ink">Design system</h1>
      <p className="mt-1.5 text-ink-secondary">Every component and wallet state, for visual review.</p>
      <div className="mt-8">
        <DesignGallery />
      </div>
    </main>
  );
}
