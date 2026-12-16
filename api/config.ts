import { TEMPLATES } from '../server/templates.js'
import { json } from './_util.js'

export function GET() {
  return json({
    mode: 'browser',
    hasServerKey: !!process.env.OPENPRISM_API_KEY,
    baseUrl: process.env.OPENPRISM_BASE_URL || '',
    model: process.env.OPENPRISM_MODEL || '',
    templates: TEMPLATES.map(({ id, name, description }) => ({ id, name, description })),
    engine: 'tectonic',
  })
}
