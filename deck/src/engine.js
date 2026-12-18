/**
 * Graph engine: 10,000 particles draw any figure of points and edges; a figure lives in a float texture plus an edge buffer
 * Pages register a pose per slide; build.ts inlines this file into the shell's module, after the runtime, followed by forms/*.js.
 */
// every face is in before the first frame: the deck's own, then .app's (both unicode-range files of a Latin face, each Chinese weight)
await Promise.all([
	document.fonts.load('400px "WenKai"', '派汇'),
	...['Inter', 'JetBrains Mono'].map(f => document.fonts.load(`16px "${f}"`, 'aĀ')),
	...[400, 500, 700].map(w => document.fonts.load(`${w} 16px "Source Han Sans CN"`, '汇')),
])

const N = 10000, TW = 100, TH = N / TW
const GROW = 0.4 // share of a figure's growth that one particle takes to travel from its stem
const BEAT = 7.5, DAMP = 5.5, REACH = 0.72 // a pushed particle swings at BEAT rad/s and loses 1/e of its reach every 1/DAMP s, so it comes back and settles a tenth of the push past rest; REACH scales the push; ceiling: one rhythm for every figure, a per-push one needs a sixth texture block
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const clamp01 = x => Math.max(0, Math.min(1, x))
const outExpo = x => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp01(x)))
const inOutExpo = x => { x = clamp01(x); return x === 0 ? 0 : x === 1 ? 1 : x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2 }
const seg = (t, a, b) => clamp01((t - a) / (b - a))
// the clock of the camera's slow turn: the page clock for 8 s, then it dies out below 12, so a long stay never carries the figure into the text
const drift = t => (t < 8 ? t : 8 + 4 * (1 - Math.exp(-(t - 8) / 4)))
const linear = p => -Math.log2(1 - clamp01(p) * 0.9990234375) / 10 // undoes the eS the shader applies to m: a morph that runs at constant speed
const mixCam = (a, b, k) => ({ pos: a.pos.clone().lerp(b.pos, k), look: a.look.clone().lerp(b.look, k), fov: (a.fov ?? 30) + ((b.fov ?? 30) - (a.fov ?? 30)) * k, shift: [0, 1].map(c => (a.shift?.[c] ?? 0) + ((b.shift?.[c] ?? 0) - (a.shift?.[c] ?? 0)) * k) })

// Orbit the moving target along the shorter azimuth arc, even when the cameras face each other.
function orbitCam(a, b, t) {
	const k = THREE.MathUtils.smootherstep(t, 0, 1.25)
	if (k === 1) return b
	const c = mixCam(a, b, k)
	// When the title switches between top and bottom, move clear before the turn ends.
	if (b.shiftYTime) c.shift[1] = lerp(a.shift?.[1] ?? 0, b.shift[1], THREE.MathUtils.smootherstep(t, 0, b.shiftYTime))
	const polar = cam => new THREE.Spherical().setFromVector3(cam.pos.clone().sub(cam.look))
	const p = polar(a), q = polar(b), turn = q.theta - p.theta
	p.theta += k * Math.atan2(Math.sin(turn), Math.cos(turn))
	p.phi += k * (q.phi - p.phi)
	p.radius += k * (q.radius - p.radius)
	c.pos.setFromSpherical(p).add(c.look)
	return c
}

// Within a chapter, let the old lines travel with the camera while the next drawing grows.
function arrive(t, prev, F, cam, end, start = 0.45, duration = 0.9) {
	const move = prev?.sameChapter
	const g = end ? seg(t, move ? Math.min(start, 0.15) : start, end) : 1
	if (!prev) return { A: F, gA: g, cam }
	const eye = move ? orbitCam(prev.cam, cam, t) : mixCam(prev.cam, cam, inOutExpo(seg(t, 0, duration)))
	const m = move ? smooth(0, 1.35, t) : seg(t, 0, 0.4)
	return { A: prev.F, gA: prev.g, B: F, gB: g, m, cam: eye, move }
}

// Keyframes of one continuous motion (same particles; set Fk.edges = F0.edges before seal so the lines hold steady): the pose at frame p, e.g. p = t * 2 for two frames a second.
function between(frames, p) {
	const i = Math.min(frames.length - 2, Math.max(0, Math.floor(p)))
	return { A: frames[i], B: frames[i + 1], m: linear(p - i) }
}

// A figure: particles 0..n-1 in use, edges between any two of them. kind: 0 person, 1 agent, 2 worker, 3 device, 4 dot, 5 interface.
// tone: a state the label beside it names, in the labels' colours: 0 the palette's ink, 1 ok, 2 bad, 3 warn; 4-9 the palette's series, six quiet hues that tell kinds apart; 10 the accent, for a line (a point takes it as kind 0)
function figure() {
	const F = {
		n: 0, focus: undefined, edges: [], tex: null, geo: null,
		pos: new Float32Array(N * 3), from: new Float32Array(N * 3), stemOf: new Int32Array(N).fill(-1),
		kind: new Float32Array(N), size: new Float32Array(N), alpha: new Float32Array(N), hot: new Float32Array(N), tone: new Float32Array(N), delay: new Float32Array(N),
		life: Float32Array.from({ length: N * 4 }, (_, k) => [-1, 1e9, 0, -1][k % 4]),
		swing: Float32Array.from({ length: N * 4 }, (_, k) => (k % 4 === 3 ? 1e9 : 0)),
		add(n, { kind = 4, size = 1, alpha = 1, hot = 0, tone = 0 } = {}) {
			if (F.n + n > N) throw new Error(`figure: ${F.n + n} particles exceed ${N}`)
			const ids = Array.from({ length: n }, (_, k) => F.n + k)
			for (const i of ids) { F.kind[i] = kind; F.size[i] = size; F.alpha[i] = alpha; F.hot[i] = hot; F.tone[i] = tone }
			F.n += n
			return ids
		},
		at(i, x, y, z) { if (x.isVector3) ({ x, y, z } = x); F.pos[i * 3] = x; F.pos[i * 3 + 1] = y; F.pos[i * 3 + 2] = z },
		stem(i, j) { F.stemOf[i] = j },
		// a particle's own timetable in page seconds: it appears at `on` (0.25 s), drops to `dim` of its alpha at `off` (0.12 s), flashes once at `flash`; edges keep their own
		when(ids, { on = -1, off = 1e9, dim = 0, flash = -1 }) { for (const i of [ids].flat()) F.life.set([on, off, dim, flash], i * 4) },
		// one push per particle, at page second `at`: it swings about its place, first toward the vector `by` (its first swing reaches 0.43 of it), and comes to rest in about 1.2 s; what hangs on it follows
		kick(ids, { at, by }) { for (const i of [ids].flat()) F.swing.set([by.x * REACH, by.y * REACH, by.z * REACH, at], i * 4) },
		// cls: 0 structure, 1 open, 2 openable (dashed), 3 current; flow: pulse speed in edge lengths per second, sign is direction
		// on, off: page seconds between which the line exists (off: 0 leaves only the pulse); a timed edge's pulse sets out at `on`, at full strength whatever the line does
		// every: the pulse sets out again each `every` seconds; without it, it makes one trip
		// pace: a pen's speed in edge lengths per second; with no pulse the line is drawn at this pace, and at `off` it is withdrawn at this pace back into a instead of cut; a negative pace draws the same and withdraws into b
		// dash: [from, until]: at `from` a front runs from b back to a at `pace` and leaves the line dashed by uLnSpell; at `until` a front from a makes it solid again
		link(a, b, cls = 0, flow = 0, { on = -1, off = 1e9, every = 0, tone = 0, pace = 0, dash = [-1, -1] } = {}) { F.edges.push({ a, b, cls, flow, on, off, every, tone, pace, dash }) },
	}
	return F
}
const phaseOf = (E, k) => E.phase ?? (k * 0.6180339887) % 1 // an untimed edge's pulse phase: by its place in the list, unless a still keeps the one it had
// one screen-space quad, instanced per edge; each geometry holds buffers of its own: dispose() deletes a geometry's buffers on the GPU, under every other geometry that shares them
const quad = () => {
	const g = new THREE.InstancedBufferGeometry()
	g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3))
	g.setAttribute('corner', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, 1, -1, 1, 1]), 2))
	g.setIndex([0, 1, 2, 2, 1, 3])
	return g
}
// Park the unused particles on the stem roots, stagger growth by stem depth, upload the texture and the edge buffer.
function seal(F) {
	const n = F.n, depth = new Int32Array(N), root = new Int32Array(N)
	for (let i = 0; i < n; i++) for (let j = F.stemOf[i], r = i, d = 0; ; r = j, j = F.stemOf[j]) {
		if (j < 0) { depth[i] = d; root[i] = r; break }
		if (++d > n) throw new Error(`figure: stem cycle at ${i}`)
	}
	const D = n ? Math.max(...depth.subarray(0, n)) : 0
	for (let i = 0; i < N; i++) {
		if (i >= n) {
			const h = n ? root[i % n] : -1 // host: an unused particle waits hidden on the root a used one grows from, so a morph gathers the surplus there
			for (let c = 0; c < 3; c++) F.pos[i * 3 + c] = h < 0 ? 0 : F.pos[h * 3 + c]
			F.kind[i] = h < 0 ? 4 : F.kind[h]; F.size[i] = 1; F.alpha[i] = 0; F.hot[i] = 0; F.tone[i] = 0
		}
		const s = i < n ? F.stemOf[i] : -1
		for (let c = 0; c < 3; c++) F.from[i * 3 + c] = F.pos[(s < 0 ? i : s) * 3 + c]
		F.delay[i] = D && i < n ? depth[i] / D : 0
	}
	F.focus ??= Math.max(0, F.kind.subarray(0, n).indexOf(0))
	F.root = root
	const d = new Float32Array(TW * TH * 4 * 5)
	for (let i = 0; i < N; i++) {
		const t = i * 4, b = TW * TH * 4
		d.set([F.pos[i * 3], F.pos[i * 3 + 1], F.pos[i * 3 + 2], F.alpha[i]], t)
		d.set([F.from[i * 3], F.from[i * 3 + 1], F.from[i * 3 + 2], F.size[i]], t + b)
		d.set([F.kind[i], F.hot[i], F.delay[i], F.tone[i]], t + b * 2)
		d.set(F.life.subarray(t, t + 4), t + b * 3)
		d.set(F.swing.subarray(t, t + 4), t + b * 4)
	}
	F.tex?.dispose()
	F.tex = new THREE.DataTexture(d, TW, TH * 5, THREE.RGBAFormat, THREE.FloatType)
	F.tex.minFilter = F.tex.magFilter = THREE.NearestFilter
	F.tex.needsUpdate = true
	// edges: a, b, cls, flow, phase, on, off, tone, pace, dash from, dash until; untimed phases spread by the golden ratio so pulses never march in step; a timed edge keeps its period there
	const e = new Float32Array(F.edges.length * 11)
	F.edges.forEach((E, k) => { const { a, b, cls, flow, on = -1, off = 1e9, every = 0, tone = 0, pace = 0, dash = [-1, -1] } = E; e.set([a, b, cls, flow, on < 0 ? phaseOf(E, k) : every, on, off, tone, pace, ...dash], k * 11) })
	const buf = new THREE.InstancedInterleavedBuffer(e, 11)
	F.geo?.dispose()
	F.geo = quad()
	F.geo.setAttribute('edge', new THREE.InterleavedBufferAttribute(buf, 4, 0))
	F.geo.setAttribute('life', new THREE.InterleavedBufferAttribute(buf, 3, 4))
	F.geo.setAttribute('aux', new THREE.InterleavedBufferAttribute(buf, 4, 7))
	F.geo.instanceCount = F.edges.length
	return F
}

