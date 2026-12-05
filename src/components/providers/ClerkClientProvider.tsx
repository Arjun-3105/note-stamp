"use client";

import { ClerkProvider } from "@clerk/nextjs";
import type { ReactNode } from "react";

// Match Clerk's hosted components to the Notestamp dark tokens (see globals.css).
const appearance = {
  variables: {
    colorPrimary: "#7C5CFF",
    colorPrimaryForeground: "#FFFFFF",
    colorBackground: "#111113",
    colorForeground: "#EDEDEF",
    colorMutedForeground: "#A1A1AA",
    colorMuted: "#17171A",
    colorInput: "#17171A",
    colorInputForeground: "#EDEDEF",
    colorNeutral: "#EDEDEF",
    colorBorder: "rgba(255,255,255,0.13)",
    colorDanger: "#E5636B",
    colorSuccess: "#4CB782",
    colorWarning: "#D6A24E",
    colorRing: "rgba(124,92,255,0.45)",
    borderRadius: "10px",
    fontFamily: "var(--font-inter), Inter, system-ui, sans-serif",
    fontSize: "14px",
  },
};

export function ClerkClientProvider({ children }: { children: ReactNode }) {
  return <ClerkProvider appearance={appearance}>{children}</ClerkProvider>;
}
