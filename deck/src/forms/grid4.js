/**
 * Four-dimensional grid: n^4 dots in 4D perspective (far w layers shrink, so n cubes nest); each agent's cross is the four grid rows through it
 * grid4(F, { n, step, at, eye, gap, rot, show, picks, on, pace, ext }) -> { dot(i, j, k, l), agents, ends }; axes past `show` fold to 0, ends[a] closes the first agent's row a
 */
function grid4(F, { n = 5, step = 86, at = V(), eye = 6.5, gap = 1.3, rot = q => q, show = 4, picks = [], on = [], pace = 0.1, ext = [1, 1, 1, 1] } = {}) {
	const h = (n - 1) / 2, n4 = n ** 4, P = picks[0]
	const g = (i, j, k, l) => ((i * n + j) * n + k) * n + l
	const f0 = eye / (eye + h), f1 = eye / (eye - h)
	// 4D perspective: nearness in w scales the size (not the ends', which mark the rows), and dims the far dots once the w axis is out; agents and ends keep full alpha
	const put = (id, q, a = 1) => {
		const c = rot(q), f = eye / (eye - c[3])
		F.at(id, V(c[0], c[1], c[2]).multiplyScalar(f * step).add(at))
		if (F.kind[id] !== 5) F.size[id] *= f
		F.alpha[id] = F.kind[id] === 4 && show > 3 ? a * (0.45 + 0.55 * clamp01((f - f0) / (f1 - f0))) : a
	}
	const fold = c => c.map((v, a) => (a < show ? v - h : 0))
	const agents = F.add(picks.length, { kind: 1, hot: 1, size: 1.5 })
	const idOf = new Int32Array(n4).fill(-1)
	picks.forEach((p, k) => { idOf[g(...p)] = agents[k] })
	const rest = F.add(n4 - picks.length, { kind: 4 })
	for (let q = 0, r = 0; q < n4; q++) if (idOf[q] < 0) idOf[q] = rest[r++]
	const ends = F.add(P ? 4 : 0, { kind: 5 })
	const dot = (i, j, k, l) => idOf[g(i, j, k, l)]

	for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) for (let l = 0; l < n; l++) {
		const c = [i, j, k, l], id = dot(...c)
		// a folded axis stacks n copies on one spot: only the copy in the first agent's slice shows, so its cross is drawn from the first frame and stacked lines never add up
		const hidden = c.some((v, a) => a >= show && v !== (P ? P[a] : h))
		put(id, fold(c), hidden && F.kind[id] === 4 ? 0 : 1)
		for (let a = 0; a < 4; a++) if (c[a] + 1 < n) { const d = [...c]; d[a]++; F.link(id, dot(...d), 0) }
	}
	// cross: the four rows through each agent, drawn again as current lines; a timed cross (on[k] >= 0) grows out of its agent, one grid step per `pace` seconds
	picks.forEach((p, k) => p.forEach((v, a) => {
		for (let i = 0; i + 1 < n; i++) {
			const x = [...p], y = [...p], d = i < v ? v - i - 1 : i - v
			x[a] = i; y[a] = i + 1
			F.link(dot(...x), dot(...y), 3, 0, { on: on[k] >= 0 ? on[k] + d * pace : -1 })
		}
	}))
	// the first agent's rows run on past the grid by `gap` to an end point on the `ext` side; a folded axis keeps its end on the agent, hidden
	if (P) for (let a = 0; a < 4; a++) {
		const q = [...P], last = [...P]
		q[a] = ext[a] > 0 ? n - 1 + gap : -gap
		last[a] = ext[a] > 0 ? n - 1 : 0
		put(ends[a], fold(a < show ? q : P), a < show ? 1 : 0)
		F.link(dot(...last), ends[a], 3)
	}
	return { dot, agents, ends }
}
