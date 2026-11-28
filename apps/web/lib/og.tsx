import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import { SITE_NAME, SITE_TAGLINE } from './site';

export const OG_SIZE = { width: 1200, height: 630 };

async function logoDataUri(): Promise<string> {
  const svg = await readFile(path.join(process.cwd(), 'public', 'logo.svg'));
  return `data:image/svg+xml;base64,${svg.toString('base64')}`;
}

/** Social card: brand gradient, the Nexcode logo, name and tagline. */
export async function renderOgImage(): Promise<ImageResponse> {
  const logo = await logoDataUri();
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        padding: '80px',
        backgroundImage: 'linear-gradient(135deg, #312e81 0%, #4338ca 45%, #0e7490 100%)',
        color: 'white',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '32px' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} width={144} height={144} alt="" />
        <div style={{ fontSize: 96, fontWeight: 700, letterSpacing: '-2px' }}>{SITE_NAME}</div>
      </div>
      <div style={{ marginTop: 48, fontSize: 48, fontWeight: 600, lineHeight: 1.2 }}>
        {SITE_TAGLINE}
      </div>
      <div style={{ marginTop: 24, fontSize: 30, opacity: 0.9 }}>
        Anthropic · OpenAI · Gemini · Ollama · OpenAI-compatible — desktop and CLI
      </div>
    </div>,
    OG_SIZE,
  );
}
