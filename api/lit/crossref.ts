import { searchCrossref } from '../../server/literature.js'
import { json } from '../_util.js'
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams
  try { return json(await searchCrossref(q.get('q') || '', Math.min(Number(q.get('max')) || 10, 30))) } catch (e: any) { return json({ error: e.message }, 502) }
}
