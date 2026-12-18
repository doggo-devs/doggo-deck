/**
 * Etch a figure's surfaces in one transparent batch between the plates and the graph.
 * page.etch(pen, t) uses stage pixels, sRGB hex inks and the same moving joints as the graph.
 */
function makeEtcher(scene, { uFlip, uPR }) {
	const data = new THREE.InterleavedBuffer(new Float32Array(65536 * 9), 9).setUsage(THREE.DynamicDrawUsage)
	const geo = new THREE.BufferGeometry()
	geo.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0))
	geo.setAttribute('rgba', new THREE.InterleavedBufferAttribute(data, 4, 3))
	geo.setAttribute('brush', new THREE.InterleavedBufferAttribute(data, 2, 7))
	const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
		uniforms: { uFlip, uPR }, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
		vertexShader: /* glsl */ `
			attribute vec4 rgba; attribute vec2 brush;
			varying vec4 vInk; varying vec2 vQ; varying float vNew;
			void main() {
				gl_Position = vec4(position.x / 960. - 1., 1. - position.y / 540., 0., 1.);
				vInk = rgba; vQ = brush; vNew = position.z;
			}`,
		fragmentShader: FLIP + /* glsl */ `
			varying vec4 vInk; varying vec2 vQ; varying float vNew;
			void main() {
				float d = max(0., 1. - dot(vQ, vQ)), w = flipped();
				gl_FragColor = vec4(vInk.rgb, vInk.a * d*d*d * (vNew > .5 ? w : 1. - w));
			}`,
	}))
	mesh.material.forceSinglePass = true
	mesh.frustumCulled = false
	mesh.renderOrder = -0.5
	scene.add(mesh)
	let n, fresh, eye, pose
	const buf = data.array, tmp = V(), old = new THREE.PerspectiveCamera()
	const pt = (x, y) => new THREE.Vector2(x, y)
	function vertex(x, y, ink, a, u = 0, v = 0) {
		buf[n++] = x; buf[n++] = y; buf[n++] = fresh
		buf[n++] = (ink >> 16) / 255; buf[n++] = ((ink >> 8) & 255) / 255; buf[n++] = (ink & 255) / 255
		buf[n++] = a; buf[n++] = u; buf[n++] = v
	}
	function tri(a, b, c, ink, x, y = x, z = x) {
		vertex(a.x, a.y, ink, x); vertex(b.x, b.y, ink, y); vertex(c.x, c.y, ink, z)
	}
	function quad(a, b, c, d, ink, top, bottom = top) {
		tri(a, b, c, ink, top, top, bottom); tri(c, d, a, ink, bottom, bottom, top)
	}
	function line(a, b, ink, width, x, y = x) {
		if (Math.max(x, y) <= 0) return
		const w = Math.max(width, 1 / uPR.value), k = w / (2 * Math.max(.001, a.distanceTo(b)))
		const dx = (b.y - a.y) * k, dy = (a.x - b.x) * k
		x *= width / w; y *= width / w
		vertex(a.x - dx, a.y - dy, ink, x); vertex(a.x + dx, a.y + dy, ink, x); vertex(b.x + dx, b.y + dy, ink, y)
		vertex(a.x - dx, a.y - dy, ink, x); vertex(b.x - dx, b.y - dy, ink, y); vertex(b.x + dx, b.y + dy, ink, y)
	}
	function glow({ x, y }, rx, ink, a, ry = rx) {
		if (a <= 0) return
		vertex(x - rx, y - ry, ink, a, -1, -1); vertex(x + rx, y - ry, ink, a, 1, -1); vertex(x - rx, y + ry, ink, a, -1, 1)
		vertex(x + rx, y + ry, ink, a, 1, 1); vertex(x - rx, y + ry, ink, a, -1, 1); vertex(x + rx, y - ry, ink, a, 1, -1)
	}
	function arc(c, rx, ink, width, alpha, ry = rx, start = 0, end = Math.PI * 2) {
		if (alpha <= 0 || rx <= 0 || start === end) return
		const count = Math.ceil(Math.sqrt(Math.max(rx, ry)) * Math.abs(end - start))
		let prev
		for (let i = 0; i <= count; i++) {
			const u = start + (end - start) * i / count, p = pt(c.x + rx * Math.cos(u), c.y + ry * Math.sin(u))
			if (prev) line(prev, p, ink, width, alpha)
			prev = p
		}
	}
	function project(p) {
		tmp.copy(p).project(eye)
		return pt((1 + tmp.x) * 960, (1 - tmp.y) * 540)
	}
	const pen = { pt, tri, quad, line, glow, arc, project, pin: id => project(nodeAt(pose, id, tmp)), mix: (a, b, s) => a.clone().lerp(b, s) }
	return (P, t, s, camera, turn) => {
		n = 0
		if (turn?.P0?.etch && turn.prev) {
			const { cam, F, g, time } = turn.prev
			old.fov = cam.fov ?? 30
			old.setViewOffset(1920, 1080, -(cam.shift?.[0] ?? 0), -(cam.shift?.[1] ?? 0), 1920, 1080)
			old.position.copy(cam.pos); old.lookAt(cam.look); old.updateMatrixWorld()
			fresh = 0; eye = old; pose = { A: F, gA: g, timeA: time }
			// An interrupted entry may still be showing the preceding page's line clock.
			turn.P0.etch(pen, turn.prev.age ?? time)
		}
		if (P.etch) {
			fresh = 1; eye = camera; pose = s
			P.etch(pen, t)
		}
		if (n > buf.length) throw new Error(`etch: ${n / 9} vertices exceed ${data.count}`)
		mesh.visible = n > 0
		if (!n) return
		geo.setDrawRange(0, n / 9)
		data.addUpdateRange(0, n)
		data.needsUpdate = true
	}
}
