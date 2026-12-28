export type VerificationStatus = 'UNVERIFIED' | 'ENGINEER_CORRECTED' | 'VERIFIED';
export type FeatureType = 'LINEAR' | 'DIAMETER' | 'RADIUS' | 'ANGULAR' | 'PITCH' | 'FLATNESS' | 'PARALLELISM' | 'PERPENDICULARITY' | 'CIRCULARITY';
export type DefectClass = 'SCRATCH' | 'CRACK' | 'DENT' | 'CORROSION' | 'CHIPPING' | 'MISSING_MATERIAL' | 'SURFACE_DEFORMATION' | 'DISCOLORATION' | 'UNKNOWN_ANOMALY';
export type InspectionDecision = 'PASS' | 'FAIL' | 'UNCERTAIN';
export type RegistrationMode = 'MARKER_ARUCO' | 'MARKER_APRILTAG' | 'MARKERLESS_CAD_EDGE';

export interface InspectionFeature {
  id?: number;
  product_id?: number;
  feature_name: string;
  feature_type: FeatureType;
  nominal_value_mm: number;
  upper_tolerance_mm: number;
  lower_tolerance_mm: number;
  cad_datum?: string;
  cad_anchor_point?: number[];
  direction_vector?: number[];
  is_critical: boolean;
}

export interface Product {
  id: number;
  product_code: string;
  name: string;
  category: string;
  description?: string;
  active_cad_version: string;
  step_file_path?: string;
  glb_file_path?: string;
  drawing_file_path?: string;
  verification_status: VerificationStatus;
  verified_by?: string;
  verified_at?: string;
  inspection_features: InspectionFeature[];
}

export interface ExtractedDimension {
  feature_name: string;
  nominal_value_mm: number;
  upper_tolerance_mm: number;
  lower_tolerance_mm: number;
  feature_type: FeatureType;
  view: string;
  raw_ocr_text: string;
  confidence: number;
  is_ambiguous?: boolean;
  ambiguity_reason?: string;
}

export interface CADReconstructionProposal {
  proposal_uid: string;
  source_drawing_path: string;
  extracted_views: string[];
  detected_primitives_count: number;
  extracted_dimensions: ExtractedDimension[];
  missing_constraints: string[];
  is_complete: boolean;
  reconstruction_confidence: number;
  proposed_step_path?: string;
  proposed_glb_path?: string;
  verification_status: VerificationStatus;
}

export interface DefectDetection {
  id?: number;
  defect_class: DefectClass;
  confidence: number;
  length_mm: number;
  width_mm: number;
  depth_mm?: number;
  is_target_spec_violation: boolean;
  pixel_polygon?: number[][];
  camera_coords_3d?: number[];
  cad_surface_coords_3d?: number[];
  cad_surface_name?: string;
  severity: 'CRITICAL' | 'MAJOR' | 'MINOR';
}

export interface DimensionalMeasurement {
  id?: number;
  feature_name: string;
  feature_type: string;
  nominal_mm: number;
  actual_mm: number;
  deviation_mm: number;
  upper_tolerance_mm: number;
  lower_tolerance_mm: number;
  expanded_uncertainty_u_mm: number;
  coverage_factor_k: number;
  decision: InspectionDecision;
  measurement_source: string;
}

export interface InspectionSession {
  id: number;
  session_uid: string;
  product_id: number;
  product_code?: string;
  operator_name: string;
  device_model: string;
  registration_mode: RegistrationMode;
  registration_confidence: number;
  reprojection_error_px?: number;
  optical_resolution_mm_per_px: number;
  resolves_target_defect_0_5mm: boolean;
  overall_decision: InspectionDecision;
  decision_rationale?: string;
  created_at: string;
  defects: DefectDetection[];
  measurements: DimensionalMeasurement[];
}

export interface DashboardKPIs {
  total_products: number;
  verified_products: number;
  total_inspections: number;
  passed_inspections: number;
  failed_inspections: number;
  uncertain_inspections: number;
  pass_rate_percentage: number;
  defect_distribution: Record<string, number>;
  recent_activity: {
    session_uid: string;
    product_code: string;
    operator_name: string;
    decision: InspectionDecision;
    created_at: string;
    defects_count: number;
    measurements_count: number;
  }[];
}

