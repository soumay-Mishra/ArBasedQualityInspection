import guide from './ercView03.json';
import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CalibratedIntrinsics, applyCalibratedProjection } from '../utils/cameraCalibration';

export type OverlayStyle = 'GRID' | 'TWYN' | 'EDGES' | 'XRAY';
export type ClipMode = 'NONE' | 'V2D' | 'H2D' | 'PLANE3D';

export interface OverlayPin {
  id: string;
  anchor: [number, number, number];
  color: string;
  selected?: boolean;
  /** defect: drawn with a red circle around it, always facing the camera */
  ring?: boolean;
  /** only the circle (detected defect), no pin head */
  ringOnly?: boolean;
}

export interface TwinTap {
  local: [number, number, number];
  normal: [number, number, number];
  screen: { x: number; y: number };
}

export interface TwinOverlayProps {
  glbUrl: string;
  ercGuides?: boolean;
  K: CalibratedIntrinsics | null;   // intrinsics of the video stream shown underneath (object-cover)
  pose: number[][] | null;          // OpenCV camera_from_twin (mm); null hides the twin
  dim?: boolean;                    // init guide: dimmed twin
  style?: OverlayStyle;
  color?: string;
  edgeColor?: string;
  opacity?: number;
  outlineMm?: number;
  clip?: { mode: ClipMode; pos: number; flip: boolean };
  pins?: OverlayPin[];
  visible?: boolean;
  onTap?: (hit: TwinTap) => void;
  /** Live pose (AR mode): when set it overrides `pose` and is read at every render without React updates. */
  poseRef?: React.MutableRefObject<number[][] | null>;
  /** Receives a function that renders immediately (AR mode: called from the XR frame loop). */
  renderRef?: React.MutableRefObject<(() => void) | null>;
  /** true: the native AR view draws the twin (in the camera's own frame, no lag); only pins / rings are drawn here */
  hideBodyRef?: React.MutableRefObject<boolean>;
  onReady?: (info: { canvas: HTMLCanvasElement; bounds: THREE.Box3 }) => void;
  onError?: (msg: string) => void;
}

/** OpenCV camera_from_twin -> three.js camera space (Y up, looking down -Z): C = diag(1, -1, -1). */
function poseToMatrix(pose: number[][], m: THREE.Matrix4): THREE.Matrix4 {
  return m.set(
    pose[0][0], pose[0][1], pose[0][2], pose[0][3],
    -pose[1][0], -pose[1][1], -pose[1][2], -pose[1][3],
    -pose[2][0], -pose[2][1], -pose[2][2], -pose[2][3],
    0, 0, 0, 1
  );
}

/**
 * AR overlay of the digital twin. One renderer per twin; per-frame state is read from refs, so prop changes
 * never rebuild the scene. The camera reproduces the calibrated camera and the CSS cover crop exactly.
 */
