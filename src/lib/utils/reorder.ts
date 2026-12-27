import type { DropPosition } from '../types/media';

export function computeReorderIndex(
  fromIndex: number,
  targetIndex: number,
  position: DropPosition,
  length: number
): number | null {
  if (length <= 1) return null;
  if (fromIndex < 0 || fromIndex >= length) return null;
  if (targetIndex < 0 || targetIndex >= length) return null;
  if (fromIndex === targetIndex) return null;

  let insertIndex = position === 'before' ? targetIndex : targetIndex + 1;
  if (fromIndex < insertIndex) {
    insertIndex -= 1;
  }
  const clamped = Math.max(0, Math.min(length - 1, insertIndex));
  return clamped === fromIndex ? null : clamped;
}

export function reorderItems<T>(
  items: readonly T[],
  fromIndex: number,
  targetIndex: number,
  position: DropPosition
): T[] {
  const nextIndex = computeReorderIndex(fromIndex, targetIndex, position, items.length);
  if (nextIndex === null) return [...items];

  const copy = [...items];
  const [moved] = copy.splice(fromIndex, 1);
  if (moved === undefined) return [...items];
  copy.splice(nextIndex, 0, moved);
  return copy;
}
