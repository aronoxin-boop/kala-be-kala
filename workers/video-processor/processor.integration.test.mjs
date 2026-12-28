import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, stat, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processVideo, cleanupVideoResult } from "./processor.mjs";

const enabled = process.env.KBB_FFMPEG_INTEGRATION === "1";
const jobId = "2f1e7a44-1e0a-4e8b-9e3b-2a7c44b7d102";

function command(binary, args) {
  const result = spawnSync(binary, args, { encoding: "utf8", timeout: 120_000 });
  if (result.error || result.status !== 0) {
    throw new Error(`COMMAND_FAILED:${binary}:${result.stderr ?? result.error?.message ?? result.status}`);
  }
  return result.stdout;
}

async function sanitizePoster(input, output) {
  command("ffmpeg", [
    "-nostdin", "-hide_banner", "-v", "error", "-i", input,
    "-frames:v", "1", "-map_metadata", "-1", "-c:v", "libwebp", "-y", output,
  ]);
}

test("real FFmpeg transcodes a generated MP4, validates derivatives and decodes output", { skip: !enabled }, async () => {
  const root = await mkdtemp(join(tmpdir(), "kbb-video-real-"));
  const source = join(root, "fixture.mp4");
  let result;
  try {
    command("ffmpeg", [
      "-nostdin", "-hide_banner", "-v", "error", "-f", "lavfi",
      "-i", "testsrc2=size=640x360:rate=24",
      "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000",
      "-t", "4", "-c:v", "libx264", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", "-y", source,
    ]);
    const sourceInfo = await stat(source);
    assert.ok(sourceInfo.size > 0 && sourceInfo.size < 50 * 1024 * 1024);

    result = await processVideo({
      inputPath: source,
      jobId,
      workRoot: root,
      sanitizePoster,
    });

    assert.equal(result.workerProfile, "kbb-h264-aac-v1");
    assert.equal(result.hasAudio, true);
    assert.ok(result.durationSeconds > 3.8 && result.durationSeconds < 4.2);
    assert.ok(result.outputBytes > 0 && result.outputBytes <= 25 * 1024 * 1024);
    assert.ok(result.posterBytes > 0 && result.posterBytes <= 2 * 1024 * 1024);

    const probe = JSON.parse(command("ffprobe", [
      "-v", "error", "-show_format", "-show_streams", "-of", "json", result.outputPath,
    ]));
    const video = probe.streams.find(stream => stream.codec_type === "video");
    const audio = probe.streams.find(stream => stream.codec_type === "audio");
    assert.equal(video.codec_name, "h264");
    assert.equal(video.pix_fmt, "yuv420p");
    assert.equal(audio.codec_name, "aac");

    command("ffmpeg", ["-nostdin", "-hide_banner", "-v", "error", "-i", result.outputPath, "-f", "null", "-"]);
  } finally {
    if (result) await cleanupVideoResult(result);
    await rm(root, { recursive: true, force: true });
  }
});

test("real FFmpeg transcodes a generated WebM VP9/Opus file to the normalized MP4 profile", { skip: !enabled }, async () => {
  const root = await mkdtemp(join(tmpdir(), "kbb-video-webm-"));
  const source = join(root, "fixture.webm");
  let result;
  try {
    command("ffmpeg", [
      "-nostdin", "-hide_banner", "-v", "error", "-f", "lavfi",
      "-i", "testsrc2=size=320x180:rate=12",
      "-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000",
      "-t", "3", "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8",
      "-row-mt", "1", "-threads", "2", "-b:v", "350k",
      "-c:a", "libopus", "-b:a", "48k", "-y", source,
    ]);
    const sourceInfo = await stat(source);
    assert.ok(sourceInfo.size > 0 && sourceInfo.size < 50 * 1024 * 1024);
    const sourceProbe = JSON.parse(command("ffprobe", [
      "-v", "error", "-show_format", "-show_streams", "-of", "json", source,
    ]));
    assert.ok(sourceProbe.format.format_name.split(",").includes("webm"));
    assert.equal(sourceProbe.streams.find(stream => stream.codec_type === "video")?.codec_name, "vp9");
    assert.equal(sourceProbe.streams.find(stream => stream.codec_type === "audio")?.codec_name, "opus");

    result = await processVideo({
      inputPath: source,
      jobId: "3a2f8e71-5b64-4a2d-9c31-6f7e8d9a0b12",
      workRoot: root,
      sanitizePoster,
    });

    assert.equal(result.workerProfile, "kbb-h264-aac-v1");
    assert.equal(result.hasAudio, true);
    assert.ok(result.durationSeconds > 2.8 && result.durationSeconds < 3.2);
    assert.ok(result.outputBytes > 0 && result.outputBytes <= 25 * 1024 * 1024);
    assert.ok(result.posterBytes > 0 && result.posterBytes <= 2 * 1024 * 1024);

    const probe = JSON.parse(command("ffprobe", [
      "-v", "error", "-show_format", "-show_streams", "-of", "json", result.outputPath,
    ]));
    const video = probe.streams.find(stream => stream.codec_type === "video");
    const audio = probe.streams.find(stream => stream.codec_type === "audio");
    assert.equal(video.codec_name, "h264");
    assert.equal(video.pix_fmt, "yuv420p");
    assert.equal(audio.codec_name, "aac");
    command("ffmpeg", ["-nostdin", "-hide_banner", "-v", "error", "-i", result.outputPath, "-f", "null", "-"]);
  } finally {
    if (result) await cleanupVideoResult(result);
    await rm(root, { recursive: true, force: true });
  }
});



