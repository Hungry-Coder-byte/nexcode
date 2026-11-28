import { Box, Text, useInput } from 'ink';
import { useState } from 'react';

export interface SelectItem<T> {
  label: string;
  value: T;
  hint?: string | undefined;
  disabled?: boolean | undefined;
}

export interface SelectListProps<T> {
  title: string;
  items: SelectItem<T>[];
  onSelect: (value: T) => void;
  onCancel?: () => void;
  initialIndex?: number;
  limit?: number;
}

/** Keyboard-driven list: ↑/↓ (or j/k) to move, Enter to choose, Esc to cancel. */
export function SelectList<T>({
  title,
  items,
  onSelect,
  onCancel,
  initialIndex = 0,
  limit = 12,
}: SelectListProps<T>) {
  const firstEnabled = Math.max(
    0,
    items.findIndex((i) => !i.disabled),
  );
  const [index, setIndex] = useState(
    items[initialIndex] && !items[initialIndex].disabled ? initialIndex : firstEnabled,
  );
  const move = (delta: number): void => {
    if (items.length === 0) return;
    let next = index;
    for (let n = 0; n < items.length; n++) {
      next = (next + delta + items.length) % items.length;
      if (!items[next]?.disabled) break;
    }
    setIndex(next);
  };
  useInput((input, key) => {
    if (key.upArrow || input === 'k') move(-1);
    else if (key.downArrow || input === 'j') move(1);
    else if (key.return) {
      const item = items[index];
      if (item && !item.disabled) onSelect(item.value);
    } else if (key.escape) onCancel?.();
  });
  const start = Math.max(0, Math.min(index - Math.floor(limit / 2), items.length - limit));
  const visible = items.slice(start, start + limit);
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
      <Text bold>{title}</Text>
      {items.length === 0 && <Text dimColor>(nothing to choose)</Text>}
      {visible.map((item, i) => {
        const selected = start + i === index;
        return (
          <Text key={`${item.label}-${String(start + i)}`} dimColor={item.disabled ?? false}>
            <Text color={selected ? 'cyan' : undefined}>{selected ? '❯ ' : '  '}</Text>
            <Text bold={selected}>{item.label}</Text>
            {item.hint ? <Text dimColor>{`  ${item.hint}`}</Text> : null}
          </Text>
        );
      })}
      {items.length > limit && (
        <Text dimColor>{`${String(index + 1)}/${String(items.length)}`}</Text>
      )}
      <Text dimColor>↑/↓ to move · Enter to select{onCancel ? ' · Esc to cancel' : ''}</Text>
    </Box>
  );
}
