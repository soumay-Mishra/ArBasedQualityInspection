import { describe, expect, it } from 'vitest';
import { canMeasure, displayCamera, plausible, rigid } from './inspectionGuard';
import { RegistrationController } from './registration';
import { poseFromViewpoint, TrackResult } from './modelTracker';

const pose = poseFromViewpoint(35,48,300,[54.6,34,-7]);
const fit: TrackResult = { pose, extent:.55, inView:1, inlierRatio:.9, coverage:.9, rmsPx:.5, rmsMm:.4,
  silIoU:.94, region:.7, peak:.3, samples:[], converged:true };

describe('inspection safeguards', () => {
  it('maps the centred preview crop and preserves principal point offsets', () => {
    expect(displayCamera({width:640,height:480,fx:500,fy:510,cx:325,cy:235},360,960))
      .toEqual({width:360,height:960,fx:1000,fy:1020,cx:190,cy:470});
  });
  it('does not let a nearby guide override the size limit', () => {
    const ctrl = new RegistrationController(pose);
    for(let i=0;i<10;i++) expect(ctrl.update({...fit,extent:.96},i*100).state).toBe('NOT_TRACKED');
  });
  it('rejects clipped tracking and recovers when the clip returns', () => {
    const ctrl = new RegistrationController(pose);
    for(let i=0;i<6;i++) ctrl.update(fit,i*100);
    expect(ctrl.currentState).toBe('TRACKING_GOOD');
    expect(ctrl.update({...fit,inView:.28},700).state).toBe('DEGRADED');
    expect(ctrl.update(fit,800).state).toBe('TRACKING_GOOD');
  });
  it('rejects scaled, reflected and nonfinite matrices', () => {
    for (const v of [-1,2,NaN]) expect(rigid([[v,0,0,0],[0,1,0,0],[0,0,1,300],[0,0,0,1]])).toBe(false);
    expect(plausible({...fit,extent:NaN},false)).toBe(false);
    expect(plausible({...fit,coverage:NaN},false)).toBe(false);
  });
  it('rejects stale, uncalibrated or degraded measurements', () => {
    expect(canMeasure('SCREENING','TRACKING_GOOD',1)).toBe(false);
    expect(canMeasure('CALIBRATED','TRACKING_GOOD',1600)).toBe(false);
    expect(canMeasure('CALIBRATED','DEGRADED',10)).toBe(false);
    expect(canMeasure('CALIBRATED','TRACKING_GOOD',10)).toBe(true);
  });
});
