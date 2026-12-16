"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils/cn";
import { shortenAddress } from "@/lib/wallet/address";

/** Shows a shortened address and copies the full one. */
export function CopyAddress({ address, className, visible = 6 }: { address: string; className?: string; visible?: number }) {
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      toast({ title: "Address copied", description: shortenAddress(address, 8), tone: "success", duration: 2500 });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: "Couldn't copy", description: "Your browser blocked clipboard access. Select the address to copy it.", tone: "warning" });
    }
  };

  return (
    <button
      type="button"
      onClick={copy}
      className={cn(
        "group inline-flex min-h-8 items-center gap-1.5 rounded-md px-1.5 font-mono text-sm text-ink transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]",
        className,
      )}
      aria-label={`Copy wallet address ${address}`}
      title={address}
    >
      <span>{shortenAddress(address, visible)}</span>
      {copied ? <Check className="size-3.5 text-success" aria-hidden /> : <Copy className="size-3.5 text-ink-tertiary group-hover:text-ink" aria-hidden />}
    </button>
  );
}
