/**
 * Armillary sphere: the six decagonal great circles of an icosidodecahedron, a hub at the centre, objects midway between crossings
 * rings(F, { R, at, rot, seg, has }) -> { hub, slots[k][s], gaps[k][s], joints[k][q] }; a slot holds an object where has(k, s), else a faint dot; each ring unrolls both ways from its +axis vertex
 */
function rings(F, { R = 370, at = V(), rot = new THREE.Euler(), seg = 60, has = () => true } = {}) {
	const p = (1 + Math.sqrt(5)) / 2
	// ring k is normal to a five-fold axis of polytope('icosidodeca'); its first crossing e1 is a +axis vertex, shared with ring k ^ 1
	const axes = [[0, p, 1], [0, -p, 1], [1, 0, p], [-1, 0, p], [p, 1, 0], [p, -1, 0]].map(a => V(...a).normalize())
	const firsts = [V(1, 0, 0), V(0, 1, 0), V(0, 0, 1)]
	const point = (k, deg) => {
		const e1 = firsts[k >> 1], e2 = V().crossVectors(axes[k], e1), a = (deg * Math.PI) / 180
		return e1.clone().multiplyScalar(Math.cos(a)).addScaledVector(e2, Math.sin(a)).applyEuler(rot).multiplyScalar(R).add(at)
	}
	const [hub] = F.add(1, { kind: 1, size: 1.8, hot: 1 })
	F.at(hub, at)
	const per = seg / 10, slots = axes.map(() => []), gaps = axes.map(() => []), joints = []
	for (let k = 0; k < 6; k++) for (let s = 0; s < 10; s++) if (has(k, s)) [slots[k][s]] = F.add(1, { kind: 5 })
	for (let k = 0; k < 6; k++) for (let s = 0; s < 10; s++) if (!has(k, s)) [gaps[k][s]] = F.add(1, { kind: 4, size: 1, alpha: 0.55 }) // an open slot
	axes.forEach((_, k) => {
		const js = F.add(seg, { kind: 4, size: 0 }) // bend points: unseen, but their edges draw
		js.forEach((j, q) => {
			F.at(j, point(k, (q * 360) / seg))
			if (q) F.stem(j, js[q <= seg / 2 ? q - 1 : (q + 1) % seg]) // q = 0 stands from the start
			F.link(j, js[(q + 1) % seg], 1)
		})
		for (const o of [slots[k], gaps[k]]) o.forEach((id, s) => { F.at(id, point(k, s * 36 + 18)); F.stem(id, js[s * per + per / 2]) })
		joints.push(js)
	})
	return { hub, slots, gaps, joints }
}