// A sealed figure that moves on the page clock: the pose sets F.pos, F.alpha and F.size for its t, then restage(F) uploads them with the stems and the parking seal gave, and keeps the edges
function restage(F) {
	const n = F.n, d = F.tex.image.data, b = TW * TH * 4
	for (let i = 0; i < N; i++) {
		const h = i < n ? -1 : n ? F.root[i % n] : -1, s = i < n ? F.stemOf[i] : -1
		if (h >= 0) for (let c = 0; c < 3; c++) F.pos[i * 3 + c] = F.pos[h * 3 + c]
		for (let c = 0; c < 3; c++) F.from[i * 3 + c] = F.pos[(s < 0 ? i : s) * 3 + c]
		d.set([F.pos[i * 3], F.pos[i * 3 + 1], F.pos[i * 3 + 2], i < n ? F.alpha[i] : 0], i * 4)
		d.set([F.from[i * 3], F.from[i * 3 + 1], F.from[i * 3 + 2], F.size[i]], i * 4 + b)
	}
	F.tex.needsUpdate = true
	return F
}

// CPU mirror of the shader, for labels that follow a particle and for the flip centre.
const eS = x => { x = clamp01(x); return (1 - Math.pow(2, -10 * x)) / 0.9990234375 }
function cpuPos(F, i, g, now, out) {
	const e = eS((g - F.delay[i] * (1 - GROW)) / GROW), s = Math.max(now - F.swing[i * 4 + 3], 0)
	return out.fromArray(F.from, i * 3).lerp(tmpP.fromArray(F.pos, i * 3), e).addScaledVector(tmpP.fromArray(F.swing, i * 4), Math.exp(-DAMP * s) * Math.sin(BEAT * s))
}
const tmpB = V(), tmpP = V()
const smooth = (a, b, x) => { x = clamp01((x - a) / (b - a)); return x * x * (3 - 2 * x) }
// CPU mirror of what the point shader reads of particle i in F at growth g on clock now: line is the alpha its edges see, dot the point's;
// rise: how far it has faded in on its timetable; since, sinceFl: seconds since it appeared and since it flashed, -1 before. Fills o: a still reads 20,000 of these in one go
function seen(F, i, g, now, o = {}) {
	const d = F.tex.image.data, b = TW * TH * 4, k = i * 4, on = d[k + b * 3], off = d[k + b * 3 + 1], dim = d[k + b * 3 + 2], flash = d[k + b * 3 + 3]
	const loc = (g - d[k + b * 2 + 2] * (1 - GROW)) / GROW
	o.size = d[k + b + 3]; o.kind = d[k + b * 2]; o.hot = d[k + b * 2 + 1]; o.tone = d[k + b * 2 + 3]
	o.line = d[k + 3] * clamp01(loc * 6); o.rise = smooth(on, on + 0.25, now); o.tip = 1 - smooth(0.1, 1, loc)
	o.dot = o.line * o.rise * (1 + (dim - 1) * clamp01((now - off) / 0.12)) * (o.size >= 0.001 ? 1 : 0)
	o.since = on < 0 || now < on ? -1 : now - on; o.sinceFl = flash < 0 || now < flash ? -1 : now - flash; o.fl = o.sinceFl < 0 ? 0 : Math.exp(-6 * o.sinceFl)
	return o
}
// s: a pose that frame() has stamped with both figures' clocks
function nodeAt(s, i, out) {
	cpuPos(s.A, i, s.gA ?? 1, s.timeA, out)
	if (!s.B) return out
	const stag = s.stag ?? 0
	return out.lerp(cpuPos(s.B, i, s.gB ?? 1, s.time, tmpB), eS((s.m ?? 0) * (1 + stag) - s.B.delay[i] * stag))
}

