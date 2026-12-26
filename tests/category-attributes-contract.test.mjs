import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CATEGORY_ATTRIBUTES, CATEGORY_ATTRIBUTES_VERSION } from "../src/features/listings/category-attributes.js";

const sql = readFileSync(
  new URL("../supabase/drafts/20261222001000_atomic_listing_draft.sql", import.meta.url),
  "utf8",
);

function readServerSchemas(source) {
  const schemas = new Map();
  const pattern = /when '([^']+)' then '(\\{[\\s\\S]*?\\})'::jsonb/g;

  for (const match of source.matchAll(pattern)) {
    assert.equal(schemas.has(match[1]), false, `Duplicate server schema for ${match[1]}`);
    schemas.set(match[1], JSON.parse(match[2]));
  }

  return schemas;
}

test("category attribute schema version is explicitly version 1", () => {
  assert.equal(CATEGORY_ATTRIBUTES_VERSION, 1);
  assert.match(sql, /category_attributes_version smallint not null default 1/i);
  assert.match(sql, /p_category_attributes_version smallint default 1/i);
  assert.match(sql, /p_category_attributes_version is distinct from 1/i);
});

test("client and server category allowlists stay exactly in sync", () => {
  const serverSchemas = readServerSchemas(sql);
  const clientSlugs = Object.keys(CATEGORY_ATTRIBUTES).sort();
  const serverSlugs = [...serverSchemas.keys()].sort();

  assert.deepEqual(serverSlugs, clientSlugs, "Client and SQL must support the same category slugs");

  for (const slug of clientSlugs) {
    const clientFields = CATEGORY_ATTRIBUTES[slug];
    const serverFields = serverSchemas.get(slug);
    const clientKeys = clientFields.map(({ id }) => id).sort();
    const serverKeys = Object.keys(serverFields).sort();

    assert.deepEqual(serverKeys, clientKeys, `Field allowlist differs for ${slug}`);

    for (const field of clientFields) {
      const rule = serverFields[field.id];
      assert.equal(rule.type, field.type, `${slug}.${field.id}: field type differs`);

      if (field.type === "number") {
        assert.equal(rule.min, field.min, `${slug}.${field.id}: minimum differs`);
        assert.equal(rule.max, field.max, `${slug}.${field.id}: maximum differs`);
      } else if (field.type === "text") {
        assert.equal(rule.maxLength, field.maxLength, `${slug}.${field.id}: maxLength differs`);
      } else if (field.type === "select") {
        assert.deepEqual(
          rule.options,
          field.options.map(({ value }) => value),
          `${slug}.${field.id}: select options differ`,
        );
      }
    }
  }
});
