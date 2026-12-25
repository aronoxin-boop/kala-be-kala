/**
 * Runs asynchronous tasks one at a time and keeps the queue usable after a
 * task rejects. The caller still receives that task's original result.
 */
export function createSerialTaskQueue() {
  let tail = Promise.resolve();

  return function enqueue(task) {
    if (typeof task !== "function") {
      return Promise.reject(new TypeError("task_must_be_function"));
    }
    const current = tail.then(() => task());
    tail = current.catch(() => undefined);
    return current;
  };
}
