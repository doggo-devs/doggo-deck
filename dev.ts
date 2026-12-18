/**
 * Deck dev server: rebuilds deck/src on change, serves deck/ on loopback, reloads the open page, writes copy edits back to the page's language
 * usage: bun dev.ts [port, default 4750]; in the page, E arms the open slide for editing (dev-edit.js)
 */
import { readdirSync, readFileSync, watch, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { books, build, translate } from './build.ts'

const dir = join(import.meta.dir, 'deck')
const port = Number(process.argv[2] ?? 4750)
const RELOAD = `<script>new EventSource('/__reload').onmessage = () => window.editing || location.reload()</script>`
// read per page load, so a change to dev-edit.js needs no restart
const edits = () => `<script>${readFileSync(join(import.meta.dir, 'dev-edit.js'), 'utf8')}</script>`
// page files the preview itself just rewrote: the deck rebuilds, but the open page already shows the text, so it does not reload
const quiet = new Map<string, number>()
// the text a reader edits in place: titles, subs, scene names, labels and footnotes, in source order; none holds a <div>; a <small> keeps its attributes through an edit
const TEXT = /(<div\b[^>]*\bclass="(?:[^"]* )?(?:h|sub|who|lab|note)(?: [^"]*)?"[^>]*>)([\s\S]*?)(?=<\/div>)/g
const text = new TextEncoder()
const ping = text.encode('data: reload\n\n')
const clients = new Set<ReadableStreamDefaultController<Uint8Array>>()

function events() {
	let me: ReadableStreamDefaultController<Uint8Array>
	const stream = new ReadableStream<Uint8Array>({
		start(c) { me = c; clients.add(c); c.enqueue(text.encode(': open\n\n')) }, // a first chunk sends the headers
		cancel() { clients.delete(me) },
	})
	return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
}

// Rewrites the k-th text of page `id` ("s-07") when it still reads `old`: in the page's source, or in a translated page as that text's phrase
// in deck/src/lang/<lang>.json; the edit stays uncommitted in the working tree.
async function edit(req: Request) {
	const { id, k, old, next, lang } = (await req.json()) as { id: string; k: number; old: string; next: string; lang: string }
	const name = readdirSync(join(dir, 'src')).find(f => f.startsWith(`${id.slice(2)}-`))
	if (!name) return new Response('no such page', { status: 404 })
	const book = books(dir)[lang], page = name.replace(/^\d+-|\.html$/g, '')
	const text = next.replace(/<(?!br>|\/?b>|\/?sup>|\/small>|small[\s>])[^>]*>/g, '') // the tags dev-edit.js clean() lets through
	let n = 0, phrase: string | undefined
	const html = readFileSync(join(dir, 'src', name), 'utf8').replace(TEXT, (all, open: string, inner: string) => {
		if (n++ !== k) return all
		phrase = inner.trim()
		return open + text
	})
	if (phrase === undefined || (book ? translate(book, page, phrase) : phrase) !== old) return new Response('stale', { status: 409 })
	if (book) (book[page] ??= {})[phrase] = text
	const file = join('src', ...(book ? ['lang', `${lang}.json`] : [name]))
	quiet.set(file, Date.now() + 1000)
	writeFileSync(join(dir, file), book ? `${JSON.stringify(book, null, '\t')}\n` : html)
	return new Response(null, { status: 204 })
}

function refresh(rebuild: boolean, reload: boolean) {
	try {
		if (rebuild) build()
		if (reload) for (const c of clients) c.enqueue(ping)
	} catch (e) { console.error(String(e)) } // a broken page keeps the last good build on screen
}

build()
let timer: Timer | undefined
let dirty = false, loud = false
watch(dir, { recursive: true }, (_, name) => {
	const [top] = (name ?? '').split(/[\\/]/)
	if (top !== 'src' && top !== 'media') return
	dirty ||= top === 'src'
	loud ||= !((quiet.get(name ?? '') ?? 0) > Date.now())
	clearTimeout(timer)
	timer = setTimeout(() => { refresh(dirty, loud); dirty = loud = false }, 80)
})

// both loopback families: a browser may resolve localhost to either
for (const hostname of ['127.0.0.1', '::1']) Bun.serve({
	hostname,
	port,
	idleTimeout: 0, // the event stream stays open
	async fetch(req) {
		const path = decodeURIComponent(new URL(req.url).pathname)
		if (path === '/__reload') return events()
		if (path === '/__edit' && req.method === 'POST') return edit(req)
		const file = Bun.file(join(dir, path.endsWith('/') ? `${path}index.html` : path))
		if (!resolve(dir, `.${path}`).startsWith(dir) || !(await file.exists())) return new Response('not found', { status: 404 })
		// the fonts (about 50 MB) stay in the browser's cache across the reloads on every save; the rest is never cached
		const headers = { 'cache-control': path.startsWith('/fonts/') ? 'max-age=86400' : 'no-store' }
		if (!/(\/|^\/[\w.-]+\.html)$/.test(path)) return new Response(file, { headers })
		return new Response((await file.text()).replace('</body>', `${RELOAD}${edits()}</body>`), { headers: { ...headers, 'content-type': 'text/html;charset=utf-8' } })
	},
})
console.log(`http://localhost:${port}/`)
