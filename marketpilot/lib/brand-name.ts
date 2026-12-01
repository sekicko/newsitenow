export function getBrandName(_hostHeader: string | null): string {
  return 'QUICKTRADE OPTIONS';
}

export function adaptBrandError(message: string, brandName: string): string {
  return message.replace(/\bMarketPilot\b/gi, brandName);
}
