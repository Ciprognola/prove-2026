// WebGL background for the corridor walk (0.3-T4, D39). The Corridoio is one
// flat frame; walking forward is shown by re-projecting it through the
// corridor's own geometry (the box model of corridoio-geometry.mjs: two walls,
// floor, ceiling, far wall), so beams, tiles and windows stream past at the
// speed their depth implies, in step with the paintings on the wall.
//
// Two layers of the same frame are drawn: A leaves the old resting view with
// the camera, B arrives at the new resting view with the camera. Every pixel
// mixes them with the walk's crossfade weight; where a layer would need
// pixels outside the frame (B early in a forward step, A late in a backward
// one) the other layer fills in. At the end of a step B is the untouched
// frame, so the hand-off to the resting picture is exact.

const VERTEX = `
attribute vec2 aPos;
varying vec2 vPos;
void main() {
  vPos = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAGMENT = `
precision highp float;
uniform sampler2D uTex;
uniform vec4 uBox;     // image box in canvas units (0–1): left, top, width, height
uniform vec2 uVP;
uniform float uA;
uniform float uF;
uniform float uD;
uniform float uEye;
uniform float uCeil;
uniform float uZFar;
uniform vec4 uPoseA;   // layer camera: x, y, z (cm, z relative to the resting view), yaw (rad)
uniform vec4 uPoseB;
uniform float uMix;
uniform float uMargin;
uniform vec3 uGap;
uniform float uOutside; // 0: the frame's letterbox shows uGap (resting view); 1: the wall goes on (zoomed)
varying vec2 vPos;

// Image coordinates of the frame pixel that a camera moved by cam (cm, along
// the corridor) sees at uv; valid = 1 inside the frame, fading to 0 just
// outside it.
vec2 reproject(vec2 uv, vec4 pose, out float valid) {
  // The ray through uv from a camera at pose.xyz turned by pose.w (0.3-T7:
  // any position and yaw; the walk only moves along z).
  vec3 dc = vec3((uv.x - uVP.x) * uA / uF, (uVP.y - uv.y) / uF, 1.0);
  float cy = cos(pose.w);
  float sy = sin(pose.w);
  vec3 dir = vec3(dc.x * cy - dc.z * sy, dc.y, dc.x * sy + dc.z * cy);
  vec3 c = pose.xyz;
  float t = 1.0e9;
  if (dir.x < 0.0) t = min(t, (-uD - c.x) / dir.x);
  if (dir.x > 0.0) t = min(t, (uD - c.x) / dir.x);
  if (dir.y < 0.0) t = min(t, (-uEye - c.y) / dir.y);
  if (dir.y > 0.0) t = min(t, (uCeil - c.y) / dir.y);
  if (dir.z > 0.0) t = min(t, (uZFar - c.z) / dir.z);
  vec3 p = c + dir * t;
  if (p.z < 1.0) {
    valid = 0.0;
    return uv;
  }
  vec2 q = vec2(uVP.x + uF * p.x / p.z / uA, uVP.y - uF * p.y / p.z);
  // Outside the frame: pull the sample back towards the vanishing point onto
  // the frame's edge. The missing strip becomes a radial smear along the
  // direction of motion (continuous with the inside, so no hard edge), and
  // its weight fades with how far out the sample was.
  vec2 dq = q - uVP;
  float s = 1.0;
  if (q.x < 0.0) s = min(s, -uVP.x / dq.x);
  if (q.x > 1.0) s = min(s, (1.0 - uVP.x) / dq.x);
  if (q.y < 0.0) s = min(s, -uVP.y / dq.y);
  if (q.y > 1.0) s = min(s, (1.0 - uVP.y) / dq.y);
  valid = 1.0 - smoothstep(0.0, uMargin, 1.0 - s);
  return clamp(uVP + dq * s, 0.0, 1.0);
}

void main() {
  // No early returns: texture lookups stay in uniform control flow, so the
  // mipmap level is well defined everywhere.
  vec2 uv = (vPos - uBox.xy) / uBox.zw;
  float vA;
  float vB;
  vec2 qA = reproject(uv, uPoseA, vA);
  // Bias −0.5: stay on the sharp level unless the frame is minified well
  // beyond 1.4×, so the resting picture is as crisp as the <img>.
  vec4 col = texture2D(uTex, qA, -0.5);
  // The second layer only during a crossfade. uMix is a uniform, so this
  // branch is the same for every pixel and the mipmap level stays defined.
  if (uMix > 0.0) {
    vec2 qB = reproject(uv, uPoseB, vB);
    vec4 colB = texture2D(uTex, qB, -0.5);
    float wB = uMix * vB;
    float wA = (1.0 - uMix) * vA;
    float k = wA + wB > 1.0e-6 ? wB / (wA + wB) : uMix;
    col = mix(col, colB, k);
  }
  bool inside = uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0;
  gl_FragColor = inside ? col : vec4(mix(uGap, col.rgb, uOutside), 1.0);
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

/** Returns a renderer, or null when WebGL is unavailable. */
export function createCorridoioRenderer(canvas) {
  // preserveDrawingBuffer: the last frame stays in the canvas. Without it the
  // canvas could be shown cleared (white) right after the turn's view
  // transition ends, until the next draw (0.3-T7 fix for the 0.3-T6 hand-off).
  const options = { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true };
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

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const u = {};
  for (const name of ['uTex', 'uBox', 'uVP', 'uA', 'uF', 'uD', 'uEye', 'uCeil', 'uZFar', 'uPoseA', 'uPoseB', 'uMix', 'uMargin', 'uGap', 'uOutside']) {
    u[name] = gl.getUniformLocation(program, name);
  }

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.uniform1i(u.uTex, 0);
  let hasTexture = false;
  const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;

  return {
    /** Uploads the decoded background <img> (call again when it changes). */
    setImage(img) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      if (isWebGL2) {
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
      hasTexture = true;
    },
    get ready() {
      return hasTexture && !gl.isContextLost();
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
     * `model` from wallModel(). Each layer's camera is either `camA`/`camB`
     * (cm along the corridor, the walk) or `poseA`/`poseB` ([x, y, z, yaw],
     * cm and radians, z relative to the resting view; the zoom).
     */
    render({ box, cssWidth, cssHeight, model, camA = 0, camB = 0, poseA, poseB, mix = 0, gapColor = '#ffffff', margin = 0.45, outside = 0 }) {
      if (!hasTexture) return;
      gl.uniform4f(u.uBox, box.left / cssWidth, box.top / cssHeight, box.width / cssWidth, box.height / cssHeight);
      gl.uniform2f(u.uVP, model.vx, model.vy);
      gl.uniform1f(u.uA, model.A);
      gl.uniform1f(u.uF, model.f);
      gl.uniform1f(u.uD, model.d);
      gl.uniform1f(u.uEye, model.eye);
      gl.uniform1f(u.uCeil, model.ceiling);
      gl.uniform1f(u.uZFar, model.zFar);
      gl.uniform4fv(u.uPoseA, poseA ?? [0, 0, camA, 0]);
      gl.uniform4fv(u.uPoseB, poseB ?? [0, 0, camB, 0]);
      gl.uniform1f(u.uMix, mix);
      gl.uniform1f(u.uMargin, margin);
      gl.uniform3f(u.uGap, ...hexToRgb(gapColor));
      gl.uniform1f(u.uOutside, outside);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}
