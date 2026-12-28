# syntax=docker/dockerfile:1.7
# Multi-platform OCI index digest for the official Node.js 22.24.0 Bookworm slim image.
ARG NODE_IMAGE=node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
FROM ${NODE_IMAGE}

ARG FFMPEG_DEB_VERSION=7:5.1.9-0+deb12u1

USER root
RUN apt-get update \
    && apt-get install --yes --no-install-recommends "ffmpeg=${FFMPEG_DEB_VERSION}" \
    && test "$(ffmpeg -version | sed -n '1p' | awk '{print $3}')" = "5.1.9-0+deb12u1" \
    && test "$(ffprobe -version | sed -n '1p' | awk '{print $3}')" = "5.1.9-0+deb12u1" \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node -m 0700 /app /app/workers/video-processor /app/tests /work

WORKDIR /app
COPY --chown=node:node workers/video-processor/processor.mjs ./workers/video-processor/processor.mjs
COPY --chown=node:node workers/video-processor/processor.integration.test.mjs ./workers/video-processor/processor.integration.test.mjs
COPY --chown=node:node tests/video-processor.test.mjs ./tests/video-processor.test.mjs

ENV NODE_ENV=production
ENV TMPDIR=/work
USER node

# This image is a CI isolation harness, not a deployed worker service.
CMD ["node", "--test", "/app/tests/video-processor.test.mjs", "/app/workers/video-processor/processor.integration.test.mjs"]