const FETCH = /* glsl */ `
	uniform sampler2D uA; uniform sampler2D uB; uniform float uGA; uniform float uGB; uniform float uM; uniform float uStag; uniform float uTime; uniform float uTimeA; uniform float uPR;
	float eS(float x) { x = clamp(x, 0., 1.); return (1. - pow(2., -10. * x)) / 0.9990234375; }
	ivec2 cell(float i) { return ivec2(int(mod(i, ${TW}.)), int(floor(i / ${TW}.))); }
	vec4 blk(sampler2D T, float i, int k) { return texelFetch(T, cell(i) + ivec2(0, ${TH} * k), 0); }
	// growth: 0 before the particle sets out from its stem, 1 once it stands
	float local(sampler2D T, float i, float g) { return (g - blk(T, i, 2).z * ${(1 - GROW).toFixed(3)}) / ${GROW.toFixed(3)}; }
	float shown(sampler2D T, float i, float g) { return clamp(local(T, i, g) * 6., 0., 1.); }
	// a pushed particle (block 4: the reach, the time of the push) swings about its place
	vec3 swing(sampler2D T, float i, float now) { vec4 k = blk(T, i, 4); float s = max(now - k.w, 0.); return k.xyz * exp(-${DAMP.toFixed(2)} * s) * sin(${BEAT.toFixed(2)} * s); }
	vec3 slot(sampler2D T, float i, float g, float now) { return mix(blk(T, i, 1).xyz, blk(T, i, 0).xyz, eS(local(T, i, g))) + swing(T, i, now); }
	float mixOf(float i) { return eS(uM * (1. + uStag) - blk(uB, i, 2).z * uStag); }
	vec3 nodePos(float i) { return mix(slot(uA, i, uGA, uTimeA), slot(uB, i, uGB, uTime), mixOf(i)); }
	// a particle's timetable (block 3: on, off, dim, flash): x is its alpha factor now, y the flash, 1 decaying to 0
	vec2 lifeOf(sampler2D T, float i, float now) {
		vec4 l = blk(T, i, 3);
		return vec2(smoothstep(l.x, l.x + .25, now) * mix(1., l.z, clamp((now - l.y) / .12, 0., 1.)), l.w < 0. || now < l.w ? 0. : exp(-6. * (now - l.w)));
	}
	// fresh ink: 1 while a particle travels from its stem, drying to 0 as it comes to stand
	float tipOf(sampler2D T, float i, float g) { return 1. - smoothstep(.1, 1., local(T, i, g)); }
	// seconds since a particle last appeared on its timetable or flashed
	float sinceOf(sampler2D T, float i, float now) {
		vec4 l = blk(T, i, 3);
		return min(l.x < 0. || now < l.x ? 1e3 : now - l.x, l.w < 0. || now < l.w ? 1e3 : now - l.w);
	}
	// air: beyond the plane the camera looks at, an outline softens by this many device pixels
	uniform float uDof; uniform float uFocus;
	float blurAt(float dist) { return min(uDof * max(dist / uFocus - 1., 0.), 4.) * uPR; }
`
// Flip: the new page's palette covers a disc around the focus particle's screen spot; the rim wobbles with fixed noise.
const FLIP = /* glsl */ `
	uniform vec4 uFlip; uniform float uPR; // xy: centre, z: radius, w: rim noise (device px)
	float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
	float vnoise(vec2 p) {
		vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
		return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
	}
	float flipped() {
		if (uFlip.z > 1e5) return 1.; // settled: skip the noise
		vec2 d = gl_FragCoord.xy - uFlip.xy; float r = length(d);
		float rim = uFlip.z + uFlip.w * (vnoise(d / max(r, 1.) * 2.5 + 7.) - .5 + .5 * (vnoise(d / (26. * uPR)) - .5));
		return 1. - smoothstep(rim - uPR, rim + uPR, r);
	}
`
const INK = /* glsl */ `
	uniform vec3 uGround; uniform vec3 uAccent; uniform vec3 uHot; uniform vec2 uFog; uniform float uFogMax;
	uniform vec3 uGround0; uniform vec3 uHot0;
	uniform vec3 uOk; uniform vec3 uBad; uniform vec3 uWarn; uniform vec3 uOk0; uniform vec3 uBad0; uniform vec3 uWarn0; uniform vec3 uSer[6]; uniform vec3 uSer0[6];
	varying float vDist; varying float vHot; varying float vKind; varying float vTone;
	${FLIP}
	vec3 series(float t, float w) { vec3 c = vec3(0.); for (int j = 0; j < 6; j++) if (abs(t - 4. - float(j)) < .5) c = mix(uSer0[j], uSer[j], w); return c; }
	// Far things thin out toward the ground colour. A toned thing is its state's colour all through: dry and wet ink, the message dot on its line, its lit point
	vec4 inked(vec3 base, vec3 base0, float a) {
		float w = flipped();
		vec3 ground = mix(uGround0, uGround, w);
		float fog = smoothstep(uFog.x, uFog.y, vDist) * uFogMax;
		vec3 c = vKind < .5 || vTone > 9.5 ? uAccent : vTone > 3.5 ? series(vTone, w) : vTone > .5 ? (vTone < 1.5 ? mix(uOk0, uOk, w) : vTone < 2.5 ? mix(uBad0, uBad, w) : mix(uWarn0, uWarn, w)) : mix(mix(base0, base, w), mix(uHot0, uHot, w), vHot);
		c = mix(c, ground, fog);
		return vec4(c, a * (1. - fog * .55));
	}
`
const STYLE = ['uPtSize', 'uPtAlpha', 'uLnWidth', 'uLnAlpha', 'uLnDash', 'uLnDot', 'uLnSpell', 'uFog', 'uFogMax', 'uDof']
const lerp = (a, b, k) => (typeof a === 'number' ? a + (b - a) * k : a.isVector2 ? a.clone().lerp(b, k) : a.map((x, j) => x + (b[j] - x) * k))

// Across chapters only, marks lift off the old graph and curve towards the incoming focus.
function handoff(scene, u) {
	const geo = quad(), marks = new THREE.InstancedBufferAttribute(new Float32Array(800 * 4), 4)
	geo.setAttribute('mark', marks)
	const clock = { value: 0 }
	const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
		uniforms: { ...u, clock }, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
		vertexShader: `
			attribute vec2 corner; attribute vec4 mark; uniform vec4 uFlip; uniform float uPR; uniform float clock;
			varying float alpha;
			void main() {
				vec2 span = vec2(580., 215.);
				vec2 focus = span * tanh((uFlip.xy / uPR - vec2(960., 540.)) / span);
				vec2 d = mark.xy - focus, normal = vec2(-d.y, d.x);
				float age = clock - mark.z * .15, k = smoothstep(0., .48, age);
				float bend = .08 + mark.w * .11;
				vec2 p = focus + (1. - k) * d + sin(k * 3.14159) * bend * normal;
				vec2 tail = d - cos(k * 3.14159) * 3.14159 * bend * normal;
				p += corner.x * (.009 + .16 * k * (1. - k)) * tail;
				p += corner.y * (.55 + .5 * mark.w) * vec2(-tail.y, tail.x) / max(length(tail), 1.);
				alpha = (.46 - .35 * corner.x) * smoothstep(0., .09, age) * (1. - smoothstep(.36, .96, k));
				gl_Position = vec4(p / vec2(960., 540.), 0., 1.);
			}`,
		fragmentShader: FLIP + `
			uniform vec3 uPt; uniform vec3 uPt0; varying float alpha;
			void main() { gl_FragColor = linearToOutputTexel(vec4(mix(uPt0, uPt, flipped()), alpha)); }`,
	}))
	mesh.frustumCulled = false; mesh.renderOrder = -0.25
	scene.add(mesh)
	// Space marks by projected length, once per turn, independent of the frame rate and of optional page effects.
	function sample({ F, g, time }, camera) {
		const rand = mulberry32(743), spans = [], points = [], state = {}
		let length = 0
		for (let i = 0; i < F.n; i++) {
			if (seen(F, i, g, time, state).line < .01) continue
			const p = cpuPos(F, i, g, time, V()).project(camera)
			if (Math.abs(p.z) > 1 || Math.abs(p.x) > 1.2 || Math.abs(p.y) > 1.2) continue
			points[i] = p.set(p.x * 960, p.y * 540, 0)
			if (state.dot > .01) spans.push([p, p, length += 8])
		}
		for (const { a, b, on, off } of F.edges) {
			if (time < on || time >= off || !points[a] || !points[b]) continue
			spans.push([points[a], points[b], length += points[a].distanceTo(points[b])])
		}
		let n = 0, start = 0
		const step = Math.max(5, length / marks.count)
		for (const [a, b, end] of spans) {
			while (n < marks.count && (n + .5) * step < end) {
				const p = tmpP.copy(a).lerp(b, ((n + .5) * step - start) / (end - start))
				marks.setXYZW(n++, p.x, p.y, rand(), rand())
			}
			start = end
		}
		geo.instanceCount = n; marks.needsUpdate = true
	}
	return { sample, frame(t) { clock.value = t; mesh.visible = t > 0 && t < .63 } }
}

