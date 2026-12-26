/**
 * Cancel queued media when the active local-draft account scope changes.
 * Marking entries cancelled also makes in-flight preparation discard its result.
 */
export function cancelMediaQueueEntries(entries) {
  if (!Array.isArray(entries)) {
    throw new TypeError("Media queue entries must be an array.");
  }
  for (const entry of entries) {
    if (entry && typeof entry === "object") entry.cancelled = true;
  }
  return [];
}
