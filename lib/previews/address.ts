import { isIP, isIPv6 } from "node:net";
import ipaddr from "ipaddr.js";
import { hostOf } from "../domain/links.ts";

const MAX_URL = 2048;
/** Everything handed out on the public internet is in here. The library also calls `::/96` "unicast". */
const GLOBAL_IPV6 = ipaddr.IPv6.parseCIDR("2000::/3");

export function isPublicAddress(address: string): boolean {
  // The library also reads short and octal forms. Only the plain ones the connector will use may get that far.
  if (!isIP(address) || address.includes("%")) return false;
  // Resolvers write `::8.8.8.8` with dots, which the library takes for the mapped form. The URL parser writes it out.
  const parsed = ipaddr.process(isIPv6(address) ? new URL(`http://[${address}]`).hostname.slice(1, -1) : address);
  if (parsed.range() !== "unicast") return false;
  return !(parsed instanceof ipaddr.IPv6) || parsed.match(GLOBAL_IPV6);
}

/** The address when the host is one already. The URL parser has turned `2130706433` and `0x7f.1` into plain forms. */
export function literalAddress(url: URL): string | null {
  const host = hostOf(url).replace(/^\[|\]$/g, "");
  return isIP(host) ? host : null;
}

/** What the address itself must look like, before anything is looked up. */
export function isAllowedUrl(url: URL, { httpsOnly = false, ownHosts }: { httpsOnly?: boolean; ownHosts: string[] }) {
  const host = hostOf(url);
  return (
    (url.protocol === "https:" || (url.protocol === "http:" && !httpsOnly)) &&
    // The parser leaves out the scheme's own port, so any port still here is another one.
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    url.href.length <= MAX_URL &&
    !ownHosts.includes(host) &&
    // Names without a dot only mean something inside a network. "localhost" never needs to be asked for.
    (literalAddress(url) !== null || (host.includes(".") && !host.endsWith(".localhost")))
  );
}