export const TwinOverlay: React.FC<TwinOverlayProps> = (props) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.localClippingEnabled = true;
    renderer.autoClear = false;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.dataset.twinOverlay = 'true';
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const key = new THREE.DirectionalLight(0xffffff, 1.0);
    key.position.set(0.3, 0.8, 0.6);
    scene.add(key);
    const camera = new THREE.PerspectiveCamera(45, 1, 1, 5000);
    const root = new THREE.Group();
    root.matrixAutoUpdate = false;
    scene.add(root);
    const pinsGroup = new THREE.Group();
    root.add(pinsGroup);

    const bodyMat = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, metalness: 0.2, roughness: 0.6, side: THREE.DoubleSide });
    const outlineUniform = { value: 0.5 };
    const outlineMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    outlineMat.onBeforeCompile = (shader) => {
      shader.uniforms.outlineMm = outlineUniform;
      shader.vertexShader = 'uniform float outlineMm;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n  transformed += normalize(normal) * outlineMm;'   // unlit material: use the normal attribute
      );
    };
    // GRID style: translucent fill (opacity) with wide, bright grid lines on the twin's surface (object space, mm):
    // the real part stays visible through the twin and any offset between them is easy to judge
    const gridUniforms = { gridOpacity: { value: 0.22 }, gridColor: { value: new THREE.Color('#22e5ff') }, gridMm: { value: 16.0 }, lineMm: { value: 1.6 } };
    const gridMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    gridMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, gridUniforms);
      shader.vertexShader = 'varying vec3 vObj;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vObj = position;');
      shader.fragmentShader = 'varying vec3 vObj;\nuniform float gridOpacity;\nuniform vec3 gridColor;\nuniform float gridMm;\nuniform float lineMm;\n' +
        shader.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
  vec3 q = abs(fract(vObj / gridMm + 0.5) - 0.5) * gridMm;          // distance (mm) to the nearest grid plane
  float onLine = 1.0 - step(lineMm * 0.5, min(min(q.x, q.y), q.z));
  gl_FragColor = vec4(mix(gl_FragColor.rgb, gridColor, onLine), mix(gridOpacity, min(1.0, gridOpacity * 3.5 + 0.25), onLine));`);
    };
    const edgeMat = new THREE.LineBasicMaterial();
    const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false });   // occlusion for pins / x-ray
    const clipMats: THREE.Material[] = [bodyMat, gridMat, outlineMat, edgeMat, depthMat];
    let bodyMesh: THREE.Mesh | null = null;
    let outlineMesh: THREE.Mesh | null = null;
    let depthMesh: THREE.Mesh | null = null;
    let traces: THREE.LineSegments | undefined;
    let edges: THREE.LineSegments | null = null;
    const bounds = new THREE.Box3();
    const disposables: { dispose: () => void }[] = [bodyMat, gridMat, outlineMat, edgeMat, depthMat];
    let cancelled = false;

    new GLTFLoader().load(
      props.glbUrl,
      (gltf) => {
        if (cancelled) return;
        let geom: THREE.BufferGeometry | null = null;
        gltf.scene.updateMatrixWorld(true);
        gltf.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh && !geom) geom = (m.geometry as THREE.BufferGeometry).clone().applyMatrix4(m.matrixWorld);
        });
        if (!geom) { propsRef.current.onError?.('Twin GLB contains no mesh.'); return; }
        const g = geom as THREE.BufferGeometry;
        if (!g.attributes.normal) g.computeVertexNormals();
        g.computeBoundingBox();
        bounds.copy(g.boundingBox!);
        // large cells: about 6-8 squares across the part, line width scales with the cell
        const diag = bounds.getSize(new THREE.Vector3()).length();
        gridUniforms.gridMm.value = Math.max(10, diag / 7);
        gridUniforms.lineMm.value = gridUniforms.gridMm.value * 0.09;
        depthMesh = new THREE.Mesh(g, depthMat);
        depthMesh.renderOrder = 0;
        outlineMesh = new THREE.Mesh(g, outlineMat);
        outlineMesh.renderOrder = 1;
        bodyMesh = new THREE.Mesh(g, bodyMat);
        bodyMesh.renderOrder = 2;
        const eg = new THREE.EdgesGeometry(g, 30);
        edges = new THREE.LineSegments(eg, edgeMat);
        edges.renderOrder = 3;
        root.add(depthMesh, outlineMesh, bodyMesh, edges);
        disposables.push(g, eg);
        if (props.glbUrl === '/erc-fit-v2/twin.glb') {
          // Visual annotations only. Small bias towards the reference camera avoids z-fighting.
          const points = guide.segments.flat().map(p => new THREE.Vector3(
            p[0]-0.16*guide.axis[0],p[1]-0.16*guide.axis[1],p[2]-0.16*guide.axis[2]));
          const lines = new THREE.BufferGeometry().setFromPoints(points);
          const ink = new THREE.LineBasicMaterial({ color:0x64ff20, depthTest:true, depthWrite:false, transparent:true });
          traces = new THREE.LineSegments(lines, ink);
          traces.visible = false;
          traces.renderOrder = 4;
          root.add(traces);
          clipMats.push(ink);
          disposables.push(lines, ink);
        }
        propsRef.current.onReady?.({ canvas: renderer.domElement, bounds: bounds.clone() });
      },
      undefined,
      (err) => propsRef.current.onError?.(`Digital twin could not be loaded: ${(err as Error)?.message || 'network error'}`)
    );

    const pinGeom = new THREE.SphereGeometry(2.2, 16, 12);
    disposables.push(pinGeom);
    // defect circle (mm): red ring around NOK points, billboarded towards the camera, drawn over everything
    const ringGeom = new THREE.RingGeometry(1.9, 2.9, 40);   // ~6 mm circle, 1 mm line: small but visible over every overlay style
    const ringMat = new THREE.MeshBasicMaterial({ color: '#ff2d2d', side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.95 });
    disposables.push(ringGeom, ringMat);
    const camInRoot = new THREE.Quaternion();
    const pinMeshes = new Map<string, THREE.Mesh>();
    const tmpM = new THREE.Matrix4();
    const plane = new THREE.Plane();
    let frame = 0;
    let lastKey = '';

    const loop = () => {
      frame = requestAnimationFrame(loop);
      render();
    };
    const render = () => {
      const p0 = propsRef.current;
      const p = p0.poseRef?.current ? { ...p0, pose: p0.poseRef.current } : p0;
      const w = mount.clientWidth, h = mount.clientHeight;
      if (!w || !h) return;
      // render only when something visible changed (pose arrives ~10-15x/s; saves CPU/GPU and battery)
      const key = JSON.stringify([w, h, p.ercGuides, p.pose, p.K, p.dim, p.style, p.color, p.edgeColor, p.opacity, p.outlineMm, p.clip, p.pins, p.visible, !!bodyMesh, !!p.hideBodyRef?.current]);
      if (key === lastKey) return;
      lastKey = key;
      const pr = renderer.getPixelRatio();
      if (renderer.domElement.width !== Math.round(w * pr) || renderer.domElement.height !== Math.round(h * pr)) renderer.setSize(w, h, false);
      renderer.setScissorTest(false);
      renderer.clear();
      if (!p.K || !p.pose || p.visible === false || !bodyMesh) return;

      applyCalibratedProjection(camera, p.K, w, h, 1, 100000);   // far plane: up to a 24 m coach
      poseToMatrix(p.pose, tmpM);
      root.matrix.copy(tmpM);
      root.matrixWorldNeedsUpdate = true;

      // style
      const style = p.style || 'GRID';
      const color = new THREE.Color(p.color || '#2f6fe0');
      const edgeColor = new THREE.Color(p.edgeColor || '#39ff6a');
      const dimF = p.dim ? 0.45 : 1;
      bodyMat.color.copy(color);
      bodyMat.opacity = (style === 'XRAY' ? 0.15 : (p.opacity ?? 0.22)) * dimF;
      bodyMat.depthWrite = false;
      gridMat.color.copy(color);
      gridUniforms.gridOpacity.value = (p.opacity ?? 0.22) * dimF;
      gridUniforms.gridColor.value.set(p.dim ? '#ffffff' : '#22e5ff');   // cyan grid (white guide before lock)
      bodyMesh.material = style === 'GRID' ? gridMat : bodyMat;
      bodyMesh.visible = style !== 'EDGES';
      outlineMat.color.copy(edgeColor);
      outlineMat.transparent = p.dim === true;
      outlineMat.opacity = dimF;
      outlineUniform.value = p.outlineMm ?? 0.5;
      edgeMat.color.copy(edgeColor);
      edgeMat.transparent = p.dim === true;
      edgeMat.opacity = dimF;
      if (traces) {
        const alignment = p.pose[2][0]*guide.axis[0]+p.pose[2][1]*guide.axis[1]+p.pose[2][2]*guide.axis[2];
        traces.visible = !!p.ercGuides && !p.dim && !p.hideBodyRef?.current &&
          style !== 'XRAY' && alignment > Math.cos(20*Math.PI/180);
      }
      depthMesh!.visible = style !== 'XRAY';
      if (p.hideBodyRef?.current) {
        bodyMesh.visible = false;
        if (outlineMesh) outlineMesh.visible = false;
        if (edges) edges.visible = false;
      } else {
        if (outlineMesh) outlineMesh.visible = true;
        if (edges) edges.visible = true;
      }

      // pins (inspection points)
      const pins = p.pins || [];
      const seen = new Set<string>();
      for (const pin of pins) {
        seen.add(pin.id);
        let m = pinMeshes.get(pin.id);
        if (!m) {
          m = new THREE.Mesh(pinGeom, new THREE.MeshBasicMaterial());
          m.renderOrder = 4;
          pinMeshes.set(pin.id, m);
          pinsGroup.add(m);
        }
        (m.material as THREE.MeshBasicMaterial).color.set(pin.color);
        (m.material as THREE.MeshBasicMaterial).visible = !pin.ringOnly;
        m.position.set(pin.anchor[0], pin.anchor[1], pin.anchor[2]);
        m.scale.setScalar(pin.selected ? 1.7 : 1);
        let ring = m.children[0] as THREE.Mesh | undefined;
        if (pin.ring && !ring) { ring = new THREE.Mesh(ringGeom, ringMat); ring.renderOrder = 50; m.add(ring); }
        if (ring) {
          ring.visible = !!pin.ring;
          // face the camera: the camera sits at the origin looking down -Z, the twin is rotated by `root`
          camInRoot.setFromRotationMatrix(tmpM).invert();
          ring.quaternion.copy(camInRoot);
          ring.scale.setScalar(1 / (pin.selected ? 1.7 : 1));
        }
      }
      for (const [id, m] of pinMeshes) {
        if (!seen.has(id)) {
          pinsGroup.remove(m);
          (m.material as THREE.Material).dispose();
          pinMeshes.delete(id);
        }
      }

      // clipping tool
      const clip = p.clip || { mode: 'NONE', pos: 0.5, flip: false };
      if (clip.mode === 'PLANE3D') {
        const x = bounds.min.x + clip.pos * (bounds.max.x - bounds.min.x);
        plane.set(new THREE.Vector3(clip.flip ? 1 : -1, 0, 0), clip.flip ? -x : x).applyMatrix4(root.matrix);
        clipMats.forEach((mm) => { mm.clippingPlanes = [plane]; });
      } else {
        clipMats.forEach((mm) => { mm.clippingPlanes = null; });
      }
      if (clip.mode === 'V2D' || clip.mode === 'H2D') {
        renderer.setScissorTest(true);
        if (clip.mode === 'V2D') {
          const cut = clip.pos * w;
          if (clip.flip) renderer.setScissor(cut, 0, w - cut, h); else renderer.setScissor(0, 0, cut, h);
        } else {
          const cutFromTop = clip.pos * h;
          // scissor origin is bottom-left
          if (clip.flip) renderer.setScissor(0, 0, w, h - cutFromTop); else renderer.setScissor(0, h - cutFromTop, w, cutFromTop);
        }
      }
      renderer.render(scene, camera);
    };
    loop();
    if (propsRef.current.renderRef) propsRef.current.renderRef.current = render;

    const onPointer = (e: PointerEvent) => {
      const p = propsRef.current;
      if (!p.onTap || !bodyMesh || (!p.pose && !p.poseRef?.current)) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      const rc = new THREE.Raycaster();
      rc.setFromCamera(ndc, camera);
      const hit = rc.intersectObject(bodyMesh, false)[0];
      if (!hit) return;
      root.updateMatrixWorld(true);
      const local = root.worldToLocal(hit.point.clone());
      const n = hit.face ? hit.face.normal.clone().normalize() : new THREE.Vector3(0, 1, 0);
      p.onTap({ local: [local.x, local.y, local.z], normal: [n.x, n.y, n.z], screen: { x: e.clientX - rect.left, y: e.clientY - rect.top } });
    };
    renderer.domElement.addEventListener('pointerdown', onPointer);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      renderer.domElement.removeEventListener('pointerdown', onPointer);
      pinMeshes.forEach((m) => (m.material as THREE.Material).dispose());
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      mount.removeChild(renderer.domElement);
    };
  }, [props.glbUrl]);

  return <div ref={mountRef} className="absolute inset-0" style={{ pointerEvents: props.onTap ? 'auto' : 'none' }} />;
};
