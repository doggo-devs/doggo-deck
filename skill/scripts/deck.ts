/**
 * Deck preview and export
 * serve | shot | pdf | video for a fixed-stage HTML deck; frames come from window.deck's virtual clock.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { advance, go, open as openDeck, type Session, serve, stage } from '../../capture.ts'

const USAGE = `usage: bun deck.ts <command> <deck-dir> [options]
  serve  [--port 4750]                       serve the deck on 127.0.0.1
  shot   [--slides 1,3-5] [--at 0.3,1,4] [--out dir]  PNG per slide and time (seconds after entering; default: its data-still)
  pdf    [--out file.pdf]                    one page per slide at its data-still
  video  [--out file.mp4] [--fps 30] [--slides 1-4] [--jobs 4]  every slide for its data-hold, exact frames, H.264; jobs browsers render runs of slides in parallel
  DECK_EDITION=<name> (environment) opens <name>.html instead of index.html; DECK_LANG=en opens its translation, <name>.en.html
  a deck with sources (<deck-dir>/src) is rebuilt before it is served or captured
  --gpu  (any command) render WebGL on the GPU through Edge's D3D11 on Windows instead of SwiftShader; several times faster for video`

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: {
		port: { type: 'string' },
		slides: { type: 'string' },
		at: { type: 'string' },
		out: { type: 'string' },
		fps: { type: 'string' },
		jobs: { type: 'string' },
		gpu: { type: 'boolean' },
	},
})
const [command, dirArg] = positionals
if (!command || !dirArg) {
	console.error(USAGE)
	process.exit(2)
}
const dir = resolve(dirArg)

// "1,3-5" -> [0,2,3,4]; undefined -> all
function pick(spec: string | undefined, count: number): number[] {
	if (!spec) return [...Array(count).keys()]
	return spec.split(',').flatMap(part => {
		const [a, b = a] = part.split('-').map(Number)
		return Array.from({ length: b - a + 1 }, (_, k) => a - 1 + k)
	}).filter(i => i >= 0 && i < count)
}

const open = () => openDeck(dir, { gpu: values.gpu })

// Video of `list` into one H.264 file. A slide whose predecessor this browser has not just played gets it played first in one
// step of its data-hold, so it enters as in one continuous run: the morph from that page's settled figure, its text fading out.
async function record({ page, times, close }: Session, list: number[], fps: number, file: string) {
	const ff = Bun.spawn(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file], { stdin: 'pipe' })
	const frames = (i: number) => Math.round(times[i].hold * fps)
	let last = -1
	for (const i of list) {
		if (i > 0 && last !== i - 1) {
			await go(page, i - 1)
			await advance(page, (frames(i - 1) * 1000) / fps)
		}
		await go(page, i)
		for (let f = 0; f < frames(i); f++) {
			await advance(page, 1000 / fps)
			ff.stdin.write(await page.screenshot({ type: 'png' }))
		}
		last = i
		console.log(`slide ${i + 1}: ${frames(i)} frames`)
	}
	ff.stdin.end()
	await close()
	return (await ff.exited) === 0
}

if (command === 'serve') {
	const s = serve(dir, Number(values.port ?? 4750))
	console.log(`deck on http://127.0.0.1:${s.port}/`)
} else if (command === 'shot') {
	const out = resolve(values.out ?? join(dir, 'shots'))
	mkdirSync(out, { recursive: true })
	const { page, times, close } = await open()
	for (const i of pick(values.slides, times.length)) {
		const ats = values.at ? values.at.split(',').map(Number) : [times[i].still]
		for await (const at of stage(page, i, ats)) {
			const file = join(out, `${String(i + 1).padStart(2, '0')}${values.at ? `@${at}s` : ''}.png`)
			await page.screenshot({ path: file })
			console.log(file)
		}
	}
	await close()
} else if (command === 'pdf') {
	const outFile = resolve(values.out ?? join(dir, 'export', 'deck.pdf'))
	mkdirSync(dirname(outFile), { recursive: true })
	const { page, times, close } = await open()
	// frames stay in memory: no shared frame directory for parallel or rerun exports to mix up
	const frames: Buffer[] = []
	for (const i of times.keys()) {
		for await (const _ of stage(page, i, [times[i].still])) frames.push(await page.screenshot({ type: 'png' }))
		console.log(`slide ${i + 1}/${times.length}`)
	}
	const imgs = frames.map(b => `<img src="data:image/png;base64,${b.toString('base64')}">`).join('')
	await page.setContent(`<style>@page{size:1920px 1080px;margin:0}*{margin:0}img{display:block;width:1920px;height:1080px;break-after:page}</style>${imgs}`, { waitUntil: 'load' })
	await page.pdf({ path: outFile, width: '1920px', height: '1080px', printBackground: true })
	await close()
	console.log(outFile)
} else if (command === 'video') {
	const fps = Number(values.fps ?? 30)
	const outFile = resolve(values.out ?? join(dir, 'export', 'deck.mp4'))
	mkdirSync(dirname(outFile), { recursive: true })
	const first = await open()
	const list = pick(values.slides, first.times.length)
	const jobs = Math.max(1, Math.min(Number(values.jobs ?? 4), list.length))
	// consecutive runs of about equal length: a slide goes to the job its midpoint falls in
	const holds = list.map(i => first.times[i].hold), total = holds.reduce((a, b) => a + b, 0)
	const runs: number[][] = Array.from({ length: jobs }, () => [])
	let acc = 0
	list.forEach((i, k) => { runs[Math.min(jobs - 1, Math.floor(((acc + holds[k] / 2) / total) * jobs))].push(i); acc += holds[k] })
	const parts = runs.filter(r => r.length)
	const tmp = mkdtempSync(join(tmpdir(), 'deck-video-'))
	const files = parts.length > 1 ? parts.map((_, k) => join(tmp, `${k}.mp4`)) : [outFile]
	const sessions = [first, ...(await Promise.all(parts.slice(1).map(() => open())))]
	const ok = await Promise.all(parts.map((r, k) => record(sessions[k], r, fps, files[k])))
	// the runs share one encoder setup, so the concat demuxer joins them without re-encoding
	if (ok.every(Boolean) && parts.length > 1) {
		writeFileSync(join(tmp, 'list.txt'), parts.map((_, k) => `file '${k}.mp4'\n`).join(''))
		const cat = Bun.spawn(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-i', join(tmp, 'list.txt'), '-c', 'copy', '-movflags', '+faststart', outFile])
		ok.push((await cat.exited) === 0)
	}
	rmSync(tmp, { recursive: true })
	if (!ok.every(Boolean)) process.exit(1)
	console.log(outFile)
} else {
	console.error(USAGE)
	process.exit(2)
}
