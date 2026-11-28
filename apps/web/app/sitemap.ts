import type { MetadataRoute } from 'next';
import { DOC_PAGES, docHref } from '@/lib/docs';
import { siteUrl } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  const pages: {
    path: string;
    priority: number;
    changeFrequency: 'daily' | 'weekly' | 'monthly';
  }[] = [
    { path: '/', priority: 1, changeFrequency: 'weekly' },
    { path: '/download', priority: 0.9, changeFrequency: 'daily' },
    { path: '/changelog', priority: 0.6, changeFrequency: 'daily' },
    ...DOC_PAGES.map((p) => ({
      path: docHref(p),
      priority: p.slug.length ? 0.7 : 0.8,
      changeFrequency: 'weekly' as const,
    })),
    { path: '/privacy', priority: 0.3, changeFrequency: 'monthly' },
    { path: '/terms', priority: 0.3, changeFrequency: 'monthly' },
  ];
  return pages.map((p) => ({
    url: `${base}${p.path === '/' ? '' : p.path}`,
    changeFrequency: p.changeFrequency,
    priority: p.priority,
  }));
}
