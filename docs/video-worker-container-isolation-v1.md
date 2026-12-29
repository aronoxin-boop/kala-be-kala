# Video worker container isolation profile v1

## Scope

This is a reproducible **CI test harness**, not a production worker image or service. It packages the provider-neutral processor with its policy tests and a real FFmpeg integration test. There is still no HTTP endpoint, queue consumer, Supabase adapter, Storage adapter, or deployment entrypoint.

## Image inputs

- Base: official `node:22.24.0-bookworm-slim`, pinned to the multi-platform OCI index digest `sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e`.
- Node runtime: 22.24.0, inherited from that immutable image index.
- FFmpeg/ffprobe: Debian Bookworm package `7:5.1.9-0+deb12u1`, installed as an exact package version and checked at image build time.
- The base image digest is immutable. The Debian package version is exact, but the Debian repository metadata and transitive package repository state are not snapshot-pinned yet; this is not a byte-for-byte reproducible full OS build. A production lock must use a dated Debian snapshot or a separately built and attested FFmpeg artifact, then record the complete dependency closure and image digest.

## Runtime restrictions exercised by CI

The workflow starts the image with:

- no network namespace connectivity (`--network none`);
- read-only root filesystem;
- non-root UID/GID 1000;
- all Linux capabilities dropped;
- `no-new-privileges`;
- 64-process limit, 1 GiB memory limit, 2 CPU limit and 1024 file-descriptor limit;
- dedicated 128 MiB `/work` and 32 MiB `/tmp` tmpfs mounts with `noexec,nosuid,nodev`.

The worker must receive source media through a trusted adapter into a private, bounded workspace. Never provide user-controlled URLs, paths, FFmpeg arguments, credentials, or writable host mounts. The test command intentionally has no network access and uses only synthetic media.

## Important isolation boundary

A conventional OCI container shares the host kernel. These flags reduce privileges and resource exposure but do **not** make a general-purpose container a complete security boundary for hostile media decoders. Production processing of untrusted uploads should run in a dedicated disposable VM or a stronger sandbox runtime (for example, a separately evaluated microVM or gVisor/Kata profile), with no cloud credentials, no host sockets, no metadata-service route, strict seccomp/AppArmor policy, bounded scratch storage, and a one-job lifecycle. The final runtime must be validated on its actual hosting platform; CI flags alone are not proof of that deployment configuration.

## Build and run locally

From the repository root:

```sh
docker build --pull --file workers/video-processor/Dockerfile --tag kbb-video-worker-test:local .
docker run --rm \
  --network none --read-only --user 1000:1000 \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --pids-limit 64 --memory 1g --cpus 2 --ulimit nofile=1024:1024 \
  --tmpfs /work:rw,noexec,nosuid,nodev,size=128m,mode=700,uid=1000,gid=1000 \
  --tmpfs /tmp:rw,noexec,nosuid,nodev,size=32m,mode=700,uid=1000,gid=1000 \
  --env KBB_FFMPEG_INTEGRATION=1 kbb-video-worker-test:local
```

The tests generate synthetic MP4 and WebM (VP9/Opus) fixtures, transcode them, probe and decode normalized derivatives, verify silent-video handling, and reject malformed or over-limit input. The poster sanitizer in these tests remains a smoke-test callback, not the production image sanitizer.

## Not covered

- dated package-repository snapshot and complete dependency lock;
- production service entrypoint, queue leases, retries, idempotency, Storage/Auth adapters or secret handling;
- VM/microVM/gVisor/Kata isolation and hosting-provider enforcement;
- production poster sanitizer integration;
- real iOS/Android media fixtures and a broader malformed/adversarial media corpus;
- malformed/adversarial media corpus, fuzzing, crash containment and security review;
- deployment, monitoring, cleanup scheduler, backup/restore and staging acceptance.

Video publication remains disabled until these items and staging acceptance gates are complete.
