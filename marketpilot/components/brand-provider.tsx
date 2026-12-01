'use client';

import { createContext, useContext, type ReactNode } from 'react';

const BrandNameContext = createContext('QUICKTRADE OPTIONS');

export function BrandProvider({
  brandName,
  children,
}: {
  brandName: string;
  children: ReactNode;
}) {
  return <BrandNameContext.Provider value={brandName}>{children}</BrandNameContext.Provider>;
}

export function BrandName() {
  return useContext(BrandNameContext);
}

export function useBrandName() {
  return useContext(BrandNameContext);
}
