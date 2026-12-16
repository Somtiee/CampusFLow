"use client";

import { ThemeProvider } from "next-themes";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui/toast";
import { WalletProvider } from "@/components/wallet/wallet-provider";

/**
 * Client providers for the whole app.
 *
 * next-themes writes the chosen theme ("light" | "dark" | "system") to
 * localStorage and sets `class="dark"` on <html>. It injects a tiny inline
 * script that runs before the first paint, which prevents the flash of the
 * wrong theme when a user who picked "dark" (or System with a dark OS) reloads
 * the page. The initial default is "light" so the existing appearance is kept
 * for new visitors. `enableSystem` lets the user pick "System" and follow the
 * operating-system preference.
 */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      enableSystem
      disableTransitionOnChange
      storageKey="campusflow.theme"
    >
      <ToastProvider>
        <WalletProvider>{children}</WalletProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
