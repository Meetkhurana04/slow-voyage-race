import { expect, test } from 'bun:test'
import * as THREE from 'three'
import { roadCoordinates, roadways } from '../road'
import { defaults, World } from '../world'
import { type CityTrack, cityRoad, enterCity } from './city'
import { leafMaterial } from './city-air'
import { facadeMaterial } from './city-facade'
import { groundMaterial, puddles, tyreMarks } from './city-ground'
import { buildCity } from './city-scene'
import cyberhub from './cyberhub.json'

const track = cyberhub as CityTrack

test('every city material patches the standard shader', () => {
  const materials = [
    facadeMaterial({ value: 0 }),
    leafMaterial(),
    tyreMarks(track).material as THREE.Material,
    puddles(track, 30).material as THREE.Material,
    ...(['dust', 'paver', 'concrete', 'asphalt'] as const).map((kind) => groundMaterial(kind)),
  ]
  for (const material of materials) {
    const shader = {
      uniforms: {},
      defines: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    }
    expect(() => material.onBeforeCompile(shader as never, {} as never)).not.toThrow()
  }
})

test('tyre marks stay on the race road', () => {
  const road = cityRoad(track)
  const position = tyreMarks(track).geometry.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    const { distance } = roadCoordinates({ road }, position.getX(i), -position.getZ(i))
    expect(Math.abs(distance)).toBeLessThanOrEqual(roadways.race.halfWidth)
  }
})

test('the city builds finite geometry and frees every instance buffer', () => {
  const world = new World({ ...defaults, roadWidth: 'race' })
  const leave = enterCity(world, track)
  const city = buildCity(world, track)
  const freed: THREE.Object3D[] = []
  city.group.traverse((node) => {
    if (node instanceof THREE.Mesh || node instanceof THREE.Points) {
      const position = node.geometry.getAttribute('position')
      expect(Array.from(position.array as Float32Array).every(Number.isFinite)).toBe(true)
    }
    if (node instanceof THREE.InstancedMesh)
      node.addEventListener('dispose', () => freed.push(node))
  })
  city.update(1, 1 / 60, new THREE.PerspectiveCamera(), 720)
  city.dispose()
  leave()
  expect(freed.length).toBeGreaterThan(5)
})
