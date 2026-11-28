// Types for MDX modules compiled by @next/mdx. Declared locally (instead of @types/mdx) so React
// types always resolve from this package.
declare module '*.mdx' {
  import type { ComponentType, ReactNode } from 'react';

  export type MDXComponents = Record<string, ComponentType<never> | string>;
  const MDXContent: (props?: { components?: MDXComponents }) => ReactNode;
  export default MDXContent;
}
