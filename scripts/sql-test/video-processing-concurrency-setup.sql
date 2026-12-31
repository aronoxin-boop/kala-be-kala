\set ON_ERROR_STOP on
-- Create exactly one queued job for the concurrent SKIP LOCKED test.
select kala_private.enqueue_video_processing_job(
 '99999999-9999-4999-8999-999999999999',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 '12121212-1212-4212-8212-121212121212',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/12121212-1212-4212-8212-121212121212/55555555-5555-4555-8555-555555555555.mp4',
 '99999999-8888-4888-8888-999999999999'
);

