import { describe, expect, test } from 'bun:test'
import * as THREE from 'three'
import { roadCoordinates, roadways } from '../road'
import { type CityTrack, cityRoad } from './city'
import { contactShade, groundMaterial, puddles, tyreMarks } from './city-ground'
import cyberhub from './cyberhub.json'

const track = cyberhub as CityTrack
const compile = (material: THREE.Material) => {
  const shader = {
    uniforms: {},
    defines: {},
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  }
  material.onBeforeCompile(shader as never, {} as never)
  return shader
}

describe('city ground', () => {
  test('every ground kind patches the standard shader with world noise', () => {
    const keys = new Set<string>()
    for (const kind of ['dust', 'paver', 'concrete', 'asphalt'] as const) {
      const material = groundMaterial(kind, { polygonOffset: true, polygonOffsetFactor: -2 })
      const shader = compile(material)
      expect(shader.fragmentShader).toContain('cityFbm(')
      expect(shader.vertexShader).toContain('vCityWorld =')
      expect(material.polygonOffset).toBe(true)
      keys.add(material.customProgramCacheKey())
    }
    expect(keys.size).toBe(4)
  })

  test('overlays build finite geometry with patched shaders', () => {
    for (const mesh of [tyreMarks(track, 29.9), contactShade(track, 29.9), puddles(track, 29.9)]) {
      const position = mesh.geometry.getAttribute('position')
      expect(position.count).toBeGreaterThan(0)
      expect(Array.from(position.array).every(Number.isFinite)).toBe(true)
      expect(mesh.receiveShadow).toBe(true)
      if (!(mesh.material instanceof THREE.MeshBasicMaterial))
        expect(compile(mesh.material as THREE.Material).fragmentShader).toContain('cityFbm(')
    }
  })

  test('tyre marks stay on the race road', () => {
    const road = cityRoad(track)
    const position = tyreMarks(track, 29.9).geometry.getAttribute('position')
    for (let i = 0; i < position.count; i++) {
      const { distance } = roadCoordinates({ road }, position.getX(i), -position.getZ(i))
      expect(Math.abs(distance)).toBeLessThanOrEqual(roadways.race.halfWidth)
    }
  })
})
