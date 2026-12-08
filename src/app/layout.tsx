import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { gnoNetwork } from "@/lib/config/network";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "CampusFlow — University services, without the queues",
    template: "%s · CampusFlow",
  },
  description:
    "A wallet-first university service management platform on Gno.land: transparent, trackable and accountable administrative workflows.",
  // GnoConnect: tells Gno-aware wallets (Adena) which network this site expects.
  other: {
    "gnoconnect:rpc": gnoNetwork.rpcUrl,
    "gnoconnect:chainid": gnoNetwork.chainId,
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">{children}</body>
    </html>
  );
}
