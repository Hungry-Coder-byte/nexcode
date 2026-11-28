import type { Message } from '@nexcode/shared';
import { countTokens as countO200k } from 'gpt-tokenizer';
import type { ChatRequest } from './types.js';

/** Fixed per-image cost estimate used when no provider counting API is available. */
const IMAGE_TOKEN_ESTIMATE = 1_000;

/** Serializes a request into the text the model will see, for local token estimation. */
export function requestToText(req: Pick<ChatRequest, 'system' | 'messages' | 'tools'>): {
  text: string;
  images: number;
} {
  const chunks: string[] = [];
  let images = 0;
  if (req.system) chunks.push(req.system);
  for (const tool of req.tools ?? []) {
    chunks.push(tool.name, tool.description, JSON.stringify(tool.inputSchema));
  }
  for (const m of req.messages) chunks.push(messageToText(m, () => images++));
  return { text: chunks.join('\n'), images };
}

function messageToText(m: Message, onImage: () => void): string {
  const out: string[] = [m.role];
  for (const p of m.content) {
    switch (p.type) {
      case 'text':
        out.push(p.text);
        break;
      case 'reasoning':
        out.push(p.text);
        break;
      case 'image':
        onImage();
        break;
      case 'tool_call':
        out.push(p.name, JSON.stringify(p.input));
        break;
      case 'tool_result':
        out.push(p.content);
        break;
    }
  }
  return out.join('\n');
}

/** Rough provider-agnostic estimate: ~4 characters per token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function estimateRequestTokens(req: Pick<ChatRequest, 'system' | 'messages' | 'tools'>) {
  const { text, images } = requestToText(req);
  return estimateTokens(text) + images * IMAGE_TOKEN_ESTIMATE;
}

/** Token count using OpenAI's o200k_base BPE (exact for current OpenAI models). */
export function countOpenAITokens(req: Pick<ChatRequest, 'system' | 'messages' | 'tools'>) {
  const { text, images } = requestToText(req);
  return countO200k(text) + images * IMAGE_TOKEN_ESTIMATE;
}
