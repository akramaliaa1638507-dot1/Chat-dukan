import type { PaymentGateway } from "./port.js";

export class GatewayRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GatewayRegistryError";
  }
}

const KEY = /^[a-z][a-z0-9_]{1,31}$/;

/**
 * The gateways this server can use. Registering checks the contract once, at start. EMPTY in phase 107: the first adapter registers itself in phase 108.
 * A gateway key is also the `provider_key` of the payment and of the webhook provider, so the format is the same.
 */
export class GatewayRegistry {
  private readonly gateways = new Map<string, PaymentGateway>();

  register(g: PaymentGateway): this {
    const problems: string[] = [];
    if (!KEY.test(g.key))
      problems.push(
        "key must be lower case letters, digits and _, 2 to 32 characters, starting with a letter",
      );
    if (this.gateways.has(g.key)) problems.push("registered twice");
    if (typeof g.createLink !== "function") problems.push("createLink() is missing");
    if (typeof g.fetchPayment !== "function") problems.push("fetchPayment() is missing");
    if (typeof g.paymentRefOf !== "function") problems.push("paymentRefOf() is missing");
    if (!g.webhook || g.webhook.key !== g.key)
      problems.push("webhook must be the webhook provider with the same key");
    else if (g.webhook.secretScope !== "account")
      problems.push(
        'the webhook must have secretScope "account" (each merchant has the gateway\'s own secret)',
      );
    if (problems.length > 0)
      throw new GatewayRegistryError(`payment gateway "${g.key}": ${problems.join("; ")}`);
    this.gateways.set(g.key, g);
    return this;
  }

  get(key: string): PaymentGateway | undefined {
    return this.gateways.get(key);
  }

  keys(): string[] {
    return [...this.gateways.keys()].sort();
  }
}
