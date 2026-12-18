/**
 * Etch a figure's surfaces in one transparent batch between the plates and the graph.
 * page.etch(pen, t) uses stage pixels, sRGB hex inks and the same moving joints as the graph.
 */
function makeEtcher(scene, { uFlip, uPR }) {
	const data = new THREE.InterleavedBuffer(new Float32Array(65536 * 7), 7).setUsage(THREE.DynamicDrawUsage)
	const geo = new THREE.BufferGeometry()
	geo.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0))
	geo.setAttribute('rgba', new THREE.InterleavedBufferAttribute(data, 4, 3))
	const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
		uniforms: { uFlip, uPR }, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
		vertexShader: /* glsl */ `
			attribute vec4 rgba;
			varying vec4 vInk; varying float vNew;
			void main() {
				gl_Position = vec4(position.x / 960. - 1., 1. - position.y / 540., 0., 1.);
				vInk = rgba; vNew = position.z;
			}`,
		fragmentShader: FLIP + /* glsl */ `
			varying vec4 vInk; varying float vNew;
			void main() {
				float w = flipped();
				gl_FragColor = vec4(vInk.rgb, vInk.a * (vNew > .5 ? w : 1. - w));
			}`,
	}))
	mesh.material.forceSinglePass = true
	mesh.frustumCulled = false
	mesh.renderOrder = -0.5
	scene.add(mesh)
	let n, fresh, eye, pose
	const buf = data.array, tmp = V(), old = new THREE.PerspectiveCamera()
	const pt = (x, y) => new THREE.Vector2(x, y)
	const mix = (a, b, s) => a.clone().lerp(b, s)
	function vertex(x, y, ink, a) {
		buf[n++] = x; buf[n++] = y; buf[n++] = fresh
		buf[n++] = (ink >> 16) / 255; buf[n++] = ((ink >> 8) & 255) / 255; buf[n++] = (ink & 255) / 255
		buf[n++] = a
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
	// Show both sides of the strip. Only the last fold narrows into the receiving joint.
	function ribbon(a, b, end, bend, ink, alpha) {
		const start = mix(a, b, .5), half = b.clone().sub(a).multiplyScalar(.5)
		let left = a, right = b
		for (let i = 1; i <= 36; i++) {
			const u = i / 36, turn = Math.cos(Math.PI * smooth(.18, .82, u))
			const m = mix(start, end, u), width = turn * (1 - .9 * smooth(.74, 1, u))
			m.x += (a.y - end.y) * bend * Math.sin(Math.PI * u)
			const p = m.clone().addScaledVector(half, -width), q = m.addScaledVector(half, width)
			quad(left, p, q, right, ink, alpha * (.29 - .11 * turn), .025 * alpha)
			line(right, q, ink, 1, .52 * alpha)
			left = p; right = q
		}
	}
	function oval(c, rx, ry, ink, alpha, rim = alpha) {
		let p = pt(c.x + rx, c.y)
		for (let i = 1; i <= 36; i++) {
			const u = i * Math.PI / 18, q = pt(c.x + rx * Math.cos(u), c.y + ry * Math.sin(u))
			tri(c, p, q, ink, alpha, rim, rim)
			p = q
		}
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
	const pen = { pt, tri, quad, line, ribbon, oval, arc, mix, project, joint: id => nodeAt(pose, id, V()), pin: id => project(nodeAt(pose, id, tmp)) }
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
		const count = n / data.stride
		if (count > data.count) throw new Error(`etch: ${count} vertices exceed ${data.count}`)
		mesh.visible = n > 0
		if (!n) return
		geo.setDrawRange(0, count)
		data.addUpdateRange(0, n)
		data.needsUpdate = true
	}
}
