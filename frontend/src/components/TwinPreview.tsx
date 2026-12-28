import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

interface TwinPreviewProps {
  /** URL of twin.glb (canonical twin frame, millimetres, Y-up). */
  glbUrl: string;
  /** Overlay colour of the translucent body (Twyn style). */
  bodyColor?: number;
  edgeColor?: number;
  className?: string;
}

/**
 * Orbit preview of the digital twin exactly as built (no re-centring of the geometry, no rotation hacks):
 * the camera orbits the twin's bounding-box centre. Drag to orbit, wheel / pinch to zoom.
 */
export const TwinPreview: React.FC<TwinPreviewProps> = ({
  glbUrl,
  bodyColor = 0x2f6fe0,
  edgeColor = 0x39ff6a,
  className = ''
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const width = mount.clientWidth || 600;
    const height = mount.clientHeight || 400;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, width / height, 1, 5000);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    mount.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 0.8));
    const key = new THREE.DirectionalLight(0xffffff, 1.1);
    key.position.set(150, 220, 180);
    scene.add(key);
    const grid = new THREE.GridHelper(220, 22, 0x94a3b8, 0xcbd5e1);   // 10 mm grid on the rail-seat plane y = 0
    scene.add(grid);
    scene.add(new THREE.AxesHelper(30));                               // X red, Y green, Z blue (canonical frame)

    const target = new THREE.Vector3(55, 34, -7);
    let radius = 260;
    let theta = Math.PI / 4;
    let phi = Math.PI / 3;
    const place = () => {
      camera.position.set(
        target.x + radius * Math.sin(phi) * Math.sin(theta),
        target.y + radius * Math.cos(phi),
        target.z + radius * Math.sin(phi) * Math.cos(theta)
      );
      camera.lookAt(target);
    };
    place();

    const disposables: { dispose: () => void }[] = [];
    let cancelled = false;
    new GLTFLoader().load(
      glbUrl,
      (gltf) => {
        if (cancelled) return;
        const root = gltf.scene;
        root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          const body = new THREE.MeshStandardMaterial({ color: bodyColor, transparent: true, opacity: 0.55, metalness: 0.3, roughness: 0.5 });
          mesh.material = body;
          const edges = new THREE.EdgesGeometry(mesh.geometry, 30);
          const lineMat = new THREE.LineBasicMaterial({ color: edgeColor });
          mesh.add(new THREE.LineSegments(edges, lineMat));
          disposables.push(body, edges, lineMat, mesh.geometry);
        });
        scene.add(root);
        const box = new THREE.Box3().setFromObject(root);
        box.getCenter(target);
        radius = box.getSize(new THREE.Vector3()).length() * 1.6;
        place();
      },
      undefined,
      (err) => setError(`Twin could not be loaded: ${(err as Error)?.message || 'network error'}`)
    );

    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      renderer.render(scene, camera);
    };
    loop();

    let dragging = false;
    let last = { x: 0, y: 0 };
    const el = renderer.domElement;
    const onDown = (e: PointerEvent) => { dragging = true; last = { x: e.clientX, y: e.clientY }; el.setPointerCapture(e.pointerId); };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      theta -= (e.clientX - last.x) * 0.008;
      phi = Math.min(Math.PI - 0.05, Math.max(0.05, phi - (e.clientY - last.y) * 0.008));
      last = { x: e.clientX, y: e.clientY };
      place();
    };
    const onUp = (e: PointerEvent) => { dragging = false; try { el.releasePointerCapture(e.pointerId); } catch (_) { /* released */ } };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); radius = Math.min(1200, Math.max(60, radius * (e.deltaY > 0 ? 1.08 : 0.92))); place(); };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });

    const onResize = () => {
      const w = mount.clientWidth || width;
      const h = mount.clientHeight || height;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('wheel', onWheel);
      disposables.forEach((d) => d.dispose());
      grid.geometry.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      mount.removeChild(el);
    };
  }, [glbUrl, bodyColor, edgeColor]);

  return (
    <div className={`relative ${className}`}>
      <div ref={mountRef} className="w-full h-full touch-none" />
      {error && <div className="absolute inset-0 flex items-center justify-center text-sm text-red-600 bg-white/80">{error}</div>}
    </div>
  );
};
