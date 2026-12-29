# Phase 271: exchange rate for AI prices

## Why
Model prices and prompt checks are in USD, a Pakistani shop's budget is in PKR, and a model has one currency. Every customer call of a PKR shop was refused (`currency_mismatch`).

## Built
- Migration 110: `private.ai_fx_rates`, a 3-argument `ai_get_price` that converts (rounded up), staff read and save functions.
- The gateway asks for the price in the budget's currency. Section "Exchange rate" on `/admin/ai-setup`. SQL test.

## Note
Costs are recorded in the shop's currency at the rate of that moment. The rate is updated by hand.

## NOT tested
- Migration 110, SQL test, vitest, typecheck, lint.

## Fix
- `private.ai_fx_rates` added to the isolation registry (TypeScript and SQL suite). The first push failed on this only.
