// Shader materials of the 3D scene. Everything is unlit or emissive (neon at
// night), colours are display values (colour management is off), and every
// per-object colour is a per-instance attribute so one draw call covers all
// drones, tiles or markers.

import {
  AdditiveBlending,
  type Blending,
  DoubleSide,
  NormalBlending,
  ShaderMaterial,
  type Texture,
  Vector3,
} from "three";
import { rgb01 } from "./palette";

const v3 = (hex: string) => new Vector3(...rgb01(hex));

/**
 * Drone bodies and obstacles: a rounded cube shaded by a fixed key light, its
 * colour from `aColor`, brightened towards its edges like a lit jelly cube.
 * With `aInfo.y` = 1 the top face carries the id `aInfo.x` in digits sampled
 * from a 10-glyph atlas.
 */
export function bodyMaterial(atlas: Texture | null, size: number, labelDark: string, labelLight: string): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uAtlas: { value: atlas },
      uSize: { value: size },
      uLabel: { value: atlas ? 1 : 0 },
      uInkDark: { value: v3(labelDark) },
      uInkLight: { value: v3(labelLight) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute vec2 aInfo;
      varying vec3 vColor;
      varying vec2 vInfo;
      varying vec3 vN;
      varying vec3 vP;
      void main() {
        vColor = aColor;
        vInfo = aInfo;
        vN = normal;
        vP = position;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform float uSize;
      uniform float uLabel;
      uniform vec3 uInkDark;
      uniform vec3 uInkLight;
      varying vec3 vColor;
      varying vec2 vInfo;
      varying vec3 vN;
      varying vec3 vP;
      void main() {
        vec3 n = normalize(vN);
        // key light from the upper left front; top face brightest
        float key = 0.58 + 0.42 * max(dot(n, normalize(vec3(-0.45, 1.0, 0.55))), 0.0);
        float edge = 1.0 - max(max(abs(n.x), abs(n.y)), abs(n.z)); // 0 on flat faces, up on rounded edges
        vec3 c = vColor * key + vColor * edge * 0.9 + vec3(edge * 0.18);
        float lum = dot(vColor, vec3(0.299, 0.587, 0.114));
        c += vec3(0.08) * smoothstep(0.35, 1.0, lum) * step(0.9, n.y); // jelly sheen on lit tops
        if (uLabel > 0.5 && vInfo.y > 0.5 && n.y > 0.9) {
          float id = vInfo.x;
          float nd = id < 10.0 ? 1.0 : id < 100.0 ? 2.0 : id < 1000.0 ? 3.0 : 4.0;
          vec2 uv = vec2(vP.x / uSize + 0.5, 0.5 - vP.z / uSize); // u right, v up (towards the far side)
          float h = 0.66;                       // glyph height (face units)
          float w = h * 0.64;                   // glyph width
          float s = min(1.0, 0.9 / (w * nd));   // shrink long numbers to fit
          h *= s; w *= s;
          vec2 o = vec2(0.5 - w * nd * 0.5, 0.5 - h * 0.5);
          vec2 g = (uv - o) / vec2(w, h);       // glyph space: x in [0, nd], y in [0, 1]
          if (g.x >= 0.0 && g.x < nd && g.y >= 0.0 && g.y <= 1.0) {
            float i = floor(g.x);
            float digit = mod(floor(id / pow(10.0, nd - 1.0 - i) + 0.0001), 10.0);
            vec2 a = vec2((digit + fract(g.x)) / 10.0, g.y);
            vec2 cont = vec2(g.x / 10.0, g.y);
            float m = textureGrad(uAtlas, a, dFdx(cont), dFdy(cont)).a;
            vec3 ink = lum > 0.42 ? uInkDark : uInkLight;
            c = mix(c, ink, m * uLabel);
          }
        }
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}

/**
 * Flat quads with a radial profile: soft discs (glow pools, shadows, halos,
 * sparks) and rings (markers, shock waves), optionally dashed.
 * aColor = rgba; aRing = (thickness 0..1 (1 = disc), dash count, dash phase, falloff power).
 */
export function radialMaterial(blending: Blending): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending,
    side: DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 aColor;
      attribute vec4 aRing;
      varying vec4 vColor;
      varying vec4 vRing;
      varying vec2 vUv;
      void main() {
        vColor = aColor;
        vRing = aRing;
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec4 vColor;
      varying vec4 vRing;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float aa = max(fwidth(r) * 1.2, 0.002);
        float a;
        if (vRing.x >= 1.0) {
          a = pow(clamp(1.0 - r, 0.0, 1.0), max(vRing.w, 0.01));
        } else {
          float inner = 1.0 - vRing.x;
          a = smoothstep(inner - aa, inner, r) * (1.0 - smoothstep(1.0 - aa, 1.0, r));
          if (vRing.y > 0.0) {
            float t = fract(atan(p.y, p.x) / 6.2831853 * vRing.y + vRing.z);
            a *= smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.5, 0.58, t));
          }
        }
        if (a <= 0.001) discard;
        gl_FragColor = vec4(vColor.rgb, vColor.a * a);
      }
    `,
  });
}

/** Ghost target tiles: a neon outline in the target colour, dashed and faint while waiting, solid when held.
 *  aColor = rgb, aFilled = 0..1 (or -1: a launch pad slot). */
export function tileMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: NormalBlending, // over the purple floor, additive would wash lime and yellow out to white
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aFilled;
      varying vec3 vColor;
      varying float vFilled;
      varying vec2 vUv;
      void main() {
        vColor = aColor;
        vFilled = aFilled;
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vFilled;
      varying vec2 vUv;
      void main() {
        vec2 q = abs(vUv - 0.5);
        float d = 0.5 - max(q.x, q.y);           // distance to the tile edge
        float px = fwidth(vUv.x);
        float w = max(0.07, px * 1.5);
        float line = 1.0 - smoothstep(w - px, w + px, d);
        float along = q.x > q.y ? vUv.y : vUv.x;
        float dash = smoothstep(0.42, 0.48, fract(along * 3.0 + 0.25)) * (1.0 - smoothstep(0.92, 0.98, fract(along * 3.0 + 0.25)));
        float glow = exp(-d * 9.0);
        float waiting = line * (0.25 + 0.75 * dash) * 0.95 + 0.07 + glow * 0.12;
        float held = line + 0.42 + glow * 0.35;
        float pad = line + 0.04 + glow * 0.2;  // aFilled < 0: launch pad slot, a solid neon outline
        float a = vFilled < 0.0 ? pad : mix(waiting, held, vFilled);
        gl_FragColor = vec4(vColor, clamp(a, 0.0, 1.0));
      }
    `,
  });
}

