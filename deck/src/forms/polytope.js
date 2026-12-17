/**
 * Regular and quasiregular polytopes: exact vertex tables at unit radius
 * polytope('icosa') -> Vector3[]; names: tetra, octa, cube, icosa, dodeca, icosidodeca
 */
function polytope(name) {
	const p = (1 + Math.sqrt(5)) / 2, q = 1 / p
	const signs = (v, out = []) => { // every sign flip of the non-zero coordinates
		const nz = v.map((x, k) => (x ? k : -1)).filter(k => k >= 0)
		for (let m = 0; m < 1 << nz.length; m++) out.push(v.map((x, k) => (nz.includes(k) && m & (1 << nz.indexOf(k)) ? -x : x)))
		return out
	}
	const cyc = vs => vs.flatMap(([a, b, c]) => [[a, b, c], [c, a, b], [b, c, a]]) // the three cyclic permutations
	const table = {
		tetra: () => [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
		octa: () => cyc(signs([1, 0, 0])),
		cube: () => signs([1, 1, 1]),
		icosa: () => cyc(signs([0, 1, p])),
		dodeca: () => [...signs([1, 1, 1]), ...cyc(signs([0, q, p]))],
		icosidodeca: () => [...cyc(signs([0, 0, p])), ...cyc(signs([0.5, p / 2, (p * p) / 2]))],
	}
	if (!table[name]) throw new Error(`polytope: unknown ${name}`)
	return table[name]().map(([x, y, z]) => V(x, y, z).normalize())
}
