import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processVideo, validateProbe, cleanupVideoResult, verifyVideoResultIntegrity, runProcess } from "../workers/video-processor/processor.mjs";

const jobId = "2f1e7a44-1e0a-4e8b-9e3b-2a7c44b7d102";
const validProbe = {
  format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "12.5" },
  streams: [{ codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p", width: 1280, height: 720, avg_frame_rate: "30/1", duration: "12.5" }],
};

test("probe policy accepts supported MP4 and returns bounded metadata", () => {
  assert.deepEqual(validateProbe(validProbe, { extension: ".mp4" }), {
    duration: 12.5, width: 1280, height: 720, frameRate: 30, hasAudio: false,
  });
});

test("probe policy rejects extra streams, excessive duration, dimensions and frame rate", () => {
  assert.throws(() => validateProbe({ ...validProbe, streams: [...validProbe.streams, { codec_type: "subtitle" }] }, { extension: ".mp4" }), /UNSUPPORTED_STREAM_LAYOUT/);
  assert.throws(() => validateProbe({ ...validProbe, format: { format_name: "mp4", duration: "31" }, streams: [{ ...validProbe.streams[0], duration: "31" }] }, { extension: ".mp4" }), /DURATION_LIMIT/);
  assert.throws(() => validateProbe({ ...validProbe, streams: [{ ...validProbe.streams[0], width: 3840 }] }, { extension: ".mp4" }), /DIMENSION_LIMIT/);
  assert.throws(() => validateProbe({ ...validProbe, streams: [{ ...validProbe.streams[0], avg_frame_rate: "60/1" }] }, { extension: ".mp4" }), /FRAME_RATE_LIMIT/);
  assert.throws(() => validateProbe({ ...validProbe, streams: [{ ...validProbe.streams[0], codec_name: "prores" }] }, { extension: ".mp4" }), /UNSUPPORTED_VIDEO_CODEC/);
  assert.throws(() => validateProbe({ ...validProbe, format: { format_name: "matroska,webm", duration: "12.5" }, streams: [{ ...validProbe.streams[0], codec_name: "h264" }] }, { extension: ".webm" }), /UNSUPPORTED_VIDEO_CODEC/);
  assert.throws(() => validateProbe({ ...validProbe, streams: [{ ...validProbe.streams[0], disposition: { attached_pic: 1 } }] }, { extension: ".mp4" }), /UNSUPPORTED_ATTACHED_PICTURE/);
});

test("worker rejects invalid job identifiers, unsupported extension and missing poster sanitizer", async () => {
  await assert.rejects(processVideo({ inputPath: "/tmp/anything.mp4", jobId: "unsafe", sanitizePoster() {} }), /INVALID_JOB_ID/);
  await assert.rejects(processVideo({ inputPath: "/tmp/anything.mov", jobId, sanitizePoster() {} }), /UNSUPPORTED_EXTENSION/);
  await assert.rejects(processVideo({ inputPath: "/tmp/anything.mp4", jobId }), /POSTER_SANITIZER_REQUIRED/);
});

test("worker runs fixed argument arrays, re-probes output and requires sanitized poster", async () => {
  const root = await mkdtemp(join(tmpdir(), "kbb-worker-test-"));
  const source = join(root, "sample.mp4");
  await writeFile(source, Buffer.from("source"));
  const calls = [];
  const fakeRun = async (binary, args) => {
    calls.push({ binary, args });
    if (binary === "ffprobe") return { stdout: Buffer.from(JSON.stringify(validProbe)) };
    await writeFile(args.at(-1), Buffer.from(args.at(-1).includes("normalized.mp4") ? "normalized-video" : "raw-poster"));
    return { stdout: Buffer.alloc(0) };
  };
  try {
    const result = await processVideo({
      inputPath: source, jobId, workRoot: root, run: fakeRun,
      sanitizePoster: async (input, output) => {
        assert.equal(input.endsWith("poster-raw.jpg"), true);
        await writeFile(output, Buffer.from("sanitized-webp"));
      },
    });
    assert.equal(result.workerProfile, "kbb-h264-aac-v1");
    assert.equal(result.outputBytes, Buffer.byteLength("normalized-video"));
    assert.equal(result.posterBytes, Buffer.byteLength("sanitized-webp"));
    assert.equal(result.outputSha256, createHash("sha256").update("normalized-video").digest("hex"));
    assert.equal(result.posterSha256, createHash("sha256").update("sanitized-webp").digest("hex"));
    assert.match(result.outputSha256, /^[0-9a-f]{64}$/);
    assert.match(result.posterSha256, /^[0-9a-f]{64}$/);
    assert.equal(await verifyVideoResultIntegrity(result), true);
    await writeFile(result.outputPath, Buffer.from("tampered-video"));
    await assert.rejects(verifyVideoResultIntegrity(result), /DERIVATIVE_INTEGRITY_MISMATCH/);
    await writeFile(result.outputPath, Buffer.from("normalized-video"));
    assert.equal(await verifyVideoResultIntegrity(result), true);
    assert.equal(calls.filter(call => call.binary === "ffprobe").length, 2);
    const inputProbe = calls.find(call => call.binary === "ffprobe");
    assert.notEqual(inputProbe.args.at(-1), source);
    assert.ok(inputProbe.args.at(-1).includes("kbb-video-"));
    const transcode = calls.find(call => call.binary === "ffmpeg" && call.args.at(-1).endsWith("normalized.mp4"));
    assert.ok(transcode.args.includes("-map_metadata"));
    assert.ok(transcode.args.includes("-map_chapters"));
    assert.ok(transcode.args.includes("-sn"));
    const unexpectedPath = result.outputPath.replace(/normalized\.mp4$/, "unexpected.tmp");
    await writeFile(unexpectedPath, "must not be recursively deleted");
    await assert.rejects(cleanupVideoResult(result), /UNEXPECTED_WORK_DIRECTORY_CONTENT/);
    assert.equal(await readFile(unexpectedPath, "utf8"), "must not be recursively deleted");
    await rm(unexpectedPath);
    await cleanupVideoResult(result);
    await assert.rejects(readFile(result.outputPath));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cleanup rejects fabricated results even when paths look worker-generated", async () => {
  await assert.rejects(cleanupVideoResult({
    outputPath: "/tmp/kbb-video-fabricated/normalized.mp4",
    posterPath: "/tmp/kbb-video-fabricated/poster-sanitized.webp",
  }), /INVALID_WORK_DIRECTORY/);
});

test("cleanup rejects paths outside the exact worker-owned output pair", async () => {
  await assert.rejects(cleanupVideoResult({ outputPath: "/tmp/kbb-video-test/not-normalized.mp4", posterPath: "/tmp/kbb-video-test/poster-sanitized.webp" }), /INVALID_WORK_DIRECTORY/);
  await assert.rejects(cleanupVideoResult({ outputPath: "/tmp/kbb-video-test/normalized.mp4", posterPath: "/tmp/other-video/poster-sanitized.webp" }), /INVALID_WORK_DIRECTORY/);
});

test("worker rejects a symlink source before invoking media tools", async () => {
  const root = await mkdtemp(join(tmpdir(), "kbb-worker-link-"));
  const real = join(root, "real.mp4");
  const link = join(root, "link.mp4");
  await writeFile(real, "source");
  await symlink(real, link);
  let invoked = false;
  try {
    await assert.rejects(processVideo({
      inputPath: link, jobId, workRoot: root,
      run: async () => { invoked = true; return { stdout: Buffer.alloc(0) }; },
      sanitizePoster() {},
    }), /INVALID_SOURCE_FILE/);
    assert.equal(invoked, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("process runner waits for killed child exit before rejecting output overflow", async () => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  let childClosed = false;
  let killSignal;
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = signal => {
      killSignal = signal;
      setTimeout(() => {
        childClosed = true;
        child.emit("close", null, "SIGKILL");
      }, 20);
      return true;
    };
    queueMicrotask(() => child.stdout.write(Buffer.alloc(8)));
    return child;
  };
  await assert.rejects(
    runProcess("fake-ffmpeg", [], { timeoutMs: 1000, maxBuffer: 4, spawn }),
    /PROCESS_OUTPUT_LIMIT/,
  );
  assert.equal(killSignal, "SIGKILL");
  assert.equal(childClosed, true);
});

test("process runner waits for killed child exit after timeout", async () => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  let childClosed = false;
  let killSignal;
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = signal => {
      killSignal = signal;
      setTimeout(() => {
        childClosed = true;
        child.emit("close", null, "SIGKILL");
      }, 20);
      return true;
    };
    return child;
  };
  await assert.rejects(
    runProcess("fake-ffmpeg", [], { timeoutMs: 10, maxBuffer: 4, spawn }),
    /PROCESS_TIMEOUT/,
  );
  assert.equal(killSignal, "SIGKILL");
  assert.equal(childClosed, true);
});

test("process runner maps spawn failures to a stable error", async () => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => true;
    queueMicrotask(() => child.emit("error", new Error("host detail must not leak")));
    return child;
  };
  await assert.rejects(
    runProcess("missing-binary", [], { timeoutMs: 1000, spawn }),
    error => error.message === "PROCESS_START_FAILED",
  );
});

test("process runner maps non-zero child exit to a stable error", async () => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => true;
    queueMicrotask(() => child.emit("close", 7, null));
    return child;
  };
  await assert.rejects(
    runProcess("fake-ffmpeg", [], { timeoutMs: 1000, spawn }),
    error => error.message === "PROCESS_FAILED",
  );
});
