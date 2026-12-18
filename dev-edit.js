// Copy editing in the dev preview: E stops the open slide at its still and arms it; each changed text goes to POST /__edit, which rewrites
// its line in deck/src, or on a translated page its phrase in deck/src/lang/<lang>.json; E (or Esc outside the text) again puts the text
// back in place and lets the clock run on, without a reload.
{
	const SEL = 'div.h, div.sub, div.who, div.lab, div.note'
	// the split characters and lines (.ch, .ln) go back to the source's one run of text
	const plain = el => { for (const s of el.querySelectorAll('.ch, .ln')) s.replaceWith(...s.childNodes); return el.innerHTML.trim() }
	const clean = h => h.replace(/<\/?(?:div|p)[^>]*>/g, '<br>').replace(/&nbsp;/g, ' ').replace(/<(?!br>|\/?b>|\/?sup>|\/small>|small[\s>])[^>]*>/g, '').replace(/^(?:\s*<br>)+|(?:\s*<br>)+$/g, '').trim()
	document.head.insertAdjacentHTML('beforeend', `<style>
.slide.edit canvas { pointer-events: none; }
.slide.active.edit .lab { opacity: 1 !important; transition: none !important; }
.slide.edit :is(.h, .sub, .who, .lab, .note) { cursor: text; outline: 1px dashed color-mix(in srgb, currentColor 40%, transparent); outline-offset: 6px; }
.slide.edit :is(.h, .sub, .who, .lab, .note):focus { outline: 2px solid var(--accent); }
</style>`)
	let slide, saved = Promise.resolve(), armed = Promise.resolve(), stale = false
	// stops the page clock at the slide's still (data-still), so labels and lines hold where they settle until E again
	const freeze = async () => {
		if (!window.deck) return
		const s = deck.slides[deck.index], hold = Number(s.dataset.hold ?? 5)
		const ms = Math.max(0, (Number(s.dataset.still ?? hold) - deck.time()) * 1000)
		// CSS transitions already running keep their own progress; advance() would restart them from the freeze
		const running = document.getAnimations().map(a => [a, Number(a.currentTime) || 0])
		deck.capture(true)
		await deck.advance(ms)
		for (const [a, t] of running) if (a.playState !== 'finished') a.currentTime = t + ms
	}
	const arm = () => { window.editing = true; armed = arming() } // the reload script waits while editing is set
	const arming = async () => {
		await freeze()
		slide = document.querySelector('.slide.active')
		slide.classList.add('edit')
		// one run of text, so that typing and line breaks behave
		for (const el of slide.querySelectorAll(SEL)) {
			el.innerHTML = el.dataset.old = plain(el)
			el.contentEditable = 'true'
		}
	}
	const save = async el => {
		let next = clean(el.innerHTML)
		const old = el.dataset.old
		// retyping all of a text that is one <small> deletes the element in the browser; keep the size the page gave it
		const wrap = old.match(/^(<small\b[^>]*>)[\s\S]*<\/small>$/)
		if (wrap && next && !next.includes('<small')) next = `${wrap[1]}${next}</small>`
		// a paste, or retyping over a <b> (Chrome keeps only its colour, as <font>), drops the emphasis; put it back while its phrase stands once
		if (!bared.delete(el) && !next.includes('<b>')) for (const [, x] of old.matchAll(/<b>([^<]+)<\/b>/g)) if (next.split(x).length === 2) next = next.replace(x, () => `<b>${x}</b>`)
		if (next === old) return
		const k = [...slide.querySelectorAll(SEL)].indexOf(el)
		const res = await fetch('/__edit', { method: 'POST', body: JSON.stringify({ id: slide.id, k, old, next, lang: document.documentElement.lang }) })
		if (res.ok) el.dataset.old = next
		else stale = true, alert(`Not saved (${res.status}): this text has changed in the source. Press E to leave, then edit again.`)
	}
	// Ctrl+B: a selection within one line becomes a <b>; inside a <b>, that <b> goes and save() does not put it back
	const bared = new WeakSet()
	const bold = el => {
		const r = getSelection().getRangeAt(0), n = r.commonAncestorContainer, b = (n.nodeType === 3 ? n.parentNode : n).closest('b')
		if (b && el.contains(b)) return b.replaceWith(...b.childNodes), el.normalize(), bared.add(el)
		if (r.collapsed || r.cloneContents().querySelector('br, b, small')) return
		const w = document.createElement('b')
		w.append(r.extractContents())
		r.insertNode(w)
		getSelection().selectAllChildren(w)
	}
	// a full reload rebuilds the WebGL stage from blank, which takes seconds; only a refused save needs the source again
	const disarm = async () => {
		await armed
		await saved
		if (stale) return location.reload()
		for (const el of slide.querySelectorAll(SEL)) {
			el.removeAttribute('contenteditable')
			el.innerHTML = el.dataset.old // what the source now holds
			delete el.dataset.old
			if (!el.hasAttribute('data-split')) continue
			deck.split(el)
			// lit lines are CSS animations from the page's entry; new ones would start over, so set them to the page clock
			for (const a of el.getAnimations({ subtree: true })) a.currentTime = deck.time() * 1000
		}
		slide.classList.remove('edit')
		window.editing = false
		deck.capture(false)
	}
	addEventListener('focusout', e => { if (window.editing && e.target.matches?.(SEL)) saved = saved.then(() => save(e.target)) })
	addEventListener('paste', e => {
		if (!e.target.isContentEditable) return
		e.preventDefault()
		// one insertText of several lines makes a <div> per line, which clean() reads as an extra empty line; break them as Enter does
		e.clipboardData.getData('text/plain').split(/\r?\n/).forEach((t, i) => { i && document.execCommand('insertLineBreak'); t && document.execCommand('insertText', false, t) })
	})
	// capture phase: while a slide is armed, keys and clicks do not turn the page
	addEventListener('keydown', e => {
		const typing = e.target.isContentEditable
		if (typing && e.key === 'Enter') { e.preventDefault(); document.execCommand('insertLineBreak') }
		else if (typing && e.key === 'Escape') e.target.blur()
		else if (typing && (e.ctrlKey || e.metaKey) && e.code === 'KeyB') { e.preventDefault(); bold(e.target) }
		else if (!typing && window.editing && e.key === 'Escape') disarm()
		else if (!typing && e.key === 'e' && !e.ctrlKey && !e.metaKey) window.editing ? disarm() : arm()
		if (window.editing) e.stopPropagation()
	}, true)
	addEventListener('click', e => window.editing && e.stopPropagation(), true)
}
