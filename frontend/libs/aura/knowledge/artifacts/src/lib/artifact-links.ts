/**
 * Which links in a Made by Aura preview may stay live: public https only, port 443, no
 * credentials, no private, loopback, link-local, reserved or metadata hosts. Same host rule as
 * Research's safeResearchUrl (libs/aura/knowledge/research/src/lib/research-view.ts), copied here
 * because a library must not import another feature library. Queries and fragments are allowed:
 * report links often need them, and they can't change which host is reached.
 */
export function safeArtifactLink(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (url.port !== '' && url.port !== '443') return null;
    if (!isPublicHostname(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function isPublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (host === 'metadata' || host.endsWith('.metadata.google.internal')) return false;
  if (/^\d+(?:\.\d+){3}$/u.test(host)) {
    const ipv4 = parseIpv4(host);
    return ipv4 !== null && !prohibitedIpv4(ipv4);
  }
  const ipv6 = parseIpv6(host);
  if (ipv6) return !prohibitedIpv6(ipv6);
  // Anything else that isn't a dotted DNS name (e.g. a bare intranet name) is not public.
  return host.includes('.');
}

type Ipv4 = readonly [number, number, number, number];

function parseIpv4(host: string): Ipv4 | null {
  if (!/^\d+(?:\.\d+){3}$/u.test(host)) return null;
  const octets = host.split('.').map(Number);
  return octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255) ? (octets as unknown as Ipv4) : null;
}

function prohibitedIpv4([first, second, third, fourth]: Ipv4): boolean {
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 0) ||
    (first === 192 && second === 2) ||
    (first === 192 && second === 88 && third === 99) ||
    (first === 192 && second === 168) ||
    (first === 198 && second >= 18 && second <= 19) ||
    (first === 198 && second === 51) ||
    (first === 203 && second === 0) ||
    first >= 224 ||
    (first === 255 && second === 255 && third === 255 && fourth === 255)
  );
}

function parseIpv6(host: string): readonly number[] | null {
  if (!host.includes(':')) return null;
  const halves = host.split('::');
  if (halves.length > 2) return null;
  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const pieces = part.split(':');
    const groups: number[] = [];
    for (const [index, piece] of pieces.entries()) {
      if (/^\d+(?:\.\d+){3}$/u.test(piece)) {
        if (index !== pieces.length - 1) return null;
        const octets = parseIpv4(piece);
        if (!octets) return null;
        groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else if (/^[0-9a-f]{1,4}$/iu.test(piece)) {
        groups.push(Number.parseInt(piece, 16));
      } else {
        return null;
      }
    }
    return groups;
  };
  const left = parsePart(halves[0]);
  const right = parsePart(halves[1] ?? '');
  if (!left || !right) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - left.length - right.length;
  return missing > 0 ? [...left, ...Array.from({ length: missing }, () => 0), ...right] : null;
}

function ipv6Prefix(groups: readonly number[], prefix: readonly number[], bits: number): boolean {
  const fullGroups = Math.floor(bits / 16);
  const remainder = bits % 16;
  for (let index = 0; index < fullGroups; index += 1) if (groups[index] !== (prefix[index] ?? 0)) return false;
  if (remainder === 0) return true;
  const mask = (0xffff << (16 - remainder)) & 0xffff;
  return (groups[fullGroups] & mask) === ((prefix[fullGroups] ?? 0) & mask);
}

function prohibitedIpv6(groups: readonly number[]): boolean {
  return (
    groups.every((group) => group === 0) ||
    (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) ||
    ipv6Prefix(groups, [0xfc00], 7) ||
    ipv6Prefix(groups, [0xfe80], 10) ||
    ipv6Prefix(groups, [0xfec0], 10) ||
    ipv6Prefix(groups, [0xff00], 8) ||
    ipv6Prefix(groups, [0x0100], 64) ||
    ipv6Prefix(groups, [0x2001, 0], 32) ||
    ipv6Prefix(groups, [0x2001, 0x0002], 48) ||
    ipv6Prefix(groups, [0x2001, 0x0010], 28) ||
    ipv6Prefix(groups, [0x2001, 0x0db8], 32) ||
    ipv6Prefix(groups, [0x3fff], 20) ||
    (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff)
  );
}
