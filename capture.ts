/**
 * Deck capture: one start for every tool that renders frames (probe.ts, seam.ts, skill/scripts/deck.ts)
 * rebuilds a source deck, serves it, opens DECK_EDITION's HTML in DECK_LANG in capture mode with fonts loaded and the clock pinned
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type Page } from 'playwright'
import { build, entry } from './build.ts'

declare const deck: {
	slides: HTMLElement[]
	go(i: number): void
	advance(ms: number): Promise<void>
}

const built = new Set<string>()

/** Serves a deck directory on 127.0.0.1; a deck with sources (<dir>/src) is rebuilt first, once per process, so no tool reads a stale build. */
export function serve(dirArg: string, port = 0) {
	const dir = resolve(dirArg)
	if (!built.has(dir) && existsSync(join(dir, 'src'))) {
		build(dir, process.env.DECK_EDITION)
		built.add(dir)
	}
	return Bun.serve({
		hostname: '127.0.0.1',
		port,
		async fetch(req) {
			const path = decodeURIComponent(new URL(req.url).pathname)
			const file = Bun.file(join(dir, path.endsWith('/') ? `${path}index.html` : path))
			if (!resolve(dir, `.${path}`).startsWith(dir) || !(await file.exists())) return new Response('not found', { status: 404 })
			return new Response(file, { headers: { 'cache-control': 'no-store' } })
		},
	})
}

export const go = (page: Page, i: number) => page.evaluate(i => { deck.go(i) }, i)
export const advance = (page: Page, ms: number) => page.evaluate(ms => deck.advance(ms), ms)

/** An open deck: its page, each slide's data-hold and data-still in seconds, and close() for browser and server. */
export type Session = { page: Page; times: { hold: number; still: number }[]; close: () => Promise<void> }

export async function open(dir: string, { gpu = false } = {}): Promise<Session> {
	const server = serve(dir)
	// SwiftShader provides WebGL without a GPU; gpu uses Edge's D3D11 on Windows.
	// ceiling: gpu knows Windows only; another OS with a GPU would add its own ANGLE backend here
	const browser = await chromium.launch(gpu
		? { channel: 'msedge', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] }
		: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
	const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
	page.on('pageerror', e => console.error('page error:', e.message))
	page.on('console', m => m.type() === 'error' && console.error('console:', m.text()))
	await page.goto(`http://127.0.0.1:${server.port}/${entry()}?capture`, { waitUntil: 'networkidle' })
	await page.waitForFunction(() => 'deck' in window)
	await page.evaluate(() => document.fonts.ready)
	// pin the first page's CSS transitions to the virtual clock now, or they run out in real time while other browsers launch
	await advance(page, 0)
	const times = await page.evaluate(() =>
		deck.slides.map(s => {
			const hold = Number(s.dataset.hold ?? 5)
			return { hold, still: Number(s.dataset.still ?? hold) }
		}),
	)
	return { page, times, close: async () => { await browser.close(); server.stop(true) } }
}

// Enter slide i, then move the virtual clock to each requested second (ascending), yielding at each.
// A frame is a pure function of the page clock, so each second is one step; video renders every frame in its own loop.
export async function* stage(page: Page, i: number, secs: number[]) {
	await go(page, i)
	await advance(page, 0)
	let t = 0
	for (const sec of [...secs].sort((a, b) => a - b)) {
		await advance(page, sec * 1000 - t)
		t = sec * 1000
		yield sec
	}
}
