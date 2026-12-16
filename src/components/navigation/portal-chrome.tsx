"use client";

import { Bell, Menu, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Logo, LogoMark } from "@/components/brand/logo";
import { IconButton } from "@/components/ui/button";
import { Drawer } from "@/components/ui/dialog";
import { ModeToggle } from "@/components/ui/mode-toggle";
import { WalletMenu } from "@/components/wallet/wallet-menu";
import { cn } from "@/lib/utils/cn";
import { PORTAL_LABELS, PORTAL_NAV, isActive, type NavItem, type PortalKind } from "./portal-nav";

const COLLAPSE_KEY = "campusflow.sidebar.collapsed";
const COLLAPSE_EVENT = "campusflow:sidebar";

// Sidebar preference lives in localStorage; read it as an external store so
// the server render and first client render agree (expanded), then update.
function subscribeCollapse(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(COLLAPSE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(COLLAPSE_EVENT, onChange);
  };
}
function readCollapse() {
  return window.localStorage.getItem(COLLAPSE_KEY) === "1";
}
function writeCollapse(value: boolean) {
  window.localStorage.setItem(COLLAPSE_KEY, value ? "1" : "0");
  window.dispatchEvent(new Event(COLLAPSE_EVENT));
}

/**
 * Portal frame: sidebar (collapsible for staff and admin), top bar with the
 * account menu, a drawer on small screens, and a bottom tab bar for students.
 * Navigation only: it shows no protected data and grants nothing.
 */
export function PortalChrome({
  portal,
  children,
  preview,
}: {
  portal: PortalKind;
  children: ReactNode;
  /** Design gallery only: fixed active path and a static account chip. Grants nothing. */
  preview?: { path: string; account: ReactNode };
}) {
  const livePathname = usePathname();
  const pathname = preview?.path ?? livePathname;
  const nav = PORTAL_NAV[portal];
  const root = `/${portal}`;
  const collapsible = portal !== "student";
  const storedCollapsed = useSyncExternalStore(subscribeCollapse, readCollapse, () => false);
  const collapsed = collapsible && storedCollapsed;
  const [drawerOpen, setDrawerOpen] = useState(false);

  const toggle = () => writeCollapse(!collapsed);

  const settings = nav.secondary.find((i) => i.href.endsWith("/settings"))?.href ?? `${root}/settings`;
  const notifications = nav.secondary.find((i) => i.href.endsWith("/notifications"));
  const current = [...nav.primary, ...nav.secondary].find((i) => isActive(pathname, i.href, root));

  return (
    <div className="flex min-h-dvh flex-1 bg-canvas">
      {/* Sidebar, large screens */}
      <aside
        className={cn(
          "sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line bg-surface transition-[width] duration-200 lg:flex",
          collapsed ? "w-[4.5rem]" : "w-64",
        )}
      >
        <div className={cn("flex h-16 items-center border-b border-line", collapsed ? "justify-center px-2" : "justify-between px-4")}>
          {collapsed ? (
            <Link href={root} aria-label="CampusFlow home" className="rounded-md focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]">
              <LogoMark />
            </Link>
          ) : (
            <Logo href={root} />
          )}
        </div>
        {!collapsed && (
          <p className="px-5 pt-5 pb-1 text-2xs font-semibold tracking-wider text-ink-tertiary uppercase">{PORTAL_LABELS[portal]}</p>
        )}
        <nav aria-label={`${PORTAL_LABELS[portal]} navigation`} className={cn("flex flex-1 flex-col overflow-y-auto", collapsed ? "px-2 pt-4" : "px-3")}>
          <NavList items={nav.primary} pathname={pathname} root={root} collapsed={collapsed} />
          <div className="mt-auto border-t border-line py-3">
            <NavList items={nav.secondary} pathname={pathname} root={root} collapsed={collapsed} />
          </div>
        </nav>
        {collapsible && (
          <div className={cn("border-t border-line p-3", collapsed && "flex justify-center")}>
            <button
              type="button"
              onClick={toggle}
              aria-expanded={!collapsed}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="flex h-9 items-center gap-2 rounded-md px-2.5 text-sm text-ink-secondary hover:bg-gray-100 hover:text-ink focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
            >
              {collapsed ? <PanelLeftOpen className="size-4" aria-hidden /> : <PanelLeftClose className="size-4" aria-hidden />}
              {!collapsed && "Collapse"}
            </button>
          </div>
        )}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface/90 px-4 backdrop-blur sm:px-6">
          {collapsible && (
            <IconButton label="Open navigation" className="-ml-2 lg:hidden" onClick={() => setDrawerOpen(true)}>
              <Menu className="size-5" />
            </IconButton>
          )}
          <div className="lg:hidden">
            {collapsible ? <span className="font-semibold text-ink">{current?.label ?? PORTAL_LABELS[portal]}</span> : <Logo href={root} />}
          </div>
          <p className="hidden text-sm text-ink-secondary lg:block">
            <span className="text-ink-tertiary">{PORTAL_LABELS[portal]}</span>
            {current && current.href !== root && (
              <>
                <span className="mx-2 text-line-strong" aria-hidden>
                  /
                </span>
                <span className="font-medium text-ink">{current.label}</span>
              </>
            )}
          </p>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            {notifications && (
              <Link
                href={notifications.href}
                aria-label="Notifications"
                title="Notifications"
                className="grid size-10 place-items-center rounded-md text-ink-secondary hover:bg-gray-100 hover:text-ink focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
              >
                <Bell className="size-5" aria-hidden />
              </Link>
            )}
            <ModeToggle />
            {preview ? preview.account : <WalletMenu settingsHref={settings} />}
          </div>
        </header>

        <main id="main" className={cn("flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8", portal === "student" && "pb-28 lg:pb-8")}>
          <div className="mx-auto w-full max-w-7xl">{children}</div>
        </main>
      </div>

      {/* Small screens */}
      {collapsible && (
        <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title={`${PORTAL_LABELS[portal]} portal`} side="left">
          <nav aria-label={`${PORTAL_LABELS[portal]} navigation`} className="flex flex-col p-3">
            <NavList items={nav.primary} pathname={pathname} root={root} onNavigate={() => setDrawerOpen(false)} large />
            <div className="mt-3 border-t border-line pt-3">
              <NavList items={nav.secondary} pathname={pathname} root={root} onNavigate={() => setDrawerOpen(false)} large />
            </div>
          </nav>
        </Drawer>
      )}
      {portal === "student" && <BottomNav items={nav.primary.filter((i) => i.mobile)} pathname={pathname} root={root} />}
    </div>
  );
}

