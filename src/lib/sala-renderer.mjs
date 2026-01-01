// Draws the hall of sala.mjs and the rooms of stanze.mjs with WebGL, from any camera. Where the
// corridor is behind a door the doorway stays see-through: it is drawn on a canvas under this one.
import { facceDellaSala, siVede } from './sala.mjs';
import { PASSO_STANZA, TIPO } from './stanze.mjs';

const VERTEX = `
attribute vec3 aPos;
attribute vec3 aUvLuce;
uniform vec4 uCamera;   // x, y, z (cm), yaw (positive to the left)
uniform vec3 uPerno;    // x, z of an upright sheet that turns to the camera, and 1; 0 for all the rest
uniform vec4 uProietta; // scale x, scale y, centre x, centre y (clip space)
varying vec3 vPos;
varying vec3 vUvLuce;
void main() {
  float c = cos(uCamera.w);
  float s = sin(uCamera.w);
  vec3 p = aPos;
  if (uPerno.z > 0.5) p.xz = uPerno.xy + (aPos.x - uPerno.x) * vec2(c, s);
  p -= uCamera.xyz;
  float x = p.x * c + p.z * s;
  float z = p.z * c - p.x * s;
  const float n = 2.0;
  const float f = 4000.0;
  gl_Position = vec4(uProietta.x * x + uProietta.z * z, uProietta.y * p.y + uProietta.w * z, ((f + n) * z - 2.0 * f * n) / (f - n), z);
  vPos = aPos;
  vUvLuce = aUvLuce;
}`;

const SALA = `
precision highp float;
uniform sampler2D uTex;
uniform vec4 uQuadro;   // the picture's own camera: centre x, y; focal length in widths, in heights
uniform float uZ0;      // nearer than this the picture does not reach: it goes on mirrored
uniform vec2 uSpecchio;
uniform vec3 uBuco;     // the doorway in this wall: from, to (along the wall), height
uniform float uSoglia;  // past this far from the middle the floor is the hall's own, mirrored
uniform float uAperto;  // 0: no doorway, 1: in a side wall, 2: in the end wall
varying vec3 vPos;
void main() {
  float lungo = uAperto > 1.5 ? vPos.x : vPos.z;
  if (uAperto > 0.5 && lungo > uBuco.x && lungo < uBuco.y && vPos.y < uBuco.z) discard;
  vec3 p = vPos;
  if (abs(p.x) > uSoglia) p.x = sign(p.x) * (2.0 * uSoglia - abs(p.x));
  float d = uZ0 - p.z;
  if (d > 0.0) {
    if (d > uSpecchio.y) {
      float a = uSpecchio.y - uSpecchio.x;
      d = uSpecchio.x + abs(mod(d - uSpecchio.y, 2.0 * a) - a);
    }
    p.z = uZ0 + d;
  }
  vec2 uv = vec2(uQuadro.x + uQuadro.z * p.x / p.z, uQuadro.y - uQuadro.w * p.y / p.z);
  gl_FragColor = vec4(texture2D(uTex, clamp(uv, 0.001, 0.999), -0.5).rgb, 1.0);
}`;

