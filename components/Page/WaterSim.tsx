

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { MeshStandardNodeMaterial } from 'three/nodes';
import { 
    color, 
    float, 
    vec2, 
    vec3, 
    positionLocal, 
    positionWorld,
    cameraPosition,
    time,
    mix, 
    reflect,
    refract,
    normalize,
    cubeTexture,
    sin,
    cos,
    uv,
    instanceIndex,
    smoothstep
} from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// --- ULTRA OPTIMIZED TSL UTILS ---
const fract = (x: any) => x.sub(x.floor());
const hash = (p: any) => fract(sin(p.dot(vec2(12.9898, 78.233))).mul(43758.5453));

const noise = (p: any) => {
    const i = p.floor();
    const f = fract(p);
    const u = f.mul(f).mul(vec2(3.0).sub(f.mul(2.0)));
    return mix(hash(i), hash(i.add(vec2(1, 0))), u.x)
        .add(u.y.mul(hash(i.add(vec2(0, 1))).sub(hash(i))).mul(float(1.0).sub(u.x)))
        .add(u.y.mul(hash(i.add(vec2(1, 1))).sub(hash(i.add(vec2(1, 0))))).mul(u.x));
};

// Multi-octave FBM for detailed noise
const fbm = (p: any, octaves = 3) => {
    let v = float(0);
    let amp = float(0.5);
    let p_mut = p.toVar(); // Create a mutable variable for the loop
    for(let i = 0; i < octaves; i++) {
        v = v.add(noise(p_mut).mul(amp));
        p_mut = p_mut.mul(2.0);
        amp = amp.mul(0.5);
    }
    return v;
};

