/**
 * Converts the current HTML listing form into the domain input expected by
 * listing validation/controller. This is a pure DOM adapter: it does not save,
 * upload, publish, or read identity from the browser.
 */
import { readCategoryAttributeValues } from "./category-attribute-form.js";
import { getCategorySlug } from "../features/listings/category-attributes.js";

export function serializeListingForm(form, options = {}) {
  if (!form || typeof form.querySelector !== "function"
    || typeof form.querySelectorAll !== "function") {
    throw new TypeError("A listing form element is required.");
  }

  const read = (selector) => {
    const field = form.querySelector(selector);
    if (!field) throw new Error(`Required listing form field is missing: ${selector}`);
    return typeof field.value === "string" ? field.value.trim() : "";
  };

  const wants = Array.from(form.querySelectorAll(".wanted-input"), (field) =>
    typeof field?.value === "string" ? field.value.trim() : ""
  ).filter(Boolean);

  const mediaField = form.querySelector("#mediaFiles");
  if (!mediaField) throw new Error("Required listing form field is missing: #mediaFiles");

  const direction = read("#cashDirection");
  const amount = read("#cashAmount");

  return Object.freeze({
    title: read("#adTitle"),
    category: read("#adCategory"),
    categoryAttributes: readCategoryAttributeValues(form, getCategorySlug(read("#adCategory"))),
    province: read("#adProvince"),
    city: read("#adCity"),
    offeredItem: read("#adOffered"),
    wants: Object.freeze(wants),
    description: read("#adDescription"),
    cashDirection: direction,
    cashAmount: direction === "none" ? null : amount,
    files: Object.freeze(Array.from(options.files ?? mediaField.files ?? [])),
    ...(options.localMediaIds === undefined ? {} : { localMediaIds: Object.freeze(Array.from(options.localMediaIds)) }),
  });
}
