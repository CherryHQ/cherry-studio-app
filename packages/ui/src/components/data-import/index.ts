import { DataImportGuideCard } from './data-import-guide-card';
import { DataImportHero } from './data-import-hero';
import { DataImportLinkCard } from './data-import-link-card';

export const DataImport = {
  GuideCard: DataImportGuideCard,
  Hero: DataImportHero,
  LinkCard: DataImportLinkCard,
} as const;

export type { DataImportGuideCardProps } from './data-import-guide-card';
export type { DataImportHeroProps } from './data-import-hero';
export type { DataImportLinkCardProps, DataImportLinkStatus } from './data-import-link-card';
