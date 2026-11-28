import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ambi",
  description: "Satellite verification of reconstruction progress",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="flex h-screen flex-col antialiased">
        <header className="flex items-center gap-6 border-b border-border bg-panel px-5 py-3">
          {/* Plain link: /orbit is a static page in public/, not an App Router route. */}
          <a href="/orbit" className="text-lg font-semibold tracking-tight">
            Ambi
          </a>
          <nav className="flex gap-4 text-sm text-muted">
            <Link href="/map" className="hover:text-foreground">Map</Link>
            <Link href="/queue" className="hover:text-foreground">Inspector queue</Link>
            <Link href="/district" className="hover:text-foreground">District scan</Link>
          </nav>
          <span className="ml-auto text-xs text-muted">Copernicus Sentinel-1 · Sentinel-2 · Galileo</span>
        </header>
        <main className="min-h-0 flex-1">{children}</main>
      </body>
    </html>
  );
}
