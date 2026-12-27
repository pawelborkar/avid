const TRACK_DRAG_SYMBOL = Symbol('aether-track-drag');

export interface TrackDragData {
  trackId: string;
  sourcePlaylistId: string;
  sourceIndex: number;
}

/**
 * Builds an unforgeable in-memory drag payload keyed by a private Symbol.
 * Unlike JSON strings on DataTransfer, external drops can never spoof this payload.
 */
export function createTrackDragData(data: TrackDragData): Record<string | symbol, unknown> {
  return {
    [TRACK_DRAG_SYMBOL]: true,
    trackId: data.trackId,
    sourcePlaylistId: data.sourcePlaylistId,
    sourceIndex: data.sourceIndex
  };
}

export function isTrackDragData(data: Record<string | symbol, unknown> | null | undefined): boolean {
  return Boolean(data && data[TRACK_DRAG_SYMBOL] === true);
}

export function extractTrackDragData(
  data: Record<string | symbol, unknown> | null | undefined
): TrackDragData | null {
  if (!isTrackDragData(data) || !data) return null;
  const trackId = data.trackId;
  const sourcePlaylistId = data.sourcePlaylistId;
  const sourceIndex = data.sourceIndex;
  if (
    typeof trackId !== 'string' ||
    !trackId ||
    typeof sourcePlaylistId !== 'string' ||
    !sourcePlaylistId ||
    typeof sourceIndex !== 'number' ||
    !Number.isInteger(sourceIndex) ||
    sourceIndex < 0
  ) {
    return null;
  }
  return { trackId, sourcePlaylistId, sourceIndex };
}
