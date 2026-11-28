import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

/** PNG touch icon rendered from assets/brand/logo.svg (copied to public/logo.svg). */
export default async function AppleIcon() {
  const svg = await readFile(path.join(process.cwd(), 'public', 'logo.svg'));
  const src = `data:image/svg+xml;base64,${svg.toString('base64')}`;
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', background: 'transparent' }}>
      <img src={src} width={180} height={180} alt="" />
    </div>,
    size,
  );
}
