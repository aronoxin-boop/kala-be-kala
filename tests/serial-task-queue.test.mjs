import test from "node:test";
import assert from "node:assert/strict";
import { createSerialTaskQueue } from "../src/features/media/serial-task-queue.js";

test("runs media preparation tasks sequentially in enqueue order", async () => {
  const enqueue = createSerialTaskQueue();
  const events = [];
  let active = 0;
  let maximumActive = 0;
  const makeTask = (label) => async () => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    events.push(label + ":start");
    await new Promise((resolve) => setTimeout(resolve, 5));
    events.push(label + ":end");
    active -= 1;
  };

  await Promise.all([enqueue(makeTask("one")), enqueue(makeTask("two")), enqueue(makeTask("three"))]);
  assert.equal(maximumActive, 1);
  assert.deepEqual(events, [
    "one:start", "one:end", "two:start", "two:end", "three:start", "three:end",
  ]);
});

test("continues processing after a task rejects", async () => {
  const enqueue = createSerialTaskQueue();
  const events = [];
  const first = enqueue(async () => { events.push("failed"); throw new Error("expected"); });
  const second = enqueue(async () => { events.push("continued"); return 42; });

  await assert.rejects(first, /expected/);
  assert.equal(await second, 42);
  assert.deepEqual(events, ["failed", "continued"]);
});

test("rejects non-function tasks without poisoning the queue", async () => {
  const enqueue = createSerialTaskQueue();
  await assert.rejects(enqueue(null), /task_must_be_function/);
  assert.equal(await enqueue(async () => "usable"), "usable");
});
