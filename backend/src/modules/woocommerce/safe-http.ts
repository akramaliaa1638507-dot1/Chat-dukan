import { lookup as dnsLookup } from "node:dns";
import type { LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

/**
 * Calls to an address that a merchant typed (phase 194). Every resolved address is checked at connect time (so a DNS answer
 * cannot change between check and use), redirects are never followed, and the answer has a size and time limit.
 */
const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) {
  blocked.addSubnet(net, bits, "ipv4");
}

/** IPv6 is allowed only from the global unicast range, without the forms that carry an IPv4 address. */
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const embedded6 = new BlockList();
embedded6.addSubnet("2002::", 16, "ipv6");
embedded6.addSubnet("2001::", 23, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  return family === 6 && global6.check(address, "ipv6") && !embedded6.check(address, "ipv6");
}

export interface SafeResponse {
  status: number;
  body: string;
}
export type SafeGet = (url: string, headers: Record<string, string>, send?: { method: "POST" | "DELETE"; body?: string }) => Promise<SafeResponse>;

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 1_000_000;

export const safeGet: SafeGet = (url, headers, send) =>
  new Promise((resolve, reject) => {
    const target = new URL(url);
    if (target.protocol !== "https:" || isIP(target.hostname) !== 0) return reject(new Error("address refused"));
    const req = request(
      target,
      {
        method: send?.method ?? "GET",
        headers: send?.body ? { ...headers, "content-type": "application/json", "content-length": String(Buffer.byteLength(send.body)) } : headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        agent: false,
        lookup: (host, options, callback) => {
          dnsLookup(host, { all: true }, (err, list: LookupAddress[]) => {
            const first = list?.[0];
            if (err || !first || !list.every((a) => isPublicAddress(a.address))) return (callback as (e: Error) => void)(new Error("address refused"));
            if (options.all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
            (callback as (e: null, a: string, f: number) => void)(null, first.address, first.family);
          });
        },
      },
      (res) => {
        const parts: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) req.destroy(new Error("answer too large"));
          else parts.push(chunk);
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString("utf8") }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(send?.body);
  });
