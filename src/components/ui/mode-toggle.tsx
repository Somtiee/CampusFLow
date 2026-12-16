"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils/cn";

// Returns false during SSR and the first client render, then true. Using
// useSyncExternalStore (rather than useEffect + useState) is the pattern the
// React team recommends for "has mounted" flags and sidesteps the
// set-state-in-effect lint rule.
const subscribeNoop = () => () => {};
function useHasMounted() {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
}

/**
 * Theme toggle for the main navigation and portal headers.
 *
 * A compact icon trigger (sun in light mode, moon in dark) that opens a
 * dropdown with Light / Dark / System. The selection goes through next-themes
 * and persists in localStorage. During SSR and the first client render we show
 * a neutral placeholder — reading `theme` before mount can produce a different
 * icon than the server wrote, which would be a hydration mismatch.
 *
 * `size="sm"` renders at 32×32 (good for dense headers); the default 40×40
 * matches the site header's primary icon buttons.
 */
export function ModeToggle({ size = "md" }: { size?: "sm" | "md" }) {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const mounted = useHasMounted();

  const box = size === "sm" ? "size-8" : "size-10";
  const icon = "size-[1.125rem]";

  // Show a neutral sun during SSR so the server-rendered markup matches the
  // first client render. Once mounted we switch to the real icon.
  const Current = !mounted ? Sun : resolvedTheme === "dark" ? Moon : Sun;
  const labelSuffix = !mounted ? "" : theme === "system" ? " (System)" : theme === "dark" ? " (Dark)" : " (Light)";

  return (
    <DropdownMenu
      triggerLabel={`Change theme${labelSuffix}`}
      triggerClassName={cn(
        "grid shrink-0 place-items-center rounded-md text-ink-secondary hover:bg-gray-100 hover:text-ink",
        box,
      )}
      trigger={<Current className={icon} aria-hidden />}
      align="end"
      header={<p className="px-3 pt-2 pb-1.5 text-2xs font-semibold tracking-wider text-ink-tertiary uppercase">Theme</p>}
      items={[
        {
          key: "light",
          label: "Light",
          icon: <Sun className="size-4" aria-hidden />,
          onSelect: () => setTheme("light"),
        },
        {
          key: "dark",
          label: "Dark",
          icon: <Moon className="size-4" aria-hidden />,
          onSelect: () => setTheme("dark"),
        },
        {
          key: "system",
          label: "System",
          icon: <Monitor className="size-4" aria-hidden />,
          onSelect: () => setTheme("system"),
        },
      ]}
    />
  );
}