function NavList({
  items,
  pathname,
  root,
  collapsed = false,
  large = false,
  onNavigate,
}: {
  items: NavItem[];
  pathname: string;
  root: string;
  collapsed?: boolean;
  large?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <ul className="space-y-0.5">
      {items.map(({ href, label, icon: Icon }) => {
        const active = isActive(pathname, href, root);
        return (
          <li key={href}>
            <Link
              href={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              title={collapsed ? label : undefined}
              aria-label={collapsed ? label : undefined}
              className={cn(
                "group relative flex items-center gap-3 rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]",
                large ? "min-h-12 px-3 text-[0.9375rem]" : "h-9 px-2.5",
                collapsed && "justify-center px-0",
                active ? "bg-navy-50 text-navy-900 dark:text-ink" : "text-ink-secondary hover:bg-gray-100 hover:text-ink",
              )}
            >
              {active && !collapsed && <span className="absolute top-1.5 bottom-1.5 -left-3 w-0.5 rounded-full bg-teal-500" aria-hidden />}
              <Icon className={cn("size-[1.125rem] shrink-0", active ? "text-navy-800 dark:text-ink" : "text-ink-tertiary group-hover:text-ink-secondary")} aria-hidden />
              {!collapsed && <span className="truncate">{label}</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function BottomNav({ items, pathname, root }: { items: NavItem[]; pathname: string; root: string }) {
  return (
    <nav
      aria-label="Student navigation"
      className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur lg:hidden"
    >
      <ul className="mx-auto grid max-w-lg" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map(({ href, label, icon: Icon }) => {
          const active = isActive(pathname, href, root);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-16 flex-col items-center justify-center gap-1 text-2xs font-medium focus-visible:bg-gray-100 focus-visible:outline-none",
                  active ? "text-navy-900 dark:text-ink" : "text-ink-tertiary",
                )}
              >
                <span className={cn("grid h-7 w-12 place-items-center rounded-full transition-colors", active && "bg-navy-50")}>
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="max-w-full truncate px-0.5">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
