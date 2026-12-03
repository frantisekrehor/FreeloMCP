/**
 * Build a sample input for a Zod schema with every optional field filled in,
 * so a tool exercises all of its parameters in one call.
 */

const UUID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';

const stringFor = (key, def) => {
  const k = key.toLowerCase();
  const checks = def?.checks || [];
  if (checks.some((c) => c.kind === 'uuid') || k.includes('uuid')) return UUID;
  if (checks.some((c) => c.kind === 'email') || k.includes('email')) return 'someone@example.com';
  if (checks.some((c) => c.kind === 'url') || k === 'url' || k === 'link') return 'https://example.com/x';
  if (k.includes('color')) return '#15acc0';
  if (k === 'filedata') return Buffer.from('hello').toString('base64');
  if (k === 'filepath' || k === 'savepath') return '/tmp/freelo-contract-sample.txt';
  if (k.includes('date') || k.includes('remind') || k.endsWith('_at') || k === 'from' || k === 'to') return '2026-12-01';
  if (k.endsWith('id') || k.endsWith('ids')) return '123';
  if (k === 'currency_iso' || k === 'currency') return 'EUR';
  return 'sample';
};

export function sampleFor(schema, key = '') {
  const def = schema._def;
  switch (def.typeName) {
    case 'ZodOptional':
    case 'ZodNullable':
    case 'ZodDefault':
    case 'ZodCatch':
    case 'ZodReadonly':
    case 'ZodBranded':
      return sampleFor(def.innerType ?? def.type, key);
    case 'ZodEffects':
      return sampleFor(def.schema, key);
    case 'ZodPipeline':
      return sampleFor(def.in, key);
    case 'ZodLazy':
      return sampleFor(def.getter(), key);
    case 'ZodObject': {
      const shape = def.shape();
      const out = {};
      for (const [k, v] of Object.entries(shape)) out[k] = sampleFor(v, k);
      return out;
    }
    case 'ZodArray':
      return [sampleFor(def.type, key.replace(/s$/, ''))];
    case 'ZodString':
      return stringFor(key, def);
    case 'ZodNumber':
      return 123;
    case 'ZodBigInt':
      return 123n;
    case 'ZodBoolean':
      return true;
    case 'ZodEnum':
      return def.values[0];
    case 'ZodNativeEnum':
      return Object.values(def.values)[0];
    case 'ZodLiteral':
      return def.value;
    case 'ZodUnion':
    case 'ZodDiscriminatedUnion':
      return sampleFor([...def.options.values ? def.options.values() : def.options][0], key);
    case 'ZodRecord':
      return { sample: sampleFor(def.valueType, key) };
    case 'ZodAny':
    case 'ZodUnknown':
      return 'sample';
    default:
      return undefined;
  }
}
