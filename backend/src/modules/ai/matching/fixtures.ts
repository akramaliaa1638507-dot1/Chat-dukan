import type { MatchVariant } from "./matcher.js";

/** Test catalog (synthetic). Ids sort in the order of the lines below. */
export const mv = (
  over: Partial<MatchVariant> & Pick<MatchVariant, "variantId" | "productName" | "variantName">,
): MatchVariant => ({
  productId: `p-${over.variantId}`,
  sku: null,
  aliases: [],
  priceMinor: 10000,
  unitCode: "piece",
  quantityStep: 1,
  minQuantity: 1,
  counted: true,
  available: 10,
  ...over,
});

export const CATALOG: MatchVariant[] = [
  mv({
    variantId: "v01",
    productId: "p-sugar",
    productName: "Sugar",
    variantName: "1 kg",
    aliases: ["cheeni", "چینی"],
    priceMinor: 20000,
    unitCode: "kg",
    quantityStep: 0.25,
    minQuantity: 0.25,
    available: 40,
  }),
  mv({
    variantId: "v02",
    productId: "p-flour",
    productName: "Flour",
    variantName: "5 kg",
    aliases: ["aata"],
    priceMinor: 150000,
    unitCode: "kg",
    available: 12,
  }),
  mv({
    variantId: "v03",
    productId: "p-shirt",
    productName: "Cotton Shirt",
    variantName: "Medium",
    priceMinor: 180000,
    available: 10,
  }),
  mv({
    variantId: "v04",
    productId: "p-shirt",
    productName: "Cotton Shirt",
    variantName: "Large",
    priceMinor: 180000,
    available: 0,
  }),
  mv({
    variantId: "v05",
    productId: "p-phone",
    productName: "Galaxy A15",
    variantName: "Black",
    sku: "A15-BLK",
    priceMinor: 5500000,
    available: 3,
  }),
  mv({
    variantId: "v06",
    productId: "p-soap",
    productName: "Soap",
    variantName: "Soap",
    counted: false,
    available: 0,
    priceMinor: 333,
    unitCode: "piece",
  }),
];