const STANZA = `
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uTessere;
uniform float uTipo;
uniform sampler2D uSola; // the same picture without what stands on the easel's sheet
uniform float uIntera;  // 0: that one, 1: the picture itself
uniform vec4 uPosto;    // where the room's picture is seen from: x, z; focal length in widths, in heights
varying vec3 vPos;
varying vec3 vUvLuce;
const float LIBERO = 110.0; // cm
vec2 specchia(vec2 uv) {
  return clamp(1.0 - abs(mod(uv, 2.0) - 1.0), 0.001, 0.999);
}
void main() {
  if (uTipo > 3.5) {
    gl_FragColor = texture2D(uTessere, vUvLuce.xy, -0.5);
  } else if (uTipo > 2.5) {
    float z = vPos.z;
    float d = vUvLuce.x - z;
    float x = vPos.x - uPosto.x;
    if (d > 0.0 && vUvLuce.y < 0.0) z = vUvLuce.x - vUvLuce.y * (1.0 - exp(-d / 150.0));
    else if (d > 0.0) {
      z = vUvLuce.x + vUvLuce.y - abs(mod(d, 2.0 * vUvLuce.y) - vUvLuce.y);
      // The tiles in the middle, where nothing stands on them.
      if (vPos.y < 0.0) x = LIBERO - abs(mod(x + LIBERO, 4.0 * LIBERO) - 2.0 * LIBERO);
    }
    z -= uPosto.y;
    vec2 uv = specchia(vec2(0.5 + uPosto.z * x / z, 0.5 - uPosto.w * vPos.y / z));
    gl_FragColor = vec4(mix(texture2D(uSola, uv, -0.5).rgb, texture2D(uTex, uv, -0.5).rgb, uIntera), 1.0);
  } else if (uTipo < 0.5) {
    // Over the picture there is its beam, and nothing else.
    gl_FragColor = vec4(texture2D(uTex, specchia(vec2(vUvLuce.x, max(0.004, vUvLuce.y))), -0.5).rgb * vUvLuce.z, 1.0);
  } else if (uTipo > 1.5) {
    gl_FragColor = vec4(texture2D(uTessere, vUvLuce.xy).rgb * vUvLuce.z, 1.0);
  } else {
    // The tiles next to the wall are the picture's own, as far as it shows them.
    // Across, there and back between the corridor's walls, short of the shade along them.
    float traverso = abs(mod(vUvLuce.y, 2.0) - 1.0);
    vec3 tessere = texture2D(uTessere, vec2(vUvLuce.x, 0.1 + 0.8 * traverso)).rgb;
    float z = max(1.0, vPos.z - uPosto.y);
    vec2 uv = vec2(0.5 + uPosto.z * (vPos.x - uPosto.x) / z, 0.5 - uPosto.w * vPos.y / z);
    float suo = 1.0 - smoothstep(1.0, 1.12, uv.y);
    gl_FragColor = vec4(mix(tessere, texture2D(uTex, specchia(uv), -0.5).rgb, suo), 1.0);
  }
}`;

