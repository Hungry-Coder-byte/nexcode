import type { Metadata } from 'next';
import { SITE_NAME } from './site';

export const OG_IMAGE = {
  url: '/opengraph-image',
  width: 1200,
  height: 630,
  alt: `${SITE_NAME} — the multi-provider AI coding agent`,
};

/** Per-page metadata with canonical URL, OpenGraph and Twitter cards. */
export function pageMetadata(opts: { title: string; description: string; path: string }): Metadata {
  const fullTitle = opts.path === '/' ? opts.title : `${opts.title} · ${SITE_NAME}`;
  return {
    title: fullTitle,
    description: opts.description,
    alternates: { canonical: opts.path },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title: fullTitle,
      description: opts.description,
      url: opts.path,
      images: [OG_IMAGE],
      locale: 'en_US',
    },
    twitter: {
      card: 'summary_large_image',
      title: fullTitle,
      description: opts.description,
      images: [OG_IMAGE.url],
    },
  };
}
