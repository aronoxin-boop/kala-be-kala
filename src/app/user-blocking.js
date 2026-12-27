const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MESSAGES = Object.freeze({
  idle: "می‌توانی کاربران مزاحم را مسدود کنی. مسدودسازی، پیام یا پیشنهاد جدید میان دو طرف را متوقف می‌کند و سابقه قبلی را حذف نمی‌کند.",
  loading: "در حال دریافت فهرست کاربران مسدودشده…",
  blocking: "در حال مسدودکردن صاحب آگهی…",
  unblocking: "در حال رفع مسدودسازی…",
  success: "عملیات انجام شد.",
  auth: "برای این کار باید با یک حساب کاربری واقعی وارد شوی.",
  error: "عملیات انجام نشد؛ اتصال یا دسترسی را بررسی کن و دوباره تلاش کن.",
});
export function createUserBlockingController({ service, onState = () => {} } = {}) {
  if (!service || typeof service.blockListingOwner !== "function" || typeof service.listBlockedUsers !== "function" || typeof service.unblockUser !== "function" || typeof onState !== "function") throw new TypeError("User-blocking service and state callback are required.");
  let status = "idle", blockedUsers = [], disposed = false, operation = 0;
  const listeners = new Set();
  function snapshot() {
    return Object.freeze({ status, message: MESSAGES[status] ?? MESSAGES.error, blockedUsers: Object.freeze(blockedUsers.map(item => Object.freeze({ ...item }))), busy: ["loading", "blocking", "unblocking"].includes(status) });
  }
  function publish(next) {
    status = next;
    if (disposed) return;
    const state = snapshot();
    onState(state);
    for (const listener of listeners) listener(state);
  }
  async function run(nextStatus, task) {
    if (disposed || ["loading", "blocking", "unblocking"].includes(status)) return false;
    const token = ++operation;
    publish(nextStatus);
    try {
      const result = await task();
      if (disposed || token !== operation) return false;
      if (Array.isArray(result)) blockedUsers = result;
      publish("success");
      return true;
    } catch (error) {
      if (disposed || token !== operation) return false;
      publish(error?.code === "AUTH_REQUIRED" ? "auth" : "error");
      return false;
    }
  }
  return Object.freeze({
    getState: snapshot,
    subscribe(listener) {
      if (disposed || typeof listener !== "function") throw new TypeError("A live controller and listener are required.");
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh() { return run("loading", () => service.listBlockedUsers()); },
    blockListing(listingId) {
      if (typeof listingId !== "string" || !UUID_PATTERN.test(listingId)) return Promise.resolve(false);
      return run("blocking", async () => { await service.blockListingOwner(listingId); return service.listBlockedUsers(); });
    },
    unblock(userId) {
      if (typeof userId !== "string" || !UUID_PATTERN.test(userId)) return Promise.resolve(false);
      return run("unblocking", async () => { await service.unblockUser(userId); return service.listBlockedUsers(); });
    },
    dispose() { disposed = true; operation++; blockedUsers = []; listeners.clear(); status = "idle"; },
  });
}
function node(doc, tag, className, value) {
  const item = doc.createElement(tag);
  if (className) item.className = className;
  if (value !== undefined) item.textContent = value;
  return item;
}
export function mountUserBlockingView({ root, controller, documentRef = root?.ownerDocument } = {}) {
  if (!root || typeof root.replaceChildren !== "function" || !documentRef?.createElement || !controller || typeof controller.getState !== "function" || typeof controller.subscribe !== "function" || typeof controller.refresh !== "function" || typeof controller.unblock !== "function") throw new TypeError("A root, document and user-blocking controller are required.");
  let destroyed = false;
  function render(state) {
    if (destroyed) return;
    root.hidden = state.status === "idle";
    const fragment = documentRef.createDocumentFragment();
    fragment.append(node(documentRef, "h2", "", "کاربران مسدودشده"));
    fragment.append(node(documentRef, "p", "user-blocking-status", state.message));
    const refresh = node(documentRef, "button", "secondary", "به‌روزرسانی فهرست");
    refresh.type = "button"; refresh.disabled = state.busy;
    refresh.addEventListener("click", () => void controller.refresh());
    fragment.append(refresh);
    const list = node(documentRef, "ul", "blocked-users-list");
    for (const user of state.blockedUsers) {
      const item = node(documentRef, "li", "blocked-user-item");
      item.append(node(documentRef, "span", "", "کاربر مسدودشده"));
      const unblock = node(documentRef, "button", "secondary", state.busy ? "در حال انجام…" : "رفع مسدودسازی");
      unblock.type = "button"; unblock.disabled = state.busy;
      unblock.addEventListener("click", () => void controller.unblock(user.userId));
      item.append(unblock); list.append(item);
    }
    if (!state.blockedUsers.length) list.append(node(documentRef, "li", "", "فهرست مسدودسازی خالی است."));
    fragment.append(list); root.replaceChildren(fragment);
  }
  const unsubscribe = controller.subscribe(render);
  render(controller.getState());
  return Object.freeze({ destroy() { if (destroyed) return; destroyed = true; unsubscribe(); root.replaceChildren(); root.hidden = true; } });
}
