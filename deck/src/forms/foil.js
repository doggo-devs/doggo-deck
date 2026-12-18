/** Foil: a page paints translucent facets behind its figure with foil(pen, t, node).
 * One streamed mesh for both sides of the page turn. Positions and radii are world units; inks are sRGB hex.
 */
function createFoil(scene, camera, { uFlip, uPR }) {
	const limit = 4096, stride = 11, data = new Float32Array(limit * 4 * stride)
	const buffer = new THREE.InterleavedBuffer(data, stride).setUsage(THREE.DynamicDrawUsage)
	const geo = new THREE.BufferGeometry(), indices = new Uint16Array(limit * 6)
	for (let k = 0; k < limit; k++) {
		const i = k * 4
		indices.set([i, i + 1, i + 2, i, i + 2, i + 3], k * 6)
	}
	geo.setIndex(new THREE.BufferAttribute(indices, 1))
	geo.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0))
	geo.setAttribute('ink', new THREE.InterleavedBufferAttribute(buffer, 4, 3))
	geo.setAttribute('brush', new THREE.InterleavedBufferAttribute(buffer, 4, 7))
	const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
		uniforms: { uFlip, uPR }, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
		vertexShader: /* glsl */ `
			attribute vec4 ink, brush; varying vec4 vInk, vBrush;
			void main() {
				gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
				vInk = ink; vBrush = brush;
			}`,
		fragmentShader: FLIP + /* glsl */ `
			varying vec4 vInk, vBrush;
			void main() {
				float mode = vBrush.z, a = vInk.a;
				if (mode > 2.5) {
					float d = length(vBrush.xy), aa = max(fwidth(d) * .5, .0001);
					a *= 1. - smoothstep(.96 - aa, .96 + aa, d);
					if (mode > 3.) a *= smoothstep(mode - 3. - aa, mode - 3. + aa, d);
				} else if (mode > 1.5) {
					float w = 1. - abs(vBrush.x); a *= w * w;
				} else if (mode > .5) a *= max(0., exp(-5. * dot(vBrush.xy, vBrush.xy)) - .00674);
				float w = flipped();
				gl_FragColor = vec4(vInk.rgb, a * (vBrush.w > .5 ? w : 1. - w));
			}`,
	}))
	mesh.frustumCulled = false
	mesh.renderOrder = -1
	scene.add(mesh)
	let n, fresh
	function vertex(p, color, a, x, y, mode) {
		data[n++] = p.x; data[n++] = p.y; data[n++] = p.z
		data[n++] = (color >> 16) / 255; data[n++] = (color >> 8 & 255) / 255; data[n++] = (color & 255) / 255
		data[n++] = a; data[n++] = x; data[n++] = y; data[n++] = mode; data[n++] = fresh
	}
	function quad(a, b, c, d, ink, oa, ob, oc, od, mode = 0) {
		if (Math.max(oa, ob, oc, od) < 0.001) return
		vertex(a, ink, oa, -1, -1, mode); vertex(b, ink, ob, 1, -1, mode)
		vertex(c, ink, oc, 1, 1, mode); vertex(d, ink, od, -1, 1, mode)
	}
	// Alpha runs from edge ab to edge dc. A point repeated twice makes a triangle.
	function face(a, b, c, d, ink, start, end = start, mode = 0) {
		quad(a, b, c, d, ink, start, start, end, end, mode)
	}
	const right = V(), up = V(), eye = V(), delta = V(), a = V(), b = V(), c = V(), d = V()
	// A stroke always presents its width to the camera. A soft stroke falls to zero on either side of its spine.
	function stroke(p, q, width, ink, start, end = start, soft = false) {
		if (width <= 0 || Math.max(start, end) < 0.001) return
		delta.subVectors(q, p).cross(eye).setLength(width / 2)
		a.copy(p).sub(delta); b.copy(p).add(delta); c.copy(q).add(delta); d.copy(q).sub(delta)
		face(a, b, c, d, ink, start, end, soft ? 2 : 0)
	}
	function spot(p, radius, ink, alpha, width = 0, u = right, v = up) {
		if (alpha < 0.001 || radius <= 0) return
		a.copy(p).addScaledVector(u, -radius).addScaledVector(v, -radius)
		b.copy(p).addScaledVector(u, radius).addScaledVector(v, -radius)
		c.copy(p).addScaledVector(u, radius).addScaledVector(v, radius)
		d.copy(p).addScaledVector(u, -radius).addScaledVector(v, radius)
		face(a, b, c, d, ink, alpha, alpha, width > 0 ? 3 + Math.max(0, 0.96 - width / radius) : 1)
	}
	// The source and isolation diagrams use the same host slab and binary.
	function host([top, bottom], node, ink, alpha) {
		const [a, b, c, d] = top.map(node)
		face(a, b, c, d, ink, 0.22 * alpha, 0.03 * alpha)
		face(a, b, node(bottom[1]), node(bottom[0]), ink, 0.12 * alpha, 0.03 * alpha)
	}
	function binary(ids, node, ink, alpha) {
		if (!alpha) return
		const p = ids.map(node)
		face(p[4], p[5], p[7], p[6], ink, 0.24 * alpha, 0.48 * alpha)
		face(p[5], p[1], p[3], p[7], ink, 0.18 * alpha)
		face(p[6], p[7], p[3], p[2], ink, 0.66 * alpha, 0.42 * alpha)
	}
	const pen = { face, quad, stroke, spot, host, binary, right, up, eye }
	function paint(layer, side) {
		if (!layer) return
		fresh = side
		layer.draw(pen, layer.t, i => nodeAt(layer.pose, i, V()))
	}
	return (old, now) => {
		n = 0
		right.setFromMatrixColumn(camera.matrixWorld, 0); up.setFromMatrixColumn(camera.matrixWorld, 1); eye.setFromMatrixColumn(camera.matrixWorld, 2)
		paint(old, 0); paint(now, 1)
		mesh.visible = n > 0
		if (!n) return
		if (n > data.length) throw new Error(`foil: ${n / (4 * stride)} facets exceed ${limit}`)
		geo.setDrawRange(0, n / (4 * stride) * 6)
		buffer.clearUpdateRanges(); buffer.addUpdateRange(0, n); buffer.needsUpdate = true
	}
}
