"use client";

import { useParams } from "next/navigation";
import { PublicCatalog } from "../../public-catalog-view";

/**
 * Public catalog link page: /c/<shop slug>. No sign-in. The app shell (menu, sign-in redirect) is not part of this route; it lives
 * under /dashboard. The layout next to this file keeps the page out of search engines in this phase.
 */
export default function PublicCatalogRoute() {
  const params = useParams<{ slug: string }>();
  return <PublicCatalog slug={params.slug} />;
}
