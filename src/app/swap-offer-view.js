function el(doc, tag, className, value) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}
export function mountSwapOfferView({ root, controller, documentRef = root?.ownerDocument } = {}) {
  if (!root || typeof root.replaceChildren !== "function" || !documentRef?.createElement ||
      !controller || typeof controller.getState !== "function" || typeof controller.subscribe !== "function" ||
      typeof controller.submit !== "function" || typeof controller.close !== "function") {
    throw new TypeError("A root, document and swap-offer controller are required.");
  }
  let destroyed = false;
  root.setAttribute("dir", "rtl");
  function render(state) {
    if (destroyed) return;
    root.hidden = state.status === "closed";
    const fragment = documentRef.createDocumentFragment();
    fragment.append(el(documentRef, "h2", "", "پیشنهاد معاوضه"));
    const status = el(documentRef, "p", "swap-offer-status", state.message);
    status.setAttribute("role", state.status === "error" || state.status === "auth" ? "alert" : "status");
    status.setAttribute("aria-live", "polite");
    fragment.append(status);
    if (state.status === "success") {
      const close = el(documentRef, "button", "secondary", "بستن");
      close.type = "button";
      close.addEventListener("click", () => controller.close());
      fragment.append(close);
    } else if (state.status === "ready") {
      const form = el(documentRef, "form", "swap-offer-form");
      form.append(el(documentRef, "h3", "", "کدام آگهی‌های خودت را پیشنهاد می‌کنی؟"));
      const selected = new Set();
      for (const listing of state.ownListings) {
        const label = el(documentRef, "label", "swap-offer-listing");
        const checkbox = el(documentRef, "input", "", undefined);
        checkbox.type = "checkbox"; checkbox.value = listing.id;
        checkbox.addEventListener("change", () => checkbox.checked ? selected.add(listing.id) : selected.delete(listing.id));
        label.append(checkbox, el(documentRef, "span", "", listing.title || listing.offeredItem || "آگهی بدون عنوان"));
        if (listing.offeredItem && listing.title) label.append(el(documentRef, "small", "", listing.offeredItem));
        form.append(label);
      }
      form.append(el(documentRef, "h3", "", "مابه‌التفاوت نقدی (اختیاری)"));
      const cashDirection = el(documentRef, "select", "swap-offer-cash-direction");
      cashDirection.setAttribute("aria-label", "جهت پرداخت مابه‌التفاوت");
      for (const [value, label] of [["none","بدون مابه‌التفاوت"],["proposer","من مابه‌التفاوت را می‌پردازم"],["recipient","من مابه‌التفاوت را دریافت می‌کنم"]]) {
        const option = el(documentRef, "option", "", label); option.value = value; cashDirection.append(option);
      }
      const amountLabel = el(documentRef, "label", "", "مبلغ به تومان");
      const amount = el(documentRef, "input", "swap-offer-cash-amount");
      amount.type = "number"; amount.min = "1"; amount.step = "1"; amount.inputMode = "numeric";
      amount.placeholder = "مثلاً 5000000"; amount.disabled = true;
      cashDirection.addEventListener("change", () => { amount.disabled = cashDirection.value === "none"; if (amount.disabled) amount.value = ""; });
      amountLabel.append(amount); form.append(cashDirection, amountLabel);
      form.append(el(documentRef, "p", "swap-offer-safety",
        "توجه: کالا به کالا پول یا کالا را دریافت و نگهداری نمی‌کند. مبلغ نقدی فقط شرط توافق است؛ پرداخت را خارج از پلتفرم و پس از بررسی و توافق امن انجام دهید."));
      const actions = el(documentRef, "div", "swap-offer-actions");
      const submit = el(documentRef, "button", "primary", "ارسال پیشنهاد"); submit.type = "submit";
      const cancel = el(documentRef, "button", "secondary", "انصراف"); cancel.type = "button";
      cancel.addEventListener("click", () => controller.close());
      actions.append(submit, cancel); form.append(actions);
      form.addEventListener("submit", event => {
        event.preventDefault();
        if (!selected.size) { status.textContent = "حداقل یک آگهی از دارایی‌های خودت انتخاب کن."; return; }
        let cash = null;
        if (cashDirection.value !== "none") {
          const value = Number(amount.value);
          if (!Number.isSafeInteger(value) || value < 1) {
            amount.setAttribute("aria-invalid", "true"); amount.focus();
            status.textContent = "مبلغ مابه‌التفاوت باید عدد صحیح و مثبت به تومان باشد."; return;
          }
          cash = { payerSide: cashDirection.value, amountToman: value };
        }
        void controller.submit({ proposerListingIds: [...selected], cash });
      });
      fragment.append(form);
    } else {
      const close = el(documentRef, "button", "secondary", "بستن"); close.type = "button"; close.disabled = state.busy;
      close.addEventListener("click", () => controller.close()); fragment.append(close);
    }
    root.replaceChildren(fragment);
  }
  const unsubscribe = controller.subscribe(render);
  render(controller.getState());
  return Object.freeze({ destroy() { if (destroyed) return; destroyed = true; unsubscribe(); root.replaceChildren(); root.hidden = true; } });
}