test("real FFmpeg preserves silent video without inventing an audio stream", { skip: !enabled }, async () => {
  const root = await mkdtemp(join(tmpdir(), "kbb-video-silent-"));
  const source = join(root, "silent.mp4");
  let result;
  try {
    command("ffmpeg", [
      "-nostdin", "-hide_banner", "-v", "error", "-f", "lavfi",
      "-i", "testsrc2=size=320x180:rate=15", "-t", "2",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an", "-y", source,
    ]);
    result = await processVideo({
      inputPath: source,
      jobId: "5c2d9e71-3a4b-4f82-9c16-7d8e0a1b2c63",
      workRoot: root,
      sanitizePoster,
    });
    assert.equal(result.hasAudio, false);
    const probe = JSON.parse(command("ffprobe", [
      "-v", "error", "-show_format", "-show_streams", "-of", "json", result.outputPath,
    ]));
    assert.equal(probe.streams.filter(stream => stream.codec_type === "video").length, 1);
    assert.equal(probe.streams.filter(stream => stream.codec_type === "audio").length, 0);
    command("ffmpeg", ["-nostdin", "-hide_banner", "-v", "error", "-i", result.outputPath, "-f", "null", "-"]);
  } finally {
    if (result) await cleanupVideoResult(result);
    await rm(root, { recursive: true, force: true });
  }
});



test("oversized sparse input is rejected before media probing and cleaned up", { skip: !enabled }, async () => {
  const root = await mkdtemp(join(tmpdir(), "kbb-video-oversize-"));
  const source = join(root, "oversized.mp4");
  try {
    const handle = await (await import("node:fs/promises")).open(source, "w");
    try { await handle.truncate(50 * 1024 * 1024 + 1); } finally { await handle.close(); }
    await assert.rejects(
      processVideo({ inputPath: source, jobId: "6d3e8a21-4b7c-4f91-8a2d-5e6f0b1c3d74", workRoot: root, sanitizePoster }),
      /INPUT_SIZE_LIMIT/,
    );
    assert.deepEqual((await readdir(root)).sort(), ["oversized.mp4"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("real FFmpeg duration above the 30-second limit is rejected and cleaned up", { skip: !enabled }, async () => {
  const root = await mkdtemp(join(tmpdir(), "kbb-video-duration-"));
  const source = join(root, "too-long.mp4");
  try {
    command("ffmpeg", [
      "-nostdin", "-hide_banner", "-v", "error", "-f", "lavfi",
      "-i", "color=c=black:s=320x180:r=1", "-t", "31",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-an", "-y", source,
    ]);
    await assert.rejects(
      processVideo({ inputPath: source, jobId: "7e4f9b32-5c8d-4a01-9b3e-6f7a1c2d4e85", workRoot: root, sanitizePoster }),
      /DURATION_LIMIT/,
    );
    assert.deepEqual((await readdir(root)).sort(), ["too-long.mp4"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("real FFmpeg source wider than 1920 pixels is rejected and cleaned up", { skip: !enabled }, async () => {
  const root = await mkdtemp(join(tmpdir(), "kbb-video-dimensions-"));
  const source = join(root, "too-wide.mp4");
  try {
    command("ffmpeg", [
      "-nostdin", "-hide_banner", "-v", "error", "-f", "lavfi",
      "-i", "color=c=black:s=1922x180:r=1", "-t", "1",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-an", "-y", source,
    ]);
    await assert.rejects(
      processVideo({ inputPath: source, jobId: "8f5a0c43-6d9e-4b12-8c4f-7a8b2d3e5f96", workRoot: root, sanitizePoster }),
      /DIMENSION_LIMIT/,
    );
    assert.deepEqual((await readdir(root)).sort(), ["too-wide.mp4"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});



test("real FFmpeg source above 30 fps is rejected and cleaned up", { skip: !enabled }, async () => {
  const root = await mkdtemp(join(tmpdir(), "kbb-video-framerate-"));
  const source = join(root, "too-fast.mp4");
  try {
    command("ffmpeg", [
      "-nostdin", "-hide_banner", "-v", "error", "-f", "lavfi",
      "-i", "color=c=black:s=320x180:r=31", "-t", "1",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-an", "-y", source,
    ]);
    await assert.rejects(
      processVideo({
        inputPath: source,
        jobId: "9a6b1d54-7e0f-4c23-9d5a-8b2c3e4f6a17",
        workRoot: root,
        sanitizePoster,
      }),
      /FRAME_RATE_LIMIT/,
    );
    assert.deepEqual((await readdir(root)).sort(), ["too-fast.mp4"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("malformed WebM is rejected and its isolated work directory is removed", { skip: !enabled }, async () => {
  const root = await mkdtemp(join(tmpdir(), "kbb-video-invalid-"));
  const source = join(root, "broken.webm");
  try {
    await writeFile(source, Buffer.from("not a WebM container: malformed media fixture"));
    await assert.rejects(
      processVideo({
        inputPath: source,
        jobId: "4b1f8d2a-7c3e-4a91-8d5f-2e6b9c0a1f73",
        workRoot: root,
        sanitizePoster,
      }),
    );
    assert.deepEqual((await readdir(root)).sort(), ["broken.webm"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
