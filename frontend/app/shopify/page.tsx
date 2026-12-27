"use client";

import { ShopifyConnectForm } from "./connect-form";
import { ShopifyGate } from "./gate";

/** App URL of the Shopify app (docs/17). */
export default function ShopifyPage() {
  return (
    <ShopifyGate>
      <ShopifyConnectForm />
    </ShopifyGate>
  );
}