function programma(gl, frammento) {
  const p = gl.createProgram();
  gl.bindAttribLocation(p, 0, 'aPos');
  for (const [tipo, testo] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, frammento]]) {
    const s = gl.createShader(tipo);
    gl.shaderSource(s, testo);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
    const { name } = gl.getActiveUniform(p, i);
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

/** A renderer of the hall for one orientation, or null without WebGL. `immagine`: the decoded hall picture. */
export function creaSala(canvas, o, immagine) {
  const opzioni = { alpha: true, antialias: true, depth: true, premultipliedAlpha: true };
  const gl = canvas.getContext('webgl2', opzioni) || canvas.getContext('webgl', opzioni);
  if (!gl) return null;
  let sala;
  let stanza;
  try {
    sala = programma(gl, SALA);
    stanza = programma(gl, STANZA);
  } catch {
    return null;
  }
  // Small from afar without a shimmer: WebGL 2 makes smaller copies of a picture of any size.
  const copie = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  /** `ripete`: a square picture of power-of-two sides, seen edge on (WebGL 1 repeats no others). */
  const carica = (img, ripete = false, trasparente = false) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    const formato = trasparente ? gl.RGBA : gl.RGB;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, trasparente);
    gl.texImage2D(gl.TEXTURE_2D, 0, formato, formato, gl.UNSIGNED_BYTE, img);
    for (const lato of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, lato, ripete ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, ripete || copie ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (ripete || copie) {
      gl.generateMipmap(gl.TEXTURE_2D);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    }
    return t;
  };
  const buffer = (dati) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, dati, gl.STATIC_DRAW);
    return b;
  };

  const proporzione = immagine.naturalWidth / immagine.naturalHeight;
  const facce = facceDellaSala(o, proporzione);
  const muri = buffer(new Float32Array(facce.flatMap(({ punti: [a, b, c, d] }) => [a, b, c, a, c, d].flat())));
  const quadro = carica(immagine);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.POLYGON_OFFSET_FILL);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let dietro = null;

  function disegnaStanza(camera, proietta, intera) {
    const { p, u } = stanza;
    gl.useProgram(p);
    gl.uniform4f(u.uCamera, camera.x, camera.y, camera.z, camera.yaw);
    gl.uniform4f(u.uProietta, ...proietta);
    gl.uniform1i(u.uTex, 0);
    gl.uniform1i(u.uTessere, 1);
    gl.uniform4f(u.uPosto, ...dietro.posto);
    gl.uniform1i(u.uSola, 2);
    gl.uniform1f(u.uIntera, intera);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, dietro.sola);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, dietro.quadro);
    const aUv = gl.getAttribLocation(p, 'aUvLuce');
    gl.bindBuffer(gl.ARRAY_BUFFER, dietro.buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, PASSO_STANZA * 4, 0);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 3, gl.FLOAT, false, PASSO_STANZA * 4, 12);
    gl.polygonOffset(0, 0);
    gl.activeTexture(gl.TEXTURE1);
    dietro.facce.forEach((faccia, i) => {
      if (dietro.nascoste?.(faccia, camera)) return;
      const { tipo } = faccia;
      gl.uniform1f(u.uTipo, tipo);
      const sua = { [TIPO.pavimento]: dietro.pavimento, [TIPO.arredi]: dietro.arredi, [TIPO.foglio]: dietro.foglio, [TIPO.davanti]: dietro.davanti }[tipo];
      if (sua) gl.bindTexture(gl.TEXTURE_2D, sua);
      const davanti = tipo === TIPO.davanti;
      if (davanti || tipo === TIPO.foglio) gl.enable(gl.BLEND);
      // Nothing of the room is ever before them, and the shadow at their foot lies on the floor, not under it.
      if (davanti) gl.disable(gl.DEPTH_TEST);
      gl.uniform3f(u.uPerno, ...(faccia.perno ?? [0, 0]), faccia.perno ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, i * 6, 6);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
    });
    gl.activeTexture(gl.TEXTURE0);
    gl.disableVertexAttribArray(aUv);
  }

  return {
    resize(w, h, dpr) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    /**
     * The room behind the door one goes through. `facce` from stanze.mjs; `posto`: [x, z, focal length in picture
     * widths, in heights] of its picture's camera; `quadro`, `pavimento`, `arredi`: decoded pictures.
     * `davanti`: the picture of what stands before a wall.
     * `sola`, `foglio`: that picture without the easel, and the easel alone.
     * `nascoste(faccia, camera)`: whether a face is seen from behind.
     */
    metti({ facce: f, posto = [0, 0, 1, 1], quadro: q, sola, foglio, pavimento, arredi, davanti, nascoste }) {
      dietro = {
        facce: f,
        posto,
        nascoste,
        buffer: buffer(Float32Array.from(f.flatMap(({ v }) => [...v]))),
        quadro: carica(q),
        sola: sola && carica(sola),
        foglio: foglio && carica(foglio, false, true),
        davanti: davanti && carica(davanti, false, true),
        pavimento: pavimento && carica(pavimento, true),
        arredi: arredi && carica(arredi, true),
      };
    },
    /** `vista`: focal length and vanishing point on screen, in CSS px of a canvas `w` × `h`. `aperta`: the door with its room there.
     *  `intera`: 0 while the room's picture is seen without what stands on its sheet, 1 at rest.
     *  `soloStanza`: the room without the hall around it (scripts/porte-cattura.cjs). */
    disegna({ camera, vista, w, h, aperta, intera = 1, soloStanza = false }) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const proietta = [(2 * vista.f) / w, (2 * vista.f) / h, (2 * vista.x) / w - 1, 1 - (2 * vista.y) / h];
      if (dietro) disegnaStanza(camera, proietta, intera);
      if (soloStanza) return;
      const { p, u } = sala;
      gl.useProgram(p);
      gl.uniform4f(u.uCamera, camera.x, camera.y, camera.z, camera.yaw);
      gl.uniform4f(u.uProietta, ...proietta);
      gl.uniform1i(u.uTex, 0);
      gl.uniform4f(u.uQuadro, ...o.punto, o.fuoco, o.fuoco * proporzione);
      gl.uniform2f(u.uSpecchio, ...o.specchio);
      gl.bindTexture(gl.TEXTURE_2D, quadro);
      gl.bindBuffer(gl.ARRAY_BUFFER, muri);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      facce.forEach((f, i) => {
        const [nome, porta] = f.nome.split('-');
        const { spessore = 0 } = o.porte[aperta] ?? {};
        const dentro = Math.abs(camera.x) < o.mezzaLarghezza + spessore && camera.z < o.fondo;
        const sua = porta === aperta;
        if (!siVede(f, camera) || !(dentro || (f.sempre && sua))) return;
        // The thickness of a wall shows only where one can see through it.
        if (f.sempre && !sua) return;
        gl.uniform1f(u.uZ0, f.z0);
        gl.uniform1f(u.uSoglia, nome === 'soglia' ? o.mezzaLarghezza - 1 : 1e4);
        gl.uniform3f(u.uBuco, ...(f.buco ?? [0, 0, 0]));
        gl.uniform1f(u.uAperto, f.buco && sua ? (f.bucoX ? 2 : 1) : 0);
        // The leaves of the door are in front of the wall they are painted on.
        gl.polygonOffset(0, nome === 'anta' ? -4 : 0);
        gl.drawArrays(gl.TRIANGLES, i * 6, 6);
      });
    },
  };
}
