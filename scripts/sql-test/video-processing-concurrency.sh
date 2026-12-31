#!/usr/bin/env bash
set -euo pipefail
CONTAINER_ID="${POSTGRES_CONTAINER_ID:?POSTGRES_CONTAINER_ID is required}"
DB_ARGS=(-U postgres -d kala_test -v ON_ERROR_STOP=1)
JOB_ID=""

# Both sessions begin before either commits. The first claimant holds the row
# lock while sleeping; the second must skip the locked row and return no job.
claim_sql="begin; select job_id from kala_private.claim_video_processing_job('parallel-worker',180); select pg_sleep(2); commit;"
set +e
docker exec "$CONTAINER_ID" psql "${DB_ARGS[@]}" -Atq -c "$claim_sql" > /tmp/video-claim-a.log 2>&1 &
PID_A=$!
docker exec "$CONTAINER_ID" psql "${DB_ARGS[@]}" -Atq -c "$claim_sql" > /tmp/video-claim-b.log 2>&1 &
PID_B=$!
wait "$PID_A"; STATUS_A=$?
wait "$PID_B"; STATUS_B=$?
set -e
if [[ "$STATUS_A" -ne 0 || "$STATUS_B" -ne 0 ]]; then
  cat /tmp/video-claim-a.log /tmp/video-claim-b.log
  exit 1
fi
COUNT="$(docker exec "$CONTAINER_ID" psql -Atq -U postgres -d kala_test -c "select count(*) from kala_private.video_processing_jobs where idempotency_key='99999999-9999-4999-8999-999999999999' and state='processing' and attempt_count=1")"
if [[ "$COUNT" != "1" ]]; then
  cat /tmp/video-claim-a.log /tmp/video-claim-b.log
  echo "Expected exactly one successful concurrent claim; got $COUNT"
  exit 1
fi
CLAIMS="$(cat /tmp/video-claim-a.log /tmp/video-claim-b.log | grep -E '^[0-9a-f]{8}-[0-9a-f-]{27}$' | wc -l | tr -d ' ')"
if [[ "$CLAIMS" != "1" ]]; then
  cat /tmp/video-claim-a.log /tmp/video-claim-b.log
  echo "Expected exactly one worker to receive a job; got $CLAIMS"
  exit 1
fi
echo "Concurrent video job claim test passed: one worker claimed, the other skipped the locked row."
