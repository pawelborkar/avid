export function fisherYatesShuffle<T>(
  items: readonly T[],
  rng: () => number = Math.random
): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const current = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = current;
  }
  return copy;
}

export function buildShuffleOrder<T extends { id: string }>(
  items: readonly T[],
  pinnedTrackId?: string | null,
  rng: () => number = Math.random
): string[] {
  const ids = items.map((item) => item.id);
  if (pinnedTrackId && ids.includes(pinnedTrackId)) {
    const rest = ids.filter((id) => id !== pinnedTrackId);
    return [pinnedTrackId, ...fisherYatesShuffle(rest, rng)];
  }
  return fisherYatesShuffle(ids, rng);
}
