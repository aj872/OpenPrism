/** Literature search: arXiv and Crossref, plus DOI → BibTeX. */
import { XMLParser } from 'fast-xml-parser'

export interface Paper {
  source: 'arxiv' | 'crossref'
  id: string
  title: string
  authors: string[]
  year?: number
  venue?: string
  abstract?: string
  url?: string
  pdf?: string
  doi?: string
  bibtex: string
}

const clean = (s: any) => String(s ?? '').replace(/\s+/g, ' ').trim()

function citeKey(authors: string[], year: number | undefined, title: string) {
  const last = (authors[0] || 'anon').split(/\s+/).pop()!.toLowerCase().normalize('NFKD').replace(/[^a-z]/g, '') || 'anon'
  const word = title.toLowerCase().split(/\s+/).map((w) => w.replace(/[^a-z]/g, ''))
    .find((w) => w.length > 3 && !['with', 'from', 'that', 'this', 'towards', 'using', 'their', 'into'].includes(w)) || 'paper'
  return `${last}${year || ''}${word}`
}

const esc = (s: string) => s.replace(/([&%#_])/g, '\\$1')

const STOP = new Set(['a', 'an', 'the', 'is', 'are', 'of', 'in', 'on', 'for', 'to', 'and', 'or', 'all', 'you', 'we', 'with', 'by', 'from', 'at', 'as', 'be', 'it', 'its', 'via', 'how', 'what', 'do', 'does', 'can', 'need'])

export async function searchArxiv(q: string, max = 10): Promise<Paper[]> {
  // An arXiv id goes straight to that paper.
  const idm = q.trim().match(/^(?:arxiv:)?(\d{4}\.\d{4,5}|[a-z-]+\/\d{7})(v\d+)?$/i)
  if (idm) return fetchArxiv(`id_list=${idm[1]}`, max)
  const words = q.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean)
  const terms = words.filter((w) => !STOP.has(w))
  const phrase = `ti:%22${encodeURIComponent(words.join(' '))}%22`
  const and = (terms.length ? terms : words).map((w) => `all:${encodeURIComponent(w)}`).join('+AND+')
  const exact = words.length > 2 ? await fetchArxiv(`search_query=${phrase}`, Math.min(max, 3)).catch(() => []) : []
  const broad = await fetchArxiv(`search_query=${and}`, max)
  const seen = new Set(exact.map((p) => p.id))
  const results = [...exact, ...broad.filter((p) => !seen.has(p.id))].slice(0, max)
  if (results.length || terms.length < 2) return results
  return fetchArxiv(`search_query=${terms.map((w) => `all:${encodeURIComponent(w)}`).join('+OR+')}`, max)
}

async function fetchArxiv(qs: string, max: number): Promise<Paper[]> {
  const url = `https://export.arxiv.org/api/query?${qs}&start=0&max_results=${max}&sortBy=relevance`
  const r = await fetch(url, { headers: { 'User-Agent': 'OpenPrism (https://github.com/aj872/OpenPrism)' } })
  if (!r.ok) throw new Error(`arXiv returned ${r.status}`)
  const xml = await r.text()
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' }).parse(xml)
  let entries = doc.feed?.entry || []
  if (!Array.isArray(entries)) entries = [entries]
  return entries.map((e: any): Paper => {
    const authors = (Array.isArray(e.author) ? e.author : [e.author]).filter(Boolean).map((a: any) => clean(a.name))
    const absUrl = clean(e.id)
    const arxivId = absUrl.replace(/^https?:\/\/arxiv\.org\/abs\//, '').replace(/v\d+$/, '')
    const year = Number(clean(e.published).slice(0, 4)) || undefined
    const title = clean(e.title)
    const links = Array.isArray(e.link) ? e.link : [e.link]
    const pdf = links.find((l: any) => l?.title === 'pdf')?.href
    const doi = e['arxiv:doi'] ? clean(e['arxiv:doi']['#text'] ?? e['arxiv:doi']) : undefined
    const cat = e['arxiv:primary_category']?.term
    const key = citeKey(authors, year, title)
    const bibtex = `@misc{${key},
  title         = {${esc(title)}},
  author        = {${authors.join(' and ')}},
  year          = {${year ?? ''}},
  eprint        = {${arxivId}},
  archivePrefix = {arXiv},${cat ? `\n  primaryClass  = {${cat}},` : ''}${doi ? `\n  doi           = {${doi}},` : ''}
  url           = {https://arxiv.org/abs/${arxivId}}
}`
    return { source: 'arxiv', id: arxivId, title, authors, year, venue: cat ? `arXiv (${cat})` : 'arXiv', abstract: clean(e.summary), url: absUrl, pdf, doi, bibtex }
  })
}

export async function searchCrossref(q: string, max = 10): Promise<Paper[]> {
  const url = `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(q)}&rows=${max}&select=DOI,title,author,issued,container-title,type,abstract,URL`
  const r = await fetch(url, { headers: { 'User-Agent': 'OpenPrism (https://github.com/aj872/OpenPrism)' } })
  if (!r.ok) throw new Error(`Crossref returned ${r.status}`)
  const j: any = await r.json()
  return (j.message?.items || []).map((it: any): Paper => {
    const authors = (it.author || []).map((a: any) => clean([a.given, a.family].filter(Boolean).join(' ') || a.name))
    const year = it.issued?.['date-parts']?.[0]?.[0]
    const title = clean(it.title?.[0] || 'Untitled')
    const venue = clean(it['container-title']?.[0] || '')
    const key = citeKey(authors, year, title)
    const type = it.type === 'journal-article' ? 'article' : it.type?.includes('proceedings') ? 'inproceedings' : 'misc'
    const venueField = type === 'article' ? 'journal' : type === 'inproceedings' ? 'booktitle' : 'howpublished'
    const bibtex = `@${type}{${key},
  title   = {${esc(title)}},
  author  = {${authors.join(' and ')}},${venue ? `\n  ${venueField.padEnd(7)} = {${esc(venue)}},` : ''}
  year    = {${year ?? ''}},
  doi     = {${it.DOI}}
}`
    return {
      source: 'crossref', id: it.DOI, title, authors, year, venue, doi: it.DOI, url: it.URL,
      abstract: it.abstract ? clean(String(it.abstract).replace(/<[^>]+>/g, ' ')) : undefined, bibtex,
    }
  })
}

export async function doiToBibtex(doi: string): Promise<string> {
  const d = doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, '').trim()
  if (!/^10\.\d{4,9}\/\S+$/.test(d)) throw new Error('That does not look like a DOI')
  const r = await fetch(`https://doi.org/${d}`, { headers: { Accept: 'application/x-bibtex; charset=utf-8', 'User-Agent': 'OpenPrism' }, redirect: 'follow' })
  if (!r.ok) throw new Error(`DOI lookup failed (${r.status})`)
  return (await r.text()).trim()
}
