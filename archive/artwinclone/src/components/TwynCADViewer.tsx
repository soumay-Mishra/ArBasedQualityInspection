import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { BaseCADModel, GDandTCheckpoint } from '../core/base';

interface TwynCADViewerProps {
  model: BaseCADModel;
  targetCenterX: number; // 0 to 100 (% of viewport width)
  targetCenterY: number; // 0 to 100 (% of viewport height)
  rotationZ: number; // degrees in-plane
  scale: number;
  opacity?: number;
  wireframeOnly?: boolean;
  viewMode?: 'TWYN_SPLIT' | 'CAD_SUPERIMPOSE' | 'DEVIATION_HEATMAP';
  splitPercent?: number; // 0 to 100 for Twyn split slider
  checkpoints: GDandTCheckpoint[];
  onSelectCheckpoint?: (cp: GDandTCheckpoint) => void;
  selectedCheckpointId?: string | null;
  isRearView?: boolean;
}

export const TwynCADViewer: React.FC<TwynCADViewerProps> = ({
  model,
  targetCenterX = 50,
  targetCenterY = 50,
  rotationZ = 0,
  scale = 1.0,
  opacity = 0.75,
  wireframeOnly = false,
  viewMode = 'TWYN_SPLIT',
  splitPercent = 50,
  checkpoints,
  onSelectCheckpoint,
  selectedCheckpointId,
  isRearView = true
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const modelGroupRef = useRef<THREE.Group | null>(null);
  const animFrameIdRef = useRef<number | null>(null);

  // Dynamic transform ref: Eliminates stale closure bugs during 60 FPS animation loop
  const transformRef = useRef({
    targetCenterX,
    targetCenterY,
    rotationZ,
    scale
  });

  transformRef.current = {
    targetCenterX,
    targetCenterY,
    rotationZ,
    scale
  };

  const isRailClip = model.modelId.includes('RAIL') || model.modelId.includes('CLIP');
  const isElbow = model.modelId.includes('ELBOW');

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 640;
    const height = container.clientHeight || 480;

    // 1. Scene Setup
    const scene = new THREE.Scene();
    sceneRef.current = scene;

    // 2. Perspective Camera (calibrated to industrial tablet AR camera)
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 2000);
    camera.position.set(0, 0, 320);
    cameraRef.current = camera;

    // 3. WebGL Renderer with Alpha Transparency
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    rendererRef.current = renderer;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // 4. Industrial Studio Lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 1.2);
    scene.add(ambientLight);

    const dirLight1 = new THREE.DirectionalLight(0x00f3ff, 1.8);
    dirLight1.position.set(100, 150, 200);
    scene.add(dirLight1);

    const dirLight2 = new THREE.DirectionalLight(0xffffff, 1.0);
    dirLight2.position.set(-100, -100, 150);
    scene.add(dirLight2);

    // 5. Build Procedural Parametric 3D CAD Mesh
    const modelGroup = new THREE.Group();
    modelGroupRef.current = modelGroup;
    scene.add(modelGroup);

    const baseColor = viewMode === 'DEVIATION_HEATMAP' ? 0x10b981 : 0x00e5ff;
    const edgeColor = viewMode === 'DEVIATION_HEATMAP' ? 0x00ff88 : 0x00f3ff;

    const edgeMat = new THREE.LineBasicMaterial({
      color: edgeColor,
      linewidth: 2,
      transparent: true,
      opacity: 0.95
    });

    if (isRailClip) {
      // Pandrol Rail Clip Torus / Tube
      const clipCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-45, -30, 0),
        new THREE.Vector3(-35, 45, 0),
        new THREE.Vector3(0, 55, 15),
        new THREE.Vector3(35, 45, 0),
        new THREE.Vector3(45, -30, 0),
        new THREE.Vector3(15, -45, -15),
        new THREE.Vector3(0, -35, 0)
      ]);
      const clipGeom = new THREE.TubeGeometry(clipCurve, 48, 10, 20, false);
      const clipMat = new THREE.MeshStandardMaterial({
        color: baseColor,
        metalness: 0.8,
        roughness: 0.3,
        transparent: true,
        opacity: wireframeOnly ? 0.2 : opacity,
        wireframe: wireframeOnly
      });
      modelGroup.add(new THREE.Mesh(clipGeom, clipMat));
      modelGroup.add(new THREE.LineSegments(new THREE.EdgesGeometry(clipGeom, 25), edgeMat));
    } else if (isElbow) {
      // 90° Flanged Elbow
      const elbowGroup = new THREE.Group();
      const pipeCurve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, -45, 0),
        new THREE.Vector3(0, 45, 0),
        new THREE.Vector3(45, 45, 0)
      );
      const pipeGeom = new THREE.TubeGeometry(pipeCurve, 32, 16, 24, false);
      const pipeMat = new THREE.MeshStandardMaterial({
        color: baseColor,
        metalness: 0.85,
        roughness: 0.2,
        transparent: true,
        opacity: opacity
      });
      elbowGroup.add(new THREE.Mesh(pipeGeom, pipeMat));
      elbowGroup.add(new THREE.LineSegments(new THREE.EdgesGeometry(pipeGeom, 20), edgeMat));

      // Flange 1 & 2
      const flangeGeom = new THREE.CylinderGeometry(28, 28, 6, 32);
      const f1 = new THREE.Mesh(flangeGeom, pipeMat);
      f1.position.set(0, -45, 0);
      elbowGroup.add(f1);

      const f2 = new THREE.Mesh(flangeGeom, pipeMat);
      f2.rotation.z = Math.PI / 2;
      f2.position.set(45, 45, 0);
      elbowGroup.add(f2);

      modelGroup.add(elbowGroup);
    }

    // 6. Continuous 60 FPS Animation & Superimposition Loop
    const animate = () => {
      animFrameIdRef.current = requestAnimationFrame(animate);

      if (modelGroupRef.current && cameraRef.current) {
        const cam = cameraRef.current;
        const vHeight = 2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.position.z;
        const vWidth = vHeight * cam.aspect;

        const {
          targetCenterX: curX,
          targetCenterY: curY,
          rotationZ: curRotZ,
          scale: curScale
        } = transformRef.current;

        const posX = ((curX - 50) / 100) * vWidth;
        const posY = -((curY - 50) / 100) * vHeight;

        modelGroupRef.current.position.set(posX, posY, 0);
        modelGroupRef.current.rotation.x = 0;
        modelGroupRef.current.rotation.y = isPhone ? (isRearView ? Math.PI : 0) : 0;
        modelGroupRef.current.rotation.z = (curRotZ * Math.PI) / 180;
        modelGroupRef.current.scale.set(curScale, curScale, curScale);
      }

      renderer.render(scene, camera);
    };

    animate();

    const handleResize = () => {
      if (!container || !renderer || !camera) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
      }
      renderer.dispose();
    };
  }, [model.modelId, wireframeOnly, opacity, viewMode, isRearView]);

  // Twyn Split Slider Clip Path
  const clipStyle = viewMode === 'TWYN_SPLIT'
    ? { clipPath: `inset(0 0 0 ${splitPercent}%)` }
    : undefined;

  return (
    <div className="relative w-full h-full select-none pointer-events-none" style={clipStyle}>
      <div ref={containerRef} className="w-full h-full pointer-events-none" />

      {/* Floating 3D Checkpoint Badges */}
      <div className="absolute inset-0 pointer-events-none z-30">
        {checkpoints.map((cp) => {
          const isSelected = selectedCheckpointId === cp.id;
          return (
            <div
              key={cp.id}
              onClick={(e) => {
                e.stopPropagation();
                onSelectCheckpoint?.(cp);
              }}
              className="absolute cursor-pointer pointer-events-auto transition-transform hover:scale-105"
              style={{
                left: `${targetCenterX + (cp.position3D[0] / 120) * 35 * scale}%`,
                top: `${targetCenterY - (cp.position3D[1] / 120) * 35 * scale}%`,
                transform: 'translate(-50%, -50%)'
              }}
            >
              <div
                className={`px-2 py-0.5 rounded-lg border backdrop-blur-md text-[10px] font-mono shadow-md flex items-center gap-1.5 transition-all ${
                  isSelected
                    ? 'bg-white border-cyan-400 text-cyan-600 ring-2 ring-cyan-400'
                    : cp.status === 'PASS'
                    ? 'bg-white/95 border-emerald-300 text-emerald-700'
                    : cp.status === 'WARNING'
                    ? 'bg-white/95 border-amber-300 text-amber-700'
                    : 'bg-white/95 border-rose-300 text-rose-700'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    cp.status === 'PASS'
                      ? 'bg-emerald-500 animate-ping'
                      : cp.status === 'WARNING'
                      ? 'bg-amber-500 animate-ping'
                      : 'bg-rose-500 animate-ping'
                  }`}
                />
                <span className="font-bold">{cp.id}:</span>
                <span className="font-semibold text-slate-800">{cp.name}</span>
                <span className="text-[9px] px-1 rounded bg-slate-100 text-slate-700 font-bold">
                  {cp.nominalValue}
                </span>
                <span
                  className={`text-[9px] font-black ${
                    cp.status === 'PASS' ? 'text-emerald-600' : 'text-rose-600'
                  }`}
                >
                  {cp.measuredDeviationMm > 0 ? `+${cp.measuredDeviationMm}` : cp.measuredDeviationMm} mm
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
