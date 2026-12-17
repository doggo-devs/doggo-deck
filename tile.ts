/**
 * Tile: crops one region out of several screenshots and lays the crops in a grid in one PNG, to check frames side by side
 * usage: bun tile.ts <out.png> <x,y,w,h[@scale]> <cols> <png...>   e.g. bun tile.ts /tmp/p.png 0,0,1920,1080@0.4 3 a.png b.png c.png
 */
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const [out, spec, cols, ...files] = process.argv.slice(2)
const [box, scale = '1'] = spec.split('@'), [x, y, w, h] = box.split(',').map(Number), n = Number(cols), k = Number(scale)
const cells = files.map(f => `<div style="width:${w}px;height:${h}px;overflow:hidden"><img src="file://${resolve(f)}" style="display:block;margin:-${y}px 0 0 -${x}px"></div>`)
const html = `<body style="margin:0;zoom:${k};background:#888;display:grid;grid-template-columns:repeat(${n},${w}px);gap:8px;padding:8px;width:max-content">${cells.join('')}</body>`
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: Math.ceil((n * (w + 8) + 8) * k), height: Math.ceil((Math.ceil(files.length / n) * (h + 8) + 8) * k) } })
await page.goto('file:///tmp/')
await page.setContent(html, { waitUntil: 'load' })
await page.screenshot({ path: out })
await browser.close()
console.log(out)
