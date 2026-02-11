
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { WebGPURenderer, MeshStandardNodeMaterial } from 'three/webgpu';
import { 
    color, 
    float, 
    vec2, 
    vec3, 
    positionLocal, 
    positionWorld,
    normalWorld, 
    cameraPosition,
    time,
    mix, 
    smoothstep, 
    mx_noise_float, 
    fog,
    rangeFogFactor
} from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const WaterSim = () => {
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mountRef.current) return;

    // --- SETUP ---
    const width = window.innerWidth;
    const height = window.innerHeight;

    const renderer = new WebGPURenderer({ 
        antialias: true, 
        forceWebGL: false 
    });
    renderer.setPixelRatio(window.devicePixelRatio); 
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    mountRef.current.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(55, width / height, 0.1, 2000);
    camera.position.set(100, 60, 100);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.enableDamping = true;
    controls.maxDistance = 800;
    controls.minPolarAngle = 0;
    controls.maxPolarAngle = Math.PI * 0.49; // Keep camera above water level

    // --- PROCEDURAL CUBEMAP GENERATOR ---
    const createProceduralCubeTexture = () => {
        const size = 512;
        const canvases = [];
        const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];

        const skyColor = '#3282b8';
        const horizonColor = '#bbe1fa';
        const deepSkyColor = '#0f4c75';
        const bottomColor = '#001e2b';

        for (let i = 0; i < 6; i++) {
            const canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d')!;
            
            // Default background
            ctx.fillStyle = skyColor;
            ctx.fillRect(0, 0, size, size);

            if (faces[i] === 'py') {
                // Top face: deep sky
                ctx.fillStyle = deepSkyColor;
                ctx.fillRect(0, 0, size, size);
                const grad = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2);
                grad.addColorStop(0, skyColor);
                grad.addColorStop(1, deepSkyColor);
                ctx.fillStyle = grad;
                ctx.fillRect(0, 0, size, size);
            } else if (faces[i] === 'ny') {
                // Bottom face: dark water/void
                ctx.fillStyle = bottomColor;
                ctx.fillRect(0, 0, size, size);
            } else {
                // Side faces: Horizon gradient
                const grad = ctx.createLinearGradient(0, 0, 0, size);
                grad.addColorStop(0, deepSkyColor);
                grad.addColorStop(0.5, skyColor);
                grad.addColorStop(1, horizonColor);
                ctx.fillStyle = grad;
                ctx.fillRect(0, 0, size, size);
            }
            canvases.push(canvas);
        }

        const loader = new THREE.CubeTextureLoader();
        // Since loader.load expect URLs, we can use canvases as image sources directly 
        // by converting them or using the CubeTexture constructor with images array.
        const texture = new THREE.CubeTexture(canvases as any);
        texture.needsUpdate = true;
        return texture;
    };

    const cubeTexture = createProceduralCubeTexture();
    scene.background = cubeTexture;
    scene.environment = cubeTexture;

    // --- LIGHTING ---
    const sunLight = new THREE.DirectionalLight(0xffffff, 4.0);
    sunLight.position.set(200, 200, 100);
    scene.add(sunLight);

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
    scene.add(ambientLight);

    // --- TSL WATER LOGIC ---

    const fbm = (p: any) => {
        let value = float(0.0);
        let amplitude = float(0.5);
        let frequency = float(0.1); 
        const shift = vec2(10.0);
        
        value = value.add(mx_noise_float(p.mul(frequency)).mul(amplitude));
        
        amplitude = amplitude.mul(0.5);
        frequency = frequency.mul(2.2);
        value = value.add(mx_noise_float(p.mul(frequency).add(shift)).mul(amplitude));

        amplitude = amplitude.mul(0.5);
        frequency = frequency.mul(2.0);
        value = value.add(mx_noise_float(p.mul(frequency).add(shift.mul(4.5))).mul(amplitude));
        
        return value;
    };

    const waterMaterial = new MeshStandardNodeMaterial();
    waterMaterial.roughness = float(0.01);
    waterMaterial.metalness = float(0.9);

    const timeNode = time.mul(0.5);
    // Add two layers of noise moving at different speeds for organic waves
    const worldXZ1 = positionLocal.xz.add(timeNode.mul(1.5));
    const worldXZ2 = positionLocal.xz.mul(1.2).sub(timeNode.mul(0.8));
    
    const noiseVal = fbm(worldXZ1).add(fbm(worldXZ2)).mul(0.5);
    
    const waveHeight = float(4.0);
    const displacement = noiseVal.mul(waveHeight);

    // Vertex Displacement
    waterMaterial.positionNode = vec3(positionLocal.x, positionLocal.y.add(displacement), positionLocal.z);

    // Color/Visual Logic
    const deepBlue = color(0x053f5e);
    const surfaceBlue = color(0x118ab2);
    const foamColor = color(0xffffff);

    const colorMix = smoothstep(-1.5, 2.5, displacement);
    const baseColor = mix(deepBlue, surfaceBlue, colorMix);

    // More aggressive foam at peaks
    const foamMask = smoothstep(1.5, 3.5, displacement);
    const colorWithFoam = mix(baseColor, foamColor, foamMask);

    // Fresnel effect
    const viewDir = cameraPosition.sub(positionWorld).normalize();
    const fresnel = float(1.0).sub(normalWorld.dot(viewDir).max(0.0)).pow(4.0).toVar();
    
    // Mix in environment reflections and sky colors
    waterMaterial.colorNode = mix(colorWithFoam, foamColor.mul(0.9), fresnel.mul(0.5));
    waterMaterial.opacityNode = float(0.95);
    waterMaterial.transparent = true;

    // --- GEOMETRY ---
    const geometry = new THREE.PlaneGeometry(600, 600, 512, 512);
    geometry.rotateX(-Math.PI / 2);
    
    const waterMesh = new THREE.Mesh(geometry, waterMaterial);
    scene.add(waterMesh);
    
    // Block Base
    const blockGeo = new THREE.BoxGeometry(600, 100, 600);
    blockGeo.translate(0, -50.1, 0);
    const blockMat = new THREE.MeshStandardMaterial({ 
        color: 0x001e2b,
        roughness: 1.0,
        metalness: 0.0,
    });
    const blockMesh = new THREE.Mesh(blockGeo, blockMat);
    scene.add(blockMesh);

    // Bottom Floor
    const floorGeo = new THREE.PlaneGeometry(600, 600);
    floorGeo.rotateX(-Math.PI / 2);
    floorGeo.translate(0, -100, 0);
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x011627 });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    scene.add(floorMesh);

    // --- FOG ---
    const skyFogColor = new THREE.Color(0xbbe1fa);
    const airFog = fog(color(skyFogColor), rangeFogFactor(200, 800));
    const underwaterColor = new THREE.Color(0x001e2b);
    const waterFog = fog(color(underwaterColor), rangeFogFactor(0, 100));

    const animate = () => {
        controls.update();

        const isUnderwater = camera.position.y < 0;

        if (isUnderwater) {
            scene.background = underwaterColor;
            scene.fogNode = waterFog;
            sunLight.intensity = 0.5;
            ambientLight.intensity = 0.2;
        } else {
            scene.background = cubeTexture;
            scene.fogNode = airFog;
            sunLight.intensity = 4.0;
            ambientLight.intensity = 0.4;
        }

        renderer.render(scene, camera);
    };

    renderer.setAnimationLoop(animate);

    const handleResize = () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      renderer.setAnimationLoop(null);
      window.removeEventListener('resize', handleResize);
      if (mountRef.current) {
          mountRef.current.innerHTML = '';
      }
      geometry.dispose();
      waterMaterial.dispose();
      blockGeo.dispose();
      blockMat.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      cubeTexture.dispose();
    };
  }, []);

  return (
    <div 
        ref={mountRef} 
        style={{ 
            width: '100vw', 
            height: '100vh', 
            overflow: 'hidden',
            backgroundColor: '#000' 
        }} 
    />
  );
};

export default WaterSim;
