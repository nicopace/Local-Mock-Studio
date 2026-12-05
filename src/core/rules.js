// Shared rules used by both normalization and validation.

export function isIdentifierField(field) {
  const name = typeof field === "string" ? field : field.name;
  return /(^|[_$])(id|uuid|code|key|ref)$/i.test(name) || /id$/i.test(name);
}

export function isCoordinateField(field) {
  const name = typeof field === "string" ? field : field.name;
  return /(^|_)(latitude|longitude|lat|lon)$/i.test(name);
}

export function needsNovelty(field) {
  const stringLike = field.types.includes("string") || isIdentifierField(field);
  return (
    stringLike &&
    !field.enumValues &&
    field.sourceValues.length >= 3 &&
    field.format !== "date" &&
    field.format !== "datetime" &&
    (isIdentifierField(field) ||
      field.unique ||
      /name|email|note|desc|comment|author|user/i.test(field.name))
  );
}