export interface OpticalMetrics {
  optical_resolution_mm_per_px: number;
  pixels_on_0_5mm_target: number;
  resolves_target_defect_0_5mm: boolean;
  estimated_resolves_target_defect_0_5mm?: boolean;
  laplacian_sharpness: number;
  average_brightness: number;
  working_distance_mm: number;
  auto_detected_distance_mm?: number;
  scale_invariant_tracking?: boolean;
}

export interface FrameDefectItem {
  defect_id: string;
  defect_class: DefectClass;
  confidence: number;
  length_mm: number;
  width_mm: number;
  depth_mm?: number;
  is_target_spec_violation: boolean;
  severity: 'CRITICAL' | 'MAJOR' | 'MINOR';
  bounding_box: number[];
  centroid_px: number[];
  pixel_polygon: number[][];
  cad_surface_name?: string;
}

export interface FrameInspectionResult {
  status: string;
  session_uid: string;
  product_code: string;
  product_name: string;
  frame_url: string;
  frame_width?: number;
  frame_height?: number;
  timestamp: string;
  optical_metrics: OpticalMetrics;
  overall_decision: InspectionDecision;
  decision_rationale: string;
  workpiece_bounding_box?: number[] | null;
  defects: FrameDefectItem[];
  defects_count: number;
  critical_defects_count: number;
  measurements: DimensionalMeasurement[];
  measurements_count: number;
}

export type ARTrackingState =
  | 'IDLE'
  | 'CAD_SELECTED'
  | 'CAMERA_INITIALIZING'
  | 'SEARCHING_FOR_GEOMETRY'
  | 'CANDIDATE_MATCH_FOUND'
  | 'POSE_ESTIMATING'
  | 'ALIGNMENT_VALIDATING'
  | 'ALIGNED'
  | 'TRACKING'
  | 'TRACKING_DEGRADED'
  | 'RELOCALIZING'
  | 'TRACKING_LOST'
  | 'UNSUPPORTED_MATCH';

export interface PoseEstimationResult {
  status: string;
  tracking_state: ARTrackingState;
  is_aligned?: boolean;
  operator_guidance: string;
  confidence: number;
  num_inliers: number;
  reprojection_error_px: number;
  error?: string;
  pose_matrix_4x4?: number[][];
  euler_angles_deg?: { roll: number; pitch: number; yaw: number };
  translation_mm?: number[];
  overlay_image_base64?: string;
  cad_feature_count?: number;
}

export interface SpatialDefectAnnotation {
  annotation_uid?: string;
  defect_id?: string;
  product_code?: string;
  defect_class: string;
  severity: 'CRITICAL' | 'MAJOR' | 'MINOR' | string;
  description?: string;
  inspector_id?: string;
  cad_point_3d?: number[];
  cad_surface_point_mm?: number[];
  normal_vector?: number[];
  cad_surface_normal?: number[];
  mesh_component_id?: string;
  face_index?: number;
  image_evidence_url?: string;
  created_at?: string;
  length_mm?: number;
  width_mm?: number;
}


/** The single supported part: RDSO/T-5919 Elastic Rail Clip MK-V digital twin. */
export const TWIN_PRODUCT_CODE = 'ERC-SOLIDWORKS-ECLIP';

export interface TwinManifest {
  product_code: string;
  name: string;
  drawing: string;
  drawing_file: string;
  units: 'mm';
  coordinate_system: 'right_handed_y_up';
  frame: string;
  files: Record<string, string>;
  urls: { glb: string; edges: string; tracking_model: string };
  bbox_mm: { min: [number, number, number]; max: [number, number, number]; extents: [number, number, number]; source: string };
  bar_diameter_mm: number;
  leg_diameter_mm: number;
  revision: string;
  status: string;
}

export interface TwinFeature {
  id: string;
  name: string;
  type: 'DIAMETER' | 'LINEAR';
  nominal_mm: number;
  tol_upper_mm: number;
  tol_lower_mm: number;
  tol_source: 'T-5919' | 'T-5919 Note 3' | 'PROVISIONAL';
  anchor_mm: [number, number, number];
  axis: [number, number, number];
  measure: Record<string, unknown>;
  critical: boolean;
  drawing_view: string;
  note?: string;
}

