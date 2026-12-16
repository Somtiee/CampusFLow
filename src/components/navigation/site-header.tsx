"use client";

import { ArrowRight, Menu } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Logo } from "@/components/brand/logo";
import { ButtonLink, IconButton } from "@/components/ui/button";
import { Drawer } from "@/components/ui/dialog";
import { ModeToggle } from "@/components/ui/mode-toggle";
import { useWallet } from "@/components/wallet/wallet-provider";

const links = [
  { href: "/#services", label: "Services" },
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#transparency", label: "Transparency" },
  { href: "/verify", label: "Verify a record" },
];

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const { session } = useWallet();
  const signedIn = session.status === "ready" && session.summary.authenticated ? session.summary : null;

  const cta = signedIn ? (
    <ButtonLink href={signedIn.homePath} size="sm" trailingIcon={<ArrowRight className="size-4" />}>
      Open portal
    </ButtonLink>
  ) : (
    <ButtonLink href="/login" size="sm">
      Sign in
    </ButtonLink>
  );

  return (
    <header className="sticky top-0 z-40 border-b border-line/80 bg-surface/85 backdrop-blur supports-[backdrop-filter]:bg-surface/75">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Logo />
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="rounded-md px-3 py-2 text-sm text-ink-secondary transition-colors hover:bg-gray-100 hover:text-ink focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-1 sm:gap-2">
          <ModeToggle />
          <div className="hidden sm:block">{cta}</div>
          <IconButton label="Open menu" className="md:hidden" onClick={() => setOpen(true)}>
            <Menu className="size-5" />
          </IconButton>
        </div>
      </div>

      <Drawer open={open} onClose={() => setOpen(false)} title="CampusFlow" side="right">
        <nav aria-label="Main" className="flex flex-col p-3">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              onClick={() => setOpen(false)}
              className="flex min-h-12 items-center rounded-md px-3 text-[0.9375rem] text-ink hover:bg-gray-100"
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center justify-between gap-3 border-t border-line p-4">
          <span className="text-sm text-ink-secondary">Appearance</span>
          <ModeToggle />
        </div>
        <div className="border-t border-line p-4">
          {signedIn ? (
            <ButtonLink href={signedIn.homePath} size="lg" fullWidth onClick={() => setOpen(false)}>
              Open portal
            </ButtonLink>
          ) : (
            <ButtonLink href="/login" size="lg" fullWidth onClick={() => setOpen(false)}>
              Sign in with Adena
            </ButtonLink>
          )}
        </div>
      </Drawer>
    </header>
  );
}
