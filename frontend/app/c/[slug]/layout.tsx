import type { Metadata } from "next";
import type { ReactNode } from "react";

// Public catalog pages are not offered to search engines in this phase, and the link is not passed on to other sites (brief item 136).
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function PublicCatalogLayout({ children }: { children: ReactNode }) {
  return children;
}
