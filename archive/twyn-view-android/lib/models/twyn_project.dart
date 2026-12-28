import 'dart:convert';

class TwynProject {
  final String schemaVersion;
  final String projectId;
  final String partName;
  final String drawingNumber;
  final String units;
  final List<double> boundingBoxMm;
  final CadModelInfo cadModel;
  final EdgeSignatureInfo edgeSignature;
  final List<Viewpoint> viewpoints;
  final List<Checkpoint> checkpoints;

  TwynProject({
    required this.schemaVersion,
    required this.projectId,
    required this.partName,
    required this.drawingNumber,
    required this.units,
    required this.boundingBoxMm,
    required this.cadModel,
    required this.edgeSignature,
    required this.viewpoints,
    required this.checkpoints,
  });

  factory TwynProject.fromJson(Map<String, dynamic> json) {
    return TwynProject(
      schemaVersion: json['schema_version'] ?? '1.0.0',
      projectId: json['project_id'] ?? '',
      partName: json['part_name'] ?? '',
      drawingNumber: json['drawing_number'] ?? '',
      units: json['units'] ?? 'mm',
      boundingBoxMm: List<double>.from(json['bounding_box_mm']?.map((x) => (x as num).toDouble()) ?? []),
      cadModel: CadModelInfo.fromJson(json['cad_model'] ?? {}),
      edgeSignature: EdgeSignatureInfo.fromJson(json['edge_signature'] ?? {}),
      viewpoints: (json['viewpoints'] as List? ?? []).map((v) => Viewpoint.fromJson(v)).toList(),
      checkpoints: (json['checkpoints'] as List? ?? []).map((c) => Checkpoint.fromJson(c)).toList(),
    );
  }
}

class CadModelInfo {
  final String glbFilename;
  final int triangleCount;
  final int vertexCount;
  final String coordinateConvention;

  CadModelInfo({
    required this.glbFilename,
    required this.triangleCount,
    required this.vertexCount,
    required this.coordinateConvention,
  });

  factory CadModelInfo.fromJson(Map<String, dynamic> json) {
    return CadModelInfo(
      glbFilename: json['glb_filename'] ?? 'model.glb',
      triangleCount: json['triangle_count'] ?? 0,
      vertexCount: json['vertex_count'] ?? 0,
      coordinateConvention: json['coordinate_convention'] ?? 'Z_UP',
    );
  }
}

class EdgeSignatureInfo {
  final String wireframeGlb;
  final double dihedralThresholdDeg;
  final int edgeSegmentsCount;

  EdgeSignatureInfo({
    required this.wireframeGlb,
    required this.dihedralThresholdDeg,
    required this.edgeSegmentsCount,
  });

  factory EdgeSignatureInfo.fromJson(Map<String, dynamic> json) {
    return EdgeSignatureInfo(
      wireframeGlb: json['wireframe_glb'] ?? 'model.glb',
      dihedralThresholdDeg: (json['dihedral_threshold_deg'] ?? 28.0).toDouble(),
      edgeSegmentsCount: json['edge_segments_count'] ?? 0,
    );
  }
}

class Viewpoint {
  final String id;
  final String name;
  final List<double> cameraPosition;
  final List<double> cameraTarget;
  final String silhouetteGuideId;

  Viewpoint({
    required this.id,
    required this.name,
    required this.cameraPosition,
    required this.cameraTarget,
    required this.silhouetteGuideId,
  });

  factory Viewpoint.fromJson(Map<String, dynamic> json) {
    return Viewpoint(
      id: json['id'] ?? '',
      name: json['name'] ?? '',
      cameraPosition: List<double>.from(json['camera_position']?.map((x) => (x as num).toDouble()) ?? []),
      cameraTarget: List<double>.from(json['camera_target']?.map((x) => (x as num).toDouble()) ?? []),
      silhouetteGuideId: json['silhouette_guide_id'] ?? '',
    );
  }
}

class Checkpoint {
  final String id;
  final String featureName;
  final String type;
  final double nominalValue;
  final double upperTolerance;
  final double lowerTolerance;
  final String unit;
  final List<double> position3D;
  final bool isCritical;

  Checkpoint({
    required this.id,
    required this.featureName,
    required this.type,
    required this.nominalValue,
    required this.upperTolerance,
    required this.lowerTolerance,
    required this.unit,
    required this.position3D,
    required this.isCritical,
  });

  factory Checkpoint.fromJson(Map<String, dynamic> json) {
    return Checkpoint(
      id: json['id'] ?? '',
      featureName: json['feature_name'] ?? '',
      type: json['type'] ?? 'LINEAR',
      nominalValue: (json['nominal_value'] ?? 0.0).toDouble(),
      upperTolerance: (json['upper_tolerance'] ?? 0.0).toDouble(),
      lowerTolerance: (json['lower_tolerance'] ?? 0.0).toDouble(),
      unit: json['unit'] ?? 'mm',
      position3D: List<double>.from(json['position_3d']?.map((x) => (x as num).toDouble()) ?? []),
      isCritical: json['is_critical'] ?? true,
    );
  }
}
