import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Figtree } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import { Providers } from "@/components/Providers";
import "./globals.css";

const figtree = Figtree({ subsets: ["latin"], weight: ["400", "600"], variable: "--font-figtree" });
const bricolage = Bricolage_Grotesque({ subsets: ["latin"], weight: ["600"], variable: "--font-bricolage" });

export const metadata: Metadata = {
  title: "Food Rescue HQ",
  description: "Get leftover event food to nearby nonprofits before it goes bad.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#FBE8D6" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <ClerkProvider>
      <html lang="en" className={`${figtree.variable} ${bricolage.variable}`}>
        <body className="min-h-dvh antialiased">
          <Providers>{children}</Providers>
        </body>
      </html>
    </ClerkProvider>
  );
}
