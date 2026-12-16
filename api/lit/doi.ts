import { doiToBibtex } from '../../server/literature.js'
import { json } from '../_util.js'
export async function GET(req: Request) {
  try { return json({ bibtex: await doiToBibtex(new URL(req.url).searchParams.get('doi') || '') }) } catch (e: any) { return json({ error: e.message }, 400) }
}
