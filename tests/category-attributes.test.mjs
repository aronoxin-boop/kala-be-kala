import test from "node:test";
import assert from "node:assert/strict";
import { CATEGORY_ATTRIBUTES, getCategoryAttributes } from "../src/features/listings/category-attributes.js";

const expectedCategories = [
  "real-estate",
  "vehicles",
  "digital",
  "home-appliances",
  "agriculture-industry",
  "business",
  "other",
];

test("every marketplace category has a category-specific attribute schema", () => {
  assert.deepEqual(Object.keys(CATEGORY_ATTRIBUTES).sort(), [...expectedCategories].sort());
  for (const category of expectedCategories) {
    assert.ok(getCategoryAttributes(category).length >= 4, category);
  }
});

test("category attribute identifiers are unique and metadata is valid", () => {
  for (const [category, fields] of Object.entries(CATEGORY_ATTRIBUTES)) {
    const ids = fields.map((item) => item.id);
    assert.equal(new Set(ids).size, ids.length, category);
    for (const item of fields) {
      assert.match(item.id, /^[a-z][a-z0-9_]*$/);
      assert.ok(item.label.length > 0);
      assert.ok(["text", "number", "select"].includes(item.type));
      assert.equal(item.required, false, "category details must remain optional in the first release");
      if (item.type === "select") {
        assert.ok(Array.isArray(item.options) && item.options.length > 0, item.id);
        assert.equal(new Set(item.options.map((option) => option.value)).size, item.options.length, item.id);
      }
      if (item.type === "number") {
        assert.equal(typeof item.min, "number", item.id);
        assert.equal(typeof item.max, "number", item.id);
        assert.ok(item.min <= item.max, item.id);
      }
    }
  }
});

test("unknown categories safely return no category-specific fields", () => {
  assert.deepEqual(getCategoryAttributes("not-a-category"), []);
});

test("schemas and field definitions are immutable", () => {
  assert.equal(Object.isFrozen(CATEGORY_ATTRIBUTES), true);
  assert.equal(Object.isFrozen(CATEGORY_ATTRIBUTES.vehicles), true);
  assert.equal(Object.isFrozen(CATEGORY_ATTRIBUTES.vehicles[0]), true);
});
