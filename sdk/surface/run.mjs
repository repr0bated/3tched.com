// Runs one command of a generated SDK surface:
//   <binary> --surface                    prints the surface `opblob seal-shm` seals
//   <binary> <command> <request-json>...  calls the SDK function of that name
// The bridge runs the binary inside the caller's own container (owned-container
// exec), which has no stdin, so the request comes only from argv. Exec bounds
// each argument, so the bridge splits a large request across several; they are
// joined in order. The request carries the arguments the SDK's own types
// declare, as the surface's input schema lists them; any other key is dropped
// before the call. The result is the SDK's result fields that the output schema
// lists, with promises awaited, as one JSON line on stdout. `hooks.before` may
// take binary-level fields out of the request first; `hooks.interrupt` may turn
// an error into a result for the bridge (a model request it should answer).
export async function runSurface(sdk, surface, hooks = {}) {
  const [command, ...parts] = process.argv.slice(2);
  if (command === "--surface") return write(surface);
  const spec = command && Object.hasOwn(surface.commands, command) ? surface.commands[command] : undefined;
  if (!spec || typeof sdk[command] !== "function") fail(`unknown command: ${command ?? "(none)"}`);
  let request = readRequest(parts.join(""));
  if (hooks.before) request = hooks.before(request);
  const keys = propertyNames(spec.input);
  const args = Object.fromEntries(Object.entries(request).filter(([key]) => keys.has(key)));
  let result;
  try {
    result = spec.call === "object"
      ? await sdk[command](args)
      : await sdk[command](...spec.params.map((name) => args[name]));
    write(await jsonResult(result, spec.output));
  } catch (error) {
    const interrupted = hooks.interrupt?.(error);
    if (interrupted !== undefined) return write(interrupted);
    fail(error instanceof Error ? error.message : `${command} failed`);
  }
}

function write(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function readRequest(raw) {
  if (!raw) fail("missing request JSON");
  let request;
  try {
    request = JSON.parse(raw);
  } catch {
    fail("request is not JSON");
  }
  if (!request || typeof request !== "object" || Array.isArray(request)) fail("request must be an object");
  return request;
}

// Property names a schema allows, across its union branches and local references.
function propertyNames(schema) {
  const names = new Set();
  const seen = new Set();
  const visit = (node) => {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (typeof node.$ref === "string" && node.$ref.startsWith("#/$defs/")) {
      visit(schema.$defs?.[node.$ref.slice("#/$defs/".length)]);
    }
    for (const name of Object.keys(node.properties ?? {})) names.add(name);
    for (const branch of [...(node.anyOf ?? []), ...(node.oneOf ?? []), ...(node.allOf ?? [])]) visit(branch);
  };
  visit(schema);
  return names;
}

// The SDK's result as the sealed output schema describes it. SDK results are
// class instances whose fields are getters and promises, nested several levels
// (steps, finalStep, files), so plain JSON would drop them. Each listed
// property is read (and awaited) and shaped by its own schema. TypeScript's
// `T | undefined` fields are required in the schema but have no JSON form;
// an undefined required field is the schema's empty value.
async function jsonResult(result, schema) {
  return shape(result, schema, schema);
}

function resolve(node, root) {
  for (let depth = 0; node && typeof node.$ref === "string" && depth < 32; depth += 1) {
    node = node.$ref.startsWith("#/$defs/") ? root.$defs?.[node.$ref.slice("#/$defs/".length)] : undefined;
  }
  return node ?? {};
}

function types(node) {
  return Array.isArray(node.type) ? node.type : node.type ? [node.type] : [];
}

function kindOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

// The union branch that fits a value: same JSON kind, and for objects the
// branch whose required properties the value has.
function branchFor(value, branches, root) {
  const kind = kindOf(value);
  const fits = (branch) => {
    const node = resolve(branch, root);
    if (node.const !== undefined) return node.const === value;
    if (node.enum) return node.enum.includes(value);
    const listed = types(node);
    if (listed.length && !listed.includes(kind) && !(kind === "integer" && listed.includes("number"))) {
      return kind === "object" && listed.includes("string");
    }
    if (kind === "object") return (node.required ?? []).every((name) => value[name] !== undefined);
    return true;
  };
  return branches.find(fits) ?? branches[0];
}

async function shape(value, schema, root) {
  const node = resolve(schema, root);
  value = await value;
  if (value === undefined) return empty(node, root);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof URL) return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");
  const union = node.anyOf ?? node.oneOf;
  if (union) return shape(value, branchFor(value, union, root), root);
  if (node.allOf) return shape(value, Object.assign({}, ...node.allOf.map((part) => resolve(part, root))), root);
  if (Array.isArray(value)) {
    const items = node.items ?? {};
    return Promise.all(value.map((item, index) => shape(item, Array.isArray(items) ? items[index] ?? {} : items, root)));
  }
  if (value === null || typeof value !== "object") return JSON.parse(JSON.stringify(value) ?? "null");
  const out = {};
  const properties = node.properties ?? {};
  const required = new Set(node.required ?? []);
  for (const [name, property] of Object.entries(properties)) {
    let field;
    try {
      field = await value[name];
    } catch {
      // The accessor belongs to a feature this call did not use (for example
      // `output` without an output specification).
      field = undefined;
    }
    if (field !== undefined) out[name] = await shape(field, property, root);
    else if (required.has(name)) out[name] = empty(resolve(property, root), root);
  }
  const extra = node.additionalProperties;
  if (extra !== false && (extra !== undefined || Object.keys(properties).length === 0)) {
    for (const [name, field] of Object.entries(value)) {
      if (!Object.hasOwn(properties, name) && field !== undefined) {
        out[name] = await shape(field, typeof extra === "object" ? extra : {}, root);
      }
    }
  }
  return out;
}

// The empty JSON value a schema accepts, for a required field left undefined.
function empty(node, root) {
  node = resolve(node, root);
  if (node.const !== undefined) return node.const;
  if (node.enum) return node.enum[0];
  const union = node.anyOf ?? node.oneOf;
  if (union) {
    const nullable = union.find((branch) => types(resolve(branch, root)).includes("null"));
    return empty(nullable ?? union[0], root);
  }
  const listed = types(node);
  if (listed.includes("null")) return null;
  if (listed.includes("object") || node.properties) {
    const out = {};
    for (const name of node.required ?? []) out[name] = empty(node.properties?.[name] ?? {}, root);
    return out;
  }
  if (listed.includes("array")) return [];
  if (listed.includes("string")) return "";
  if (listed.includes("integer") || listed.includes("number")) return 0;
  if (listed.includes("boolean")) return false;
  return null;
}
