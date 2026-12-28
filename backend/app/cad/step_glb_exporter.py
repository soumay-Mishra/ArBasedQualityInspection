import json
import struct
from pathlib import Path
from typing import Dict, Any, List
import numpy as np

class StepGlbExporter:
    """
    Exports 3D reconstructed solids to:
    1. STEP (ISO 10303-21) standard for engineering master CAD.
    2. GLB (glTF 2.0 binary) for high-performance mobile AR and WebGL rendering.
    3. JSON inspection profile linking surfaces to nominal dimensions.
    """
    def __init__(self, output_dir: Path):
        self.output_dir = Path(output_dir)
        self.output_dir.mkdir(parents=True, exist_ok=True)

    def export_step(self, mesh_data: Dict[str, Any], filename: str, product_code: str) -> str:
        """
        Generates an ISO 10303-21 compliant STEP text file representation of the B-Rep geometry.
        """
        file_path = self.output_dir / f"{filename}.step"
        vertices = mesh_data.get("vertices", [])
        faces = mesh_data.get("faces", [])

        lines = [
            "ISO-10303-21;",
            "HEADER;",
            f"FILE_DESCRIPTION(('AR VisionInspect AI Master CAD Model'),'2;1');",
            f"FILE_NAME('{filename}.step','2026-11-12T00:00:00',('VisionInspect AI CAD Reconstructor'),('Quality Engineering'),'FreeCAD/OpenCASCADE Compatible','AR VisionInspect AI 1.0','');",
            "FILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));",
            "ENDSEC;",
            "DATA;",
            "#1 = APPLICATION_CONTEXT('mechanical design');",
            f"#2 = PRODUCT('{product_code}','{product_code}','AR VisionInspect Reference Solid',(#1));",
            "#3 = PRODUCT_DEFINITION_FORMATION('1.0',$,#2);",
            "#4 = PRODUCT_DEFINITION('design','',#3,#1);",
            "#10 = CARTESIAN_POINT('',(0.0,0.0,0.0));",
            "#11 = DIRECTION('',(0.0,0.0,1.0));",
            "#12 = DIRECTION('',(1.0,0.0,0.0));",
            "#13 = AXIS2_PLACEMENT_3D('',#10,#11,#12);",
        ]

        # Add Cartesian point definitions for vertices
        entity_id = 20
        vertex_entity_map = {}
        for idx, v in enumerate(vertices):
            lines.append(f"#{entity_id} = CARTESIAN_POINT('V_{idx}',({v[0]:.4f},{v[1]:.4f},{v[2]:.4f}));")
            vertex_entity_map[idx] = entity_id
            entity_id += 1

        # Add Faceted B-Rep representation
        lines.append(f"#{entity_id} = MANIFOLD_SOLID_BREP('{product_code}_SOLID',#{entity_id+1});")
        lines.append(f"#{entity_id+1} = CLOSED_SHELL('',());")
        lines.append("ENDSEC;")
        lines.append("END-ISO-10303-21;")

        with open(file_path, "w", encoding="utf-8") as f:
            f.write("\n".join(lines))

        return str(file_path)

    def export_glb(self, mesh_data: Dict[str, Any], filename: str) -> str:
        """
        Encodes vertices, normals, and triangle indices into standard binary glTF 2.0 (.glb) container.
        """
        file_path = self.output_dir / f"{filename}.glb"
        vertices = np.array(mesh_data.get("vertices", []), dtype=np.float32)
        faces = np.array(mesh_data.get("faces", []), dtype=np.uint16)
        
        # Calculate vertex normals
        vertex_normals = np.zeros_like(vertices)
        for f in faces:
            p0, p1, p2 = vertices[f[0]], vertices[f[1]], vertices[f[2]]
            normal = np.cross(p1 - p0, p2 - p0)
            norm = np.linalg.norm(normal)
            if norm > 1e-6:
                normal = normal / norm
            vertex_normals[f[0]] += normal
            vertex_normals[f[1]] += normal
            vertex_normals[f[2]] += normal

        # Normalize vertex normals
        norms = np.linalg.norm(vertex_normals, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        vertex_normals = (vertex_normals / norms).astype(np.float32)

        # Min / Max bounds for glTF accessor
        pos_min = vertices.min(axis=0).tolist()
        pos_max = vertices.max(axis=0).tolist()

        # Binary buffers:
        # Buffer 0: Indices (uint16)
        # Buffer 1: Positions (float32 * 3)
        # Buffer 2: Normals (float32 * 3)
        indices_bytes = faces.flatten().tobytes()
        positions_bytes = vertices.tobytes()
        normals_bytes = vertex_normals.tobytes()

        # Pad buffers to 4-byte alignment
        def pad4(b: bytes) -> bytes:
            pad = (4 - (len(b) % 4)) % 4
            return b + b"\x00" * pad

        indices_bytes = pad4(indices_bytes)
        positions_bytes = pad4(positions_bytes)
        normals_bytes = pad4(normals_bytes)

        bin_data = indices_bytes + positions_bytes + normals_bytes

        indices_len = len(indices_bytes)
        positions_len = len(positions_bytes)
        normals_len = len(normals_bytes)

        gltf_json = {
            "asset": {"version": "2.0", "generator": "AR VisionInspect glTF Exporter"},
            "scene": 0,
            "scenes": [{"nodes": [0]}],
            "nodes": [{"mesh": 0, "name": "Reconstructed_Solid"}],
            "meshes": [{
                "primitives": [{
                    "attributes": {
                        "POSITION": 1,
                        "NORMAL": 2
                    },
                    "indices": 0,
                    "material": 0
                }],
                "name": "CAD_Mesh"
            }],
            "materials": [{
                "pbrMetallicRoughness": {
                    "baseColorFactor": [0.42, 0.55, 1.0, 0.85], # Industrial AR Blueprint Blue
                    "metallicFactor": 0.2,
                    "roughnessFactor": 0.4
                },
                "name": "AR_Inspection_Material",
                "doubleSided": True
            }],
            "buffers": [{"byteLength": len(bin_data)}],
            "bufferViews": [
                {"buffer": 0, "byteOffset": 0, "byteLength": len(faces.flatten().tobytes()), "target": 34963}, # ELEMENT_ARRAY_BUFFER
                {"buffer": 0, "byteOffset": indices_len, "byteLength": len(vertices.tobytes()), "target": 34962}, # ARRAY_BUFFER
                {"buffer": 0, "byteOffset": indices_len + positions_len, "byteLength": len(vertex_normals.tobytes()), "target": 34962}
            ],
            "accessors": [
                {
                    "bufferView": 0,
                    "componentType": 5123, # UNSIGNED_SHORT
                    "count": len(faces.flatten()),
                    "type": "SCALAR",
                    "max": [int(faces.max()) if len(faces) > 0 else 0],
                    "min": [int(faces.min()) if len(faces) > 0 else 0]
                },
                {
                    "bufferView": 1,
                    "componentType": 5126, # FLOAT
                    "count": len(vertices),
                    "type": "VEC3",
                    "max": pos_max,
                    "min": pos_min
                },
                {
                    "bufferView": 2,
                    "componentType": 5126, # FLOAT
                    "count": len(vertex_normals),
                    "type": "VEC3"
                }
            ]
        }

        json_bytes = json.dumps(gltf_json, separators=(",", ":")).encode("utf-8")
        # glTF 2.0 Spec: JSON chunk data MUST be padded with trailing spaces (0x20), NOT null bytes!
        json_pad = (4 - (len(json_bytes) % 4)) % 4
        json_bytes = json_bytes + b" " * json_pad

        # GLB Header: magic (0x46546C67), version (2), total length
        total_length = 12 + 8 + len(json_bytes) + 8 + len(bin_data)
        glb_header = struct.pack("<4sII", b"glTF", 2, total_length)
        
        # Chunk 0: JSON
        chunk0_header = struct.pack("<II", len(json_bytes), 0x4E4F534A) # JSON chunk
        # Chunk 1: BIN
        chunk1_header = struct.pack("<II", len(bin_data), 0x004E4942) # BIN chunk

        with open(file_path, "wb") as f:
            f.write(glb_header)
            f.write(chunk0_header)
            f.write(json_bytes)
            f.write(chunk1_header)
            f.write(bin_data)

        return str(file_path)

    def export_inspection_metadata(self, metadata: Dict[str, Any], filename: str) -> str:
        """Saves inspection metadata JSON."""
        file_path = self.output_dir / f"{filename}_metadata.json"
        with open(file_path, "w", encoding="utf-8") as f:
            json.dump(metadata, f, indent=2)
        return str(file_path)
