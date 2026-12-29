import * as THREE from 'three'
import { cityNoise, patch } from './city-noise'

export function leafMaterial(flatShading = true) {
  const material = new THREE.MeshStandardMaterial({ color: '#345a2c', roughness: 0.9, flatShading })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = patch(
      patch(
        shader.vertexShader,
        '#include <common>',
        'varying vec3 vLeafWorld;\nvarying vec3 vLeafCrown;',
      ),
      '#include <project_vertex>',
      `mat4 leafModel = modelMatrix;
#ifdef USE_INSTANCING
leafModel = modelMatrix * instanceMatrix;
#endif
vLeafWorld = (leafModel * vec4(transformed, 1.0)).xyz;
vLeafCrown = (leafModel * vec4(0.0, 0.0, 0.0, 1.0)).xyz;`,
    )
    let fragment = patch(
      shader.fragmentShader,
      '#include <common>',
      `varying vec3 vLeafWorld;\nvarying vec3 vLeafCrown;\n${cityNoise}`,
    )
    fragment = patch(
      fragment,
      '#include <color_fragment>',
      `float leafCrown = cityHash(floor(vLeafCrown.xz * 0.5) + 3.1);
float leafPatch = cityFbm(vLeafWorld.xz * 0.9 + vLeafWorld.y * 0.7);
diffuseColor.rgb *= mix(vec3(0.72, 0.86, 0.66), vec3(1.18, 1.1, 0.72), leafCrown) * (0.75 + 0.5 * leafPatch);`,
    )
    fragment = patch(
      fragment,
      '#include <roughnessmap_fragment>',
      'roughnessFactor = clamp(roughnessFactor + 0.2 * (0.5 - leafPatch), 0.5, 1.0);',
    )
    shader.fragmentShader = patch(
      fragment,
      '#include <lights_fragment_end>',
      `#if NUM_DIR_LIGHTS > 0
vec3 leafSun = directionalLights[0].direction;
float leafBack = pow(saturate(dot(geometryViewDir, -leafSun)), 3.0);
float leafThin = saturate(0.5 - 0.5 * dot(normal, leafSun));
reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.85, 1.0, 0.45) * directionalLights[0].color * (0.03 * leafThin + 0.32 * leafBack * leafThin) * (0.6 + 0.8 * leafPatch);
#endif`,
    )
  }
  return material
}

const motes = 3000
const dustCapacity = 1024
const dustLife = 1.2

const soft = /* glsl */ `
varying float vAlpha;
uniform vec3 uColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  gl_FragColor = vec4(uColor, vAlpha * smoothstep(0.5, 0.1, d));
}`

export class CityAir {
  group = new THREE.Group()
  dust: THREE.Points
  cones: THREE.InstancedMesh | null = null
  viewHeight = 720
  private time = { value: 0 }
  private night = { value: 0 }
  private eye = { value: new THREE.Vector3() }
  private scale = { value: 500 }
  private next = 0
  private births: Float32Array
  private spawns: Float32Array
  private kicks: Float32Array

