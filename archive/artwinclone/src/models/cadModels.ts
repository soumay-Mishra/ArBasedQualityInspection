import { BaseCADModel, GDandTCheckpoint, Vector3D } from '../core/base';

/**
 * 1. Pandrol Rail Fastening Elastic Clip
 * Heavy railway track fastening component
 */
export class RailClipCADModel extends BaseCADModel {
  public readonly modelId = 'PRD-RAIL-CLIP-01';
  public readonly modelName = 'Pandrol e-Clip Heavy Rail Fastener';
  public readonly category = 'Railway Infrastructure';
  public readonly nominalDimensions: Vector3D = { x: 110.0, y: 135.0, z: 65.0 };

  public readonly checkpoints: GDandTCheckpoint[] = [
    {
      id: 'CP-01',
      name: 'Arch Span Height',
      feature: 'EDGE',
      nominalValue: '135.00 mm',
      tolerancePlusMm: 0.50,
      toleranceMinusMm: 0.50,
      measuredDeviationMm: 0.04,
      status: 'PASS',
      position3D: [0, 48, 0]
    },
    {
      id: 'CP-02',
      name: 'Spring Bar Diameter',
      feature: 'CYLINDER',
      nominalValue: 'Ø20.60 mm',
      tolerancePlusMm: 0.20,
      toleranceMinusMm: 0.20,
      measuredDeviationMm: 0.01,
      status: 'PASS',
      position3D: [-25, 10, 15]
    },
    {
      id: 'CP-03',
      name: 'Center Leg Alignment',
      feature: 'EDGE',
      nominalValue: 'Toe Width 32.00 mm',
      tolerancePlusMm: 0.30,
      toleranceMinusMm: 0.30,
      measuredDeviationMm: -0.02,
      status: 'PASS',
      position3D: [0, -35, 0]
    }
  ];

  public getMeshGeometry(): any {
    return { type: 'RAIL_CLIP_TUBE', barRadius: 10.0, span: 135.0 };
  }

  public getNominalSpanMm(): number {
    return 135.0;
  }

  public getAspectRatio(): number {
    return 135.0 / 110.0;
  }
}

/**
 * 3. Stainless Steel SS316 Flanged 90° Pipe Elbow
 */
export class FlangedElbowCADModel extends BaseCADModel {
  public readonly modelId = 'PRD-ELBOW-01';
  public readonly modelName = 'DN50 PN16 Flanged 90° Pipe Elbow';
  public readonly category = 'Piping & Pressure Vessels';
  public readonly nominalDimensions: Vector3D = { x: 144.0, y: 144.0, z: 120.0 };

  public readonly checkpoints: GDandTCheckpoint[] = [
    {
      id: 'CP-01',
      name: 'Flange 1 Outer Diameter',
      feature: 'FLANGE',
      nominalValue: 'Ø144.00 mm',
      tolerancePlusMm: 0.25,
      toleranceMinusMm: 0.25,
      measuredDeviationMm: 0.01,
      status: 'PASS',
      position3D: [0, 45, 0]
    },
    {
      id: 'CP-02',
      name: '8-Hole Bolt Circle PCD',
      feature: 'HOLE',
      nominalValue: 'PCD 126.00 mm (8x Ø8.4)',
      tolerancePlusMm: 0.15,
      toleranceMinusMm: 0.15,
      measuredDeviationMm: -0.02,
      status: 'PASS',
      position3D: [35, 45, 0]
    },
    {
      id: 'CP-03',
      name: '90° Elbow Bend Angle',
      feature: 'EDGE',
      nominalValue: '90.00°',
      tolerancePlusMm: 0.20,
      toleranceMinusMm: 0.20,
      measuredDeviationMm: 0.03,
      status: 'PASS',
      position3D: [0, 0, 0]
    }
  ];

  public getMeshGeometry(): any {
    return { type: 'FLANGED_ELBOW', flangeOD: 144.0, pipeRadius: 30.0 };
  }

  public getNominalSpanMm(): number {
    return 144.0;
  }

  public getAspectRatio(): number {
    return 1.0;
  }
}

/**
 * CAD Model Factory Pattern
 */
export class CADModelFactory {
  public static createModel(productCode: string): BaseCADModel {
    const code = productCode.toUpperCase();
    if (code.includes('ELBOW')) {
      return new FlangedElbowCADModel();
    }
    return new RailClipCADModel();
  }

  public static getAvailableModels(): BaseCADModel[] {
    return [
      new RailClipCADModel(),
      new FlangedElbowCADModel()
    ];
  }
}
