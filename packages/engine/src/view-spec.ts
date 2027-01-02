// The view spec: the space an app has for a view, described as data. The engine makes the view's
// types and its test from it, so an app adds a view without changing anything here.
// No Node APIs in this file.

/** JSON Schema, the part viewTypes() understands. Anything else in it is allowed and ignored. */
export interface JsonSchema {
  description?: string;
  type?: string | readonly string[];
  properties?: Readonly<Record<string, JsonSchema>>;
  required?: readonly string[];
  items?: JsonSchema | boolean;
  additionalProperties?: JsonSchema | boolean;
  enum?: readonly unknown[];
  const?: unknown;
  anyOf?: readonly JsonSchema[];
  oneOf?: readonly JsonSchema[];
  allOf?: readonly JsonSchema[];
  /** Only '#/$defs/Name' and '#/definitions/Name'. */
  $ref?: string;
  $defs?: Readonly<Record<string, JsonSchema>>;
  definitions?: Readonly<Record<string, JsonSchema>>;
  [keyword: string]: unknown;
}

export interface ViewSpec {
  /** 'order-status' */
  name: string;
  /** What the view is for, for whoever writes it. */
  description?: string;
  /** In points. Without height or maxHeight the view is as tall as its content. NOT checked: the test render has no layout. */
  size?: { width?: number; height?: number; maxHeight?: number };
  /** The data the view gets: a schema of an object. */
  props?: JsonSchema;
  /** What the view may do: name -> what it passes along. A schema without a type means it passes nothing. */
  actions?: Readonly<Record<string, JsonSchema>>;
  /** Props to test the view with, each separately. Think of the edges: an empty list, a long name. Needed when there are props. */
  examples?: readonly Readonly<Record<string, unknown>>[];
}

/** A mistake in the spec itself. Not a Problem: whoever writes the view can't fix it. */
export function checkViewSpec({ name, props, examples }: ViewSpec) {
  const fail = (message: string): never => {
    throw new Error(`View "${name}": ${message}`);
  };
  if (props && Object.hasOwn(props.properties ?? {}, 'actions')) fail('a prop can\'t be called "actions": the view gets its actions under that name');
  if (props && !examples?.length) fail('add at least one example of its props, to test the view with');
  for (const [i, example] of (examples ?? []).entries()) {
    const missing = (props?.required ?? []).filter((key) => !Object.hasOwn(example, key));
    if (missing.length) fail(`example ${i + 1} has no ${missing.join(', ')}`);
  }
}

/**
 * 'order-status' -> 'OrderStatus': the name to give the component in the example, so it suits the
 * view. Never 'View': a view imports react-native's View in the same file.
 */
export function componentName(viewName: string): string {
  const name = viewName
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join('');
  if (!name) return 'Content';
  return /^[A-Za-z]/.test(name) ? name : 'View' + name;
}

const NAMES: Record<string, string> = { string: 'string', number: 'number', integer: 'number', boolean: 'boolean', null: 'null' };

function typeOf(schema: JsonSchema | boolean | undefined, root: JsonSchema, refs: readonly string[] = []): string {
  if (!schema || typeof schema !== 'object') return 'any';
  const go = (s: JsonSchema | boolean | undefined) => typeOf(s, root, refs);
  const union = (types: string[]) => (types.length ? `(${[...new Set(types)].join(' | ')})` : 'any');
  if (schema.$ref !== undefined) {
    const name = /^#\/(?:\$defs|definitions)\/([^/]+)$/.exec(schema.$ref)?.[1];
    // A type that contains itself is `any` from the second level on.
    if (name === undefined || refs.includes(name)) return 'any';
    return typeOf(root.$defs?.[name] ?? root.definitions?.[name], root, [...refs, name]);
  }
  const parts: string[] = [];
  if (schema.const !== undefined) parts.push(literal(schema.const));
  else if (schema.enum) parts.push(union(schema.enum.map(literal)));
  else {
    const types = schema.type === undefined ? (schema.properties ? ['object'] : []) : [schema.type].flat();
    const one = (type: string) => {
      if (type === 'array') return `${go(schema.items)}[]`;
      if (type === 'object') return objectOf(schema, go);
      return NAMES[type] ?? 'any';
    };
    if (types.length) parts.push(union(types.map(one)));
  }
  parts.push(...(schema.allOf ?? []).map(go));
  for (const options of [schema.anyOf, schema.oneOf]) if (options) parts.push(union(options.map(go)));
  return parts.length > 1 ? `(${parts.join(' & ')})` : (parts[0] ?? 'any');
}

const literal = (value: unknown) => (value === null || ['string', 'number', 'boolean'].includes(typeof value) ? JSON.stringify(value) : 'any');

function objectOf({ properties, required = [], additionalProperties: more }: JsonSchema, go: (s: JsonSchema | boolean | undefined) => string) {
  const fields = Object.entries(properties ?? {}).map(([key, s]) => `${JSON.stringify(key)}${required.includes(key) ? '' : '?'}: ${go(s)}`);
  const rest = typeof more === 'object' ? `Record<string, ${go(more)}>` : null;
  if (!fields.length) return rest ?? (more === false ? '{}' : 'Record<string, any>');
  return `{ ${fields.join('; ')} }${rest ? ` & ${rest}` : ''}`;
}

/** An action whose schema says nothing about its input. */
const noInput = (s: JsonSchema) => !['type', 'properties', '$ref', 'enum', 'const', 'anyOf', 'oneOf', 'allOf'].some((k) => s[k] !== undefined);

/** The TypeScript type of the view's props, as a global `ViewProps`. */
export function viewTypes({ props, actions }: ViewSpec) {
  const fields = Object.entries(props?.properties ?? {}).map(
    ([key, s]) => `  ${JSON.stringify(key)}${props?.required?.includes(key) ? '' : '?'}: ${typeOf(s, props!)}`,
  );
  const calls = Object.entries(actions ?? {}).map(([key, s]) => `    ${JSON.stringify(key)}: (${noInput(s) ? '' : `input: ${typeOf(s, s)}`}) => void`);
  if (calls.length) fields.push(`  actions: {\n${calls.join('\n')}\n  }`);
  return `type ViewProps = {\n${fields.join('\n')}\n}\n`;
}