  constructor(private base: number) {
    const offsets = new Float32Array(motes * 3).map(() => Math.random())
    const air = new THREE.BufferGeometry()
    air.setAttribute('position', new THREE.BufferAttribute(offsets, 3))
    const haze = new THREE.Points(
      air,
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: this.time,
          uNight: this.night,
          uEye: this.eye,
          uScale: this.scale,
          uBox: { value: new THREE.Vector3(60, 18, 60) },
          uColor: { value: new THREE.Color('#e6d6b4') },
        },
        vertexShader: `${cityNoise}
uniform float uTime, uNight, uScale;
uniform vec3 uEye, uBox;
varying float vAlpha;
void main() {
  vec3 local = fract(position + vec3(0.35, 0.02, 0.2) * uTime / uBox - uEye / uBox) - 0.5;
  vec3 world = uEye + local * uBox;
  world += (vec3(cityNoise(position.xy * 9.0 + uTime * 0.15), cityNoise(position.yz * 9.0 + uTime * 0.12), cityNoise(position.zx * 9.0 + uTime * 0.15)) - 0.5) * 1.6;
  vec4 view = viewMatrix * vec4(world, 1.0);
  vec3 edge = abs(local) * 2.0;
  float depth = -view.z;
  vAlpha = (1.0 - smoothstep(0.75, 1.0, max(edge.x, max(edge.y, edge.z)))) * smoothstep(0.5, 2.0, depth) * mix(0.35, 0.12, uNight);
  gl_PointSize = clamp(0.05 * uScale / depth, 1.0, 16.0);
  gl_Position = projectionMatrix * view;
}`,
        fragmentShader: soft,
        transparent: true,
        depthWrite: false,
      }),
    )
    this.births = new Float32Array(dustCapacity).fill(-1e4)
    this.spawns = new Float32Array(dustCapacity * 3)
    this.kicks = new Float32Array(dustCapacity * 3)
    const kicked = new THREE.BufferGeometry()
    kicked.setAttribute('position', new THREE.BufferAttribute(this.spawns, 3))
    kicked.setAttribute('kick', new THREE.BufferAttribute(this.kicks, 3))
    kicked.setAttribute('birth', new THREE.BufferAttribute(this.births, 1))
    this.dust = new THREE.Points(
      kicked,
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: this.time,
          uNight: this.night,
          uScale: this.scale,
          uColor: { value: new THREE.Color('#8a7152') },
        },
        vertexShader: `
uniform float uTime, uNight, uScale;
attribute vec3 kick;
attribute float birth;
varying float vAlpha;
void main() {
  float age = uTime - birth;
  float life = age / ${dustLife.toFixed(1)};
  vec3 world = position + kick * (age - 0.35 * age * age) + vec3(0.0, 0.5 * age * age, 0.0);
  vec4 view = viewMatrix * vec4(world, 1.0);
  float alive = step(0.0, age) * step(life, 1.0);
  vAlpha = alive * pow(1.0 - min(life, 1.0), 1.5) * smoothstep(0.0, 0.08, age) * mix(0.32, 0.18, uNight);
  gl_PointSize = alive * clamp((0.7 + 2.6 * life) * uScale / -view.z, 1.0, 180.0);
  gl_Position = projectionMatrix * view;
}`,
        fragmentShader: soft,
        transparent: true,
        depthWrite: false,
      }),
    )
    for (const points of [haze, this.dust]) {
      points.frustumCulled = false
      this.group.add(points)
    }
  }

  get dustLive() {
    return this.births.filter((birth) => this.time.value - birth < dustLife).length
  }

  addLampCones(heads: THREE.Vector3[]) {
    if (this.cones) {
      this.cones.removeFromParent()
      this.cones.geometry.dispose()
      ;(this.cones.material as THREE.Material).dispose()
    }
    const cones = new THREE.InstancedMesh(
      new THREE.ConeGeometry(4, 9, 20, 1, true).translate(0, -4.5, 0),
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: this.time,
          uNight: this.night,
          uColor: { value: new THREE.Color('#ffd59a') },
        },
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
uniform vec3 uColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vView;
varying float vDrop;
void main() {
  float facing = abs(dot(normalize(vNormal), normalize(vView)));
  float specks = cityFbm(vWorld.xz * 0.8 + vWorld.y * 0.6 + uTime * 0.12);
  float glow = uNight * pow(clamp(1.0 - vDrop, 0.0, 1.0), 1.6) * pow(clamp(facing, 0.0, 1.0), 1.5) * (0.55 + 0.9 * specks) * smoothstep(1.0, 6.0, length(vView));
  gl_FragColor = vec4(max(uColor * glow * 0.3, vec3(0.0)), 1.0);
}`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
      heads.length,
    )
    const matrix = new THREE.Matrix4()
    for (const [i, head] of heads.entries()) cones.setMatrixAt(i, matrix.makeTranslation(head))
    cones.frustumCulled = false
    cones.visible = false
    this.cones = cones
    this.group.add(cones)
  }

  update(
    dt: number,
    night: number,
    cars: { x: number; y: number; z: number; speed: number }[],
    camera: THREE.Camera,
  ) {
    this.time.value += dt
    const now = this.time.value
    this.night.value = night
    if (this.cones) this.cones.visible = night > 0.01
    const m = camera.matrixWorld.elements
    this.eye.value.set(m[12] as number, m[13] as number, m[14] as number)
    if (camera instanceof THREE.PerspectiveCamera)
      this.scale.value = this.viewHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    let spawned = 0
    for (const car of cars) {
      if (car.speed < 8) continue
      const count = Math.min(Math.round(car.speed * dt * 4 + Math.random()), 24)
      for (let k = 0; k < count; k++) {
        const i = this.next
        this.next = (i + 1) % dustCapacity
        const spread = 1 + car.speed * 0.04
        this.spawns[i * 3] = car.x + (Math.random() - 0.5) * 1.8
        this.spawns[i * 3 + 1] = this.base + 0.15
        this.spawns[i * 3 + 2] = car.z + (Math.random() - 0.5) * 1.8
        this.kicks[i * 3] = (Math.random() - 0.5) * 2.4 * spread
        this.kicks[i * 3 + 1] = 0.8 + Math.random() * 1.6
        this.kicks[i * 3 + 2] = (Math.random() - 0.5) * 2.4 * spread
        this.births[i] = now - Math.random() * dt
        spawned++
      }
    }
    if (!spawned) return
    for (const name of ['position', 'kick', 'birth']) {
      const attribute = this.dust.geometry.getAttribute(name) as THREE.BufferAttribute
      attribute.needsUpdate = true
    }
  }

  dispose() {
    this.group.removeFromParent()
    this.group.traverse((node) => {
      if (node instanceof THREE.Points || node instanceof THREE.Mesh) {
        node.geometry.dispose()
        ;(node.material as THREE.Material).dispose()
      }
    })
    this.group.clear()
    this.cones = null
  }
}
