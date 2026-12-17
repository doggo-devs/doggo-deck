/**
 * Assemble the pages of each edition into a fixed-stage HTML deck.
 * usage: bun build.ts [dir, default deck] | --ordinal <file prefix>
 */
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

type Row = string | [name: string, chapter: string]
const deck = join(import.meta.dir, 'deck')
export const entry = () => `${process.env.DECK_EDITION ?? 'index'}.html`

/** Resolve names once. Ordinals count drawn pages only; an edition can override a page's chapter. */
export function editions(dir = deck) {
	const src = join(dir, 'src')
	const read = (file: string) => readFileSync(join(src, file), 'utf8')
	const files = readdirSync(src).filter(f => /^\d+-.+\.html$/.test(f)).sort()
	const stem = (file: string) => file.replace(/^\d+-|\.html$/g, '')
	const order: Record<string, Row[]> = existsSync(join(src, 'editions.json')) ? JSON.parse(read('editions.json')) : { index: files.map(stem) }
	return Object.fromEntries(Object.entries(order).map(([edition, rows]) => {
		const missing: string[] = [], duplicates = new Set<string>(), seen = new Set<string>()
		let ordinal = 0
		const pages = rows.flatMap(row => {
			const [name, override] = typeof row === 'string' ? [row] : row
			const [file, other] = files.filter(f => stem(f) === name)
			if (other || seen.has(name)) duplicates.add(name)
			seen.add(name)
			if (!file) { missing.push(name); return [] }
			const html = read(file)
			const chapter = override ?? html.match(/<section\b[^>]*\bdata-chapter="([^"]*)"/)?.[1] ?? ''
			return [{ name, file, chapter, override, ordinal: ++ordinal, html }]
		})
		return [edition, { edition, pages, missing, duplicates: [...duplicates] }]
	}))
}

function checkAssets(dir: string, owner: string, html: string) {
	for (const [, path] of html.matchAll(/\.\/((?:fonts|media|vendor)\/[\w./-]+)/g)) {
		if (!path.endsWith('/') && !existsSync(join(dir, path))) throw new Error(`${owner}: missing ${path}`)
	}
}

/** The first edition also owns index.html. Only the edition being packed must be complete. */
export function build(dir = deck, selected?: string, release = false) {
	const all = editions(dir), first = Object.keys(all)[0]
	const src = join(dir, 'src')
	const read = (f: string) => readFileSync(join(src, f), 'utf8')
	const forms = readdirSync(join(src, 'forms')).filter(f => f.endsWith('.js')).sort()
	const engine = [read('engine.js'), ...forms.map(f => `// forms/${f}\n${read(`forms/${f}`)}`)].join('\n')
	const shell = read('shell.html')
	for (const edition of selected ? [selected === 'index' ? first : selected] : Object.keys(all)) {
		if (!Object.hasOwn(all, edition) || !/^[\w-]+$/.test(edition)) throw new Error(`unknown edition: ${edition}`)
		const { pages, missing, duplicates } = all[edition]
		const issues = [missing.length && `missing: ${missing.join(', ')}`, duplicates.length && `duplicate: ${duplicates.join(', ')}`].filter(Boolean).join('; ')
		if (issues || !pages.length) {
			const message = `${edition}: ${issues || 'no pages'}`
			if (release) throw new Error(message)
			console.warn(message)
		}
		if (release) checkAssets(dir, 'shell', shell)
		const parts = pages.map(({ file: f, name, html, override }) => {
			if (release) checkAssets(dir, name, html)
			const section = html.match(/<section[\s\S]*<\/section>/)?.[0]
			if (!section) throw new Error(`${f}: no <section>`)
			const take = (tag: string) => [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => m[1].trim()).join('\n')
			const retitled = override === undefined ? section : section.replace(/^<section\b[^>]*>/, open =>
				/\bdata-chapter=/.test(open) ? open.replace(/\bdata-chapter="[^"]*"/, `data-chapter="${override}"`) : open.replace(/>$/, ` data-chapter="${override}">`))
			return { f, section: retitled, style: take('style'), script: take('script') }
		})
		const fill: Record<string, string> = {
			'/* @styles */': parts.filter(p => p.style).map(p => `/* ${p.f} */\n${p.style}`).join('\n'),
			'<!-- @slides -->': parts.map(p => `<!-- ${p.f} -->\n${p.section}`).join('\n'),
			'/* @engine */': engine,
			'/* @pages */': parts.filter(p => p.script).map(p => `// ${p.f}\n{\n${p.script}\n}`).join('\n'),
		}
		const html = Object.entries(fill).reduce((s, [mark, text]) => s.replace(mark, () => text), shell)
		for (const out of new Set([`${edition}.html`, ...(edition === first ? ['index.html'] : [])])) {
			const tmp = join(dir, `${out}.${process.pid}.tmp`)
			writeFileSync(tmp, html)
			renameSync(tmp, join(dir, out))
		}
		console.error(`${join(dir, `${edition}.html`)} · ${pages.length} pages · ${(html.length / 1024).toFixed(0)} KB`)
	}
	return all
}

if (import.meta.main) {
	const [a, b] = process.argv.slice(2)
	if (a === '--ordinal') {
		const all = editions(), edition = process.env.DECK_EDITION ?? Object.keys(all)[0]
		const pages = all[edition]?.pages.filter(p => p.file.startsWith(b)) ?? []
		if (pages.length !== 1) throw new Error(`expected one page for ${b} in ${entry()}`)
		console.log(pages[0].ordinal)
	} else build(a && resolve(a))
}
