import { getMediaKind } from "./validation.js";
import { normalizeImageForUpload } from "./image-normalization.js";
import { inspectMediaSignature } from "./inspect-media-signature.js";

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
    // Real browser File/Blob objects expose slice(); tiny plain-object test
    // doubles intentionally bypass byte inspection.
    if (typeof sourceFile?.slice === "function") {
      let signature;
      try {
        signature = await inspectMediaSignature(sourceFile);
      } catch {
        statuses.push(Object.freeze({
          sourceName: sourceFile.name ?? "",
          status: "unsupported",
          file: null,
          reason: "media_signature_inspection_failed",
        }));
        continue;
      }
      if (!signature.valid) {
        statuses.push(Object.freeze({
          sourceName: sourceFile.name ?? "",
          status: "unsupported",
          file: null,
          reason: signature.reason,
        }));
        continue;
      }
    }
    const kind = getMediaKind(sourceFile);
    if (kind === "video") {
      const extension = String(sourceFile?.name ?? "").split(".").pop()?.toLowerCase();
      const mime = String(sourceFile?.type ?? "").toLowerCase();
      const canonicalVideo = (extension === "mp4" && (!mime || mime === "video/mp4"))
        || (extension === "webm" && (!mime || mime === "video/webm"));
      if (canonicalVideo) prepared.push(sourceFile);
      statuses.push(Object.freeze({
        sourceName: sourceFile.name ?? "",
        status: canonicalVideo ? "video_ready" : "conversion_required",
        file: sourceFile,
        reason: canonicalVideo ? null : "video_transcode_required",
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
    ready: statuses.every((item) => item.status === "ready" || item.status === "converted" || item.status === "video_ready"),
  });
}
