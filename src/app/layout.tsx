import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Source_Serif_4 } from "next/font/google";
import { Providers } from "@/components/providers";
import { gnoNetwork } from "@/lib/config/network";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const displaySerif = Source_Serif_4({
  variable: "--font-display-serif",
  subsets: ["latin"],
  weight: ["500", "600"],
});

export const metadata: Metadata = {
  title: {
    default: "CampusFlow — University services, without the queues",
    template: "%s · CampusFlow",
  },
  description:
    "Wallet-first university service management on Gno.land: transcripts, verification, clearance, queues and appointments with a verifiable record of every decision.",
  // GnoConnect: tells Gno-aware wallets (Adena) which network this site expects.
  other: {
    "gnoconnect:rpc": gnoNetwork.rpcUrl,
    "gnoconnect:chainid": gnoNetwork.chainId,
  },
};

export const viewport: Viewport = {
  themeColor: "#0d1d3a",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${displaySerif.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col font-sans">
        <a
          href="#main"
          className="sr-only z-[70] rounded-md bg-brand px-4 py-2 text-sm font-medium text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Skip to content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