export interface TwinFeatureSet {
  product_code: string;
  drawing: string;
  units: 'mm';
  tolerance_policy: string;
  features: TwinFeature[];
}

export interface TwinValidationCheck {
  expected: number;
  measured: number;
  deviation: number;
  tolerance: number;
  pass: boolean;
}

export interface TwinValidation {
  generated_at: string;
  all_pass: boolean;
  checks: Record<string, TwinValidationCheck>;
  feasibility: Record<string, { measured: number; required_min: number; pass: boolean }>;
  mesh: { vertices: number; faces: number; watertight: boolean; volume_mm3: number };
  overlay_url: string | null;
  overlay: Record<string, { outline_to_ink_mm?: { median: number; p90: number; max: number } } | string> | null;
}

export interface CalibrationRecord {
  device_key: string;
  image_width: number;
  image_height: number;
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  dist_coeffs: number[];
  rms_error_px: number;
  num_views: number;
  accepted: boolean;
  metrology_grade: 'CALIBRATED' | 'SCREENING';
  method?: string;
}

export interface CalibrationFrameResult {
  accepted: boolean;
  corners: number;
  views: number;
  total_corners: number;
  min_views: number;
  coverage_3x3: number[][];
  hint: string | null;
}

// ------------------------------------------------------------------ AR inspection workflow (/ar)
export type Classification = 'NEUTRAL' | 'NOK' | 'OK';

export interface ARViewpoint {
  azimuth_deg: number;
  elevation_deg: number;
  distance_mm: number;
  roll_deg: number;
  target_mm: [number, number, number];
}

export interface ARStep { uid?: string; order?: number; name: string; description?: string | null; feature_refs: string[]; }

export interface ARProject {
  uid: string;
  product_code: string;
  name: string;
  description: string | null;
  part_class: string | null;
  initial_viewpoint: ARViewpoint | null;
  matching_threshold: number;
  overlay_color: string;
  revision: number;
  published: boolean;
  created_at: string | null;
  updated_at: string | null;
  steps: ARStep[];
  session_count: number;
}

export interface FeatureMeasurement {
  feature_id: string;
  feature_name: string;
  nominal_mm: number;
  tol_upper_mm: number;
  tol_lower_mm: number;
  tol_source: string;
  actual_mm: number | null;
  deviation_mm: number | null;
  expanded_uncertainty_u_mm: number | null;
  decision: 'PASS' | 'FAIL' | 'UNCERTAIN' | 'UNMEASURED';
  stations: number;
  keyframes?: number;
  reason?: string;
  note?: string;
}

export interface ARCaptureRec { uid: string; url: string; notes: string | null; created_at: string | null; }

export interface ARPointRec {
  uid: string;
  step_index: number | null;
  title: string;
  part_reference: string | null;
  notes: string | null;
  classification: Classification;
  deviation_characteristic: string | null;
  deviation_xyz_mm: (number | null)[] | null;
  anchor_mm: [number, number, number] | null;
  normal: [number, number, number] | null;
  source: 'MANUAL' | 'AUTO_MEASUREMENT';
  measurement: FeatureMeasurement | null;
  captures: ARCaptureRec[];
  created_at: string | null;
}

export interface ARSessionRec {
  uid: string;
  project_uid: string;
  name: string;
  author: string | null;
  inspector: string | null;
  status: 'OPEN' | 'PAUSED' | 'FINISHED';
  project_revision: number;
  current_step: number;
  completed_steps: number[];
  step_count: number;
  calibration_key: string | null;
  metrology_grade: 'CALIBRATED' | 'SCREENING';
  started_at: string | null;
  ended_at: string | null;
  duration_s: number;
  counts: Record<Classification, number>;
  points?: ARPointRec[];
  keyframes?: number;
}

export interface KeyframeResponse {
  keyframe: string;
  results: FeatureMeasurement[];
  fused: FeatureMeasurement[];
  session: ARSessionRec;
}
