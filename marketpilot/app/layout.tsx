import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { BrandProvider } from '@/components/brand-provider';
import { DemoActivityNotification } from '@/components/demo-activity-notification';
import { getBrandName } from '@/lib/brand-name';
import './globals.css';
import './landing.css';

async function getRequestBrandName(): Promise<string> {
  const requestHeaders = await headers();
  return getBrandName(requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host'));
}

export async function generateMetadata(): Promise<Metadata> {
  const brandName = await getRequestBrandName();
  return {
    title: `${brandName} | Live Markets & Trading`,
    description: `Track live market prices and explore trading contracts with ${brandName}.`,
  };
}

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const brandName = await getRequestBrandName();
  return (
    <html lang="en" data-theme="dark">
      <body>
        <BrandProvider brandName={brandName}>
          {children}
          <DemoActivityNotification />
        </BrandProvider>
      </body>
    </html>
  );
}
