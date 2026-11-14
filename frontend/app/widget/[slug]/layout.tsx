import type { Metadata } from "next";
import type { ReactNode } from "react";

// The chat window is never offered to search engines, and the address of the merchant's page is not passed on to anyone.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function WidgetLayout({ children }: { children: ReactNode }) {
  return children;
}
