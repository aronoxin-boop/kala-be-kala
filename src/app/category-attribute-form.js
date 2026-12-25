import { getCategoryAttributes } from "../features/listings/category-attributes.js";

export const CATEGORY_SLUG_BY_LABEL = Object.freeze({
  "ملک و زمین": "real-estate",
  "خودرو": "vehicles",
  "موبایل و دیجیتال": "digital",
  "لوازم منزل": "home-appliances",
  "کشاورزی و صنعتی": "agriculture-industry",
  "مغازه و کسب‌وکار": "business",
  "سایر کالاها": "other",
});

export function getCategorySlug(categoryLabel) {
  return CATEGORY_SLUG_BY_LABEL[categoryLabel] ?? "";
}

export function readCategoryAttributeValues(form, categorySlug) {
  if (!form || typeof form.querySelector !== "function") {
    throw new TypeError("A listing form element is required.");
  }

  const values = {};
  for (const definition of getCategoryAttributes(categorySlug)) {
    const control = form.querySelector(`[data-category-attribute="${definition.id}"]`);
    if (!control || typeof control.value !== "string") continue;
    const value = control.value.trim();
    if (value !== "") values[definition.id] = value;
  }
  return Object.freeze(values);
}

export function renderCategoryAttributeFields(container, categorySlug, documentRef = globalThis.document) {
  if (!container || typeof container.replaceChildren !== "function") {
    throw new TypeError("A category attribute container is required.");
  }
  if (!documentRef || typeof documentRef.createElement !== "function") {
    throw new TypeError("A document implementation is required.");
  }

  const definitions = getCategoryAttributes(categorySlug);
  container.replaceChildren();

  const fieldset = documentRef.createElement("fieldset");
  fieldset.className = "category-attributes";
  const legend = documentRef.createElement("legend");
  legend.textContent = "مشخصات بیشتر (همه اختیاری)";
  fieldset.append(legend);

  const hint = documentRef.createElement("p");
  hint.className = "hint";
  hint.textContent = "اگر مشخصات را می‌دانی وارد کن؛ تکمیل این بخش اجباری نیست و می‌تواند به پیدا شدن معاوضه مناسب کمک کند.";
  fieldset.append(hint);

  if (definitions.length === 0) {
    const empty = documentRef.createElement("p");
    empty.className = "hint";
    empty.textContent = "برای نمایش مشخصات اختصاصی، ابتدا دسته‌بندی آگهی را انتخاب کن.";
    fieldset.append(empty);
  }

  const grid = documentRef.createElement("div");
  grid.className = "form-grid";
  for (const definition of definitions) {
    const wrap = documentRef.createElement("div");
    const label = documentRef.createElement("label");
    const controlId = `categoryAttribute-${definition.id}`;
    label.htmlFor = controlId;
    label.textContent = `${definition.label} (اختیاری)`;

    let control;
    if (definition.type === "select") {
      control = documentRef.createElement("select");
      const placeholder = documentRef.createElement("option");
      placeholder.value = "";
      placeholder.textContent = "انتخاب کن";
      control.append(placeholder);
      for (const optionDefinition of definition.options) {
        const option = documentRef.createElement("option");
        option.value = optionDefinition.value;
        option.textContent = optionDefinition.label;
        control.append(option);
      }
    } else {
      control = documentRef.createElement("input");
      control.type = definition.type;
      if (definition.type === "number") {
        control.min = String(definition.min);
        control.max = String(definition.max);
        control.step = "1";
        control.inputMode = "numeric";
      } else if (definition.maxLength) {
        control.maxLength = definition.maxLength;
      }
    }

    control.id = controlId;
    control.name = `categoryAttributes.${definition.id}`;
    control.dataset.categoryAttribute = definition.id;
    control.autocomplete = "off";
    if (definition.unit) control.setAttribute("aria-describedby", `${controlId}-hint`);
    wrap.append(label, control);

    if (definition.unit) {
      const unit = documentRef.createElement("p");
      unit.id = `${controlId}-hint`;
      unit.className = "hint";
      unit.textContent = `واحد: ${definition.unit}`;
      wrap.append(unit);
    }
    grid.append(wrap);
  }
  fieldset.append(grid);
  container.append(fieldset);
  return definitions.length;
}

export function mountCategoryAttributeFields({ container, categorySelect }) {
  if (!container || !categorySelect) {
    throw new TypeError("A category attribute container and category selector are required.");
  }

  const drafts = new Map();
  let currentSlug = "";

  const saveCurrent = () => {
    if (!currentSlug) return;
    const values = {};
    for (const control of container.querySelectorAll("[data-category-attribute]")) {
      const key = control.dataset.categoryAttribute;
      if (key && typeof control.value === "string" && control.value !== "") values[key] = control.value;
    }
    drafts.set(currentSlug, values);
  };

  const render = () => {
    saveCurrent();
    currentSlug = getCategorySlug(categorySelect.value);
    renderCategoryAttributeFields(container, currentSlug);
    const saved = drafts.get(currentSlug);
    if (saved) {
      for (const control of container.querySelectorAll("[data-category-attribute]")) {
        const key = control.dataset.categoryAttribute;
        if (key && Object.hasOwn(saved, key)) control.value = saved[key];
      }
    }
  };

  const onChange = () => render();
  categorySelect.addEventListener("change", onChange);
  render();

  return Object.freeze({
    getValues() {
      return readCategoryAttributeValues({ querySelector: selector => container.querySelector(selector) }, currentSlug);
    },
    reset() {
      drafts.clear();
      for (const control of container.querySelectorAll("[data-category-attribute]")) control.value = "";
    },
    destroy() {
      saveCurrent();
      categorySelect.removeEventListener("change", onChange);
    },
  });
}
