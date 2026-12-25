import test from "node:test";
import assert from "node:assert/strict";
import {
  mountCategoryAttributeFields,
  readCategoryAttributeValues,
} from "../src/app/category-attribute-form.js";

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.value = "";
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  removeEventListener(name) { delete this.listeners[name]; }
  querySelectorAll(selector) {
    const found = [];
    const visit = node => {
      if (selector === "[data-category-attribute]" && node.dataset?.categoryAttribute) found.push(node);
      for (const child of node.children ?? []) visit(child);
    };
    visit(this);
    return found;
  }
  querySelector(selector) {
    const match = selector.match(/^\[data-category-attribute="([a-z0-9_]+)"\]$/);
    if (!match) return null;
    return this.querySelectorAll("[data-category-attribute]").find(node => node.dataset.categoryAttribute === match[1]) ?? null;
  }
}

const fakeDocument = { createElement: tag => new FakeElement(tag) };

function makeSelect(value) {
  const select = new FakeElement("select");
  select.value = value;
  return select;
}

test("renders optional, labelled fields for the selected category", () => {
  const container = new FakeElement("div");
  const categorySelect = makeSelect("خودرو");
  const controller = mountCategoryAttributeFields({ container, categorySelect, documentRef: fakeDocument });
  const controls = container.querySelectorAll("[data-category-attribute]");
  assert.ok(controls.length >= 5);
  assert.ok(controls.every(control => control.required !== true));
  assert.ok(controls.some(control => control.dataset.categoryAttribute === "make"));
  assert.ok(controls.some(control => control.dataset.categoryAttribute === "year"));
  controller.destroy();
});

test("keeps category-specific draft values when users switch categories", () => {
  const container = new FakeElement("div");
  const categorySelect = makeSelect("خودرو");
  const controller = mountCategoryAttributeFields({ container, categorySelect, documentRef: fakeDocument });
  container.querySelector('[data-category-attribute="make"]').value = "پژو";
  categorySelect.value = "ملک و زمین";
  categorySelect.listeners.change();
  assert.ok(container.querySelector('[data-category-attribute="property_type"]'));
  categorySelect.value = "خودرو";
  categorySelect.listeners.change();
  assert.equal(container.querySelector('[data-category-attribute="make"]').value, "پژو");
  controller.destroy();
});

test("reads only allowlisted non-empty fields for the active category", () => {
  const values = {
    '[data-category-attribute="make"]': { value: "  پژو " },
    '[data-category-attribute="model"]': { value: " 206 " },
    '[data-category-attribute="property_type"]': { value: "land" },
  };
  const result = readCategoryAttributeValues({
    querySelector(selector) { return values[selector] ?? null; },
  }, "vehicles");
  assert.deepEqual(result, { make: "پژو", model: "206" });
  assert.equal(Object.isFrozen(result), true);
});

test("reset clears cached category drafts and restores empty fields", () => {
  const container = new FakeElement("div");
  const categorySelect = makeSelect("خودرو");
  const controller = mountCategoryAttributeFields({ container, categorySelect, documentRef: fakeDocument });
  container.querySelector('[data-category-attribute="make"]').value = "پژو";
  controller.reset();
  assert.equal(container.querySelector('[data-category-attribute="make"]').value, "");
  controller.destroy();
});
