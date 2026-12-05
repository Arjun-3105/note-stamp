import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { ClerkClientProvider } from "@/components/providers/ClerkClientProvider";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: "Notestamp",
  description: "AI study workspace: import videos, articles and PDFs, learn with a cited tutor, flashcards and quizzes, and earn verifiable credentials.",
};

export const viewport: Viewport = {
  themeColor: "#0A0A0B",
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <ClerkClientProvider>
      <html lang="en" className={inter.variable}>
        <body className="bg-canvas text-fg antialiased">{children}</body>
      </html>
    </ClerkClientProvider>
  );
}
