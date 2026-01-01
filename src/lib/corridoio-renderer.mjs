// WebGL background of the corridor (0.3-T4, D39; a solid corridor since
// 0.9.3-T1, D466). The corridor is built once, one stretch long
// (corridoio-stanza.mjs), and drawn again and again along its length from
// where the visitor stands. Windows, their light, beams and tiles belong to
// the house: walking, zooming and turning only move the camera. The end wall
// alone keeps its distance, so the corridor is always as deep.
//
// The camera is that of corridoio-geometry.mjs (projectWorld()), so the
// paintings, laid on the wall by CSS, sit exactly on it.
import { PEZZI, STRIDE, creaFondo, creaTratto, tratti } from './corridoio-stanza.mjs';

const VERTEX = `
attribute vec3 aPos;
attribute vec2 aUv;
attribute vec2 aLuce;
uniform vec4 uCamera;  // x, y, z (cm), yaw
uniform float uAvanti; // where this stretch starts along the corridor
uniform vec4 uProietta; // scale x, scale y, centre x, centre y (clip space)
varying vec2 vUv;
varying vec2 vLuce;
varying vec3 vPos;     // inside the stretch
varying float vLontano;
void main() {
  vec3 p = vec3(aPos.xy, aPos.z + uAvanti) - uCamera.xyz;
  float c = cos(uCamera.w);
  float s = sin(uCamera.w);
  float x = p.x * c + p.z * s;
  float z = p.z * c - p.x * s;
  const float n = 4.0;
  const float f = 6000.0;
  gl_Position = vec4(uProietta.x * x + uProietta.z * z, uProietta.y * p.y + uProietta.w * z, ((f + n) * z - 2.0 * f * n) / (f - n), z);
  vUv = aUv;
  vLuce = aLuce;
  vPos = aPos;
  vLontano = z;
}`;