function createWorld(canvas) {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true }) // kept, so a preview annotation's screenshot holds the figure
	renderer.outputColorSpace = THREE.SRGBColorSpace
	const scene = new THREE.Scene()
	const camera = new THREE.PerspectiveCamera(30, 16 / 9, 20, 20000)
	function aim(cam) {
		camera.fov = cam.fov ?? 30
		// shift: slide the picture right and down in stage pixels without changing perspective
		camera.setViewOffset(1920, 1080, -(cam.shift?.[0] ?? 0), -(cam.shift?.[1] ?? 0), 1920, 1080)
		camera.position.copy(cam.pos); camera.lookAt(cam.look); camera.updateMatrixWorld()
	}
	const REF = 540 / Math.tan((15 * Math.PI) / 180) // at this distance one world unit is one stage pixel
	const u = {
		uA: { value: null }, uB: { value: null }, uGA: { value: 1 }, uGB: { value: 1 }, uM: { value: 0 }, uStag: { value: 0 }, uTime: { value: 0 }, uTimeA: { value: 0 },
		uRes: { value: new THREE.Vector2(1920, 1080) },
		uGround: { value: new THREE.Color() }, uAccent: { value: new THREE.Color('#d6432a') }, uHot: { value: new THREE.Color() }, uFog: { value: new THREE.Vector2(1800, 5200) }, uFogMax: { value: 0.9 },
		uPt: { value: new THREE.Color() }, uLn: { value: new THREE.Color() }, uPR: { value: 1 }, uRef: { value: REF },
		uGround0: { value: new THREE.Color() }, uHot0: { value: new THREE.Color() }, uPt0: { value: new THREE.Color() }, uLn0: { value: new THREE.Color() }, uFlip: { value: new THREE.Vector4() },
		...Object.fromEntries(['uOk', 'uBad', 'uWarn', 'uOk0', 'uBad0', 'uWarn0'].map(k => [k, { value: new THREE.Color() }])),
		uSer: { value: Array.from({ length: 6 }, () => new THREE.Color()) }, uSer0: { value: Array.from({ length: 6 }, () => new THREE.Color()) },
		// per kind: person, agent, worker, device, dot, interface
		uPtSize: { value: [26, 15, 13, 9, 5, 12] }, uPtAlpha: { value: [1, 1, 1, 1, 1, 1] },
		// per edge class: structure, open, openable, current
		uLnWidth: { value: [0.7, 1.1, 1.0, 1.5] }, uLnAlpha: { value: [0.45, 0.85, 0.7, 1] }, uLnDash: { value: [0, 0, 9, 0] }, uLnDot: { value: [3, 3, 3, 3] }, // uLnDot: the radius of a message's dot on a line of each class
		// a dashed spell (link's dash): period in world units along x, so neighbouring lines break in step and the dashes run on across joints; the share of it inked; the alpha of the ink
		uLnSpell: { value: [36, 0.5, 0.9] },
		// air: uDof pixels of blur per unit of relative distance beyond the plane the camera looks at; uGlow is the palette's halo strength
		uDof: { value: 12 }, uFocus: { value: REF }, uGlow: { value: 0 },
	}
	const BASE = Object.fromEntries(STYLE.map(k => [k, u[k].value]))
	const styleOf = P => ({ ...BASE, ...P.style })
	// the style on show t seconds into page P entered from W (a page, or a still's look), as a page-like { style, glow }: it hands over from W in 1.2 s
	const styleAt = (W, P, t) => {
		const k = outExpo(seg(t, 0, 1.2)), a = styleOf(W), b = styleOf(P)
		return { style: Object.fromEntries(STYLE.map(key => [key, lerp(a[key], b[key], k)])), glow: lerp(W.glow ?? 0, P.glow ?? 0, k) }
	}
	// ground: a full-screen quad, so the flip can split it
	const ground = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
		uniforms: u, depthTest: false, depthWrite: false,
		vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
		fragmentShader: FLIP + 'uniform vec3 uGround; uniform vec3 uGround0; void main() { gl_FragColor = linearToOutputTexel(vec4(mix(uGround0, uGround, flipped()), 1.)); }',
	}))
	ground.frustumCulled = false
	ground.renderOrder = -2
	// points: every particle, shaped by kind
	const pg = new THREE.BufferGeometry()
	pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3))
	pg.setAttribute('idx', new THREE.BufferAttribute(Float32Array.from({ length: N }, (_, i) => i), 1))
	const points = new THREE.Points(pg, new THREE.ShaderMaterial({
		uniforms: u, transparent: true, depthTest: false, depthWrite: false,
		vertexShader: FETCH + /* glsl */ `
			attribute float idx; uniform float uRef; uniform float uPtSize[6]; uniform float uPtAlpha[6]; uniform float uGlow;
			varying float vDist; varying float vHot; varying float vKind; varying float vTone; varying float vA; varying float vPx; varying float vBox; varying float vBlur; varying float vGlow; varying float vRip;
			void main() {
				float k = mixOf(idx);
				vec4 a0 = blk(uA, idx, 0), a1 = blk(uA, idx, 1), a2 = blk(uA, idx, 2), b0 = blk(uB, idx, 0), b1 = blk(uB, idx, 1), b2 = blk(uB, idx, 2);
				vec2 la = lifeOf(uA, idx, uTimeA), lb = lifeOf(uB, idx, uTime);
				// a particle with no size is a hidden joint: it counts as not shown, so a morph past one draws nothing on the way
				float va = a0.w * shown(uA, idx, uGA) * la.x * step(.001, a1.w), vb = b0.w * shown(uB, idx, uGB) * lb.x * step(.001, b1.w);
				float alpha = mix(va, vb, k), fl = mix(la.y, lb.y, k);
				if (alpha < .002) { gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 0.; return; }
				float lit = max(mix(a2.y, b2.y, k), fl);
				vKind = va * (1. - k) >= vb * k ? a2.x : b2.x; vTone = va * (1. - k) >= vb * k ? a2.w : b2.w; vHot = max(lit, mix(tipOf(uA, idx, uGA), tipOf(uB, idx, uGB), k)); // the figure that shows more of the particle gives its shape
				int kd = int(vKind + .5);
				vec4 mv = viewMatrix * vec4(nodePos(idx), 1.);
				gl_Position = projectionMatrix * mv;
				vDist = -mv.z;
				float px = uPtSize[kd] * mix(a1.w, b1.w, k) * (1. + vHot * .3 + fl * .6) * uRef / max(vDist, 1.);
				vA = uPtAlpha[kd] * alpha * min(1., px / 1.4);
				vPx = max(px, 1.4) * uPR;
				// a lit point and a person carry a halo; a thing (not a dot) that appears or flashes sends one ring; the sprite reaches as far as they do
				vBlur = blurAt(vDist);
				vGlow = uGlow * max(lit, step(vKind, .5));
				vRip = kd == 4 ? 1. : (k < .5 ? sinceOf(uA, idx, uTimeA) : sinceOf(uB, idx, uTime)) / .7;
				float reach = 1. + vBlur;
				if (vGlow > 0.) reach = max(reach, 3. * (vPx * .18 + 5. * uPR));
				if (vRip < 1.) reach = max(reach, 26. * uPR);
				vBox = vPx + 2. * reach;
				gl_PointSize = vBox;
			}`,
		fragmentShader: INK + /* glsl */ `
			uniform vec3 uPt; uniform vec3 uPt0; varying float vA; varying float vPx; varying float vBox; varying float vBlur; varying float vGlow; varying float vRip;
			void main() {
				vec2 q = (gl_PointCoord - .5) * vBox, s = abs(q);
				float r = vPx * .5, d;
				if (vKind < .5) d = length(q) - r;                                          // person: solid disc
				else if (vKind < 1.5) d = abs(length(q) - r * .8) - max(r * .16, .6);       // agent: ring
				else if (vKind < 2.5) d = pow(pow(s.x, .6) + pow(s.y, .6), 1. / .6) - r;    // worker: four-point star
				else if (vKind < 3.5) d = max(s.x, s.y) - r * .82;                          // device: square
				else if (vKind < 4.5) d = length(q) - r;                                    // dot
				else d = (s.x + s.y) * .7071 - r * .8;                                      // interface: diamond
				float w = .6 + vBlur, cov = 1. - smoothstep(-w, w, d);
				cov = max(cov, vGlow * max(0., exp(-max(d, 0.) / (r * .35 + 5. * uPR)) - .0498) / .9502); // the halo is zero where the sprite ends, three lengths out
				// the ring leaves the outline fast, slows and fades in 0.7 s
				if (vRip < 1.) cov = max(cov, .45 * (1. - vRip) * (1. - vRip) * (1. - smoothstep(.4 * uPR, 1.2 * uPR, abs(length(q) - r - 24. * uPR * (1. - pow(1. - vRip, 3.))))));
				gl_FragColor = linearToOutputTexel(inked(uPt, uPt0, vA * cov));
			}`,
	}))
	points.frustumCulled = false
	// edges: screen-space quads, one instance per edge; the outgoing figure's edges and the incoming one's are two meshes
	const edgeMat = () => new THREE.ShaderMaterial({
		uniforms: { ...u, uT: { value: null }, uG: { value: 1 }, uFade: { value: 1 }, uNow: { value: 0 }, uHold: { value: 0 } }, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
		vertexShader: FETCH + /* glsl */ `
			attribute vec2 corner; attribute vec4 edge; attribute vec3 life; attribute vec4 aux; // life: phase, on, off; aux: tone, pace, dash from, dash until
			uniform sampler2D uT; uniform float uG; uniform float uFade; uniform float uNow; uniform float uHold; uniform float uRef; uniform vec2 uRes; // uNow: this figure's clock; uHold: its ends stay where it drew them
			uniform float uLnWidth[4]; uniform float uLnAlpha[4]; uniform float uLnDash[4]; uniform float uLnDot[4]; uniform float uGlow; uniform float uPtSize[6];
			varying float vDist; varying float vHot; varying float vKind; varying float vTone; varying float vA; varying float vHalf; varying vec2 vCut;
			// an agent's ring is hollow: a line to it ends on the ring, at the radius the point shader draws it with
			float rim(float i, float w) {
				vec4 d = blk(uT, i, 2); float fl = lifeOf(uT, i, uNow).y;
				return abs(d.x - 1.) > .5 ? 0. : .4 * uPR * uPtSize[1] * blk(uT, i, 1).w * (1. + max(max(d.y, fl), tipOf(uT, i, uG)) * .3 + fl * .6) * uRef / max(w, 1.);
			}
			varying float vEdge; varying vec2 vAlong; varying float vLen; varying float vDash; varying float vDot; varying float vHead; varying float vAt; varying float vFlow; varying float vRun; varying float vTimed;
			varying vec2 vTip; varying float vDraw; varying float vFull; varying float vBlur; varying float vBack; varying float vInto; varying float vSolid; varying vec2 vWx;
			void main() {
				float ea = edge.x, eb = edge.y; int cl = int(edge.z + .5);
				// a timed line is drawn from its first end by its pulse (in 0.3 s at the slowest), or else at its pace or in 0.3 s; then it is cut, or with a pace withdrawn into its first end (into its second with a negative pace)
				float pace = abs(aux.y);
				vDraw = life.y < 0. ? 1e3 : (uNow - life.y) * (edge.w != 0. ? max(1. / .3, abs(edge.w)) : pace > 0. ? pace : 1. / .3);
				vBack = pace > 0. ? (uNow - life.z) * pace : -1.; vInto = step(aux.y, -1e-6);
				float live = step(0., vDraw) * (pace > 0. ? step(vBack, 1.) : 1. - smoothstep(life.z, life.z + .12, uNow));
				vRun = uFade * min(blk(uT, ea, 0).w, blk(uT, eb, 0).w) * min(shown(uT, ea, uG), shown(uT, eb, uG)); // a pulse ignores the class alpha and the line's fade
				float a = vRun * live * uLnAlpha[cl];
				vFull = vRun * live * min(1., uLnAlpha[cl] * 2.2); // wet ink is the line at full strength; a line with no ink of its own has none
				vTip = vec2(tipOf(uT, ea, uG), tipOf(uT, eb, uG));
				vFlow = edge.w;
				if (vRun * (vFlow != 0. ? 1. : live) < .002) { gl_Position = vec4(2., 2., 2., 1.); return; }
				// a timed line before its start shows neither ink nor a dot; its ends may still sit on one point, and a line of no length must not be drawn at all
				if (life.y >= 0. && uNow < life.y - .01) { gl_Position = vec4(2., 2., 2., 1.); return; }
				vec3 pa = uHold > .5 ? slot(uT, ea, uG, uNow) : nodePos(ea), pb = uHold > .5 ? slot(uT, eb, uG, uNow) : nodePos(eb);
				vec4 ca = projectionMatrix * viewMatrix * vec4(pa, 1.), cb = projectionMatrix * viewMatrix * vec4(pb, 1.);
				float nw = 20.;
				if (ca.w < nw && cb.w < nw) { gl_Position = vec4(2., 2., 2., 1.); return; }
				if (ca.w < nw) ca = mix(cb, ca, (cb.w - nw) / (cb.w - ca.w));
				if (cb.w < nw) cb = mix(ca, cb, (ca.w - nw) / (ca.w - cb.w));
				vCut = vec2(rim(ea, ca.w), rim(eb, cb.w));
				vec2 sa = ca.xy / ca.w * uRes * .5, sb = cb.xy / cb.w * uRes * .5;
				vec2 dir = sb - sa; float len = length(dir); dir = len > 1e-4 ? dir / len : vec2(1., 0.);
				vec4 c = mix(ca, cb, corner.x);
				float w = uLnWidth[cl] * uPR * clamp(uRef / c.w, .45, 2.4);
				vA = a * min(1., w);
				vHalf = max(w, 1.) * .5;
				vBlur = blurAt(c.w);
				float h = (vFlow != 0. ? max(vHalf, (uLnDot[cl] + .6 + 12. * step(.001, uGlow)) * uPR) : vHalf) + 1. + vBlur; // a pulse needs room for its head and the halo
				float over = vFlow != 0. ? (uLnDot[cl] + 1.) * uPR * (corner.x * 2. - 1.) : 0.; // a message's dot stands whole on the line's end
				c.xy += (vec2(-dir.y, dir.x) * corner.y * h + dir * over) / (uRes * .5) * c.w;
				gl_Position = c;
				// screen-linear distance along the edge: carry it times w and divide back per fragment
				vAlong = vec2(corner.x * len + over, 1.) * c.w;
				// an untimed pulse loops; a timed one sets out at its start time and runs on past the far end, so a chain of timed edges carries one comet, once or once a period
				vTimed = step(0., life.y);
				float since = uNow - life.y;
				float run = life.y >= 0. ? (life.x > 0. && since > 0. ? mod(since, life.x) : since) * abs(vFlow) : fract(life.x + uNow * abs(vFlow));
				// a dashed spell: beyond vSolid pixels from a the line is dashed; the front going dashed runs back from b, the one going solid out from a
				vSolid = aux.z < 0. ? 1e9 : max(1. - (uNow - aux.z) * pace, (uNow - aux.w) * pace) * len; vWx = vec2(pa.x, pb.x);
				vLen = len; vDash = uLnDash[cl] * uPR; vDot = uLnDot[cl] * uPR; vHead = (vFlow < 0. ? 1. - run : run) * len; vAt = run;
				vEdge = corner.y * h; vDist = c.w; vHot = cl == 3 ? 1. : 0.; vKind = 9.; vTone = aux.x;
			}`,
		fragmentShader: INK + /* glsl */ `
			uniform vec3 uLn; uniform vec3 uLn0; uniform float uGlow; uniform float uLnSpell[3];
			varying float vA; varying float vHalf; varying float vEdge; varying vec2 vAlong; varying float vLen; varying float vDash; varying float vDot; varying float vHead; varying float vAt; varying float vFlow; varying float vRun; varying float vTimed;
			varying vec2 vTip; varying float vDraw; varying float vFull; varying float vBlur; varying vec2 vCut; varying float vBack; varying float vInto; varying float vSolid; varying vec2 vWx;
			void main() {
				float s = vAlong.x / vAlong.y, e = abs(vEdge);
				float cov = 1. - smoothstep(vHalf - .5 - vBlur, vHalf + .5 + vBlur, e);
				cov *= step(vCut.x, s) * step(vCut.y, vLen - s);
				if (s > vSolid) {
					// dashed by world x: aa is the world x one pixel spans along this edge
					float P = uLnSpell[0], aa = max(abs(vWx.y - vWx.x) / max(vLen, 1e-3), 1e-3), q = mod(mix(vWx.x, vWx.y, s / max(vLen, 1e-3)), P) - P * .5;
					cov *= clamp((P * uLnSpell[1] * .5 - abs(q)) / aa + .5, 0., 1.) * uLnSpell[2];
				} else if (vDash > 0.) { float p = mod(s, vDash) - vDash * .25; cov *= clamp(vDash * .25 + .5 - abs(p), 0., 1.); }
				// the pen: nothing ahead of it; behind it, and beside an end still in transit, the ink is wet for a short stretch
				float sd = vFlow < 0. ? vLen - s : s, pen = vDraw * vLen, reach = 44. * uPR, near = max(min(reach, vLen), 1e-3); // smoothstep with equal edges is undefined: some GPUs give NaN, which paints black
				if (vDraw < 1.) cov *= 1. - smoothstep(pen - 1., pen + 1., sd);
				if (vBack > 0.) { float rest = (1. - vBack) * vLen; cov *= 1. - smoothstep(rest - 1., rest + 1., vInto > .5 ? vLen - s : s); }
				// an end's wetness stops at the other end, so a chain of short steps dries as one stroke with no seam at its joints
				float wet = max(1. - smoothstep(0., reach, pen - sd), vTip.x * (1. - smoothstep(0., near, s)) + vTip.y * (1. - smoothstep(0., near, vLen - s)));
				vec4 ink = inked(uLn, uLn0, min(1., vA * cov));
				// wet ink takes over where it is the stronger of the two; the colour crosses over a soft band, not at a cut
				if (wet > 0.) { vec4 fresh = inked(uHot, uHot0, vFull * wet * cov); ink = vec4(mix(ink.rgb, fresh.rgb, smoothstep(.7, 1.3, fresh.a / max(ink.a, 1e-4))), max(ink.a, fresh.a)); }
				if (vFlow != 0.) {
					// a message: a small round dot moving along the edge with a short tail behind it, in the hot ink on any class of edge
					float L = vTimed > .5 ? 56. * uPR : max(min(56. * uPR, vLen * .4), 1e-3), b = (s - vHead) * sign(vFlow), R = vDot, far = length(vec2(b, e));
					float k = step(0., s) * step(s, vLen) * smoothstep(-L, 0., b) * (1. - smoothstep(-.5 * uPR, .5 * uPR, b)) * (1. - smoothstep(1.6 * uPR - .5, 1.6 * uPR + .5, e));
					// the dot is on its own edge only, for the time it takes to run it: at a joint the next edge of the chain takes it over, and an edge of no length holds it for 1 / flow seconds
					float slack = 1e-4 * abs(vFlow);
					k = max(k, step(-slack, vAt) * step(vAt, 1. + slack) * max(1. - smoothstep(R - .6, R + .6, far), uGlow * exp(-max(far - R, 0.) / (4. * uPR))));
					vec4 comet = inked(uHot, uHot0, vRun * k);
					if (comet.a > ink.a) ink = comet;
				}
				gl_FragColor = linearToOutputTexel(ink);
			}`,
	})
	const linesA = new THREE.Mesh(quad(), edgeMat()), linesB = new THREE.Mesh(quad(), edgeMat())
	for (const L of [linesA, linesB]) L.frustumCulled = false
	scene.add(ground, linesA, linesB, points)

	// Plates: flat soft-edged shapes between the ground and the lines, a background that follows the page's story. A pose returns them as `under`:
	// { c, u, v } a centre and two half axes in the world, or { stage: [x, y, rx, ry] } in stage pixels (y down); round: an ellipse, else a rectangle;
	// soft: the fading rim inside the edge, in the same units ([along u, along v] or one for both); color, alpha. They come and go with the flip of the ground
	const plates = []
	const plate = k => plates[k] ??= (() => {
		const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
			uniforms: { uFlip: u.uFlip, uPR: u.uPR, uC: { value: V() }, uU: { value: V() }, uV: { value: V() }, uStage: { value: 0 }, uRound: { value: 0 }, uSoft: { value: new THREE.Vector2() }, uColor: { value: new THREE.Color() }, uAlpha: { value: 0 }, uNew: { value: 1 } },
			transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
			vertexShader: /* glsl */ `
				uniform vec3 uC; uniform vec3 uU; uniform vec3 uV; uniform float uStage; varying vec2 vQ;
				void main() {
					vQ = position.xy;
					vec3 p = uC + vQ.x * uU + vQ.y * uV;
					gl_Position = uStage > .5 ? vec4(p.x / 960. - 1., 1. - p.y / 540., 0., 1.) : projectionMatrix * viewMatrix * vec4(p, 1.);
				}`,
			fragmentShader: FLIP + /* glsl */ `
				uniform float uRound; uniform vec2 uSoft; uniform vec3 uColor; uniform float uAlpha; uniform float uNew; varying vec2 vQ;
				float rim(float d, float s) { return 1. - smoothstep(1. - max(s, 1e-3), 1., d); }
				void main() {
					float cov = uRound > .5 ? rim(length(vQ), min(uSoft.x, uSoft.y)) : rim(abs(vQ.x), uSoft.x) * rim(abs(vQ.y), uSoft.y), w = flipped();
					gl_FragColor = linearToOutputTexel(vec4(uColor, uAlpha * cov * (uNew > .5 ? w : 1. - w)));
				}`,
		}))
		mesh.frustumCulled = false
		mesh.renderOrder = -1
		scene.add(mesh)
		return mesh
	})()
	// the page left behind takes its plates away under the new ground; the new page's spread with it
	function lay(old, now) {
		const all = [...(old ?? []).map(p => [p, 0]), ...(now ?? []).map(p => [p, 1])]
		plates.forEach((m, k) => { m.visible = k < all.length })
		all.forEach(([p, fresh], k) => {
			const v = plate(k).material.uniforms, st = !!p.stage, s = [p.soft ?? 0].flat()
			if (st) { const [x, y, rx, ry] = p.stage; v.uC.value.set(x, y, 0); v.uU.value.set(rx, 0, 0); v.uV.value.set(0, ry, 0) }
			else { v.uC.value.copy(p.c); v.uU.value.copy(p.u); v.uV.value.copy(p.v) }
			v.uSoft.value.set(s[0] / v.uU.value.length(), (s[1] ?? s[0]) / v.uV.value.length())
			v.uStage.value = st ? 1 : 0; v.uRound.value = p.round ? 1 : 0; v.uColor.value.set(p.color); v.uAlpha.value = p.alpha ?? 1; v.uNew.value = fresh
		})
	}

	let relief, outgoingRelief
	const glyphs = new Map()
	// A giant glyph is a plane in the scene, drawn over the net so that nothing covers its strokes.
	function glyph(key, { text, size, color }) {
		if (glyphs.has(key)) return glyphs.get(key)
		const pad = size * 0.14, W = size * text.length + pad * 2, H = size * 1.16 + pad * 2
		const c = document.createElement('canvas')
		c.width = W * 2; c.height = H * 2
		const g = c.getContext('2d')
		g.scale(2, 2); g.fillStyle = '#fff'; g.font = `${size}px "WenKai"`; g.textBaseline = 'alphabetic'
		g.fillText(text, pad, pad + size * 0.9)
		const tex = new THREE.CanvasTexture(c)
		tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.anisotropy = 8
		const geo = new THREE.PlaneGeometry(W, H)
		const reveal = { value: 1 }
		const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
			uniforms: { map: { value: tex }, uColor: { value: new THREE.Color(color) }, uReveal: reveal }, transparent: true, depthTest: false,
			vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
			// The glyph is written in from top left to bottom right; the wet edge is rough.
			fragmentShader: /* glsl */ `uniform sampler2D map; uniform vec3 uColor; uniform float uReveal; varying vec2 vUv;
				void main() {
					float s = (vUv.x + 1. - vUv.y) * .5 + (fract(sin(dot(floor(vUv * 160.), vec2(127.1, 311.7))) * 43758.5453) - .5) * .05;
					float a = texture2D(map, vUv).a * (1. - smoothstep(uReveal * 1.16 - .14, uReveal * 1.16 - .08, s));
					gl_FragColor = linearToOutputTexel(vec4(uColor, a));
				}`,
		}))
		mesh.renderOrder = 1
		const G = { mesh, reveal, set(p, ry = 0, rx = 0) { mesh.position.copy(p); mesh.rotation.set(rx, ry, 0); mesh.updateMatrixWorld() } }
		glyphs.set(key, G)
		return G
	}

	// a pose's two clocks, as frame() runs them: the figure left behind keeps its own through the morph, so its cut lines stay cut and its pulses run on
	const clocks = (s, t, prev) => { s.time ??= t; s.timeA = s.B && s.A === prev?.F ? prev.time + t : s.time; return s }
	// Overlap the two drawings during an orbit, clearing old lines before the title crosses them.
	function fades(A, B, m, move) {
		if (A.edges === B.edges) return [0, 1]
		if (move) return [1 - seg(m, 0, 0.25), seg(m, 0.12, 0.42)]
		return [1 - seg(m, 0, 0.4), seg(m, 0.5, 1)]
	}
	// An opt-in foil is drawn under the graph, from its exact particle positions. Keep the last pose for the outgoing half of a flip.
	let foil
	const foilAt = (P, s, t, prev) => P.foil && { draw: P.foil, t, pose: clocks(s, t, prev) }
	const pages = new Map() // slide element -> page def
	const holdOf = j => Number(slides[j].dataset.hold ?? 5)
	// page P at T as one figure: the one of the two that shows more, on the clock frame() gives it (a figure left behind runs on from prev's)
	const settle = (P, T, prev) => {
		const s = P.pose(T, prev), b = s.B && (s.m ?? 0) > 0.5, back = s.B && !b && s.A === prev?.F
		return { F: b ? s.B : s.A, g: b ? (s.gB ?? 1) : (s.gA ?? 1), cam: s.cam, glyph: s.glyph, under: s.under, time: back ? prev.time + T : (s.time ?? T), foil: foilAt(P, s, T, prev) }
	}
	// page P at T as frame() draws it, baked into one still figure: each particle where it shows, as big and as strong; the lines on show, at their strength, where they are drawn and on their clock.
	// From then on it holds still: no growth, push or timetable of its own, only a fade-in, ring or flash under way runs out
	const stills = [figure(), figure()] // two, so a still can be baked from a pose that holds the other
	for (const F of stills) F.n = N
	const still = (P, T, prev, W = P) => {
		const s = clocks(P.pose(T, prev), T, prev), A = s.A, B = s.B ?? A, m = s.B ? (s.m ?? 0) : 0, stag = s.stag ?? 0
		const gA = s.gA ?? 1, gB = s.B ? (s.gB ?? 1) : gA, [fA, fB] = fades(A, B, m, s.move), onA = fA > fB, E = onA ? A : B, held = onA && A === prev?.F
		const now = onA ? s.timeA : s.time, F = stills[prev?.F === stills[0] ? 1 : 0], ink = new Float32Array(N)
		let free = 0 // past the last particle that shows
		const a = {}, b = {}
		for (let i = 0; i < N; i++) {
			seen(A, i, gA, s.timeA, a); seen(B, i, gB, s.time, b)
			const k = s.B ? eS(m * (1 + stag) - B.delay[i] * stag) : 0, mix = (x, y) => x + (y - x) * k
			const X = k < 0.5 ? a : b, ofA = a.dot * (1 - k) >= b.dot * k // X times the ring and the flash, as the shader does; the stronger one gives the shape
			const dot = mix(a.dot, b.dot), fl = mix(a.fl, b.fl), hot = Math.max(mix(a.hot, b.hot), mix(a.tip, b.tip)), was = 1 + Math.max(hot, fl) * 0.3 + fl * 0.6
			ink[i] = onA ? a.line * fA : b.line * fB
			F.at(i, nodeAt(s, i, tmp))
			// a point's alpha is its line alpha times its timetable's: lines can be weaker or stronger than the points they join, as on screen; a fade-in under way goes on
			const rising = X.since >= 0 && X.rise > 1e-4, line = held ? 0 : ink[i], base = line > 0 ? line : dot
			F.alpha[i] = base; if (base > 0) free = i + 1
			F.life[i * 4] = rising ? now - X.since : -1e3; F.life[i * 4 + 1] = -1e3; F.life[i * 4 + 2] = base > 0 ? dot / (base * (rising ? X.rise : 1)) : 1; F.life[i * 4 + 3] = X.sinceFl < 0 ? -1 : now - X.sinceFl
			F.size[i] = (mix(a.size, b.size) * was) / (1 + Math.max(hot, X.fl) * 0.3 + X.fl * 0.6); F.hot[i] = hot
			F.kind[i] = (ofA ? a : b).kind; F.tone[i] = (ofA ? a : b).tone
		}
		// lines the page before drew stay where it drew them while its particles fly: their ends become hidden particles of their own, past the ones that show
		const ends = new Map(), end = i => {
			if (!held) return i
			if (!ends.has(i)) {
				const j = free++, a = seen(A, i, gA, s.timeA)
				ends.set(i, j)
				F.at(j, cpuPos(A, i, gA, s.timeA, tmp)); F.alpha[j] = ink[i]; F.when(j, { on: -1e3, off: -1e3, dim: 0 })
				F.size[j] = a.size; F.kind[j] = a.kind; F.hot[j] = Math.max(a.hot, a.tip); F.tone[j] = a.tone
			}
			return ends.get(i)
		}
		// ceiling: a held set with more ends than the particles left over loses the rest of its lines; none comes near
		F.edges = E.edges.flatMap((e, k) => (ink[e.a] > 0 && ink[e.b] > 0 && free < N - 1 ? [{ ...e, a: end(e.a), b: end(e.b), phase: phaseOf(e, k) }] : []))
		seal(F)
		return { F, g: 1, cam: s.cam, glyph: s.glyph, under: s.under, time: now, age: T, pageTime: T, move: s.move, look: styleAt(W, P, T), foil: foilAt(P, s, T, prev) }
	}
	const settled = new Map()
	// Settled state of page j when entered from the page before it in order (the rule for jumps, so shots and video agree).
	function settledAt(j) {
		if (j < 0) return null
		if (!settled.has(j)) { const P = pages.get(slides[j]); settled.set(j, P ? settle(P, holdOf(j), settledAt(j - 1)) : settledAt(j - 1)) }
		return settled.get(j)
	}
	let cur = null, last = null, silk, transfer
	let etcher
	const tmp = V(), tmp2 = V()
	const api = {
		u, camera, REF, glyph, flip: null,
		page(sel, def) { pages.set(document.querySelector(sel), def) },
		resize(pr) {
			renderer.setPixelRatio(pr); renderer.setSize(1920, 1080, false)
			u.uPR.value = pr; u.uRes.value.set(Math.round(1920 * pr), Math.round(1080 * pr))
		},
		// Entering page i after `left` seconds on the current one: a live one-page step hands over the frame on screen when it left (frame()'s t), morph and lines included; anything else counts as coming from the page before i.
		// Capture counts a step as played to at least the page's data-hold and settles it, so a shot does not depend on the shots taken before it in the same session
		enter(i, left) {
			// The live page may have restaged the same figure that settledAt cached.
			if (cur) settled.delete(cur.i)
			const step = cur && Math.abs(i - cur.i) === 1
			const j = step ? cur.i : i - 1, P0 = pages.get(slides[j])
			const prev = !step ? settledAt(j) : !P0 ? cur.prev : capturing ? settle(P0, Math.max(left, holdOf(j)), cur.prev) : still(P0, REDUCED ? left + holdOf(j) : left, cur.prev, cur.prev?.look ?? cur.P0 ?? P0)
			const chapter = prev && slides[j].dataset.chapter !== slides[i].dataset.chapter
			if (chapter && !REDUCED) {
				aim(prev.cam)
				transfer ??= handoff(scene, u)
				transfer.sample(prev, camera)
			}
			cur = { i, prev: prev && { ...prev, sameChapter: !chapter, reverse: j > i }, P0, chapter }
		},
		frame(i, t) {
			const P = pages.get(slides[i])
			if (!P) return
			if (REDUCED) t += holdOf(i)
			const s = P.pose(t, cur.prev), A = s.A, B = s.B ?? A, m = s.B ? (s.m ?? 0) : 0
			const gA = s.gA ?? 1, gB = s.B ? (s.gB ?? 1) : gA
			u.uA.value = A.tex; u.uB.value = B.tex; u.uGA.value = gA; u.uGB.value = gB; u.uM.value = m; u.uStag.value = s.stag ?? 0
			const { time, timeA } = clocks(s, t, cur.prev), [fA, fB] = fades(A, B, m, s.move)
			u.uTime.value = time; u.uTimeA.value = timeA
			// the lines of the page left behind fade where they were drawn: ink does not fly, only the particles do
			linesA.visible = fA > 0
			for (const [L, F, g, fade, now] of [[linesA, A, gA, fA, timeA], [linesB, B, gB, fB, time]]) {
				const v = L.material.uniforms
				L.geometry = F.geo; v.uT.value = F.tex; v.uG.value = g; v.uFade.value = fade; v.uNow.value = now
				v.uHold.value = L === linesA && A === cur.prev?.F ? 1 : 0
			}
			// palette and style hand over from the page left behind; a still brings the style it showed
			const W = cur.P0 ?? P, look = styleAt(cur.prev?.look ?? W, P, t)
			for (const [n, key] of [['uGround', 'ground'], ['uPt', 'pt'], ['uLn', 'ln'], ['uHot', 'hot'], ['uOk', 'ok'], ['uBad', 'bad'], ['uWarn', 'warn']]) { u[n].value.set(P[key]); u[`${n}0`].value.set(W[key]) }
			for (let j = 0; j < 6; j++) { u.uSer.value[j].set((P.series ?? PAPER.series)[j]); u.uSer0.value[j].set((W.series ?? PAPER.series)[j]) }
			for (const key of STYLE) u[key].value = look.style[key]
			u.uGlow.value = look.glow; u.uFocus.value = s.cam.pos.distanceTo(s.cam.look)
			aim(s.cam)
			// flip: the new ground spreads from the focus particle's spot on screen
			nodeAt(s, B.focus, tmp).project(camera)
			const res = u.uRes.value, pr = u.uPR.value, cx = (tmp.x * 0.5 + 0.5) * res.x, cy = (tmp.y * 0.5 + 0.5) * res.y, rim = 40 * pr
			const far = Math.hypot(Math.max(cx, res.x - cx), Math.max(cy, res.y - cy)) + rim
			const f = seg(t, 0, 0.7), disc = far * outExpo(f)
			u.uFlip.value.set(cx, cy, f < 1 ? disc : 1e6, rim)
			transfer?.frame(cur.chapter ? t : 0)
			// the disc in stage px, out to the rim's widest reach: the shell hides the DOM of the page left behind inside it
			api.flip = f < 1 ? [cx / pr, 1080 - cy / pr, (disc + 0.75 * rim) / pr] : null
			// the glyph left behind is wiped out the way it came
			for (const G of glyphs.values()) scene.remove(G.mesh)
			const out = cur.prev?.glyph
			if (out && out !== s.glyph && t < 0.3) { out.reveal.value = 1 - seg(t, 0, 0.3); scene.add(out.mesh) }
			if (s.glyph) { s.glyph.reveal.value = s.reveal ?? outExpo(seg(t, 0.15, 1.0)); scene.add(s.glyph.mesh) }
			lay(f < 1 ? cur.prev?.under : null, s.under)
			// Optional ink on the surfaces below the graph; wipe both pages with the ground.
			if (P.etch || (f < 1 && cur.P0?.etch)) etcher ??= makeEtcher(scene, u)
			etcher?.(P, t, s, camera, f < 1 ? cur : null)
			// An optional wash under the graph, cut by the same disc as the plates.
			const outgoing = f < 1 && cur.P0?.silk
			if (P.silk || outgoing || silk) (silk ??= makeSilk(scene, u))(P.silk, s, outgoing, cur.prev)
			// Optional etching between plates and ink. Keep the outgoing impression behind the flip.
			if (P.relief) (relief ??= etching(scene, u, true))(P.relief, t, s, camera)
			else relief?.(null)
			if (disc + 0.25 * rim < far && cur.prev && W.relief) {
				const { F, g, time, pageTime } = cur.prev
				outgoingRelief ??= etching(scene, u, false)
				outgoingRelief(W.relief, pageTime ?? time, { A: F, gA: g, timeA: time, move: cur.prev.move }, camera)
			} else outgoingRelief?.(null)
			const oldFoil = f < 1 && cur.prev?.foil
			if (P.foil || oldFoil) foil ??= createFoil(scene, camera, u)
			foil?.(oldFoil, foilAt(P, s, t, cur.prev))
			renderer.render(scene, camera)
			last = s
			// labels that follow a particle (data-node) or a spot on an edge (data-edge="a,b" data-at="0.3", from a toward b)
			for (const el of slides[i].querySelectorAll('.lab[data-node], .lab[data-edge]')) {
				const [a, b] = (el.dataset.edge ?? el.dataset.node).split(',')
				nodeAt(s, +a, tmp)
				if (b) tmp.lerp(nodeAt(s, +b, tmp2), +(el.dataset.at ?? 0.5))
				tmp.project(camera)
				el.style.transform = `translate(${(tmp.x * 0.5 + 0.5) * 1920 + +(el.dataset.dx ?? 0)}px, ${(-tmp.y * 0.5 + 0.5) * 1080 + +(el.dataset.dy ?? 0)}px)`
			}
			// leaders: a hairline from a particle to a fixed spot of the stage (data-to="x,y")
			for (const el of slides[i].querySelectorAll('.leader[data-node]')) {
				nodeAt(s, +el.dataset.node, tmp).project(camera)
				const x = (tmp.x * 0.5 + 0.5) * 1920, y = (-tmp.y * 0.5 + 0.5) * 1080, [tx, ty] = el.dataset.to.split(',')
				el.style.width = `${Math.hypot(tx - x, ty - y)}px`
				el.style.transform = `translate(${x}px, ${y}px) rotate(${Math.atan2(ty - y, tx - x)}rad)`
			}
		},
		probe: ids => ids.map(i => { nodeAt(last, i, tmp).project(camera); return [i, Math.round((tmp.x * 0.5 + 0.5) * 1920), Math.round((-tmp.y * 0.5 + 0.5) * 1080)] }),
	}
	return api
}

const world = createWorld(document.getElementById('world'))
const REF = world.REF
// ok, bad, warn: the labels' --ok, --bad, --warn in shell.html, so a toned line matches its label; series: tones 4-9, low-chroma hues of one lightness, clear of the states and the accent
const NIGHT = { ground: '#0c0b1a', pt: '#a4aedd', ln: '#515ca3', hot: '#f3efe6', ok: '#5cc98d', bad: '#f0785f', warn: '#f0a94e', series: ['#9aa6dc', '#72bfb6', '#cc98c0', '#d5aa7a', '#a3bd8c', '#93b2d0'], glow: 0.22 }
const PAPER = { ground: '#f3efe6', pt: '#171635', ln: '#171635', hot: '#171635', ok: '#007840', bad: '#be222a', warn: '#925b00', series: ['#46589a', '#2e7b74', '#894c7d', '#99683a', '#5d784b', '#4e7195'] }
