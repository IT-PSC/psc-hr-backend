import { BlockList, isIP } from 'node:net';

export function parseIpRanges(value: string | undefined, setting: string) {
  return (value ?? '').split(',').map((item) => item.trim()).filter(Boolean).map((item) => {
    const [address, rawPrefix, extra] = item.split('/');
    const version = isIP(address);
    const prefix = rawPrefix === undefined ? undefined : Number(rawPrefix);
    const maxPrefix = version === 4 ? 32 : 128;
    if (!version || extra !== undefined || (
      rawPrefix !== undefined && (!/^\d+$/.test(rawPrefix) || prefix === undefined || prefix < 1 || prefix > maxPrefix)
    )) {
      throw new Error(`${setting} must contain only IP addresses or CIDR ranges with a nonzero prefix`);
    }
    const family: 'ipv4' | 'ipv6' = version === 4 ? 'ipv4' : 'ipv6';
    return { address, prefix, family, value: prefix === undefined ? address : `${address}/${prefix}` };
  });
}

export function buildIpAllowlist(ranges: ReturnType<typeof parseIpRanges>): BlockList | null {
  if (!ranges.length) return null;
  const list = new BlockList();
  for (const { address, prefix, family } of ranges) {
    if (prefix === undefined) list.addAddress(address, family);
    else list.addSubnet(address, prefix, family);
  }
  return list;
}
