const fallbackBrandName = 'TRADING';

export function getBrandName(hostHeader: string | null): string {
  const host = hostHeader?.split(',')[0]?.trim();
  if (!host) return fallbackBrandName;

  let hostname: string;
  try {
    hostname = new URL(`http://${host}`).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return fallbackBrandName;
  }

  const labels = hostname.split('.').filter(Boolean);
  if (labels[0] === 'www') labels.shift();
  const name = labels[0];
  if (!name || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(name)) return fallbackBrandName;
  return name.toUpperCase();
}

export function adaptBrandError(message: string, brandName: string): string {
  return message.replace(/\bMarketPilot\b/gi, brandName);
}
