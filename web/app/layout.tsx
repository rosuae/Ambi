import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Ambi",
  description: "Satellite verification of reconstruction progress",
};

// The app is the static /orbit page (public/orbit); this layout only serves Next's own pages (404).
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
