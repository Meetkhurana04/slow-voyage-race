import * as THREE from 'three'
import { worldZ } from '../origin'
import { type Particles, particleKind } from '../particles'
import { cityNoise, decorate } from './city-noise'

export function leafMaterial() {
  return decorate(
    new THREE.MeshStandardMaterial({ color: '#345a2c', roughness: 0.9, flatShading: true }),
    'city-leaf',
    [
      ['#include <common>', 'varying vec3 vLeafWorld;\nvarying vec3 vLeafCrown;'],
      [
        '#include <project_vertex>',
        `mat4 leafModel = mat4(1.0);
#ifdef USE_INSTANCING
leafModel = instanceMatrix;
#endif
vLeafWorld = (leafModel * vec4(transformed, 1.0)).xyz;
vLeafCrown = (leafModel * vec4(0.0, 0.0, 0.0, 1.0)).xyz;`,
      ],
    ],
    [
      ['#include <common>', `varying vec3 vLeafWorld;\nvarying vec3 vLeafCrown;\n${cityNoise}`],
      [
        '#include <color_fragment>',
        `float leafCrown = cityHash(floor(vLeafCrown.xz * 0.5) + 3.1);
float leafPatch = cityFbm(vLeafWorld.xz * 0.9 + vLeafWorld.y * 0.7);
diffuseColor.rgb *= mix(vec3(0.72, 0.86, 0.66), vec3(1.18, 1.1, 0.72), leafCrown) * (0.75 + 0.5 * leafPatch);`,
      ],
      [
        '#include <roughnessmap_fragment>',
        'roughnessFactor = clamp(roughnessFactor + 0.2 * (0.5 - leafPatch), 0.5, 1.0);',
      ],
      [
        '#include <lights_fragment_end>',
        `#if NUM_DIR_LIGHTS > 0
vec3 leafSun = directionalLights[0].direction;
float leafBack = pow(saturate(dot(geometryViewDir, -leafSun)), 3.0);
float leafThin = saturate(0.5 - 0.5 * dot(normal, leafSun));
reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.85, 1.0, 0.45) * directionalLights[0].color * (0.03 * leafThin + 0.32 * leafBack * leafThin) * (0.6 + 0.8 * leafPatch);
#endif`,
      ],
    ],
  )
}

const output = '#include <tonemapping_fragment>\n#include <colorspace_fragment>'
const dustTone = new THREE.Color('#8a7152')

export function kickDust(
  particles: Particles,
  car: { x: number; s: number; speed: number },
  ground: number,
  dt: number,
  time: number,
) {
  const speed = Math.abs(car.speed)
  if (speed < 8) return
  const count = Math.min(Math.round(speed * dt * 4 + Math.random()), 24)
  const spread = 1 + speed * 0.04
  for (let k = 0; k < count; k++)
    particles.emit(
      particleKind.dust,
      car.x + (Math.random() - 0.5) * 1.8,
      ground + 0.15,
      worldZ(car.s) + (Math.random() - 0.5) * 1.8,
      (Math.random() - 0.5) * 2.4 * spread,
      0.8 + Math.random() * 1.6,
      (Math.random() - 0.5) * 2.4 * spread,
      1.2 + Math.random() * 0.6,
      0.5 + Math.random() * 0.4,
      1.8,
      0.15,
      dustTone,
      0.3,
      time,
    )
}

export function cityAir(lamps: THREE.Vector3[]) {
  const time = { value: 0 }
  const night = { value: 0 }
  const eye = { value: new THREE.Vector3() }
  const scale = { value: 500 }
  const motes = new THREE.BufferGeometry()
  motes.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(3000 * 3).map(Math.random), 3),
  )
  const haze = new THREE.Points(
    motes,
    new THREE.ShaderMaterial({
      uniforms: { uTime: time, uNight: night, uEye: eye, uScale: scale },
      vertexShader: `${cityNoise}
uniform float uTime, uNight, uScale;
uniform vec3 uEye;
varying float vAlpha;
const vec3 box = vec3(60.0, 18.0, 60.0);
void main() {
  vec3 local = fract(position + vec3(0.35, 0.02, 0.2) * uTime / box - uEye / box) - 0.5;
  vec3 world = uEye + local * box;
  world += (vec3(cityNoise(position.xy * 9.0 + uTime * 0.15), cityNoise(position.yz * 9.0 + uTime * 0.12), cityNoise(position.zx * 9.0 + uTime * 0.15)) - 0.5) * 1.6;
  vec4 view = viewMatrix * vec4(world, 1.0);
  vec3 edge = abs(local) * 2.0;
  float depth = -view.z;
  vAlpha = (1.0 - smoothstep(0.75, 1.0, max(edge.x, max(edge.y, edge.z)))) * smoothstep(0.5, 2.0, depth) * mix(0.35, 0.12, uNight);
  gl_PointSize = clamp(0.05 * uScale / max(depth, 0.01), 1.0, 16.0);
  gl_Position = projectionMatrix * view;
}`,
      fragmentShader: `varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  gl_FragColor = vec4(0.79, 0.67, 0.46, vAlpha * smoothstep(0.5, 0.1, d));
  ${output}
}`,
      transparent: true,
      depthWrite: false,
    }),
  )
  haze.frustumCulled = false
  const cones = new THREE.InstancedMesh(
    new THREE.ConeGeometry(4, 9, 20, 1, true).translate(0, -4.5, 0),
    new THREE.ShaderMaterial({
      uniforms: { uTime: time, uNight: night },
      vertexShader: `
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vView;
varying float vDrop;
void main() {
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vec4 view = viewMatrix * world;
  vWorld = world.xyz;
  vDrop = -position.y / 9.0;
  vNormal = normalize(normalMatrix * mat3(instanceMatrix) * normal);
  vView = -view.xyz;
  gl_Position = projectionMatrix * view;
}`,
      fragmentShader: `${cityNoise}
uniform float uTime, uNight;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vView;
varying float vDrop;
void main() {
  float facing = abs(dot(normalize(vNormal), normalize(vView)));
  float specks = cityFbm(vWorld.xz * 0.8 + vWorld.y * 0.6 + uTime * 0.12);
  float glow = uNight * pow(clamp(1.0 - vDrop, 0.0, 1.0), 1.6) * pow(clamp(facing, 0.0, 1.0), 1.5) * (0.55 + 0.9 * specks) * smoothstep(1.0, 6.0, length(vView));
  gl_FragColor = vec4(max(vec3(1.0, 0.665, 0.323) * glow * 0.3, vec3(0.0)), 1.0);
  ${output}
}`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
    lamps.length,
  )
  const matrix = new THREE.Matrix4()
  for (const [i, lamp] of lamps.entries()) cones.setMatrixAt(i, matrix.makeTranslation(lamp))
  cones.frustumCulled = false
  cones.visible = false
  const group = new THREE.Group()
  group.add(haze, cones)
  return {
    group,
    update(dt: number, level: number, camera: THREE.Camera, height: number) {
      time.value += dt
      night.value = level
      cones.visible = level > 0.01
      const m = camera.matrixWorld.elements
      eye.value.set(m[12] as number, m[13] as number, m[14] as number)
      if (camera instanceof THREE.PerspectiveCamera)
        scale.value = height / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    },
  }
}
