/** Silk: one translucent triangle stream behind the graph for facets, filaments and light.
 * A page's silk(p, t) paints in stage pixels and sRGB hex; p.at projects a world point, p.node follows a particle.
 */
function makeSilk(scene, u) {
	const mat = new THREE.ShaderMaterial({
		uniforms: { uFlip: u.uFlip, uPR: u.uPR }, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
		vertexShader: `
			attribute vec4 dye; varying vec4 tint; varying vec2 q;
			void main() {
				gl_Position = vec4(position.x / 960. - 1., 1. - position.y / 540., 0., 1.);
				tint = dye; q = uv;
			}`,
		fragmentShader: FLIP + `
			varying vec4 tint; varying vec2 q;
			void main() {
				float r = max(0., 1. - dot(q, q));
				gl_FragColor = vec4(tint.rgb, abs(tint.a) * r * r * r * (tint.a < 0. ? 1. - flipped() : flipped()));
			}`,
	})
	mat.forceSinglePass = true
	const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat)
	mesh.frustumCulled = false; mesh.renderOrder = -1
	scene.add(mesh)
	const stride = 9
	let buf, data, n, sign
	function reserve(count) {
		const next = new Float32Array(count * stride)
		if (data) next.set(data)
		data = next
		buf = new THREE.InterleavedBuffer(data, stride).setUsage(THREE.DynamicDrawUsage)
		mesh.geometry.dispose()
		mesh.geometry = new THREE.BufferGeometry()
		for (const [name, size, offset] of [['position', 3, 0], ['dye', 4, 3], ['uv', 2, 7]]) mesh.geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buf, size, offset))
	}
	reserve(32768)
	function put(x, y, color, a, i = 0, j = 0) {
		if (n === data.length) reserve(buf.count * 2)
		data[n++] = x; data[n++] = y; data[n++] = 0
		data[n++] = (color >> 16) / 255; data[n++] = ((color >> 8) & 255) / 255; data[n++] = (color & 255) / 255; data[n++] = a * sign
		data[n++] = i; data[n++] = j
	}
	function face(a, b, c, color, x, y = x, z = x) {
		put(a.x, a.y, color, x); put(b.x, b.y, color, y); put(c.x, c.y, color, z)
	}
	function quad(a, b, c, d, color, w, x = w, y = w, z = w) {
		face(a, b, c, color, w, x, y); face(c, d, a, color, y, z, w)
	}
	function stroke(a, b, width, color, start, end = start) {
		const x = b.x - a.x, y = b.y - a.y, k = width * .5 / Math.max(.001, Math.sqrt(x * x + y * y)), dx = -y * k, dy = x * k
		put(a.x - dx, a.y - dy, color, start); put(a.x + dx, a.y + dy, color, start); put(b.x + dx, b.y + dy, color, end)
		put(b.x + dx, b.y + dy, color, end); put(b.x - dx, b.y - dy, color, end); put(a.x - dx, a.y - dy, color, start)
	}
	function glow({ x, y }, w, h, color, a) {
		if (a < .002 || x + w < 0 || y + h < 0 || x - w > 1920 || y - h > 1080) return
		put(x - w, y - h, color, a, -1, -1); put(x + w, y - h, color, a, 1, -1); put(x + w, y + h, color, a, 1, 1)
		put(x + w, y + h, color, a, 1, 1); put(x - w, y + h, color, a, -1, 1); put(x - w, y - h, color, a, -1, -1)
	}
	function flare(o, r, color, a) {
		glow(o, r, r, color, a * .34); glow(o, r * .34, r * .34, color, a * .64)
		glow(o, r * 1.8, 3, color, a * .74); glow(o, 4, r * .42, color, a * .56)
	}
	function ring(o, r, width, color, alpha) {
		if (alpha < .002) return
		const steps = Math.max(24, Math.ceil(r * .5))
		let a = V(o.x + r, o.y)
		for (let i = 1; i <= steps; i++) {
			const u = i * 2 * Math.PI / steps, b = V(o.x + r * Math.cos(u), o.y + r * Math.sin(u))
			stroke(a, b, width, color, alpha); a = b
		}
	}
	const eye = new THREE.PerspectiveCamera(30, 16 / 9, 20, 20000)
	function paint(draw, pose, side) {
		sign = side
		const { pos, look, shift = [0, 0], fov = 30 } = pose.cam
		eye.fov = fov; eye.setViewOffset(1920, 1080, -shift[0], -shift[1], 1920, 1080)
		eye.position.copy(pos); eye.lookAt(look); eye.updateMatrixWorld()
		const at = point => {
			const v = point.clone().project(eye)
			return v.set((v.x + 1) * 960, (1 - v.y) * 540, v.z)
		}
		const node = i => at(nodeAt(pose, i, V()))
		// Sample the graph's timed messages, including later laps and chains of short edges.
		const pulses = (F, each) => {
			for (const e of F.edges) {
				if (!e.flow || e.on < 0 || pose.time < e.on) continue
				const dt = pose.time - e.on, k = (e.every ? dt % e.every : dt) * Math.abs(e.flow)
				if (k >= 1) continue
				const a = node(e.flow > 0 ? e.a : e.b), b = node(e.flow > 0 ? e.b : e.a)
				each(a.clone().lerp(b, k), e, a, b)
			}
		}
		draw({ at, node, face, quad, stroke, glow, flare, ring, pulses, eye }, pose.time)
	}
	// The camera can take the focus offstage. Keep the flecks it pulls from the old drawing in sight.
	function handoff(t) {
		const count = n / (3 * stride), rand = mulberry32(743), flip = u.uFlip.value, pr = u.uPR.value
		const x = 960 + 580 * Math.tanh((flip.x / pr - 960) / 580), y = 570 + 215 * Math.tanh((510 - flip.y / pr) / 215)
		const dark = u.uGround.value.r < .5
		sign = 1
		for (let i = 0; i < 1800; i++) {
			const j = Math.floor(rand() * count) * 3 * stride, b = j + stride, c = b + stride
			const u = Math.sqrt(rand()), v = rand() * u
			const dx = data[j] * (1 - u) + data[b] * (u - v) + data[c] * v - x
			const dy = data[j + 1] * (1 - u) + data[b + 1] * (u - v) + data[c + 1] * v - y
			const age = t - rand() * .15, swing = (rand() - .28) * .28, s = rand(), k = smooth(0, .48, age)
			if (k === 0 || k === 1 || !(data[j + 6] || data[b + 6] || data[c + 6])) continue
			const r = Math.sin(k * Math.PI) * swing, a = V(x + (1 - k) * dx - r * dy, y + (1 - k) * dy + r * dx)
			const strength = smooth(0, .08, age) * (1 - smooth(.46, .95, k)), tail = (.003 + k * (1 - k) * .17) * s
			const color = dark ? (s > .7 ? 0xffcb82 : 0xbfe9ff) : (s > .7 ? 0xb2571c : 0x153b60)
			stroke(a, V(a.x + dx * tail, a.y + dy * tail), .8 + s, color, strength * .76, 0)
			glow(a, 2 + s * 3, 2 + s * 3, color, strength)
		}
	}
	return (draw, pose, old, prev) => {
		n = 0
		if (old && prev) paint(old, { A: prev.F, gA: prev.g, cam: prev.cam, timeA: prev.time, time: prev.time }, -1)
		if (n && draw && pose.time < .63) handoff(pose.time)
		if (draw) paint(draw, pose, 1)
		mesh.visible = n > 0
		if (!n) return
		mesh.geometry.setDrawRange(0, n / stride)
		buf.clearUpdateRanges(); buf.addUpdateRange(0, n); buf.needsUpdate = true
	}
}
