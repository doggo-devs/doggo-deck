/** Silk: one translucent triangle stream behind the graph for facets and filaments.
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
		const dye = key => u[side < 0 ? key + '0' : key].value.getHex()
		const ink = { ln: dye('uLn'), pt: dye('uPt'), hot: dye('uHot'), ground: dye('uGround'), ok: dye('uOk') }
		draw({ at, node, face, quad, stroke, glow, ring, pulses, eye, ink }, pose.time)
	}
	return (draw, pose, old, prev) => {
		n = 0
		if (old && prev) paint(old, { A: prev.F, gA: prev.g, cam: prev.cam, timeA: prev.time, time: prev.time }, -1)
		if (draw) paint(draw, pose, 1)
		mesh.visible = n > 0
		if (!n) return
		mesh.geometry.setDrawRange(0, n / stride)
		buf.clearUpdateRanges(); buf.addUpdateRange(0, n); buf.needsUpdate = true
	}
}
