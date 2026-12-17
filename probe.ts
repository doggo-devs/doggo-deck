/**
 * Node probe: stage coordinates of net nodes on one deck page at one second, for placing labels
 * usage: bun probe.ts <page ordinal in DECK_EDITION's order> <sec> <ids: 0,7,82 or 11-20> [deck dir, default deck]
 */
import { join } from 'node:path'
import { open, stage } from './capture.ts'

const [slide, sec, spec, dir = join(import.meta.dir, 'deck')] = process.argv.slice(2)
const ids = spec.split(',').flatMap(p => { const [a, b = a] = p.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, k) => a + k) })
const { page, close } = await open(dir)
for await (const _ of stage(page, Number(slide) - 1, [Number(sec)]));
console.log(JSON.stringify(await page.evaluate(ids => (window as any).deck.world.probe(ids), ids)))
await close()
