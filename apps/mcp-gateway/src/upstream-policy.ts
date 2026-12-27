import { isIP } from 'node:net';

/** Returns an upstream URL only when the operator has allowlisted its exact HTTPS hostname. */
export function getAllowedUpstreamUrl(value: string, allowedHosts: ReadonlySet<string>): URL | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !allowedHosts.has(url.hostname.toLowerCase())) return undefined;
    if ((url.port && url.port !== '443') || url.username || url.password) return undefined;
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal') || isIP(hostname) !== 0) return undefined;
    return url;
  } catch {
    return undefined;
  }
}
