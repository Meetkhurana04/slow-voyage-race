import * as THREE from 'three'
import { cityNoise, patch } from './city-noise'

const surface = /* glsl */ `
float wall = step(0.0, vFacade.x);
float glass = vFacade.z;
vec2 fuv = vFacade.xy;
vec2 np = mix(vCityWorld.xz, fuv + vec2(vTop * 13.1, 0.0), wall);
float near = clamp(1.0 - length(vViewPosition) / 160.0, 0.0, 1.0);
float grain = cityFbm(np * 3.0);
float patchy = cityFbm(np * vec2(0.3, 0.45));
vec2 cs = vec2(mix(3.4, 2.2, glass), 3.3);
vec2 cell = fuv / cs;
vec2 f = fract(cell);
float wide = mix(0.2, 0.04, glass);
float tall = mix(0.32, 0.12, glass);
vec2 inner = min(f - vec2(wide, tall), vec2(1.0 - wide, 0.88) - f) * cs;
float edge = min(inner.x, inner.y);
float rows = step(1.0, floor(cell.y)) * wall;
windowMask = step(0.0, edge) * rows;
float recess = smoothstep(-0.03, 0.03, edge) * rows;
windowLit = step(0.62, fract(sin(dot(floor(cell), vec2(12.9898, 78.233))) * 43758.5453)) * windowMask;
float drip = smoothstep(0.3, 0.75, cityNoise(np * vec2(5.0, 0.25)));
float below = (tall - f.y) * cs.y;
float column = step(-0.04, min(f.x - wide, 1.0 - wide - f.x));
float sill = column * rows * step(0.0, below) * exp(-below * 1.1) * (0.35 + 0.65 * drip);
float eaves = exp(-max(vTop - fuv.y, 0.0) * 0.5) * drip;
float rain = smoothstep(0.55, 0.9, cityNoise(np * vec2(1.7, 0.08))) * 0.5;
cityWet = clamp(max(sill, eaves) + rain, 0.0, 1.0) * wall * (1.0 - windowMask) * mix(1.0, 0.35, glass);
diffuseColor.rgb *= mix(1.0, mix(0.8, 1.12, patchy), 1.0 - 0.7 * glass);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.52, 0.48, 0.43), cityWet * 0.8);
vec3 pane = mix(vec3(0.26, 0.29, 0.31), vec3(0.32, 0.46, 0.58), glass);
diffuseColor.rgb = mix(diffuseColor.rgb, pane, windowMask * 0.9);
float shop = (1.0 - glass) * step(fuv.y, 3.0) * step(0.4, fuv.y) * wall;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.42, 0.44), shop * step(0.1, fract(fuv.x / 4.0)) * 0.8);
float slab = (1.0 - smoothstep(0.04, 0.07, fract(fuv.y / 3.3))) * wall;
diffuseColor.rgb *= 1.0 - 0.18 * slab;
float grime = (1.0 - smoothstep(0.0, 1.5, fuv.y + (grain - 0.5) * 0.8)) * wall;
diffuseColor.rgb *= 1.0 - 0.4 * grime;
cityFrame = (1.0 - windowMask) * glass * step(3.0, fuv.y) * wall;
cityHeight = near * (grain * mix(0.02, 0.004, glass) - recess * 0.12 + slab * 0.03);
float inset = mix(1.0, mix(0.55, 1.0, smoothstep(0.0, 0.3, edge)), recess);
float ground = mix(0.45, 1.0, smoothstep(0.0, 1.0, fuv.y));
float eave = mix(0.7, 1.0, smoothstep(0.0, 0.6, vTop - fuv.y));
cityAo = mix(0.8 + 0.2 * patchy, ground * inset * eave, wall);
`

const bump = /* glsl */ `
vec3 cityDx = dFdx(-vViewPosition);
vec3 cityDy = dFdy(-vViewPosition);
vec3 cityR1 = cross(cityDy, normal);
vec3 cityR2 = cross(normal, cityDx);
float cityDet = dot(cityDx, cityR1) * faceDirection;
vec3 cityGrad = sign(cityDet) * (dFdx(cityHeight) * cityR1 + dFdy(cityHeight) * cityR2);
normal = normalize(abs(cityDet) * normal - cityGrad);
`

export function facadeMaterial(night: { value: number }) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.05,
  })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.night = night
    const varyings = 'varying vec3 vFacade;\nvarying vec3 vCityWorld;\nflat varying float vTop;'
    let vertex = patch(
      shader.vertexShader,
      '#include <common>',
      `attribute vec3 facade;\n${varyings}`,
    )
    vertex = patch(
      vertex,
      '#include <begin_vertex>',
      'vFacade = facade;\nvTop = facade.y;\nvCityWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    )
    shader.vertexShader = vertex
    let fragment = patch(
      shader.fragmentShader,
      '#include <common>',
      `${varyings}\nuniform float night;\n${cityNoise}\nfloat windowMask;\nfloat windowLit;\nfloat cityWet;\nfloat cityFrame;\nfloat cityHeight;\nfloat cityAo;`,
    )
    fragment = patch(fragment, '#include <color_fragment>', surface)
    fragment = patch(
      fragment,
      '#include <roughnessmap_fragment>',
      'roughnessFactor = mix(0.86 + 0.09 * grain, 0.5, cityFrame) - 0.3 * cityWet;\nroughnessFactor = mix(roughnessFactor, mix(0.2, 0.1, glass), windowMask);',
    )
    fragment = patch(
      fragment,
      '#include <metalnessmap_fragment>',
      'metalnessFactor = mix(metalnessFactor, 0.6, cityFrame);',
    )
    fragment = patch(fragment, '#include <normal_fragment_maps>', bump)
    fragment = patch(
      fragment,
      '#include <emissivemap_fragment>',
      'totalEmissiveRadiance += windowLit * night * vec3(1.0, 0.78, 0.45) * 1.4;',
    )
    fragment = patch(
      fragment,
      '#include <aomap_fragment>',
      'reflectedLight.indirectDiffuse *= cityAo;\nreflectedLight.indirectSpecular *= cityAo;\nreflectedLight.directDiffuse *= mix(1.0, cityAo, 0.35);',
    )
    shader.fragmentShader = fragment
  }
  return material
}
