/**
 * Torus grid: the long way round passes every platform, the short way round passes every person; one person is one closed line
 * torus(F, { m, n, sub, R, r, at, rot, me }) -> ids[q][j]; q < m * sub steps the long circle (platforms where q % sub == 0, bend points elsewhere), j < n the tube
 */
function torus(F, { m = 8, n = 24, sub = 4, R = 300, r = 118, at = V(), rot = new THREE.Euler(), me = 6 } = {}) {
	const Q = m * sub, ids = Array.from({ length: Q }, () => [])
	const platforms = Array.from({ length: m }, (_, k) => k * sub), bends = Array.from({ length: Q }, (_, q) => q).filter(q => q % sub)
	// allocation order: this person on every platform, the others on every platform, then the invisible bend points
	F.add(m, { kind: 0 }).forEach((id, k) => { ids[platforms[k]][me] = id })
	const others = Array.from({ length: n }, (_, j) => j).filter(j => j !== me)
	const got = F.add(m * others.length, { kind: 4 })
	platforms.forEach((q, k) => others.forEach((j, c) => { ids[q][j] = got[k * others.length + c] }))
	const bent = F.add(bends.length * n, { kind: 4, size: 0 })
	bends.forEach((q, k) => { for (let j = 0; j < n; j++) ids[q][j] = bent[k * n + j] })
	for (let q = 0; q < Q; q++) {
		const phi = (2 * Math.PI * q) / Q
		for (let j = 0; j < n; j++) {
			const th = (2 * Math.PI * j) / n, w = R + r * Math.cos(th)
			F.at(ids[q][j], V(w * Math.cos(phi), r * Math.sin(th), w * Math.sin(phi)).applyEuler(rot).add(at))
			// this person's line leaves platform 0 both ways and closes opposite; every cross-section then wraps round the tube from this person's point
			const d = (((j - me) % n) + n) % n
			if (j === me) { if (q) F.stem(ids[q][j], ids[q <= Q / 2 ? q - 1 : (q + 1) % Q][j]) }
			else F.stem(ids[q][j], ids[q][(j + (d <= n / 2 ? -1 : 1) + n) % n])
			if (q % sub === 0) F.link(ids[q][j], ids[q][(j + 1) % n], 1)
			F.link(ids[q][j], ids[(q + 1) % Q][j], j === me ? 3 : 0)
		}
	}
	return ids
}
