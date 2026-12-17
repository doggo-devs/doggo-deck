/**
 * Page-turn frames: builds the deck, plays page a for its hold, turns to page b and shoots at the given seconds after the turn
 * usage: bun seam.ts <secs, e.g. 0.15,0.35,0.6> <a-b>...   (page ordinals in DECK_EDITION's order; output: /tmp/ds-<worktree name>/seam-<a-b>.png, frames under seam/)
 */
import { mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { $ } from 'bun'
import { open, stage } from './capture.ts'

const [secs, ...pairs] = process.argv.slice(2), times = secs.split(',').map(Number)
const out = `/tmp/ds-${basename(import.meta.dir)}`
mkdirSync(join(out, 'seam'), { recursive: true })
const { page, times: slides, close } = await open(join(import.meta.dir, 'deck'))
for (const pair of pairs) {
	const [a, b] = pair.split('-').map(Number), files: string[] = []
	for await (const _ of stage(page, a - 1, [slides[a - 1].hold]));
	for await (const s of stage(page, b - 1, times)) {
		files.push(join(out, 'seam', `${pair}@${s}.png`))
		await page.screenshot({ path: files.at(-1) })
	}
	await $`bun ${join(import.meta.dir, 'tile.ts')} ${join(out, `seam-${pair}.png`)} 0,0,1920,1080@0.33 ${times.length} ${files}`
}
await close()