/**
 * The selected drone's comm range: one flat rectangle `uSize` cells across, a
 * very light fill with a soft outline just inside its edge, in `uColor`.
 */
export function rangeMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    uniforms: {
      uColor: { value: new Vector3(1, 1, 1) },
      uSize: { value: [1, 1] },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec2 uSize;
      varying vec2 vUv;
      void main() {
        vec2 c = vUv * uSize;                                  // cells from the corner
        vec2 e = min(c, uSize - c);
        float d = min(e.x, e.y);                               // cells to the nearest edge
        float px = max(fwidth(d), 1e-4);
        float w = max(0.05, px * 1.5);                         // about 1.5 px at least
        float line = 1.0 - smoothstep(w - px, w + px, d);
        float a = 0.07 + line * 0.38 + exp(-d * 6.0) * 0.06;  // light fill, soft outline, a faint inner glow
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });
}

/** The play field: dark floor, subtle grid lines (faded out when cells get small), an inner glow along the rim. */
export function fieldMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uSize: { value: [1, 1] },
      uField: { value: new Vector3() },
      uFieldFar: { value: new Vector3() },
      uGrid: { value: new Vector3() },
      uRim: { value: new Vector3() },
      uGridAlpha: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vCell;
      uniform vec2 uSize;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vCell = vec2(w.x + uSize.x * 0.5, -w.z + uSize.y * 0.5); // grid coordinates
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec2 uSize;
      uniform vec3 uField;
      uniform vec3 uFieldFar;
      uniform vec3 uGrid;
      uniform vec3 uRim;
      uniform float uGridAlpha;
      varying vec2 vCell;
      void main() {
        vec2 f = abs(fract(vCell) - 0.5);
        vec2 px = fwidth(vCell);
        vec2 g = (0.5 - f) / max(px, vec2(1e-5));
        float line = 1.0 - clamp(min(g.x, g.y) - 0.15, 0.0, 1.0);
        vec3 c = mix(uField, uFieldFar, clamp(vCell.y / uSize.y, 0.0, 1.0));
        c = mix(c, uGrid, line * 0.55 * uGridAlpha);
        float e = min(min(vCell.x, uSize.x - vCell.x), min(vCell.y, uSize.y - vCell.y));
        c += uRim * 0.16 * exp(-e * 2.2);
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}

