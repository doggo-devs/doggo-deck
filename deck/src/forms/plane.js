/**
 * Plane: a card or a screen drawn in the figure's own lines, standing flat in its space and turning with the camera; its words are labels on its anchors
 * plane(F, { at, u, v, w, h, from }) -> { p(s, q), bend(s, q, stem), path(pts, cls, opt), line(s0, q0, s1, q1, cls, opt), box(s0, q0, s1, q1, cls, opt) }; s runs 0 to 1 along u, q 0 to 1 along v
 */
function plane(F, { at, u, v, w, h, from }) {
	const p = (s, q) => at.clone().addScaledVector(u, s * w).addScaledVector(v, q * h)
	// an unseen point of the plane: a corner, a bend, or the anchor of a label
	const bend = (s, q, stem = from) => { const [id] = F.add(1, { kind: 4, size: 0 }); F.at(id, p(s, q)); if (stem !== undefined) F.stem(id, stem); return id }
	// lines through the points in turn; with `on` one pen draws them at `speed` px/s from that second, and withdraws them at `off`, each into its start, or with `ahead` into its end
	const path = (pts, cls = 0, { on, speed = 1600, close = false, ahead = false, ...opt } = {}) => {
		const ids = pts.map(([s, q]) => bend(s, q)), ends = close ? [...ids, ids[0]] : ids
		ends.slice(1).reduce((t, b, k) => {
			const a = ends[k], len = p(...pts[k]).distanceTo(p(...pts[(k + 1) % pts.length]))
			F.link(a, b, cls, 0, on === undefined ? opt : { ...opt, on: t, pace: (ahead ? -speed : speed) / len })
			return t + len / speed
		}, on)
		return ids
	}
	const line = (s0, q0, s1, q1, cls, opt) => path([[s0, q0], [s1, q1]], cls, opt)
	const box = (s0, q0, s1, q1, cls, opt) => path([[s0, q0], [s1, q0], [s1, q1], [s0, q1]], cls, { ...opt, close: true })
	return { p, bend, path, line, box }
}