const FRAGMENT = `
precision highp float;
uniform sampler2D uTex;
uniform float uPezzo;    // 0 wall, 1 floor, 2 everything else
uniform vec2 uParete;    // half width of the corridor, height of the eye
uniform vec4 uSole;      // light on the left wall: centre along the wall, width, height, halo
uniform vec2 uSoleTerra; // the same light on the floor: how far in, how much it slants
uniform vec4 uBox;       // the frame in the canvas (0-1): left, top, right, bottom
uniform vec2 uCanvas;
uniform vec3 uGap;
uniform float uDestra;   // 0: the wall of the windows is not drawn (seen from its other side)
uniform float uOutside;  // 0: outside the frame uGap shows (resting view); 1: the wall goes on (zoomed)
varying vec2 vUv;
varying vec2 vLuce;
varying vec3 vPos;
varying float vLontano;

// Light through a window of two by two panes, p in 0-1, m the soft edge.
float vetri(vec2 p, vec2 m, vec2 croce) {
  vec2 bordo = smoothstep(vec2(0.0), m, p) * smoothstep(vec2(0.0), m, 1.0 - p);
  vec2 barra = smoothstep(croce, croce + m, abs(p - 0.5));
  return bordo.x * bordo.y * barra.x * barra.y;
}

void main() {
  if (uDestra < 0.5 && vPos.x > uParete.x - 7.0 && uPezzo != 1.0) discard;
  vec4 t = texture2D(uTex, vUv);
  vec3 col = t.rgb * vLuce.x;
  col = mix(col, vec3(0.955, 0.915, 0.885) * vLuce.x * t.a, vLuce.y);
  float dz = vPos.z - uSole.x;
  if (uPezzo < 0.5) {
    if (vPos.x < 0.0) {
      // The brush strokes of the plaster make the edges a little uneven.
      float mano = (t.g - 0.74) * 0.2;
      float alto = vPos.y + uParete.y;
      float alone = exp(-dz * dz / (uSole.w * uSole.w));
      col = mix(col, vec3(1.0, 0.89, 0.725), 0.62 * alone * smoothstep(-60.0, 60.0, alto) * (1.0 - smoothstep(190.0, 340.0, alto)));
      // The light's upper panes; the lower ones are on the floor.
      vec2 q = vec2(dz / uSole.y + 0.5, alto / uSole.z) + mano;
      float su = smoothstep(0.0, 0.05, 1.0 - q.y) * smoothstep(0.02, 0.05, abs(q.y - 0.42));
      float lati = smoothstep(0.0, 0.05, q.x) * smoothstep(0.0, 0.05, 1.0 - q.x) * smoothstep(0.045, 0.08, abs(q.x - 0.5));
      col = mix(col, vec3(1.0, 0.975, 0.875), 0.92 * su * lati);
    } else {
      // The windows' own wall is in the shade.
      col *= mix(vec3(0.975, 0.925, 0.865), vec3(1.0), vLuce.y);
    }
    col = mix(col, vec3(0.82, 0.715, 0.64), 0.35 * smoothstep(700.0, 2300.0, vLontano));
  } else if (uPezzo < 1.5) {
    float dentro = vPos.x + uParete.x;
    float mano = (t.g - 0.42) * 0.09;
    vec2 p = vec2((dz - uSoleTerra.y * dentro / uSoleTerra.x) / uSole.y + 0.5, 0.02 + dentro / uSoleTerra.x) + mano;
    // Darker towards the wall of the windows, where no sun falls.
    col *= mix(vec3(1.0), vec3(0.78, 0.7, 0.72), smoothstep(-0.1, 0.9, vPos.x / uParete.x));
    col = mix(col, col * 0.6 + vec3(0.57, 0.46, 0.33), 0.95 * vetri(p, vec2(0.05), vec2(0.035, 0.025)));
    // The far window shines on the tiles in the middle, wherever one stands.
    float lucido = smoothstep(380.0, 1500.0, vLontano) * exp(-vPos.x * vPos.x / 11000.0);
    col = mix(col, vec3(0.9, 0.785, 0.735), 0.62 * lucido);
  }
  vec2 q = vec2(gl_FragCoord.x, uCanvas.y - gl_FragCoord.y) / uCanvas;
  float dentroBox = step(uBox.x, q.x) * step(q.x, uBox.z) * step(uBox.y, q.y) * step(q.y, uBox.w);
  // The pictures are premultiplied: only the plant has see-through parts.
  gl_FragColor = vec4(mix(uGap * t.a, min(col, vec3(1.0)), max(dentroBox, uOutside)), t.a);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`shader: ${log}`);
  }
  return shader;
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? [1, 2, 3].map((i) => parseInt(m[i], 16) / 255) : [1, 1, 1];
}

/** Returns a renderer for the scene config's `stanza`, or null when WebGL is unavailable. */
export function createCorridoioRenderer(canvas, stanza) {
  // preserveDrawingBuffer: the last frame stays in the canvas. Without it the
  // canvas could be shown cleared (white) right after the turn's view
  // transition ends, until the next draw (0.3-T7 fix for the 0.3-T6 hand-off);
  // the short crossfades with reduced motion read it too.
  const options = { alpha: false, antialias: true, depth: true, premultipliedAlpha: false, preserveDrawingBuffer: true };
  const gl = canvas.getContext('webgl2', options) || canvas.getContext('webgl', options);
  if (!gl) return null;

  let program;
  try {
    program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  } catch {
    return null;
  }
  gl.useProgram(program);

  const u = {};
  for (const name of ['uCamera', 'uAvanti', 'uProietta', 'uTex', 'uPezzo', 'uParete', 'uSole', 'uSoleTerra', 'uBox', 'uCanvas', 'uGap', 'uDestra', 'uOutside']) {
    u[name] = gl.getUniformLocation(program, name);
  }
  const attributes = [
    [gl.getAttribLocation(program, 'aPos'), 3, 0],
    [gl.getAttribLocation(program, 'aUv'), 2, 3],
    [gl.getAttribLocation(program, 'aLuce'), 2, 5],
  ];
  gl.uniform1i(u.uTex, 0);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const textures = {};
  /** The shapes of one orientation, built the first time it is drawn. */
  const shapes = new Map();

  function buffer(vertices) {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    return { b, count: vertices.length / STRIDE };
  }

  function shapeOf(o, model) {
    let shape = shapes.get(o);
    if (!shape) {
      const tratto = creaTratto(stanza, o, model);
      shape = { fondo: buffer(creaFondo(o, model)) };
      for (const nome of PEZZI) shape[nome] = buffer(tratto[nome]);
      shapes.set(o, shape);
    }
    return shape;
  }

  function bind({ b }, nome) {
    gl.bindTexture(gl.TEXTURE_2D, textures[nome]);
    gl.uniform1f(u.uPezzo, PEZZI.indexOf(nome));
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    for (const [location, size, offset] of attributes) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
    }
  }

  return {
    /** Uploads the decoded pictures of the pieces: { muro, pavimento, arredi }. Sides are powers of two (WebGL 1 repeats no others). */
    setImages(images) {
      for (const nome of PEZZI) {
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, images[nome]);
        gl.generateMipmap(gl.TEXTURE_2D);
        // Along the corridor the pieces repeat; across it they end.
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, nome === 'arredi' ? gl.CLAMP_TO_EDGE : gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        // Walls and floor are seen almost edge on.
        if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
        textures[nome] = texture;
      }
    },
    get ready() {
      return PEZZI.every((nome) => textures[nome]) && !gl.isContextLost();
    },
    /** Sizes the drawing buffer to the canvas's CSS size × dpr. */
    resize(cssWidth, cssHeight, dpr) {
      const w = Math.max(1, Math.round(cssWidth * dpr));
      const h = Math.max(1, Math.round(cssHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
    },
    /**
     * Draws one frame. `box` is the image box in CSS px inside the canvas,
     * `model` from wallModel(o), `camera` a pose of corridoio-geometry.mjs in
     * the corridor's own coordinates, `cameraZ` the resting camera it belongs
     * to (the end wall keeps its distance from it).
     */
    render({ o, box, cssWidth, cssHeight, model, camera, cameraZ, gapColor = '#ffffff', outside = 0, senzaDestra = false }) {
      if (!this.ready) return;
      const shape = shapeOf(o, model);
      const { sole, passoCm } = stanza;
      const [bx, by, bw, bh] = [box.left / cssWidth, box.top / cssHeight, box.width / cssWidth, box.height / cssHeight];
      gl.uniform4f(u.uCamera, camera.x, camera.y, camera.z, camera.yaw);
      gl.uniform4f(u.uProietta, (2 * bw * model.f) / model.A, 2 * bh * model.f, 2 * (bx + bw * model.vx) - 1, 1 - 2 * (by + bh * model.vy));
      gl.uniform2f(u.uParete, model.d, model.eye);
      gl.uniform4f(u.uSole, sole.centroCm, sole.larghezzaCm, sole.altezzaCm, sole.aloneCm);
      gl.uniform2f(u.uSoleTerra, sole.sulPavimentoCm, sole.inclinaCm);
      // Half a pixel wider: the frame's own edge is inside it.
      const e = 0.5 / canvas.width;
      gl.uniform4f(u.uBox, bx - e, by - e, bx + bw + e, by + bh + e);
      gl.uniform2f(u.uCanvas, canvas.width, canvas.height);
      gl.uniform3f(u.uGap, ...hexToRgb(gapColor));
      gl.uniform1f(u.uOutside, outside);
      gl.uniform1f(u.uDestra, senzaDestra ? 0 : 1);
      gl.clearColor(...hexToRgb(gapColor), 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const fondoZ = cameraZ + model.zFar;
      const quali = tratti(camera.z, fondoZ, passoCm);
      for (const nome of PEZZI) {
        bind(shape[nome], nome);
        for (const k of quali) {
          gl.uniform1f(u.uAvanti, k * passoCm);
          gl.drawArrays(gl.TRIANGLES, 0, shape[nome].count);
        }
      }
      // Last, because the plant is see-through around its leaves.
      bind(shape.fondo, 'arredi');
      gl.uniform1f(u.uAvanti, fondoZ);
      gl.drawArrays(gl.TRIANGLES, 0, shape.fondo.count);
    },
  };
}
