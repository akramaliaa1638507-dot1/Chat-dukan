/** Monthly prices in US dollars (phase 294). To change a price, change it here; limits are changed on the admin plans page. */
export const LAUNCH_PRICES = [
  { code: "cashflow_only", usd: 4 },
  { code: "starter", usd: 7 },
  { code: "business", usd: 19 },
  { code: "professional", usd: 39 },
] as const;
