import { spawn as nodeSpawn } from "node:child_process";
import { constants, createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, open, stat, lstat, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";

export const VIDEO_LIMITS = Object.freeze({
  maxInputBytes: 50 * 1024 * 1024,
  maxOutputBytes: 25 * 1024 * 1024,
  maxDurationSeconds: 30,
  maxWidth: 1920,
  maxHeight: 1080,
  maxFrameRate: 30,
  probeTimeoutMs: 10_000,
  transcodeTimeoutMs: 90_000,
  maxProbeBytes: 1024 * 1024,
});

const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm"]);
const cleanupDirectories = new WeakMap();
const VIDEO_CODECS_BY_EXTENSION = Object.freeze({
  ".mp4": new Set(["h264", "hevc", "mpeg4", "av1"]),
  ".webm": new Set(["vp8", "vp9", "av1"]),
});

export function runProcess(binary, args, { timeoutMs, maxBuffer = 1024 * 1024, spawn = nodeSpawn }) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let terminalError = null;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolvePromise(value);
    };
    const stop = error => {
      if (settled || terminalError) return;
      terminalError = error;
      try {
        child.kill("SIGKILL");
      } catch {
        finish(error);
      }
    };
    const timer = setTimeout(() => stop(new Error("PROCESS_TIMEOUT")), timeoutMs);
    child.stdout.on("data", chunk => {
      if (terminalError) return;
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxBuffer) stop(new Error("PROCESS_OUTPUT_LIMIT"));
      else stdout.push(chunk);
    });
    child.stderr.on("data", chunk => {
      if (terminalError) return;
      stderrBytes += chunk.length;
      if (stderrBytes > maxBuffer) stop(new Error("PROCESS_OUTPUT_LIMIT"));
      else stderr.push(chunk);
    });
    child.on("error", () => finish(terminalError ?? new Error("PROCESS_START_FAILED")));
    child.on("close", code => {
      if (terminalError) return finish(terminalError);
      if (code !== 0) return finish(new Error("PROCESS_FAILED"));
      finish(null, { stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) });
    });
  });
}

async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function parseRate(value) {
  if (typeof value !== "string") return NaN;
  const [numerator, denominator = "1"] = value.split("/");
  const n = Number(numerator);
  const d = Number(denominator);
  return Number.isFinite(n) && Number.isFinite(d) && d > 0 ? n / d : NaN;
}

function safeProbe(raw) {
  let data;
  try {
    data = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("INVALID_PROBE_OUTPUT");
  }
  if (!data || !Array.isArray(data.streams) || !data.format) throw new Error("INVALID_PROBE_OUTPUT");
  return data;
}

export function validateProbe(probe, { extension, maxDurationSeconds = VIDEO_LIMITS.maxDurationSeconds } = {}) {
  const formatNames = String(probe.format.format_name ?? "").split(",");
  if (extension === ".mp4" && !formatNames.includes("mp4")) throw new Error("UNSUPPORTED_CONTAINER");
  if (extension === ".webm" && !formatNames.includes("webm")) throw new Error("UNSUPPORTED_CONTAINER");

  const streams = probe.streams;
  const videos = streams.filter(stream => stream.codec_type === "video");
  const audios = streams.filter(stream => stream.codec_type === "audio");
  if (videos.length !== 1 || audios.length > 1 || streams.length !== videos.length + audios.length) {
    throw new Error("UNSUPPORTED_STREAM_LAYOUT");
  }

  const video = videos[0];
  const duration = Number(video.duration ?? probe.format.duration);
  const width = Number(video.width);
  const height = Number(video.height);
  const frameRate = parseRate(video.avg_frame_rate) || parseRate(video.r_frame_rate);
  if (!VIDEO_CODECS_BY_EXTENSION[extension]?.has(video.codec_name)) throw new Error("UNSUPPORTED_VIDEO_CODEC");
  if (video.disposition?.attached_pic === 1) throw new Error("UNSUPPORTED_ATTACHED_PICTURE");
  if (!Number.isFinite(duration) || duration <= 0 || duration > maxDurationSeconds) throw new Error("DURATION_LIMIT");
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > VIDEO_LIMITS.maxWidth || height > VIDEO_LIMITS.maxHeight) throw new Error("DIMENSION_LIMIT");
  if (!Number.isFinite(frameRate) || frameRate <= 0 || frameRate > VIDEO_LIMITS.maxFrameRate) {
    throw new Error("FRAME_RATE_LIMIT");
  }
  if (audios.length === 1 && !["aac", "opus", "vorbis", "mp3"].includes(audios[0].codec_name)) {
    throw new Error("UNSUPPORTED_AUDIO_CODEC");
  }
  return { duration, width, height, frameRate, hasAudio: audios.length === 1 };
}

