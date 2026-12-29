import { expect, test } from 'bun:test'
import * as THREE from 'three'
import { CityAir, leafMaterial } from './city-air'

test('leaf material compiles its patches into the standard shader', () => {
  const shader = {
    uniforms: {},
    defines: {},
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  } as unknown as THREE.WebGLProgramParametersWithUniforms
  expect(() => leafMaterial().onBeforeCompile(shader, {} as THREE.WebGLRenderer)).not.toThrow()
  expect(shader.fragmentShader).toContain('cityFbm(')
  expect(shader.vertexShader).toContain('vLeafCrown =')
})

test('city air keeps dust pooled, finite and fully disposed', () => {
  const air = new CityAir(30)
  air.addLampCones(Array.from({ length: 5 }, (_, i) => new THREE.Vector3(i * 32, 39.1, -i * 10)))
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000)
  const capacity = air.dust.geometry.getAttribute('position').count
  const cars = [
    { x: 0, y: 30.5, z: 0, speed: 30 },
    { x: 4, y: 30.5, z: 0, speed: 0 },
  ]
  for (let frame = 0; frame < 200; frame++) {
    cars[0] = { ...cars[0], z: -frame * 0.5 } as (typeof cars)[0]
    air.update(1 / 60, 1, cars, camera)
    expect(air.dustLive).toBeLessThanOrEqual(capacity)
  }
  expect(air.dustLive).toBeGreaterThan(0)
  expect(air.cones?.visible).toBe(true)
  for (const points of air.group.children)
    if (points instanceof THREE.Points)
      expect(
        (points.geometry.getAttribute('position').array as Float32Array).every(Number.isFinite),
      ).toBe(true)
  air.dispose()
  expect(air.group.children.length).toBe(0)
})
