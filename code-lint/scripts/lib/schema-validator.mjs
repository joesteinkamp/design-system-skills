function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveRef(rootSchema, ref) {
  if (!ref.startsWith("#/")) {
    return undefined;
  }
  const parts = ref.replace(/^#\//, "").split("/");
  let current = rootSchema;
  for (const part of parts) {
    if (!isObject(current)) {
      return undefined;
    }
    current = current[part];
  }
  return current;
}

function validateConst(schemaRecord, value, path, errors) {
  if (Object.prototype.hasOwnProperty.call(schemaRecord, "const") && schemaRecord.const !== value) {
    errors.push(`${path}: expected const ${String(schemaRecord.const)}`);
  }
}

function validateEnum(schemaRecord, value, path, errors) {
  if (!Array.isArray(schemaRecord.enum)) {
    return;
  }
  if (!schemaRecord.enum.some((entry) => entry === value)) {
    errors.push(`${path}: value is not in enum`);
  }
}

function validateNumberBounds(schemaRecord, value, path, errors) {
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

function validateNode(schemaNode, value, rootSchema, path, errors) {
  if (!isObject(schemaNode)) {
    return;
  }

  if (typeof schemaNode.$ref === "string") {
    const resolved = resolveRef(rootSchema, schemaNode.$ref);
    if (!resolved) {
      errors.push(`${path}: unresolved schema ref ${schemaNode.$ref}`);
      return;
    }
    validateNode(resolved, value, rootSchema, path, errors);
    return;
  }

  validateConst(schemaNode, value, path, errors);
  validateEnum(schemaNode, value, path, errors);
  validateNumberBounds(schemaNode, value, path, errors);

  if (typeof schemaNode.type === "string") {
    const t = schemaNode.type;
    const valid =
      (t === "object" && isObject(value)) ||
      (t === "array" && Array.isArray(value)) ||
      (t === "string" && typeof value === "string") ||
      (t === "number" && typeof value === "number") ||
      (t === "integer" && typeof value === "number" && Number.isInteger(value)) ||
      (t === "boolean" && typeof value === "boolean");

    if (!valid) {
      errors.push(`${path}: expected type ${t}`);
      return;
    }

    if (t === "string" && typeof schemaNode.minLength === "number" && value.length < schemaNode.minLength) {
      errors.push(`${path}: string shorter than minLength`);
    }
  }

  if (Array.isArray(value) && schemaNode.items !== undefined) {
    value.forEach((item, index) => {
      validateNode(schemaNode.items, item, rootSchema, `${path}[${index}]`, errors);
    });
  }

  if (isObject(value)) {
    const required = Array.isArray(schemaNode.required) ? schemaNode.required : [];
    for (const key of required) {
      if (typeof key === "string" && !(key in value)) {
        errors.push(`${path}: missing required property ${key}`);
      }
    }

    const properties = isObject(schemaNode.properties) ? schemaNode.properties : {};
    for (const [key, subSchema] of Object.entries(properties)) {
      if (key in value) {
        validateNode(subSchema, value[key], rootSchema, `${path}.${key}`, errors);
      }
    }

    if (schemaNode.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in properties)) {
          errors.push(`${path}: additional property ${key} is not allowed`);
        }
      }
    }
  }
}

export function validateAgainstSchema(schema, value) {
  const errors = [];
  validateNode(schema, value, schema, "$", errors);
  return { valid: errors.length === 0, errors };
}
