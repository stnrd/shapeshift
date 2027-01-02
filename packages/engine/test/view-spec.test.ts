import { describe, expect, it } from 'vitest';
import { viewTypes, type JsonSchema } from '../src/index.ts';
import { checkViewSpec } from '../src/view-spec.ts';

const typeOf = (schema: JsonSchema, defs?: Record<string, JsonSchema>) =>
  /"x": (.*)/.exec(viewTypes({ name: 's', props: { type: 'object', properties: { x: schema }, required: ['x'], ...(defs && { $defs: defs }) } }))![1];

describe('viewTypes', () => {
  it.each<[string, JsonSchema, string]>([
    ['a string', { type: 'string' }, '(string)'],
    ['an integer', { type: 'integer' }, '(number)'],
    ['a value or null', { type: ['string', 'null'] }, '(string | null)'],
    ['an enum', { type: 'string', enum: ['a', 'b"'] }, '("a" | "b\\"")'],
    ['a constant', { const: 3 }, '3'],
    ['a list', { type: 'array', items: { type: ['number', 'string'] } }, '((number | string)[])'],
    ['an object', { type: 'object', properties: { a: { type: 'string' }, 'b-c': {} }, required: ['a'] }, '({ "a": (string); "b-c"?: any })'],
    ['a dictionary', { type: 'object', additionalProperties: { type: 'number' } }, '(Record<string, (number)>)'],
    ['a choice', { anyOf: [{ type: 'string' }, { type: 'null' }] }, '((string) | (null))'],
    ['a combination', { allOf: [{ properties: { a: {} } }, { properties: { b: {} } }] }, '(({ "a"?: any }) & ({ "b"?: any }))'],
    ['something else', { format: 'binary' }, 'any'],
  ])('%s', (_, schema, type) => expect(typeOf(schema)).toBe(type));

  it('follows references, and stops at a type that contains itself', () => {
    const node = { type: 'object', properties: { next: { $ref: '#/$defs/node' } } };
    expect(typeOf({ $ref: '#/$defs/node' }, { node })).toBe('({ "next"?: any })');
    expect(typeOf({ $ref: 'https://example.com/a.json' })).toBe('any');
  });

  it('gives the actions their input', () => {
    expect(viewTypes({ name: 's', actions: { 'cart.add': { type: 'object', properties: { sku: { type: 'string' } }, required: ['sku'] }, close: { description: 'Close it' } } })).toBe(
      'type ViewProps = {\n  actions: {\n    "cart.add": (input: ({ "sku": (string) })) => void\n    "close": () => void\n  }\n}\n',
    );
  });
});

it('refuses a spec that would blame the view for its own mistake', () => {
  const props = { type: 'object', properties: { a: {} }, required: ['a'] };
  expect(() => checkViewSpec({ name: 's', props })).toThrow('View "s": add at least one example');
  expect(() => checkViewSpec({ name: 's', props, examples: [{ a: 1 }, {}] })).toThrow('example 2 has no a');
  expect(() => checkViewSpec({ name: 's', props: { properties: { actions: {} } }, examples: [{}] })).toThrow('"actions"');
  expect(() => checkViewSpec({ name: 's' })).not.toThrow();
});
