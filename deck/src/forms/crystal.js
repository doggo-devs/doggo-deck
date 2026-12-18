/** Crystal: triangular glass facets on a convex wireframe centred at the origin.
 * Supply projected points in vertex order, a unit vector towards the eye and the current weight of each face.
 */
const glassDensity = (facing, lit) => .08 + .065 * (1 - lit) + 1.15 * (1 - Math.abs(facing)) ** 2

function makeCrystal(vertices, edges) {
	const faces = [], ridges = edges.map(([a, b]) => ({ a, b, sides: [] }))
	const edge = (i, j) => ridges.find(({ a, b }) => a === i && b === j || a === j && b === i)
	for (const ab of ridges) {
		const i = Math.min(ab.a, ab.b), j = Math.max(ab.a, ab.b)
		for (let k = j + 1; k < vertices.length; k++) {
			const ac = edge(i, k), bc = edge(j, k)
			if (!ac || !bc) continue
			const a = vertices[i], n = vertices[j].clone().sub(a).cross(vertices[k].clone().sub(a)).normalize()
			if (n.dot(a) < 0) n.negate()
			const face = { i, j, k, n }
			faces.push(face)
			for (const e of [ab, ac, bc]) e.sides.push(face)
		}
	}
	const glass = n => n.x + n.z > .15 && n.y > .05 ? [0x956650, 0xffe6b5] : [0x426abf, 0xd6e8ff]
	return (p, points, view, weight, { tint = glass, rotate } = {}) => {
		const right = V(0, 1, 0).cross(view).normalize(), up = view.clone().cross(right)
		const light = view.clone().multiplyScalar(.5).addScaledVector(up, .75).addScaledVector(right, -.65).normalize()
		for (const f of faces) {
			const n = rotate ? rotate(f.n.clone()) : f.n
			f.facing = n.dot(view); f.lit = n.dot(light)
			f.weight = weight(f.i, f.j, f.k)
		}
		for (const { i, j, k, n, facing, lit, weight: w } of faces.sort((a, b) => a.facing - b.facing)) {
			if (!w) continue
			const a = points[i], b = points[j], c = points[k], [base, edge] = tint(n, i, j, k)
			const shade = w * glassDensity(facing, lit) * (1 + 2 * smooth(-.12, .12, facing)) / 3
			p.face(a, b, c, base, .8 * shade, .26 * shade, .45 * shade)
			p.face(a, b, c, edge, .02 * shade, .56 * shade, .09 * shade)
			const grain = w * smooth(0, .18, facing) * (.15 + .7 * (1 - facing))
			if (grain) for (let r = 1; r < 20; r++) {
				const q = (r / 20) ** 1.4
				p.stroke(b.clone().lerp(a, q), c.clone().lerp(a, q * (.48 + .52 * q)), 1, edge, grain * (1 - q) ** 2, 0)
			}
		}
		// Only the lit part of the silhouette carries a polished edge.
		for (const { a, b, sides: [m, n] } of ridges) {
			const rim = 1 - smooth(-.11, .03, m.facing * n.facing)
			const k = rim * smooth(.16, .6, (m.lit + n.lit) / 2) * Math.max(m.weight, n.weight)
			if (k) p.stroke(points[a], points[b], 3, 0xf3efe6, k, k * .85)
		}
	}
}
