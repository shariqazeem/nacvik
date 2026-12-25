import { S, type Tube } from './wind'

/**
 * The ring, drawn: one tube for each trade, lit in a plain white studio, on WebGL2 and with no library.
 *
 * Everything is in pixels of the page: x to the right, y down, z towards you. Whoever calls it gives every tube its
 * points, every frame.
 *
 * The canvas is a window on the page, as big as the ring and no bigger. What reaches past its edge fades out there, and
 * the page's own canvas carries on with it (stage.ts).
 */

/** Points around a tube. */
const M = 8
/** Tubes at most. */
export const MOST = 96
/** The window's edge, where a tube fades out, in pixels. */
export const EDGE = 26

export type Rgb = [r: number, g: number, b: number]
/** `lin`: its colour, linear. `r`: half its width. `open`: it has two ends, and may leave the window. Open ones come first. */
/** `by` and `pale` are for where there's no such canvas (../wire.ts): whose it is, and how far it has stepped back. */
export type Wire = { pts: Tube; lin: Rgb; r: number; a: number; open?: boolean; by?: 'you' | 'agent'; pale?: number }
/** `over`: nothing lies over it, however high. `cut`: the page's own canvas draws it here, and only what would lie over it is taken away. */
export type Puck = { x: number; y: number; z: number; r: number; tilt: number; a: number; over?: boolean; cut?: boolean }
export type Light = {
  /** How dark the shadow is, how far it falls for each pixel of height, and how soft it is. */
  shadow: number
  dx: number
  dy: number
  soft: number
  /** Where the paper is under the ring: flat, or leaning with it (its middle, how steep, how far). */
  ground: number
  paper: [y: number, slope: number, reach: number]
  puck: Rgb
  /** `small`: fewer sides, for a small ring. */
  detail: 'full' | 'ring' | 'small'
}

export const linear = (hex: string): Rgb => [1, 3, 5].map(i => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2)) as Rgb

// Where a point falls on the paper, for the shadow; and from pixels of the page to the window.
const PLACE = `
  if (uShadow.x > .5) { float h = max(0., P.z - uShadow.w - clamp(P.y - uPaper.x, -uPaper.z, uPaper.z) * uPaper.y); P.xy += uShadow.yz * h; P.z = 0.; }
  P.xy -= uFrom;
  gl_Position = vec4(P.x / uView.x * 2. - 1., 1. - P.y / uView.y * 2., -P.z / 4000., 1.);`

