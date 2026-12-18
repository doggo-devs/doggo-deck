/**
 * Etching: translucent facets, filaments and soft lights in one ordered draw, under the graph's outlines.
 * Page.etch(t, pen) paints in world space with sRGB inks. Page.outline(i,u) supplies four contours for the turn.
 */
function etching(scene, u, fresh) {
	const cap = 8192, data = new THREE.InterleavedBuffer(new Float32Array(cap * 4 * 8), 8).setUsage(THREE.DynamicDrawUsage)
	const geo = new THREE.BufferGeometry(), indices = new Uint16Array(cap * 6)
	for (let i = 0; i < cap; i++) {
		const j = i * 4
		indices.set([j, j + 1, j + 2, j, j + 2, j + 3], i * 6)
	}
	geo.setIndex(new THREE.BufferAttribute(indices, 1))
	geo.setAttribute('stage', new THREE.InterleavedBufferAttribute(data, 2, 0))
	geo.setAttribute('ink', new THREE.InterleavedBufferAttribute(data, 4, 2))
	geo.setAttribute('radial', new THREE.InterleavedBufferAttribute(data, 2, 6))
	const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
		uniforms: { uFlip: u.uFlip, uPR: u.uPR, sideOfFlip: { value: fresh ? 1 : 0 } },
		transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
		vertexShader: `
			attribute vec2 stage; attribute vec4 ink; attribute vec2 radial;
			varying vec4 tint; varying vec2 uvLight;
			void main() {
				gl_Position = vec4(stage.x / 960., stage.y / 540., 0., 1.);
				tint = ink; uvLight = radial;
			}`,
		fragmentShader: FLIP + `
			uniform float sideOfFlip; varying vec4 tint; varying vec2 uvLight;
			void main() {
				float k = max(0., 1. - dot(uvLight, uvLight));
				gl_FragColor = vec4(tint.rgb, tint.a * k * k * k * (1. - abs(sideOfFlip - flipped())));
			}`,
	}))
	mesh.frustumCulled = false
	mesh.renderOrder = -0.5
	scene.add(mesh)
	const projection = new THREE.Matrix4(), a = V(), b = V(), buf = data.array
	let next, state
	const vertex = (x, y, color, alpha, r = 0, s = 0) => {
		buf[next++] = x; buf[next++] = y
		buf[next++] = (color >> 16) / 255; buf[next++] = ((color >> 8) & 255) / 255; buf[next++] = (color & 255) / 255
		buf[next++] = alpha; buf[next++] = r; buf[next++] = s
	}
	const corner = (p, color, alpha) => {
		a.copy(p).applyMatrix4(projection)
		vertex(a.x * 960, a.y * 540, color, alpha)
	}
	const m = projection.elements, depth = p => m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15]
	const pen = {
		node: i => nodeAt(state, i, V()),
		// Match the graph's pulse, which travels at a constant speed on the screen.
		along(p, q, u) {
			const d = u * depth(p)
			return p.clone().lerp(q, d / (d + (1 - u) * depth(q)))
		},
		// A timed pulse runs once, or once a period. Follow its original edge even on a baked outgoing pose.
		pulses(F, t, draw) {
			for (const e of F.edges) {
				if (!e.flow || e.on < 0 || t < e.on) continue
				const u = ((t - e.on) % (e.every || Infinity)) * Math.abs(e.flow)
				if (u >= 1) continue
				const p = pen.node(e.flow > 0 ? e.a : e.b), q = pen.node(e.flow > 0 ? e.b : e.a)
				draw(pen.along(p, q, u), e, p, u)
			}
		},
		face(p, q, r, s, color, left, right = left, farRight = right, farLeft = left) {
			corner(p, color, left); corner(q, color, right); corner(r, color, farRight); corner(s, color, farLeft)
		},
		line(p, q, width, color, start, end = start) {
			a.copy(p).applyMatrix4(projection); b.copy(q).applyMatrix4(projection)
			const x = a.x * 960, y = a.y * 540, X = b.x * 960, Y = b.y * 540
			const k = width * 0.5 / Math.max(0.001, Math.hypot(X - x, Y - y)), dx = (y - Y) * k, dy = (X - x) * k
			vertex(x + dx, y + dy, color, start); vertex(X + dx, Y + dy, color, end)
			vertex(X - dx, Y - dy, color, end); vertex(x - dx, y - dy, color, start)
		},
		light(p, rx, ry, color, alpha) {
			a.copy(p).applyMatrix4(projection)
			const x = a.x * 960, y = a.y * 540
			vertex(x - rx, y - ry, color, alpha, -1, -1); vertex(x + rx, y - ry, color, alpha, 1, -1)
			vertex(x + rx, y + ry, color, alpha, 1, 1); vertex(x - rx, y + ry, color, alpha, -1, 1)
		},
	}
	return (paint, t, pose, cam, from, to) => {
		mesh.visible = !!paint
		if (!paint) return
		state = pose; next = 0
		projection.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
		if (to && t > 0.03 && t < 0.72) {
			const focus = cpuPos(pose.A, pose.A.focus, pose.gA ?? 1, pose.timeA, V())
			weave(pen, t, from ?? (() => focus), to, u.uGround.value.r < 0.3)
		}
		paint(t, pen)
		if (next > buf.length) throw new Error(`etching: ${next / 32} facets exceed ${cap}`)
		geo.setDrawRange(0, next / 32 * 6)
		if (next) { data.clearUpdateRanges(); data.addUpdateRange(0, next); data.needsUpdate = true }
	}
}

// Refracted impressions of the outgoing contours fold into the four leading lines of the new drawing.
function weave({ line, light, face }, t, from, to, dark) {
	const reveal = smooth(0.03, 0.17, t) * (1 - smooth(0.39, 0.72, t))
	const ink = dark ? 0xb4dcff : 0x253f7a, accent = dark ? 0xff9563 : 0xb45328
	for (let i = 0; i < 4; i++) {
		const prev = []
		for (let j = 0; j <= 32; j++) {
			const u = j / 32, a = from(i, u), b = to(i, u)
			let left, corner
			for (let k = 0; k < 8; k++) {
				const p = smooth(0.03, 0.51, t - 0.014 * k - 0.03 * i - 0.09 * Math.sin(Math.PI * u))
				const bend = 4 * p * (1 - p), point = a.clone().lerp(b, p)
				point.y += (i % 2 ? -1 : 1) * bend * (135 - k * 8)
				point.z -= bend * 270
				const alpha = reveal * (k ? bend * (k === 7 ? 0.61 : 0.29) : 0.79)
				if (j) {
					if (k) face(left, point, prev[k], corner, ink, 0.11 * alpha)
					line(prev[k], point, k ? 1.26 : 2.2, k === 7 ? accent : ink, alpha)
				}
				if (k === 0 && j % 4 === 0) light(point, 7, 7, ink, alpha)
				left = point; corner = prev[k]
				prev[k] = point
			}
		}
	}
}