/** Additive glow around a rectangle on the ground (the field's rim halo). Uses world XZ. */
export function rimGlowMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      uHalf: { value: [1, 1] },
      uRim: { value: new Vector3() },
      uRimNear: { value: new Vector3() },
      uStrength: { value: 1 },
      uFall: { value: 1.6 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vXZ;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vXZ = w.xz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec2 uHalf;
      uniform vec3 uRim;
      uniform vec3 uRimNear;
      uniform float uStrength;
      uniform float uFall;
      varying vec2 vXZ;
      void main() {
        vec2 q = abs(vXZ) - uHalf;
        float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); // signed distance to the rectangle
        float a = d > 0.0 ? exp(-d * uFall) * 0.55 : 0.0;
        vec3 c = mix(uRim, uRimNear, smoothstep(-uHalf.y, uHalf.y, vXZ.y));
        gl_FragColor = vec4(c * a * uStrength, 1.0);
      }
    `,
  });
}

/** The field's slab sides and the rim bars: emissive, pink on the far side shading to peach at the near side, darker downwards. */
export function slabMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uHalfZ: { value: 1 },
      uTop: { value: 0 },
      uDepth: { value: 1 },
      uRim: { value: new Vector3() },
      uRimNear: { value: new Vector3() },
      uBright: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vW;
      varying vec3 vN;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vN = normal;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uHalfZ;
      uniform float uTop;
      uniform float uDepth;
      uniform vec3 uRim;
      uniform vec3 uRimNear;
      uniform float uBright;
      varying vec3 vW;
      varying vec3 vN;
      void main() {
        vec3 c = mix(uRim, uRimNear, smoothstep(-uHalfZ, uHalfZ, vW.z));
        float down = clamp((uTop - vW.y) / uDepth, 0.0, 1.0);
        float side = abs(vN.x) > 0.5 ? 0.78 : 1.0;
        c *= mix(1.0, 0.32, down) * side * uBright;
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}

/** Plain colour with per-instance rgba (rotors, pad outline pieces). */
export function flatInstancedMaterial(blending: Blending = NormalBlending): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: blending === NormalBlending,
    blending,
    vertexShader: /* glsl */ `
      attribute vec4 aColor;
      varying vec4 vColor;
      void main() {
        vColor = aColor;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec4 vColor;
      void main() { gl_FragColor = vColor; }
    `,
  });
}

/** Ground around the field: flat colour fading towards the horizon glow with distance along the view. */
export function groundMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uGround: { value: new Vector3() },
      uHorizon: { value: new Vector3() },
      uFwd: { value: [0, -1] },
      uFar: { value: 10 },
      uOrigin: { value: [0, 0] },
    },
    vertexShader: /* glsl */ `
      varying vec2 vXZ;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vXZ = w.xz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uGround;
      uniform vec3 uHorizon;
      uniform vec2 uFwd;
      uniform float uFar;
      uniform vec2 uOrigin;
      varying vec2 vXZ;
      void main() {
        float d = dot(vXZ - uOrigin, uFwd) / uFar; // 1 at the horizon
        float t = smoothstep(0.55, 1.0, d);
        gl_FragColor = vec4(mix(uGround, uHorizon, t * t * 0.55), 1.0);
      }
    `,
  });
}

/** Screen-space sky: vertical gradient to a horizon line (CSS px), plus a few static stars. */
export function skyMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uTop: { value: new Vector3() },
      uMid: { value: new Vector3() },
      uHorizon: { value: new Vector3() },
      uHorizonY: { value: 100 },
      uHeight: { value: 100 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vPx;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vPx = vec2(w.x, -w.y); // CSS px from the top-left
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform float uHorizonY;
      varying vec2 vPx;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        float t = clamp(vPx.y / max(uHorizonY, 1.0), 0.0, 1.0); // 0 at the top, 1 at the horizon
        vec3 c = mix(uTop, uMid, smoothstep(0.15, 0.8, t));
        c = mix(c, uHorizon, smoothstep(0.72, 1.0, t) * 0.9);
        vec2 cell = floor(vPx / 28.0);
        float h = hash(cell);
        vec2 sp = (cell + vec2(hash(cell + 7.1), hash(cell + 3.3))) * 28.0;
        float star = step(0.93, h) * (1.0 - smoothstep(0.6, 1.6, length(vPx - sp))) * (1.0 - t);
        c += vec3(star * 0.8);
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}

/** A texture lying on the floor, additive, tinted (the "SOLVED!" sign). */
export function decalMaterial(map: Texture): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uMap: { value: map }, uColor: { value: new Vector3(1, 1, 1) }, uAlpha: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      uniform float uAlpha;
      varying vec2 vUv;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        // r: glyph core, g: blurred glow
        vec3 c = uColor * t.g * 0.9 + mix(uColor, vec3(1.0), 0.65) * t.r;
        gl_FragColor = vec4(c * uAlpha, 1.0);
      }
    `,
  });
}

export function setVec(u: { value: unknown }, hex: string): void {
  (u.value as Vector3).set(...rgb01(hex));
}

/**
 * Animal stickers from the animal atlas (src/ui/animals.ts): toppers on drones,
 * place cards and faint icons on assigned tiles. aIcon = slot index; aColor =
 * rgb tint (multiplied) and alpha. Slots are `cols` x `rows`, left to right, top to bottom.
 */
export function iconMaterial(atlas: Texture, cols: number, rows: number, depthTest = true): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest,
    blending: NormalBlending,
    side: DoubleSide,
    uniforms: { uAtlas: { value: atlas }, uGrid: { value: [cols, rows] } },
    vertexShader: /* glsl */ `
      attribute float aIcon;
      attribute vec4 aColor;
      uniform vec2 uGrid;
      varying vec2 vUv;
      varying vec4 vColor;
      void main() {
        float col = mod(aIcon, uGrid.x);
        float row = floor(aIcon / uGrid.x);
        vUv = vec2((col + uv.x) / uGrid.x, 1.0 - (row + 1.0 - uv.y) / uGrid.y);
        vColor = aColor;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      varying vec2 vUv;
      varying vec4 vColor;
      void main() {
        vec4 t = texture2D(uAtlas, vUv);
        float a = t.a * vColor.a;
        if (a <= 0.02) discard;
        gl_FragColor = vec4(t.rgb * vColor.rgb, a);
      }
    `,
  });
}
