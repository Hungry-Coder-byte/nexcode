import {
  conversationCost,
  costOf,
  modelKey,
  priceFor,
  type CostSummary,
  type Session,
} from '@nexcode/shared';
import { useStore, type SessionState } from './store';

/** Estimated cost of a session so far, priced per reply with the model that wrote it. */
export function useSessionCost(s: SessionState): CostSummary {
  const overrides = useStore((st) => st.settings?.pricing);
  return conversationCost(s.messages, modelKey(s.model.providerId, s.model.id), overrides);
}

/**
 * Estimated total for a set of sessions from their stored usage totals, priced with each
 * session's model (a session that switched models is priced as if it used its current one).
 */
export function estimateSessionsCost(
  sessions: readonly Session[],
  overrides: Parameters<typeof priceFor>[1],
): CostSummary {
  let usd = 0;
  const unpriced = new Set<string>();
  for (const x of sessions) {
    if (!x.usage) continue;
    const key = modelKey(x.providerId, x.modelId);
    const price = priceFor(key, overrides);
    if (price) usd += costOf(x.usage, price);
    else unpriced.add(key);
  }
  return { usd, unpriced: [...unpriced] };
}
