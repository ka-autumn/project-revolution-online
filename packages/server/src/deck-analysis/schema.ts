const line = { type: 'string', pattern: '\\S' }
const keys = { type: 'array', items: line }
const scene = { type: 'string', pattern: '^S[0-9]{6,}$' }

const deck = {
  kind: { const: 'deck' },
  out: keys,
  in: keys,
  reason: line,
  evidence_scene_ids: { type: 'array', items: scene, uniqueItems: true },
}
const play = {
  kind: { const: 'play' },
  scene_id: scene,
  instead: line,
  reason: line,
}

export const proposalSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'array',
  items: {
    oneOf: [deck, play].map((properties) => ({
      type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
    })),
  },
}

export type DeckProposal = {
  kind: 'deck'
  out: string[]
  in: string[]
  reason: string
  evidence_scene_ids: string[]
}

export type PlayProposal = {
  kind: 'play'
  scene_id: string
  instead: string
  reason: string
}

export function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isText)
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && /\S/u.test(value)
}

function isSceneId(value: unknown): value is string {
  return typeof value === 'string' && new RegExp(scene.pattern, 'u').test(value)
}

export function isProposal(value: unknown): value is DeckProposal | PlayProposal {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const fields = value as Record<string, unknown>
  const schema = proposalSchema.items.oneOf.find(({ properties }) => properties.kind.const === fields.kind)
  if (!schema || schema.required.length !== Object.keys(fields).length ||
    !schema.required.every((key) => Object.hasOwn(fields, key)) || !isText(fields.reason)) return false
  if (fields.kind === 'play') return isSceneId(fields.scene_id) && isText(fields.instead)
  const evidence = fields.evidence_scene_ids
  return isStringList(fields.out) && isStringList(fields.in) && Array.isArray(evidence) &&
    evidence.every(isSceneId) && new Set(evidence).size === evidence.length
}
