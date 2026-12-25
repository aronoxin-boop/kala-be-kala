import { getMediaKind } from "./validation.js";
import { normalizeImageForUpload } from "./image-normalization.js";

/**
 * Prepare selected media for a future upload. Videos remain unchanged; still
 * images are normalized when needed. Failed conversions are reported per-file
 * and are never silently passed through as if they were upload-ready.
 */
export async function prepareMediaSelection(files, options = {}) {
  const normalize = options.normalizeImage ?? normalizeImageForUpload;
  const prepared = [];
  const statuses = [];

  for (const sourceFile of Array.from(files ?? [])) {
    const kind = getMediaKind(sourceFile);
    if (kind === "video") {
      prepared.push(sourceFile);
      statuses.push(Object.freeze({
        sourceName: sourceFile.name ?? "",
        status: "video_ready",
        file: sourceFile,
      }));
      continue;
    }

    if (kind !== "image") {
      statuses.push(Object.freeze({
        sourceName: sourceFile?.name ?? "",
        status: "unsupported",
        file: null,
        reason: "unsupported_media_kind",
      }));
      continue;
    }

    try {
      const result = await normalize(sourceFile, options.normalizationOptions ?? {});
      prepared.push(result.file);
      statuses.push(Object.freeze({
        sourceName: sourceFile.name ?? "",
        status: result.converted ? "converted" : "ready",
        file: result.file,
      }));
    } catch (error) {
      statuses.push(Object.freeze({
        sourceName: sourceFile.name ?? "",
        status: "unsupported",
        file: null,
        reason: error instanceof Error ? error.message : "normalization_failed",
      }));
    }
  }

  return Object.freeze({
    files: Object.freeze(prepared),
    statuses: Object.freeze(statuses),
    ready: statuses.every((item) => item.status !== "unsupported"),
  });
}