const WaterSim = () => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!mountRef.current) return;

    // --- JS Noise implementations for CPU-side calculations ---
    const hashJsVec2 = (p: {x: number, y: number}) => {
        let dot = p.x * 12.9898 + p.y * 78.233;
        let x = Math.sin(dot) * 43758.5453;
        return x - Math.floor(x);
    };
    const mixJs = (a: number, b: number, t: number) => a * (1.0 - t) + b * t;
    const noiseJsVec2 = (p: {x: number, y: number}) => {
        let i = { x: Math.floor(p.x), y: Math.floor(p.y) };
        let f = { x: p.x - i.x, y: p.y - i.y };
        let u = { x: f.x * f.x * (3.0 - 2.0 * f.x), y: f.y * f.y * (3.0 - 2.0 * f.y) };
        return mixJs(
            mixJs(hashJsVec2({x: i.x, y: i.y}), hashJsVec2({x: i.x + 1.0, y: i.y}), u.x),
            mixJs(hashJsVec2({x: i.x, y: i.y + 1.0}), hashJsVec2({x: i.x + 1.0, y: i.y + 1.0}), u.x),
            u.y
        );
    };
    const fbmJsVec2 = (p: {x: number, y: number}, octaves = 3) => {
        let v = 0.0;
        let amp = 0.5;
        let p_mut = { x: p.x, y: p.y };
        for (let i = 0; i < octaves; i++) {
            v += noiseJsVec2(p_mut) * amp;
            p_mut.x *= 2.0;
            p_mut.y *= 2.0;
            amp *= 0.5;
        }
        return v;
    };
    const getWaveHeightJs = (pos: {x: number, y: number}, time: number) => {
        const t_wave1 = { x: time * 0.06, y: time * 0.03 };
        const p_wave1 = { x: pos.x * 0.1 + t_wave1.x, y: pos.y * 0.1 + t_wave1.y };
        const wave1 = fbmJsVec2(p_wave1, 3) * 2.5;
        const t_wave2 = { x: time * -0.12, y: time * 0.18 };
        const p_wave2 = { x: pos.x * 0.5 + t_wave2.x, y: pos.y * 0.5 + t_wave2.y };
        const wave2 = fbmJsVec2(p_wave2, 3) * 0.4;
        const t_wave3 = { x: time * 0.48, y: time * -0.36 };
        const p_wave3 = { x: pos.x * 2.0 + t_wave3.x, y: pos.y * 2.0 + t_wave3.y };
        const wave3 = fbmJsVec2(p_wave3, 3) * 0.1;
        return wave1 + wave2 + wave3;
    };


    // --- RENDERER INITIALIZATION ---
    // FIX: Cast navigator to 'any' to access the experimental 'gpu' property for WebGPU.
    if (!(navigator as any).gpu) {
        setError("WebGPU is not supported on this browser. This simulation requires a modern browser like Chrome or Edge with WebGPU enabled.");
        return;
    }
    
    let renderer: WebGPURenderer;
    let canvas: HTMLCanvasElement;

    try {
      canvas = document.createElement('canvas');
      
      renderer = new WebGPURenderer({ 
        canvas: canvas,
        antialias: true
      });
      
      if (!renderer) throw new Error("Renderer failed to init");
    } catch (e: any) {
      console.error(e);
      setError("Failed to initialize the WebGPU device. Your browser might support WebGPU, but it could be disabled or encountering an issue.");
      return;
    }

    const CUBE_SIZE = 30;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); // Capped pixel ratio for performance
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    mountRef.current.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.set(20, 10, 20);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxDistance = 60;
    controls.minDistance = 5;
    controls.target.set(0, -2, 0);

    // --- ENVIRONMENT ---
    const waterBaseColor = new THREE.Color(0x0094cc); // Deeper tropical blue
    const deepColor = new THREE.Color(0x003366);      // Deeper ocean blue
    const sunColor = new THREE.Color(0xfff5e6);
    const sandBaseColor = new THREE.Color(0xf0e0c8);  // Lighter, yellower sand
    const sandDeepColor = new THREE.Color(0xc8b090);
    
    const zenithColor = '#0d2a4f';    // Deep blue
    const horizonColor = '#3d80b8';   // Rich sky blue
    const hazeColor = '#cce0ff';      // Light blue haze
    const bottomColor = '#1a3a59';    // Dark muted blue
    
    scene.fog = new THREE.Fog(deepColor, 20, 60);

    const createSky = () => {
        // JS Noise implementation for canvas cloud generation
        const hashJs = (n: number) => { let x = Math.sin(n) * 43758.5453; return x - Math.floor(x); }
        const noiseJs = (p: {x: number, y: number}) => {
            let i = { x: Math.floor(p.x), y: Math.floor(p.y) };
            let f = { x: p.x - i.x, y: p.y - i.y };
            let u = { x: f.x*f.x*(3.0-2.0*f.x), y: f.y*f.y*(3.0-2.0*f.y) };
            const n = i.x + i.y * 57.0;
            const mix = (x: number, y: number, a: number) => x * (1 - a) + y * a;
            return mix(mix(hashJs(n + 0.0), hashJs(n + 1.0), u.x), mix(hashJs(n + 57.0), hashJs(n + 58.0), u.x), u.y);
        };
        const fbmJs = (p: {x: number, y: number}, octaves = 3) => { // Reduced octaves for softer noise
            let v = 0.0;
            let amp = 0.5;
            let freq = 2.0;
            for (let i = 0; i < octaves; i++) {
                v += amp * noiseJs({x: p.x * freq, y: p.y * freq});
                freq *= 2.0;
                amp *= 0.5;
            }
            return v;
        };
        
        // Function to draw clouds
        const drawClouds = (ctx: CanvasRenderingContext2D, size: number, stretchY = 1.0) => {
            const imageData = ctx.getImageData(0, 0, size, size);
            const data = imageData.data;
            for (let y = 0; y < size; y++) {
                for (let x = 0; x < size; x++) {
                    const p = { x: x / size, y: y / size };
                    const q = { x: p.x * 4, y: p.y * 4 * stretchY }; // Base noise coords
                    
                    let noiseVal = fbmJs(q, 3);
                    noiseVal += 0.5 * fbmJs({x: q.x * 2, y: q.y * 2}, 3);
                    
                    noiseVal = Math.pow(noiseVal, 1.8); // Softer falloff for blurry effect
                    
                    if (noiseVal > 0.4) {
                        const alpha = Math.min((noiseVal - 0.4) * 1.5, 0.6); // Less dense, more transparent clouds
                        const index = (y * size + x) * 4;
                        data[index] = Math.min(255, data[index] + 255 * alpha);
                        data[index + 1] = Math.min(255, data[index + 1] + 255 * alpha);
                        data[index + 2] = Math.min(255, data[index + 2] + 255 * alpha);
                    }
                }
            }
            ctx.putImageData(imageData, 0, 0);
        };

        const size = 256;
        const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
        const cubeTex = new THREE.CubeTexture(faces.map(face => {
            const c = document.createElement('canvas');
            c.width = c.height = size;
            const ctx = c.getContext('2d')!;
            const grad = ctx.createLinearGradient(0, 0, 0, size);
            
            if (face === 'py') {
                ctx.fillStyle = zenithColor; ctx.fillRect(0, 0, size, size);
            } else if (face === 'ny') {
                ctx.fillStyle = bottomColor; ctx.fillRect(0, 0, size, size);
            } else {
                grad.addColorStop(0, zenithColor);
                grad.addColorStop(0.45, horizonColor);
                grad.addColorStop(0.5, hazeColor);
                grad.addColorStop(0.55, horizonColor);
                grad.addColorStop(1, bottomColor);
                ctx.fillStyle = grad; ctx.fillRect(0, 0, size, size);
            }
    
            if (face !== 'ny') {
                const stretch = (face === 'py') ? 1.0 : 3.0;
                drawClouds(ctx, size, stretch);
            }
    
            if (face === 'pz') {
                // Soft sun glow, no hard disk
                const sunGrad = ctx.createRadialGradient(size / 2, size * 0.4, 0, size / 2, size * 0.4, size / 2);
                sunGrad.addColorStop(0, 'rgba(255, 255, 240, 0.2)');
                sunGrad.addColorStop(1, 'rgba(255, 255, 240, 0)');
                ctx.fillStyle = sunGrad;
                ctx.fillRect(0, 0, size, size);
            }
            return c;
        }));
        cubeTex.needsUpdate = true;
        return cubeTex;
    };

    const envMap = createSky();
    scene.background = envMap;
    scene.environment = envMap;

    // --- REAL-TIME REFLECTIONS ---
    const cubeRenderTarget = new THREE.WebGLCubeRenderTarget(256);
    const cubeCamera = new THREE.CubeCamera(1, 1000, cubeRenderTarget);
    cubeCamera.position.set(0, 0, 0);
    scene.add(cubeCamera);
    const dynamicEnvMap = cubeRenderTarget.texture;

    const sun = new THREE.DirectionalLight(sunColor, 3.0);
    sun.position.set(10, 15, 10);
    scene.add(sun);
    const sunDirection = sun.position.clone().normalize();
    const hemiLight = new THREE.HemisphereLight(zenithColor, bottomColor, 0.5);
    scene.add(hemiLight);

    // --- 1. WATER SURFACE ---
    const surfaceMaterial = new MeshStandardNodeMaterial({
        roughness: 0.05,
        metalness: 0.0,
        transparent: true,
    });
    
    const surfacePos = positionLocal.toVar();
    const posXZ = surfacePos.xz;
    
    // Multi-layered wave function for more realism
    const getWaveHeight = (pos: any, t: any) => {
        // Big, slow swells
        const wave1 = fbm(pos.mul(0.1).add(t.mul(vec2(0.06, 0.03))), 3).mul(2.5);
        // Medium, faster chops moving in a different direction
        const wave2 = fbm(pos.mul(0.5).add(t.mul(vec2(-0.12, 0.18))), 3).mul(0.4);
        // Small, very fast ripples for surface detail
        const wave3 = fbm(pos.mul(2.0).add(t.mul(vec2(0.48, -0.36))), 3).mul(0.1);
        return wave1.add(wave2).add(wave3);
    };
    
    const displacement = getWaveHeight(posXZ, time);
    surfaceMaterial.positionNode = vec3(surfacePos.x, surfacePos.y.add(displacement), surfacePos.z);
    
    const calculateNormal = (pos: any, offset: number) => {
        const delta = vec2(offset, 0);
        // Add a 4th layer of high-frequency noise ONLY to normals for extra sparkle
        const normalDetail = fbm(pos.mul(10.0).add(time.mul(vec2(-1.2, 0.9))), 2).mul(0.1);
        
        const h0 = getWaveHeight(pos, time).add(normalDetail);
        const hx = getWaveHeight(pos.add(delta.xy), time).add(normalDetail);
        const hz = getWaveHeight(pos.add(delta.yx), time).add(normalDetail);
        return normalize(vec3(h0.sub(hx), float(offset * 2.0), h0.sub(hz)));
    };
    const surfaceNormal = calculateNormal(posXZ, 0.1);
    surfaceMaterial.normalNode = surfaceNormal;
    
    // Physically-based color with reflection AND refraction
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    
    const reflectDir = reflect(viewDir.negate(), surfaceNormal);
    const reflectionColor = cubeTexture(dynamicEnvMap, reflectDir);

    const refractDir = refract(viewDir.negate(), surfaceNormal, float(1.0 / 1.33));
    const refractionColor = cubeTexture(dynamicEnvMap, refractDir);

    const depth = positionLocal.y.mul(-1.0).div(CUBE_SIZE / 2.0).add(1.0).saturate();
    const waterBodyColor = mix(color(waterBaseColor), color(deepColor), depth.pow(1.5));

    const transmission = mix(waterBodyColor, refractionColor, float(0.4));
    
    // --- FRESNEL EFFECT (Schlick's Approximation) ---
    const IOR = 1.33; // Index of Refraction for water
    const R0 = ((1.0 - IOR) / (1.0 + IOR))**2; // Reflectance at normal incidence
    
    const cosTheta = surfaceNormal.dot(viewDir).max(0.0);
    const fresnel = float(R0).add(float(1.0 - R0).mul(float(1.0).sub(cosTheta).pow(5.0)));

    const baseWaterColor = mix(transmission, reflectionColor, fresnel);
    const lightDir = vec3(sunDirection.x, sunDirection.y, sunDirection.z).normalize();

    // --- VOLUMETRIC SOFT SHADOWS ---
    const stepDist = float(2.0); // How far to look for an occluding wave
    const samplePosXZ = posXZ.sub(lightDir.xz.mul(stepDist));
    const occluderHeight = getWaveHeight(samplePosXZ, time);
    const heightDifference = occluderHeight.sub(displacement);
    const shadowIntensity = smoothstep(0.1, 1.5, heightDifference); // Soft transition based on height difference
    const shadowFactor = mix(float(1.0), float(0.5), shadowIntensity); // Shadows reduce brightness by max 50%
    const baseWaterColorWithShadows = baseWaterColor.mul(shadowFactor);

    // --- SPECULAR HIGHLIGHT ---
    const halfwayDir = normalize(lightDir.add(viewDir));
    const shininess = float(400.0); // Tighter, more glittery highlight
    const specularIntensity = surfaceNormal.dot(halfwayDir).max(0.0).pow(shininess);
    const highlightColor = color(new THREE.Color(0xffffff));

    const finalColorWithoutFoam = mix(baseWaterColorWithShadows, highlightColor, specularIntensity.mul(0.5));
    
    // --- FOAM ---
    const foamColor = color(new THREE.Color(0.95, 0.95, 1.0));
    const foamThreshold = float(2.0);
    const foamNoise = fbm(posXZ.mul(4.0).add(time.mul(-0.3)), 3);
    let foamFactor = displacement.sub(foamThreshold).mul(0.5).saturate();
    foamFactor = foamFactor.mul(smoothstep(0.4, 0.7, foamNoise));
    surfaceMaterial.colorNode = mix(finalColorWithoutFoam, foamColor, foamFactor);
    surfaceMaterial.opacityNode = mix(float(0.9), float(1.0), foamFactor);

    // --- 2. SAND FLOOR ---
    const sandMaterial = new MeshStandardNodeMaterial({
        roughness: 1.0,
        metalness: 0.0,
        side: THREE.DoubleSide
    });
    const sandPos = positionLocal.toVar();
    const sandDune = fbm(sandPos.xz.mul(0.2), 3).mul(0.8);
    sandMaterial.positionNode = vec3(sandPos.x, sandPos.y.add(sandDune), sandPos.z);
    
    // New caustics based on Shader Art Coding video
    const causticsTime = time.mul(0.1);
    const causticsUV = uv().mul(3.0); // Base scale
    // Layer 1
    const l1 = fbm(causticsUV.add(causticsTime.mul(vec2(0.2, 0.1))), 3);
    // Layer 2 (distorted by l1)
    const l2 = fbm(causticsUV.add(l1.mul(0.4)).add(causticsTime.mul(vec2(-0.15, 0.25))), 3);
    // Layer 3 (distorted by l2)
    const l3 = fbm(causticsUV.add(l2.mul(0.4)).add(causticsTime.mul(vec2(0.1, -0.2))), 3);
    // Combine and process
    const caustics = l1.add(l2).add(l3).pow(4.0).mul(0.5).saturate();

    sandMaterial.colorNode = mix(color(sandDeepColor), color(sandBaseColor), noise(uv().mul(4.0))).add(caustics.mul(color(sunColor)));
    const sandGeo = new THREE.PlaneGeometry(CUBE_SIZE, CUBE_SIZE, 24, 24);
    const sandFloor = new THREE.Mesh(sandGeo, sandMaterial);
    sandFloor.rotation.x = -Math.PI / 2;
    sandFloor.position.y = -CUBE_SIZE / 2;
    scene.add(sandFloor);

    // --- 3. WATER VOLUME ---
    const sideMaterial = new MeshStandardNodeMaterial({
        transparent: true,
        opacity: 0.4,
        color: waterBaseColor,
    });
    const sideDepth = positionLocal.y.add(CUBE_SIZE / 2).div(CUBE_SIZE);
    sideMaterial.colorNode = mix(color(deepColor), color(waterBaseColor), sideDepth);
    const bottomMaterial = new MeshStandardNodeMaterial({ transparent: true, opacity: 0 });
    const cubeMaterials = [sideMaterial, sideMaterial, surfaceMaterial, bottomMaterial, sideMaterial, sideMaterial];
    const cubeGeo = new THREE.BoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE, 16, 1, 16);
    const waterCube = new THREE.Mesh(cubeGeo, cubeMaterials);
    scene.add(waterCube);

    // --- FLOATING CUBE ---
    const floatingCubeGeo = new THREE.BoxGeometry(1, 1, 1);
    const floatingCubeMat = new THREE.MeshStandardMaterial({ 
        color: 0xff0000,
        roughness: 0.1,
        metalness: 0.5
    });
    const floatingCube = new THREE.Mesh(floatingCubeGeo, floatingCubeMat);
    floatingCube.position.set(3, 2, -4); // Initial position
    scene.add(floatingCube);

    // --- DECORATIONS (Optimized) ---
    const seaweedCount = 15;
    const seaweedGeo = new THREE.PlaneGeometry(0.3, 3, 1, 3);
    seaweedGeo.translate(0, 1.5, 0); 
    const seaweedMaterial = new MeshStandardNodeMaterial({ color: 0x143b14, side: THREE.DoubleSide });
    const sway1 = sin(time.mul(1.0).add(instanceIndex.mul(0.5))).mul(0.5);
    const sway2 = sin(time.mul(0.4).add(instanceIndex.mul(0.8))).mul(0.5);
    const seaweedSway = sway1.add(sway2).mul(positionLocal.y.div(3.0)).mul(0.4);
    seaweedMaterial.positionNode = positionLocal.add(vec3(seaweedSway, 0, 0));
    const seaweedMesh = new THREE.InstancedMesh(seaweedGeo, seaweedMaterial, seaweedCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < seaweedCount; i++) {
        dummy.position.set((Math.random() - 0.5) * (CUBE_SIZE - 6), -CUBE_SIZE / 2, (Math.random() - 0.5) * (CUBE_SIZE - 6));
        dummy.scale.setScalar(0.7 + Math.random());
        dummy.updateMatrix();
        seaweedMesh.setMatrixAt(i, dummy.matrix);
    }
    scene.add(seaweedMesh);

    const bubbleCount = 20;
    const bubbleGeo = new THREE.SphereGeometry(0.08, 4, 4);
    const bubbleMaterial = new MeshStandardNodeMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 });
    const bubbleMesh = new THREE.InstancedMesh(bubbleGeo, bubbleMaterial, bubbleCount);
    const bubbleData = Array.from({ length: bubbleCount }, () => ({
        x: (Math.random() - 0.5) * (CUBE_SIZE - 2),
        z: (Math.random() - 0.5) * (CUBE_SIZE - 2),
        speed: 0.05 + Math.random() * 0.05,
        offset: Math.random() * CUBE_SIZE,
        wobbleAmp: Math.random() * 0.2,
        wobbleFreq: 0.5 + Math.random() * 1.5,
    }));
    scene.add(bubbleMesh);

    const animate = () => {
        if (!renderer || !renderer.domElement) return;

        const timeVal = Date.now() * 0.001;
        
        // Animate floating cube
        const cubePos = floatingCube.position;
        const waveHeight = getWaveHeightJs({ x: cubePos.x, y: cubePos.z }, timeVal);
        // Correctly position the cube on the water surface by adding the water's base height (CUBE_SIZE / 2)
        floatingCube.position.y = (CUBE_SIZE / 2) + waveHeight;
        floatingCube.rotation.y = timeVal * 0.2;
        floatingCube.rotation.x = timeVal * 0.1;

        for (let i = 0; i < bubbleCount; i++) {
            const b = bubbleData[i];
            const y = -CUBE_SIZE / 2 + ((timeVal * b.speed + b.offset) % CUBE_SIZE);
            const x = b.x + Math.sin(y * b.wobbleFreq) * b.wobbleAmp;
            dummy.position.set(x, y, b.z);
            dummy.updateMatrix();
            bubbleMesh.setMatrixAt(i, dummy.matrix);
        }
        bubbleMesh.instanceMatrix.needsUpdate = true;
        
        // Update real-time reflection map
        waterCube.visible = false;
        seaweedMesh.visible = false;
        sandFloor.visible = false;
        bubbleMesh.visible = false;
        cubeCamera.update(renderer, scene);
        waterCube.visible = true;
        seaweedMesh.visible = true;
        sandFloor.visible = true;
        bubbleMesh.visible = true;

        controls.update();
        renderer.render(scene, camera);
    };
    renderer.setAnimationLoop(animate);

    const handleResize = () => {
        if (!renderer) return;
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    return () => {
        renderer.setAnimationLoop(null);
        window.removeEventListener('resize', handleResize);
        if (mountRef.current && renderer.domElement.parentNode === mountRef.current) {
          mountRef.current.removeChild(renderer.domElement);
        }
        cubeGeo.dispose();
        sandGeo.dispose();
        seaweedGeo.dispose();
        bubbleGeo.dispose();
        floatingCubeGeo.dispose();
        cubeRenderTarget.dispose();
        envMap.dispose();
        renderer.dispose();
    };
  }, []);

  return (
    <div 
        ref={mountRef} 
        style={{ 
            width: '100vw', 
            height: '100vh', 
            overflow: 'hidden', 
            background: '#000',
            cursor: 'grab',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#fff',
            fontFamily: 'sans-serif',
            textAlign: 'center'
        }} 
    >
      {error && (
        <div style={{ maxWidth: '400px', background: 'rgba(20, 20, 20, 0.9)', padding: '30px', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.1)', boxShadow: '0 10px 30px rgba(0,0,0,0.5)' }}>
          <h2 style={{ marginBottom: '15px', color: '#ff5555' }}>Notice</h2>
          <p style={{ lineHeight: '1.6', fontSize: '14px', opacity: 0.8 }}>{error}</p>
          <button 
            onClick={() => window.location.reload()}
            style={{ marginTop: '20px', padding: '10px 20px', borderRadius: '6px', border: 'none', background: '#333', color: '#fff', cursor: 'pointer', fontWeight: 'bold' }}
          >
            Reload Page
          </button>
        </div>
      )}
    </div>
  );
};

export default WaterSim;
