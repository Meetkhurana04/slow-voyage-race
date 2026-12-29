import { expect, test } from 'bun:test'
import * as THREE from 'three'
import { facadeMaterial } from './city-facade'

test('facade material patches the standard shader', () => {
  const night = { value: 0.5 }
  const material = facadeMaterial(night)
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    defines: {},
  } as unknown as THREE.WebGLProgramParametersWithUniforms
  expect(() => material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)).not.toThrow()
  expect(shader.uniforms.night).toBe(night)
  expect(shader.vertexShader).toContain('vCityWorld = (modelMatrix')
  for (const part of ['cityFbm(', 'cityAo', 'roughnessFactor = mix', 'dFdx(cityHeight)'])
    expect(shader.fragmentShader).toContain(part)
})