const TUBE_V = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uPts; uniform int uRow; uniform vec2 uView, uFrom; uniform vec4 uShadow, uPaper;
layout(location=0) in vec2 aV; layout(location=1) in vec4 aTint; layout(location=2) in vec2 aSize;
out vec3 vN; out vec4 vTint; out float vAo, vEnd; out vec2 vAt;
vec4 at(int i) { return texelFetch(uPts, ivec2(clamp(i, 0, ${S - 1}), gl_InstanceID + uRow), 0); }
void main() {
  int i = int(aV.x);
  bool last = i == 0 || i == ${S - 1};
  vec4 p = at(i);
  vec3 t = aSize.y < .5 && last ? at(1).xyz - at(${S - 2}).xyz : at(i + 1).xyz - at(i - 1).xyz;
  t = length(t) > 1e-5 ? normalize(t) : vec3(1, 0, 0);
  vec3 up = abs(t.z) > .92 ? vec3(0, 1, 0) : vec3(0, 0, 1);
  vec3 n = normalize(cross(t, up)), m = cross(n, t);
  vec3 q = cos(aV.y) * n + sin(aV.y) * m;
  float cap = last && aSize.y > .5 ? 0. : 1.;
  vec3 P = p.xyz + q * aSize.x * cap;
  vN = cap > 0. ? q : (i == 0 ? -t : t);
  vTint = aTint; vAo = p.w; vEnd = aSize.y;
  ${PLACE}
  vAt = P.xy;
}`

// One wide light above and to the left, a strip on the right, white paper all round. `dark`: how much of it is ink.
const LIGHT = `
vec3 lit(vec3 base, vec3 n, float ao, float dark) {
  vec3 r = reflect(vec3(0, 0, -1), n);
  vec3 l = normalize(vec3(-.42, -.66, .62));
  float d = clamp(dot(n, l) * .5 + .5, 0., 1.);
  float key = smoothstep(.35, 1., dot(r, l));
  float strip = smoothstep(.80, .99, dot(r, normalize(vec3(.72, .30, .55))));
  float under = clamp(r.y * .5 + .5, 0., 1.);
  float rim = pow(1. - clamp(n.z, 0., 1.), 3.);
  vec3 tint = mix(base, vec3(.36, .37, .40), dark);
  vec3 glow = mix(vec3(1., .42, .90), vec3(.80, .82, .88), dark);
  vec3 c = base * (.30 + .74 * d * d);
  c += tint * key * key * mix(.62, .22, dark);
  c += glow * smoothstep(.86, 1., dot(r, l)) * mix(.30, .26, dark);
  c += tint * strip * mix(.35, .16, dark) + tint * under * mix(.10, .05, dark);
  c *= mix(.26, 1., ao);
  c += mix(base * .35, vec3(.10), dark) * rim * ao;
  return c;
}
vec3 seen(vec3 c) { return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }`

const TUBE_F = `#version 300 es
precision highp float;
in vec3 vN; in vec4 vTint; in float vAo, vEnd; in vec2 vAt; out vec4 o;
uniform vec4 uShadow; uniform vec2 uView;
${LIGHT}
void main() {
  vec2 e = min(vAt, uView - vAt);
  float a = vTint.a * smoothstep(1., ${EDGE - 4}., min(e.x, e.y));
  // A wire that leaves for the chart loses its shadow on the way, not at the window's edge.
  if (uShadow.x > .5) { o = vec4(a * (1. - vEnd * smoothstep(.5, .9, length(vAt - uView * .5) / uView.x * 2.))); return; }
  float dark = 1. - smoothstep(.02, .12, max(vTint.r, vTint.b));
  o = vec4(seen(lit(vTint.rgb, normalize(vN), vAo, dark)) * a, a);
}`

// You: a turned disc with a soft edge.
const PUCK_V = `#version 300 es
precision highp float;
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN;
uniform vec2 uView, uFrom, uTilt; uniform vec4 uAt, uShadow, uPaper;
out vec3 vN, vP; out float vTop;
void main() {
  float c = uTilt.x, s = uTilt.y;
  vec3 p = aP * uAt.w;
  vN = vec3(aN.x, aN.y * c - aN.z * s, aN.y * s + aN.z * c); vP = aP; vTop = aN.z;
  vec3 P = vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c) + uAt.xyz;
  ${PLACE}
}`
const PUCK_F = `#version 300 es
precision highp float;
in vec3 vN, vP; in float vTop; out vec4 o;
uniform vec4 uShadow, uTint;
${LIGHT}
void main() {
  if (uShadow.x > .5) { o = vec4(uTint.a); return; }
  vec3 n = normalize(vN);
  float top = smoothstep(.93, 1., vTop), pale = step(.4, uTint.r); // at night you are the light one
  vec3 l = normalize(vec3(-.42, -.66, .62)), r = reflect(vec3(0, 0, -1), n);
  float sheen = smoothstep(-1.1, 1.2, vP.y * .9 + vP.x * .25), edge = smoothstep(.72, .99, dot(r, l)) * (1. - top);
  vec3 c = uTint.rgb * mix(1.35, mix(.55, .93, top), pale);
  c += mix(vec3(.0062, .0064, .007) * sheen * top, vec3(.04) * sheen * top, pale);
  c += mix(vec3(.30, .31, .34), vec3(.5), pale) * edge * .6;
  c += vec3(.20, .21, .23) * pow(1. - clamp(n.z, 0., 1.), 2.) * .16 * (1. - pale);
  o = vec4(seen(c) * uTint.a, uTint.a);
}`

// The shadow: drawn small, softened twice each way, and laid on the page.
const ALL_V = `#version 300 es
const vec2 p[3] = vec2[3](vec2(-1, -1), vec2(3, -1), vec2(-1, 3)); out vec2 uv;
void main() { vec2 a = p[gl_VertexID]; uv = a * .5 + .5; gl_Position = vec4(a, 0, 1); }`
const BLUR_F = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uT; uniform vec2 uD;
void main() {
  float w[7] = float[7](.146, .138, .118, .091, .063, .039, .022);
  float a = texture(uT, uv).a * w[0];
  for (int i = 1; i < 7; i++) a += (texture(uT, uv + uD * float(i)).a + texture(uT, uv - uD * float(i)).a) * w[i];
  o = vec4(a);
}`
const LAY_F = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uT; uniform float uA;
void main() { o = vec4(0., 0., 0., texture(uT, uv).a * uA); }`

type Program = { p: WebGLProgram; u: (name: string) => WebGLUniformLocation | null }
type Part = { at: number; n: number }
type Built = {
  tube: Program
  puck: Program
  blur: Program
  lay: Program
  parts: Record<'full' | 'ring' | 'small' | 'shadow', Part>
  wires: WebGLVertexArrayObject
  disc: WebGLVertexArrayObject
  none: WebGLVertexArrayObject
  each: WebGLBuffer
  discN: number
  points: WebGLTexture
  soft: { t: WebGLTexture; f: WebGLFramebuffer }[]
}

export class Coil {
  /** False: this browser can't, and the ring is drawn flat on the page's canvas instead. */
  ok = false
  /** The window: where it is on the page, its side, and pixels to a pixel. */
  x = 0
  y = 0
  size = 0
  dpr = 0
  /** Every frame is finished before the next one, for filming. */
  sync = false
  private gl: WebGL2RenderingContext | null
  private kit: Built | null = null
  private fence: WebGLSync | null = null
  private small = 1
  private readonly pts = new Float32Array(S * MOST * 4)
  private readonly inst = new Float32Array(MOST * 6)
  private readonly one = new Uint8Array(4)

  /** `again`: the browser took the picture away and gave it back; draw it once more. */
  constructor(
    readonly canvas: HTMLCanvasElement,
    again: () => void,
  ) {
    this.gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power' })
    this.build()
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault()
      this.ok = false
      this.kit = this.fence = null
      again()
    })
    canvas.addEventListener('webglcontextrestored', () => {
      this.size = 0
      this.build()
      again()
    })
  }

  private build() {
    const { gl } = this
    if (!gl || gl.isContextLost()) return
    try {
      this.kit = make(gl, this.inst.byteLength)
      this.ok = true
    } catch (e) {
      if (process.env.NODE_ENV !== 'production') console.error('The ring:', e)
    }
  }

  /**
   * Put the window over a square of the page: its middle, and half its side. It's only made again when the ring no
   * longer fits, or, with `spare`, when it has become far too big.
   */
  window(cx: number, cy: number, half: number, dpr: number, spare: boolean) {
    const { gl, kit, canvas } = this
    if (!gl || !kit) return
    const need = Math.ceil((half * 2) / 32) * 32
    if (need > this.size || dpr !== this.dpr || (spare && need < this.size * 0.75)) {
      this.size = need
      this.dpr = dpr
      canvas.width = canvas.height = Math.round(need * dpr)
      canvas.style.width = canvas.style.height = `${need}px`
      this.small = Math.max(1, Math.round(need / 4))
      for (const s of kit.soft) {
        gl.bindTexture(gl.TEXTURE_2D, s.t)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.small, this.small, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
        filter(gl, gl.LINEAR)
        gl.bindFramebuffer(gl.FRAMEBUFFER, s.f)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.t, 0)
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    }
    const whole = (x: number) => Math.round(x * dpr) / dpr // on whole pixels, so the wires stay sharp
    this.x = whole(cx - this.size / 2)
    this.y = whole(cy - this.size / 2)
    canvas.style.transform = `translate(${this.x}px, ${this.y}px)`
  }

  /** The part of the page only this canvas draws. Outside it, the page's own canvas draws the same wires. */
  get inner() {
    return { x: this.x + EDGE, y: this.y + EDGE, w: this.size - EDGE * 2, h: this.size - EDGE * 2 }
  }

  /** Whether the last frame is finished. Until it is, that picture stays up: don't move the window, don't draw. */
  ready() {
    const { gl, fence } = this
    if (!gl || !fence || this.sync) return true
    if (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) return false
    gl.deleteSync(fence)
    this.fence = null
    return true
  }

  draw(wires: Wire[], puck: Puck | null, light: Light) {
    const { gl, kit } = this
    if (!gl || !kit || !this.size) return
    const n = Math.min(wires.length, MOST)
    const shut = wires.findIndex(t => !t.open)
    const open = shut < 0 ? n : Math.min(n, shut)
    for (let i = 0; i < n; i++) {
      const t = wires[i]
      this.pts.set(t.pts, i * S * 4)
      this.inst.set([...t.lin, t.a, t.r, t.open ? 1 : 0], i * 6)
    }
    gl.bindTexture(gl.TEXTURE_2D, kit.points)
    if (n) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, S, n, gl.RGBA, gl.FLOAT, this.pts, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, kit.each)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.inst)

    const { width: W, height: H } = this.canvas
    const box = this.box(wires, n, puck, 40 + 60 * light.soft)
    if (!box) {
      gl.viewport(0, 0, W, H)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      return
    }
    const cut = (w: number, h: number) =>
      gl.scissor(Math.floor((box[0] / this.size) * w), Math.floor((1 - box[3] / this.size) * h), Math.ceil(((box[2] - box[0]) / this.size) * w) + 1, Math.ceil(((box[3] - box[1]) / this.size) * h) + 1)

    const scene = (shadow: boolean) => {
      const common = ({ p, u }: Program) => {
        gl.useProgram(p)
        gl.uniform2f(u('uView'), this.size, this.size)
        gl.uniform2f(u('uFrom'), this.x, this.y)
        gl.uniform4f(u('uShadow'), shadow ? 1 : 0, light.dx, light.dy, light.ground)
        gl.uniform4f(u('uPaper'), ...light.paper, 0)
      }
      if (n) {
        common(kit.tube)
        gl.bindTexture(gl.TEXTURE_2D, kit.points)
        gl.bindVertexArray(kit.wires)
        gl.bindBuffer(gl.ARRAY_BUFFER, kit.each)
        for (const [from, to, how] of [[0, open, 'full'], [open, n, light.detail]] as const) {
          if (to <= from) continue
          gl.uniform1i(kit.tube.u('uRow'), from)
          gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, from * 24)
          gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 24, from * 24 + 16)
          const part = kit.parts[shadow ? 'shadow' : how]
          gl.drawElementsInstanced(gl.TRIANGLES, part.n, gl.UNSIGNED_SHORT, part.at, to - from)
        }
      }
      if (puck && puck.a > 0 && !(shadow && puck.cut)) {
        if (puck.over && !shadow) gl.clear(gl.DEPTH_BUFFER_BIT)
        if (puck.cut) gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
        common(kit.puck)
        const { u } = kit.puck
        gl.uniform4f(u('uAt'), puck.x, puck.y, puck.z, puck.r)
        gl.uniform2f(u('uTilt'), Math.cos(puck.tilt), Math.sin(puck.tilt))
        gl.uniform4f(u('uTint'), ...light.puck, puck.a)
        gl.bindVertexArray(kit.disc)
        gl.drawElements(gl.TRIANGLES, kit.discN, gl.UNSIGNED_SHORT, 0)
        if (puck.cut) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      }
    }

    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    if (light.shadow > 0) {
      gl.viewport(0, 0, this.small, this.small)
      gl.clearColor(0, 0, 0, 0)
      // It's small, so all of it: the softening looks past the box.
      for (const s of kit.soft) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, s.f)
        gl.clear(gl.COLOR_BUFFER_BIT)
      }
      gl.enable(gl.SCISSOR_TEST)
      cut(this.small, this.small)
      gl.bindFramebuffer(gl.FRAMEBUFFER, kit.soft[0].f)
      scene(true)
      gl.useProgram(kit.blur.p)
      gl.bindVertexArray(kit.none)
      for (const [from, to, x, y] of [[0, 1, 0.75, 0], [1, 0, 0, 0.75], [0, 1, 1.65, 0], [1, 0, 0, 1.65]]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, kit.soft[to].f)
        gl.bindTexture(gl.TEXTURE_2D, kit.soft[from].t)
        gl.uniform2f(kit.blur.u('uD'), (x * light.soft) / this.small, (y * light.soft) / this.small)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, W, H)
    gl.disable(gl.SCISSOR_TEST)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.SCISSOR_TEST)
    cut(W, H)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    if (light.shadow > 0) {
      gl.useProgram(kit.lay.p)
      gl.bindVertexArray(kit.none)
      gl.bindTexture(gl.TEXTURE_2D, kit.soft[0].t)
      gl.uniform1f(kit.lay.u('uA'), light.shadow)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    scene(false)
    gl.disable(gl.SCISSOR_TEST)
    gl.bindVertexArray(null)
    if (this.sync) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.one)
    else {
      if (this.fence) gl.deleteSync(this.fence)
      this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      gl.flush()
    }
  }

  /** The part of the window this frame needs, with room for the shadow. */
  private box(wires: Wire[], n: number, puck: Puck | null, room: number): [number, number, number, number] | null {
    let [x0, y0, x1, y1] = puck ? [puck.x - puck.r, puck.y - puck.r, puck.x + puck.r, puck.y + puck.r] : [Infinity, Infinity, -Infinity, -Infinity]
    for (let i = 0; i < n; i++) {
      const { pts } = wires[i]
      for (let k = 0; k < S * 4; k += 16) {
        x0 = Math.min(x0, pts[k])
        x1 = Math.max(x1, pts[k])
        y0 = Math.min(y0, pts[k + 1])
        y1 = Math.max(y1, pts[k + 1])
      }
    }
    x0 = Math.max(0, x0 - this.x - room)
    y0 = Math.max(0, y0 - this.y - room)
    x1 = Math.min(this.size, x1 - this.x + room)
    y1 = Math.min(this.size, y1 - this.y + room)
    return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null
  }
}

function filter(gl: WebGL2RenderingContext, how: number) {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, how)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, how)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
}

/** Everything the ring needs on the graphics card, made once. */
function make(gl: WebGL2RenderingContext, eachBytes: number): Built {
  const program = (vert: string, frag: string): Program => {
    const p = gl.createProgram()!
    for (const [type, text] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, text)
      gl.compileShader(s)
      gl.attachShader(p, s)
      gl.deleteShader(s)
    }
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || (gl.getAttachedShaders(p) ?? []).map(s => gl.getShaderInfoLog(s)).join('\n'))
    const at = new Map<string, WebGLUniformLocation | null>()
    return { p, u: name => (at.has(name) || at.set(name, gl.getUniformLocation(p, name)), at.get(name)!) }
  }
  const buffer = (type: number, data: ArrayBufferView | number, use: number) => {
    const b = gl.createBuffer()!
    gl.bindBuffer(type, b)
    if (typeof data === 'number') gl.bufferData(type, data, use)
    else gl.bufferData(type, data, use)
    return b
  }
  const floats = (at: number, size: number, stride: number, from: number) => {
    gl.enableVertexAttribArray(at)
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride, from)
  }

  // One tube, drawn once for each trade: which point along it, and how far round.
  const v: number[] = []
  const ix: number[] = []
  for (let i = 0; i < S; i++) for (let j = 0; j < M; j++) v.push(i, (j / M) * Math.PI * 2)
  const part = (along: number, round: number): Part => {
    const from = ix.length
    for (let i = 0; i + along < S; i += along)
      for (let j = 0; j < M; j += round) {
        const a = i * M + j
        const b = i * M + ((j + round) % M)
        const c = along * M
        ix.push(a, a + c, b, b, a + c, b + c)
      }
    return { at: from * 2, n: ix.length - from }
  }
  const parts = { full: part(1, 1), ring: part(2, 1), small: part(3, 2), shadow: part(4, 2) }
  const wires = gl.createVertexArray()!
  gl.bindVertexArray(wires)
  buffer(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW)
  floats(0, 2, 0, 0)
  const each = buffer(gl.ARRAY_BUFFER, eachBytes, gl.DYNAMIC_DRAW)
  for (const k of [1, 2]) {
    gl.enableVertexAttribArray(k)
    gl.vertexAttribDivisor(k, 1)
  }
  buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW)

  // The disc: its side seen from the edge, turned.
  const side: [number, number, number, number][] = [[0, 0.19, 0, 1]]
  const soft = 0.075
  for (let k = 0; k <= 6; k++) {
    const a = ((k / 6) * Math.PI) / 2
    side.push([1 - soft + soft * Math.sin(a), 0.19 - soft + soft * Math.cos(a), Math.sin(a), Math.cos(a)])
  }
  side.push([1, -0.19, 1, 0])
  const dv: number[] = []
  const di: number[] = []
  const turns = 96
  for (let i = 0; i <= turns; i++)
    for (const [x, z, nx, nz] of side) {
      const a = (i / turns) * Math.PI * 2
      dv.push(x * Math.cos(a), x * Math.sin(a), z, nx * Math.cos(a), nx * Math.sin(a), nz)
    }
  for (let i = 0; i < turns; i++)
    for (let k = 0; k < side.length - 1; k++) {
      const a = i * side.length + k
      di.push(a, a + side.length, a + 1, a + 1, a + side.length, a + side.length + 1)
    }
  const disc = gl.createVertexArray()!
  gl.bindVertexArray(disc)
  buffer(gl.ARRAY_BUFFER, new Float32Array(dv), gl.STATIC_DRAW)
  floats(0, 3, 24, 0)
  floats(1, 3, 24, 12)
  buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(di), gl.STATIC_DRAW)
  gl.bindVertexArray(null)

  const points = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, points)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, S, MOST, 0, gl.RGBA, gl.FLOAT, null)
  filter(gl, gl.NEAREST)

  return {
    tube: program(TUBE_V, TUBE_F),
    puck: program(PUCK_V, PUCK_F),
    blur: program(ALL_V, BLUR_F),
    lay: program(ALL_V, LAY_F),
    parts,
    wires,
    disc,
    none: gl.createVertexArray()!,
    each,
    discN: di.length,
    points,
    soft: [0, 1].map(() => ({ t: gl.createTexture()!, f: gl.createFramebuffer()! })),
  }
}
