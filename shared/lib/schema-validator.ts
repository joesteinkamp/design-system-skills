type JsonRecord = Record<string, unknown>;

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateAgainstSchema(
  schema: unknown,
  value: unknown
): ValidationResult {
  const errors: string[] = [];
  validateNode(schema, value, schema, "$", errors);
  return { valid: errors.length === 0, errors };
}

function validateNode(
  schemaNode: unknown,
  value: unknown,
  rootSchema: unknown,
  path: string,
  errors: string[]
): void {
  if (typeof schemaNode !== "object" || schemaNode === null) {
    return;
  }

  const schemaRecord = schemaNode as JsonRecord;
  if (typeof schemaRecord.$ref === "string") {
    const resolved = resolveRef(rootSchema, schemaRecord.$ref);
    if (!resolved) {
      errors.push(`${path}: unresolved schema ref ${schemaRecord.$ref}`);
      return;
    }
    validateNode(resolved, value, rootSchema, path, errors);
    return;
  }

  if (Array.isArray(schemaRecord.oneOf)) {
    const branchErrors = schemaRecord.oneOf.map((): string[] => {
      const localErrors: string[] = [];
      for (const candidate of schemaRecord.oneOf as unknown[]) {
        validateNode(candidate, value, rootSchema, path, localErrors);
        if (localErrors.length === 0) {
          return [];
        }
      }
      return localErrors;
    });
    const hasValid = branchErrors.some((entry) => entry.length === 0);
    if (!hasValid) {
      errors.push(`${path}: failed oneOf validation`);
    }
    return;
  }

  validateConst(schemaRecord, value, path, errors);
  validateEnum(schemaRecord, value, path, errors);
  validateType(schemaRecord, value, rootSchema, path, errors);
  validateNumberBounds(schemaRecord, value, path, errors);
  validateArray(schemaRecord, value, rootSchema, path, errors);
  validateObject(schemaRecord, value, rootSchema, path, errors);
}

function resolveRef(rootSchema: unknown, ref: string): unknown {
  if (!ref.startsWith("#/")) {
    return undefined;
  }
  const parts = ref.replace(/^#\//, "").split("/");
  let current: unknown = rootSchema;
  for (const part of parts) {
    if (typeof current !== "object" || current === null) {
      return undefined;
    }
    current = (current as JsonRecord)[part];
  }
  return current;
}

function validateConst(
  schemaRecord: JsonRecord,
  value: unknown,
  path: string,
  errors: string[]
): void {
  if ("const" in schemaRecord && schemaRecord.const !== value) {
    errors.push(`${path}: expected const ${String(schemaRecord.const)}`);
  }
}

function validateEnum(
  schemaRecord: JsonRecord,
  value: unknown,
  path: string,
  errors: string[]
): void {
  if (!Array.isArray(schemaRecord.enum)) {
    return;
  }
  const inEnum = schemaRecord.enum.some((entry) => entry === value);
  if (!inEnum) {
    errors.push(`${path}: value is not in enum`);
  }
}

function validateType(
  schemaRecord: JsonRecord,
  value: unknown,
  rootSchema: unknown,
  path: string,
  errors: string[]
): void {
  const schemaType = schemaRecord.type;
  if (typeof schemaType !== "string") {
    return;
  }

  const valid =
    (schemaType === "object" && isObject(value)) ||
    (schemaType === "array" && Array.isArray(value)) ||
    (schemaType === "string" && typeof value === "string") ||
    (schemaType === "number" && typeof value === "number") ||
    (schemaType === "integer" &&
      typeof value === "number" &&
      Number.isInteger(value)) ||
    (schemaType === "boolean" && typeof value === "boolean");

  if (!valid) {
    errors.push(`${path}: expected type ${schemaType}`);
    return;
  }

  if (
    schemaType === "string" &&
    typeof value === "string" &&
    typeof schemaRecord.minLength === "number" &&
    value.length < schemaRecord.minLength
  ) {
    errors.push(`${path}: string shorter than minLength`);
  }

  if (schemaType === "array") {
    validateArray(schemaRecord, value, rootSchema, path, errors);
  }
}

function validateNumberBounds(
  schemaRecord: JsonRecord,
  value: unknown,
  path: string,
  errors: string[]
): void {
  if (typeof value !== "number") {
    return;
  }
  if (typeof schemaRecord.minimum === "number" && value < schemaRecord.minimum) {
    errors.push(`${path}: number below minimum`);
  }
  if (typeof schemaRecord.maximum === "number" && value > schemaRecord.maximum) {
    errors.push(`${path}: number above maximum`);
  }
}

function validateArray(
  schemaRecord: JsonRecord,
  value: unknown,
  rootSchema: unknown,
  path: string,
  errors: string[]
): void {
  if (!Array.isArray(value)) {
    return;
  }
  if (schemaRecord.items !== undefined) {
    value.forEach((item, index) => {
      validateNode(schemaRecord.items, item, rootSchema, `${path}[${index}]`, errors);
    });
  }
}

function validateObject(
  schemaRecord: JsonRecord,
  value: unknown,
  rootSchema: unknown,
  path: string,
  errors: string[]
): void {
  if (!isObject(value)) {
    return;
  }

  const objectValue = value as JsonRecord;
  const required = Array.isArray(schemaRecord.required)
    ? (schemaRecord.required as unknown[])
    : [];
  for (const key of required) {
    if (typeof key === "string" && !(key in objectValue)) {
      errors.push(`${path}: missing required property ${key}`);
    }
  }

  const properties =
    typeof schemaRecord.properties === "object" && schemaRecord.properties !== null
      ? (schemaRecord.properties as JsonRecord)
      : {};
  for (const [propertyName, propertySchema] of Object.entries(properties)) {
    if (propertyName in objectValue) {
      validateNode(
        propertySchema,
        objectValue[propertyName],
        rootSchema,
        `${path}.${propertyName}`,
        errors
      );
    }
  }

  if (schemaRecord.additionalProperties === false) {
    for (const key of Object.keys(objectValue)) {
      if (!(key in properties)) {
        errors.push(`${path}: additional property ${key} is not allowed`);
      }
    }
  }
}

function isObject(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
