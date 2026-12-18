/**
 * Build an offline edition inside the disposable snapshot prepared by pack.ts.
 * All files, including this script, come from the selected commit.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { $ } from 'bun'
import { build, output, SOURCE } from './build.ts'

const [edition, lang, out, alt] = process.argv.slice(2)
if (!edition || !lang || !out) throw new Error('run bun pack.ts')
const root = import.meta.dir, deck = join(root, 'deck')
build(deck, edition, true, lang)
let html = await Bun.file(join(deck, output(edition, lang))).text()

// Match CSS aliases and canvas/font preloads to the renamed subsets.
const aliases: Record<string, string> = { WenKai: 'DeckKai', 'Source Han Sans CN': 'DeckSans', Inter: 'DeckLatin', 'JetBrains Mono': 'DeckMono' }
const fonts = [...html.matchAll(/@font-face \{ font-family: "([^"]+)";[^}]*?url\("\.\/(fonts\/[^"]+)"\)/g)]
const inputs = fonts.map(([, family, file]) => {
	if (!aliases[family]) throw new Error(`unknown web font: ${family}`)
	return `${file}=${aliases[family]}`
})
const chars = Buffer.from([...new Set(html)].join(''))
await $`uv run --script fonts.py ${inputs} < ${chars}`.cwd(root)
const familyNames = new RegExp(`\\b(${Object.keys(aliases).join('|')})\\b`, 'g')
html = html.replace(/<(style|script)\b[\s\S]*?<\/\1>/g, block =>
	block.replace(familyNames, family => aliases[family]))
for (const [, , file] of fonts) {
	const cut = await Bun.file(join(root, file.replace(/\.\w+$/, '.subset.woff2'))).bytes()
	html = html.replaceAll(`./${file}`, `data:font/woff2;base64,${Buffer.from(cut).toString('base64')}`)
}
for (const ref of new Set(html.match(/\.\/media\/[\w.-]+/g))) {
	const file = Bun.file(join(deck, ref))
	html = html.replaceAll(ref, `data:${file.type.split(';')[0]};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`)
}

// a module script cannot import over file://: the import map resolves at bundle time and the bundle goes inline
const MAP = /<script type="importmap">([\s\S]*?)<\/script>\n?/, MODULE = /(<script type="module">)([\s\S]*?)(<\/script>)/
const imports: Record<string, string> = JSON.parse(html.match(MAP)![1]).imports
const entry = join(deck, 'entry.js')
writeFileSync(entry, html.match(MODULE)![2])
const bundle = await Bun.build({
	entrypoints: [entry],
	minify: true,
	target: 'browser',
	plugins: [{
		name: 'importmap',
		setup(b) {
			b.onResolve({ filter: /^[^./]/ }, ({ path }) => {
				const key = Object.keys(imports).find(k => path === k || (k.endsWith('/') && path.startsWith(k)))
				return key ? { path: join(deck, imports[key] + path.slice(key.length)) } : undefined
			})
		},
	}],
})
const code = (await bundle.outputs[0].text()).replaceAll('</script', '<\\/script')
html = html.replace(MAP, '').replace(MODULE, (_, open, _body, close) => open + code + close)

// Add notices after bundling so minification can't drop them or add their glyphs to the subsets.
const notices = ['THIRD_PARTY_NOTICES.md', 'deck/vendor/three/LICENSE',
	...['LXGWWenKaiScreen', 'SourceHanSans', 'inter', 'jetbrains-mono'].map(f => `fonts/${f}-OFL.txt`),
	...['Apache-2.0', 'BSL-1.0', 'CC0-1.0', 'Lucide', 'claudedesignskills', 'frontend-slides', 'gl-matrix', 'wondelai-skills'].map(f => `licenses/${f}.txt`),
].map(file => `${file}\n\n${readFileSync(join(root, file), 'utf8')}`).join('\n\n')
const [label, close] = lang === SOURCE ? ['第三方许可', '关闭'] : ['Third-party licenses', 'Close']
// --alt: the same deck in the other language, a faint corner link that full screen hides; it keeps the open page
// ceiling: two languages; a third would need a list of them here
const other = alt ? `<a id="alt" href="${Bun.escapeHTML(alt)}" style="position:fixed;top:12px;right:16px;z-index:9;font:14px sans-serif;color:#888;text-decoration:none">${lang === SOURCE ? 'English' : '中文'}</a>
<style>:root:fullscreen #alt { display: none; }</style>
<script>document.getElementById('alt').addEventListener('click', e => { e.stopPropagation(); e.currentTarget.hash = deck.index + 1 })</script>
` : ''
html = html.replace('</body>', () => `${other}<dialog id="licenses" aria-label="${label}" style="margin:auto;max-width:80vw;max-height:80vh;padding:1.5rem">
<form method="dialog" style="position:sticky;top:0;text-align:right"><button style="padding:.4rem 1rem">${close}</button></form><pre style="white-space:pre-wrap;overflow-wrap:anywhere;user-select:text">${Bun.escapeHTML(notices)}</pre>
</dialog>
<script>
const licenses = document.getElementById('licenses')
for (const type of ['click', 'wheel', 'touchstart', 'touchend', 'keydown']) licenses.addEventListener(type, e => e.stopPropagation())
addEventListener('keydown', e => { if (e.key === 'l') licenses.showModal() })
if (location.hash === '#licenses') licenses.showModal()
</script>
</body>`)

await Bun.write(out, html)
