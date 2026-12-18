/**
 * Assemble the pages of each edition into a fixed-stage HTML deck, in Chinese and in each translation in deck/src/lang/.
 * usage: bun build.ts [dir, default deck] | --ordinal <file prefix>
 */
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

type Row = string | [name: string, chapter: string]
/** A translation: a page name, or "*" for every page, to { Chinese phrase in the source: its translation } */
export type Book = Record<string, Record<string, string>>
const deck = join(import.meta.dir, 'deck')
// deck/src is written in Chinese; a translated build names its language: eng.en.html
export const SOURCE = 'zh'
export const output = (edition: string, lang = SOURCE) => `${edition}${lang === SOURCE ? '' : `.${lang}`}.html`
export const entry = () => output(process.env.DECK_EDITION ?? 'index', process.env.DECK_LANG)

/** Each translation, deck/src/lang/<lang>.json, by its language. */
export function books(dir = deck): Record<string, Book> {
	const at = join(dir, 'src', 'lang')
	if (!existsSync(at)) return {}
	return Object.fromEntries(readdirSync(at).filter(f => f.endsWith('.json')).sort().map(f => [f.slice(0, -5), JSON.parse(readFileSync(join(at, f), 'utf8'))]))
}

/** A page's code in a translation: each phrase of the page and of "*" gives way to its translation, the longest first; `used` collects the phrases met. */
export function translate(book: Book, page: string, text: string, used?: Set<string>) {
	const words = { ...book['*'], ...book[page] }
	const keys = Object.keys(words).filter(k => words[k]).sort((a, b) => b.length - a.length)
	if (!keys.length) return text
	return text.replace(new RegExp(keys.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g'), k => (used?.add(k), words[k]))
}

/** The Chinese runs left in translated code, comments aside. */
export const untranslated = (code: string) =>
	code.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|(?<![:\\])\/\/.*/g, '').match(/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]+/g) ?? []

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

/** The first edition also owns index.html; `lang` builds one language, unset all. Only the edition and language being packed must be complete. */
export function build(dir = deck, selected?: string, release = false, lang?: string) {
	const all = editions(dir), first = Object.keys(all)[0], tongues = books(dir)
	const langs = lang ? [lang] : [SOURCE, ...Object.keys(tongues)]
	for (const l of langs) if (l !== SOURCE && !Object.hasOwn(tongues, l)) throw new Error(`unknown language: ${l}`)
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
			return { f, name, section: retitled, style: take('style'), script: take('script') }
		})
		for (const l of langs) {
			const book = tongues[l], left: string[] = []
			const local = book ? parts.map(p => {
				const [section, style, script] = [p.section, p.style, p.script].map(code => translate(book, p.name, code))
				if (untranslated(section + style + script).length) left.push(p.name)
				return { ...p, section, style, script }
			}) : parts
			if (left.length) {
				const message = `${edition} ${l}: Chinese left on ${left.join(', ')}`
				if (release) throw new Error(message)
				console.warn(message)
			}
			const fill: Record<string, string> = {
				'/* @styles */': local.filter(p => p.style).map(p => `/* ${p.f} */\n${p.style}`).join('\n'),
				'<!-- @slides -->': local.map(p => `<!-- ${p.f} -->\n${p.section}`).join('\n'),
				'/* @engine */': engine,
				'/* @pages */': local.filter(p => p.script).map(p => `// ${p.f}\n{\n${p.script}\n}`).join('\n'),
			}
			const html = Object.entries(fill).reduce((s, [mark, text]) => s.replace(mark, () => text), book ? shell.replace(/<html lang="[^"]*"/, `<html lang="${l}"`) : shell)
			for (const out of new Set([output(edition, l), ...(edition === first ? [output('index', l)] : [])])) {
				const tmp = join(dir, `${out}.${process.pid}.tmp`)
				writeFileSync(tmp, html)
				renameSync(tmp, join(dir, out))
			}
			console.error(`${join(dir, output(edition, l))} · ${pages.length} pages · ${(html.length / 1024).toFixed(0)} KB`)
		}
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
