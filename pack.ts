/**
 * Pack one trusted commit without mixing in edits from the working tree.
 * usage: bun pack.ts [--ref HEAD] [--edition eng] [--lang en] [--out file.html] [--alt <the other language's URL>]
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { $ } from 'bun'

const { values } = parseArgs({ options: { ref: { type: 'string', default: 'HEAD' }, out: { type: 'string' }, edition: { type: 'string' }, lang: { type: 'string' }, alt: { type: 'string' } } })
const root = import.meta.dir, edition = values.edition ?? process.env.DECK_EDITION ?? 'index', lang = values.lang ?? process.env.DECK_LANG ?? 'zh'
const commit = (await $`git -C ${root} rev-parse --verify --end-of-options ${values.ref + '^{commit}'}`.text()).trim()
const stamp = (await $`git -C ${root} log -1 --format=%cd-%h --date=format:%m%d ${commit}`.text()).trim()
const out = values.out ? resolve(values.out) : join(root, 'deck', 'export', `doggo-deck-${edition === 'index' ? '' : `${edition}-`}${lang === 'zh' ? '' : `${lang}-`}${stamp}.html`)
const tmp = mkdtempSync(join(tmpdir(), 'deck-pack-'))
try {
	await $`git -C ${root} archive ${commit} build.ts inline.ts fonts.py deck/src deck/fonts deck/media deck/vendor fonts licenses THIRD_PARTY_NOTICES.md | tar -x -C ${tmp}`
	await $`${process.execPath} inline.ts ${edition} ${lang} ${out} ${values.alt ?? []}`.cwd(tmp)
	console.log(`${out} · ${values.ref} ${stamp} · ${(Bun.file(out).size / 1024).toFixed(0)} KB`)
} finally {
	rmSync(tmp, { recursive: true, force: true })
}
