export const SPEED_OF_SOUND = 343.0;

export interface SpatialParams {
  enabled: boolean;
  azimuthDeg: number;
  elevationDeg: number;
  distanceM: number;
  headYawDeg: number;
  headPitchDeg: number;
  headRadiusCm: number;
  sourceYawDeg: number;
  directivityPct: number;
  rolloffFactor: number;
  roomReflectPct: number;
  orbitSpeedHz: number;
}

export interface SpatialPhysicsResult {
  x: number;
  y: number;
  z: number;
  distL: number;
  distR: number;
  delaySecL: number;
  delaySecR: number;
  delayMsL: number;
  delayMsR: number;
  itdMicroSec: number;
  ildDb: number;
  gainL: number;
  gainR: number;
  gainDbL: number;
  gainDbR: number;
  shadowHzL: number;
  shadowHzR: number;
  pinnaNotchHz: number;
  airCutoffHz: number;
  directivityGain: number;
  directivityCutoffHz: number;
  roomGain: number;
}

export const DEFAULT_SPATIAL_PARAMS: SpatialParams = {
  enabled: true,
  azimuthDeg: 0,
  elevationDeg: 0,
  distanceM: 2.0,
  headYawDeg: 0,
  headPitchDeg: 0,
  headRadiusCm: 8.8,
  sourceYawDeg: 180,
  directivityPct: 50,
  rolloffFactor: 1.0,
  roomReflectPct: 20,
  orbitSpeedHz: 0.35,
};

export function computeBinauralPhysics(p: SpatialParams): SpatialPhysicsResult {
  const azRad = (p.azimuthDeg * Math.PI) / 180;
  const elRad = (p.elevationDeg * Math.PI) / 180;
  const r = Math.max(0.15, p.distanceM);
  const cosEl = Math.cos(elRad);

  const x = r * cosEl * Math.sin(azRad);
  const y = r * Math.sin(elRad);
  const z = r * cosEl * Math.cos(azRad);

  const hYaw = (p.headYawDeg * Math.PI) / 180;
  const hPitch = (p.headPitchDeg * Math.PI) / 180;
  const aMeters = p.headRadiusCm / 100.0;

  const cosY = Math.cos(hYaw);
  const sinY = Math.sin(hYaw);
  const cosP = Math.cos(hPitch);
  const sinP = Math.sin(hPitch);

  const earAxisX = cosY;
  const earAxisY = 0;
  const earAxisZ = -sinY;

  const noseX = sinY * cosP;
  const noseY = sinP;
  const noseZ = cosY * cosP;

  const earLX = -aMeters * earAxisX;
  const earLY = -aMeters * earAxisY;
  const earLZ = -aMeters * earAxisZ;
  const earRX = aMeters * earAxisX;
  const earRY = aMeters * earAxisY;
  const earRZ = aMeters * earAxisZ;

  const distL = Math.max(0.05, Math.hypot(x - earLX, y - earLY, z - earLZ));
  const distR = Math.max(0.05, Math.hypot(x - earRX, y - earRY, z - earRZ));

  const srcUnitX = x / r;
  const srcUnitY = y / r;
  const srcUnitZ = z / r;
  const dotRight = Math.max(-1, Math.min(1, srcUnitX * earAxisX + srcUnitY * earAxisY + srcUnitZ * earAxisZ));
  const dotFront = Math.max(-1, Math.min(1, srcUnitX * noseX + srcUnitY * noseY + srcUnitZ * noseZ));

  // Woodworth Spherical Head Diffraction ITD
  const lateralAngle = Math.asin(dotRight);
  const absTheta = Math.abs(lateralAngle);
  const woodworthExtraSec = (aMeters / SPEED_OF_SOUND) * (absTheta + Math.sin(absTheta));

  const basePropDelaySec = Math.min(0.08, r / SPEED_OF_SOUND);
  const delaySecL =
    lateralAngle > 0
      ? basePropDelaySec + woodworthExtraSec * 0.5
      : Math.max(0.0002, basePropDelaySec - woodworthExtraSec * 0.5);
  const delaySecR =
    lateralAngle < 0
      ? basePropDelaySec + woodworthExtraSec * 0.5
      : Math.max(0.0002, basePropDelaySec - woodworthExtraSec * 0.5);
  const itdMicroSec = Math.round((delaySecL - delaySecR) * 1e6);

  // Distance attenuation & near-field ILD
  const refD = 1.0;
  const distAtten = refD / (refD + p.rolloffFactor * Math.max(0, r - refD));
  const nearFieldFactor = Math.min(2.2, 1.0 + 0.55 / Math.max(0.18, r));
  const gainL = distAtten * Math.max(0.08, Math.min(1.6, 1.0 - dotRight * 0.42 * nearFieldFactor));
  const gainR = distAtten * Math.max(0.08, Math.min(1.6, 1.0 + dotRight * 0.42 * nearFieldFactor));

  // Cranial shadow low-pass filter per ear
  const rearShadow = dotFront < 0 ? 0.62 + 0.38 * (1 + dotFront) : 1.0;
  const shadowFactorL = dotRight > 0 ? Math.pow(1 - dotRight * 0.82, 1.7) : 1.0;
  const shadowFactorR = dotRight < 0 ? Math.pow(1 + dotRight * 0.82, 1.7) : 1.0;
  const headSizeScale = 8.8 / Math.max(5.0, p.headRadiusCm);
  const shadowHzL = Math.round(
    Math.max(650, Math.min(18500, (900 + 17100 * shadowFactorL) * rearShadow * headSizeScale))
  );
  const shadowHzR = Math.round(
    Math.max(650, Math.min(18500, (900 + 17100 * shadowFactorR) * rearShadow * headSizeScale))
  );

  // Pinna elevation notch & air absorption
  const elevNorm = (p.elevationDeg + 90) / 180;
  const pinnaNotchHz = Math.round(5800 + elevNorm * 5700);
  const airCutoffHz = Math.round(
    Math.max(1800, 19500 * Math.exp(-0.048 * r * Math.max(0.2, p.rolloffFactor)))
  );

  // Polar directivity
  const srcYawRad = (p.sourceYawDeg * Math.PI) / 180;
  const srcDirX = Math.sin(srcYawRad);
  const srcDirZ = Math.cos(srcYawRad);
  const cosIncidence = Math.max(-1, Math.min(1, -srcUnitX * srcDirX + -srcUnitZ * srcDirZ));
  const alpha = p.directivityPct / 100;
  const directivityGain = Math.abs(1 - alpha + alpha * cosIncidence);
  const directivityCutoffHz = Math.round(1400 + 17000 * Math.pow(directivityGain, 0.7));

  const ildDb = 20 * Math.log10((gainR + 1e-5) / (gainL + 1e-5));
  const gainDbL = 20 * Math.log10(Math.max(1e-4, gainL * directivityGain));
  const gainDbR = 20 * Math.log10(Math.max(1e-4, gainR * directivityGain));
  const roomGain = (p.roomReflectPct / 100) * 0.45 * distAtten;

  return {
    x,
    y,
    z,
    distL,
    distR,
    delaySecL,
    delaySecR,
    delayMsL: delaySecL * 1000,
    delayMsR: delaySecR * 1000,
    itdMicroSec,
    ildDb,
    gainL,
    gainR,
    gainDbL,
    gainDbR,
    shadowHzL,
    shadowHzR,
    pinnaNotchHz,
    airCutoffHz,
    directivityGain,
    directivityCutoffHz,
    roomGain,
  };
}
