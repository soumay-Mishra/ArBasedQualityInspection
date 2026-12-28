/**
 * Strict OOP Architecture for Visometry Twyn AR Quality Inspection Clone
 * Abstract Base Classes, SOLID Principles & Lifecycle Management
 */

export interface BoundingBox2D {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Vector3D {
  x: number;
  y: number;
  z: number;
}

export interface Transform3D {
  position: Vector3D;
  rotation: Vector3D; // Euler angles in degrees
  scale: Vector3D;
}

export interface TrackingResult {
  detected: boolean;
  confidence: number; // 0 to 100%
  featureLocked: string;
  centroid: { x: number; y: number }; // % of viewport (0 to 100)
  bbox: BoundingBox2D;
  rotationAngle: number; // degrees in-plane
  perspectiveScale: number;
  estimatedDistanceMm: number;
  opticalResolutionMmPx: number;
}

export interface GDandTCheckpoint {
  id: string;
  name: string;
  feature: 'CYLINDER' | 'PLANE' | 'EDGE' | 'HOLE' | 'FLANGE';
  nominalValue: string;
  tolerancePlusMm: number;
  toleranceMinusMm: number;
  measuredDeviationMm: number;
  status: 'PASS' | 'WARNING' | 'FAIL';
  position3D: [number, number, number];
}

/**
 * 1. Base Configuration Class (Safely Copied, Immutable Parent Config)
 */
export class BaseConfig {
  public readonly units: string = 'mm';
  public readonly defaultToleranceMm: number = 0.5;
  public readonly nominalCameraFocalLengthPx: number = 950.0;
  public readonly trackingConfidenceThreshold: number = 85.0;
  public readonly maxDistanceMm: number = 1000.0;
  public readonly minDistanceMm: number = 50.0;

  constructor(overrides?: Partial<BaseConfig>) {
    if (overrides) {
      Object.assign(this, overrides);
    }
  }

  public clone(): BaseConfig {
    return new BaseConfig(this);
  }
}

/**
 * 2. Abstract Base CAD Model Class
 */
export abstract class BaseCADModel {
  public abstract readonly modelId: string;
  public abstract readonly modelName: string;
  public abstract readonly category: string;
  public abstract readonly nominalDimensions: Vector3D;
  public abstract readonly checkpoints: GDandTCheckpoint[];

  public abstract getMeshGeometry(): any;
  public abstract getNominalSpanMm(): number;
  public abstract getAspectRatio(): number;

  public validateDimension(measuredMm: number, nominalMm: number, toleranceMm: number): boolean {
    return Math.abs(measuredMm - nominalMm) <= toleranceMm;
  }
}

/**
 * 3. Abstract Base Tracking Provider Class
 */
export abstract class BaseTrackingProvider {
  protected isInitialized: boolean = false;
  protected config: BaseConfig;

  constructor(config: BaseConfig) {
    this.config = config;
  }

  public abstract initialize(): Promise<boolean>;
  public abstract trackFrame(
    videoElement: HTMLVideoElement,
    canvasContext: CanvasRenderingContext2D,
    model: BaseCADModel
  ): TrackingResult;
  public abstract dispose(): void;
}

/**
 * 4. Abstract Base Inspection Engine Class
 */
export abstract class BaseInspectionEngine {
  protected config: BaseConfig;

  constructor(config: BaseConfig) {
    this.config = config;
  }

  public abstract evaluateCheckpoints(
    model: BaseCADModel,
    trackingResult: TrackingResult
  ): GDandTCheckpoint[];

  public abstract computeDeviationHeatmap(
    sourceCanvas: HTMLCanvasElement,
    model: BaseCADModel,
    transform: Transform3D
  ): ImageData;
}

/**
 * 5. Abstract Base Report Generator Class
 */
export abstract class BaseReportGenerator {
  public abstract generateReport(
    model: BaseCADModel,
    checkpoints: GDandTCheckpoint[],
    snapshotDataUrl?: string
  ): any;
}