async function copySourceIntoWorkdir(inputPath, destinationPath, maxInputBytes) {
  let sourceHandle;
  let destinationHandle;
  try {
    sourceHandle = await open(resolve(inputPath), constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    throw new Error("INVALID_SOURCE_FILE");
  }
  try {
    const initial = await sourceHandle.stat();
    if (!initial.isFile()) throw new Error("INVALID_SOURCE_FILE");
    if (initial.size < 1 || initial.size > maxInputBytes) throw new Error("INPUT_SIZE_LIMIT");
    destinationHandle = await open(destinationPath, "wx", 0o400);
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let copied = 0;
    while (true) {
      const { bytesRead } = await sourceHandle.read(buffer, 0, buffer.length, copied);
      if (bytesRead === 0) break;
      copied += bytesRead;
      if (copied > maxInputBytes) throw new Error("INPUT_SIZE_LIMIT");
      let written = 0;
      while (written < bytesRead) {
        const result = await destinationHandle.write(buffer, written, bytesRead - written, copied - bytesRead + written);
        if (result.bytesWritten < 1) throw new Error("SOURCE_COPY_FAILED");
        written += result.bytesWritten;
      }
    }
    const finalInfo = await sourceHandle.stat();
    if (copied !== initial.size || finalInfo.size !== initial.size) {
      throw new Error("INPUT_CHANGED_DURING_COPY");
    }
    await destinationHandle.sync();
    return { path: destinationPath, size: copied };
  } finally {
    await destinationHandle?.close().catch(() => {});
    await sourceHandle.close().catch(() => {});
  }
}

export async function processVideo({
  inputPath,
  jobId,
  workRoot = tmpdir(),
  ffprobePath = "ffprobe",
  ffmpegPath = "ffmpeg",
  run = runProcess,
  sanitizePoster,
  limits = VIDEO_LIMITS,
}) {
  if (!JOB_ID.test(jobId ?? "")) throw new Error("INVALID_JOB_ID");
  if (typeof sanitizePoster !== "function") throw new Error("POSTER_SANITIZER_REQUIRED");
  const extension = extname(basename(inputPath ?? "")).toLowerCase();
  if (!VIDEO_EXTENSIONS.has(extension)) throw new Error("UNSUPPORTED_EXTENSION");
  await mkdir(workRoot, { recursive: true });
  const directory = await mkdtemp(join(workRoot, "kbb-video-"));
  const isolatedInputPath = join(directory, `source${extension}`);
  const outputPath = join(directory, "normalized.mp4");
  const posterRawPath = join(directory, "poster-raw.jpg");
  const posterPath = join(directory, "poster-sanitized.webp");

  try {
    const source = await copySourceIntoWorkdir(inputPath, isolatedInputPath, limits.maxInputBytes);
    const probeResult = await run(ffprobePath, [
      "-v", "error", "-protocol_whitelist", "file,pipe",
      "-show_format", "-show_streams", "-of", "json", source.path,
    ], { timeoutMs: limits.probeTimeoutMs, maxBuffer: limits.maxProbeBytes });
    const inputProbe = safeProbe(probeResult.stdout);
    const inputInfo = validateProbe(inputProbe, { extension, maxDurationSeconds: limits.maxDurationSeconds });

    const transcodeArgs = [
      "-nostdin", "-hide_banner", "-v", "error", "-xerror",
      "-protocol_whitelist", "file,pipe", "-i", source.path,
      "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn",
      "-map_metadata", "-1", "-map_chapters", "-1",
      "-vf", "scale='min(1920,iw)':'min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p",
      ...(inputInfo.hasAudio ? ["-c:a", "aac", "-b:a", "96k"] : ["-an"]),
      "-movflags", "+faststart", "-f", "mp4", "-y", outputPath,
    ];
    await run(ffmpegPath, transcodeArgs, { timeoutMs: limits.transcodeTimeoutMs, maxBuffer: limits.maxProbeBytes });

    const outputInfo = await stat(outputPath).catch(() => null);
    if (!outputInfo?.isFile() || outputInfo.size < 1 || outputInfo.size > limits.maxOutputBytes) {
      throw new Error("OUTPUT_SIZE_LIMIT");
    }
    const outputProbeResult = await run(ffprobePath, [
      "-v", "error", "-protocol_whitelist", "file,pipe",
      "-show_format", "-show_streams", "-of", "json", outputPath,
    ], { timeoutMs: limits.probeTimeoutMs, maxBuffer: limits.maxProbeBytes });
    const outputProbe = safeProbe(outputProbeResult.stdout);
    const outputStreams = outputProbe.streams;
    const outputVideo = outputStreams.filter(stream => stream.codec_type === "video");
    const outputAudio = outputStreams.filter(stream => stream.codec_type === "audio");
    if (outputProbe.format.format_name !== "mov,mp4,m4a,3gp,3g2,mj2" &&
        !String(outputProbe.format.format_name).split(",").includes("mp4")) throw new Error("OUTPUT_CONTAINER_INVALID");
    if (outputVideo.length !== 1 || outputVideo[0].codec_name !== "h264" ||
        outputVideo[0].pix_fmt !== "yuv420p" || outputStreams.length !== outputVideo.length + outputAudio.length ||
        outputAudio.length > 1 || (inputInfo.hasAudio && (outputAudio.length !== 1 || outputAudio[0].codec_name !== "aac")) ||
        (!inputInfo.hasAudio && outputAudio.length !== 0)) throw new Error("OUTPUT_STREAM_INVALID");
    const outputValidated = validateProbe(outputProbe, { extension: ".mp4", maxDurationSeconds: limits.maxDurationSeconds });
    if (Math.abs(outputValidated.duration - inputInfo.duration) > 1) throw new Error("OUTPUT_DURATION_MISMATCH");

    await run(ffmpegPath, [
      "-nostdin", "-hide_banner", "-v", "error", "-protocol_whitelist", "file,pipe",
      "-ss", "0.5", "-i", outputPath, "-frames:v", "1", "-map_metadata", "-1",
      "-vf", "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease",
      "-f", "image2", "-vcodec", "mjpeg", "-y", posterRawPath,
    ], { timeoutMs: limits.probeTimeoutMs, maxBuffer: limits.maxProbeBytes });
    await sanitizePoster(posterRawPath, posterPath);
    const posterInfo = await stat(posterPath).catch(() => null);
    if (!posterInfo?.isFile() || posterInfo.size < 1 || posterInfo.size > 2 * 1024 * 1024) {
      throw new Error("POSTER_SANITIZATION_FAILED");
    }

    const result = {
      jobId,
      outputPath,
      posterPath,
      outputBytes: outputInfo.size,
      posterBytes: posterInfo.size,
      outputSha256: await sha256File(outputPath),
      posterSha256: await sha256File(posterPath),
      sourceBytes: source.size,
      durationSeconds: outputValidated.duration,
      width: outputValidated.width,
      height: outputValidated.height,
      frameRate: outputValidated.frameRate,
      hasAudio: outputValidated.hasAudio,
      workerProfile: "kbb-h264-aac-v1",
    };
    cleanupDirectories.set(result, directory);
    return result;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export async function verifyVideoResultIntegrity(result) {
  const directory = cleanupDirectories.get(result);
  if (!directory || !result?.outputPath || !result?.posterPath ||
      !/^[0-9a-f]{64}$/.test(result.outputSha256 ?? "") ||
      !/^[0-9a-f]{64}$/.test(result.posterSha256 ?? "") ||
      !Number.isSafeInteger(result.outputBytes) || !Number.isSafeInteger(result.posterBytes)) {
    throw new Error("INVALID_WORK_DIRECTORY");
  }
  const parent = resolve(directory);
  if (resolve(result.outputPath) !== join(parent, "normalized.mp4") ||
      resolve(result.posterPath) !== join(parent, "poster-sanitized.webp")) {
    throw new Error("INVALID_WORK_DIRECTORY");
  }
  const [outputInfo, posterInfo, outputHash, posterHash] = await Promise.all([
    stat(result.outputPath), stat(result.posterPath),
    sha256File(result.outputPath), sha256File(result.posterPath),
  ]);
  if (!outputInfo.isFile() || !posterInfo.isFile() ||
      outputInfo.size !== result.outputBytes || posterInfo.size !== result.posterBytes ||
      outputHash !== result.outputSha256 || posterHash !== result.posterSha256) {
    throw new Error("DERIVATIVE_INTEGRITY_MISMATCH");
  }
  return true;
}

export async function cleanupVideoResult(result) {
  const directory = cleanupDirectories.get(result);
  if (!directory || !result?.outputPath || !result?.posterPath) {
    throw new Error("INVALID_WORK_DIRECTORY");
  }
  const parent = resolve(directory);
  const output = resolve(result.outputPath);
  const poster = resolve(result.posterPath);
  if (output !== join(parent, "normalized.mp4") ||
      poster !== join(parent, "poster-sanitized.webp") ||
      !basename(parent).startsWith("kbb-video-")) {
    throw new Error("INVALID_WORK_DIRECTORY");
  }

  const directoryInfo = await lstat(parent).catch(error =>
    error.code === "ENOENT" ? null : Promise.reject(error)
  );
  if (!directoryInfo) return;
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw new Error("INVALID_WORK_DIRECTORY");
  }

  const entries = await readdir(parent, { withFileTypes: true });
  const allowedNames = new Set([
    "source.mp4",
    "source.webm",
    "normalized.mp4",
    "poster-raw.jpg",
    "poster-sanitized.webp",
  ]);
  if (entries.length !== 4 ||
      entries.some(entry => !allowedNames.has(entry.name) || !entry.isFile()) ||
      entries.filter(entry => entry.name === "source.mp4" || entry.name === "source.webm").length !== 1 ||
      !entries.some(entry => entry.name === "normalized.mp4") ||
      !entries.some(entry => entry.name === "poster-raw.jpg") ||
      !entries.some(entry => entry.name === "poster-sanitized.webp")) {
    throw new Error("UNEXPECTED_WORK_DIRECTORY_CONTENT");
  }

  await rm(parent, { recursive: true, force: false });
}
