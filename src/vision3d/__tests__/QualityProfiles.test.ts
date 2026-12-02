import { GRAPHICS_QUALITY_PROFILES } from '../engine/GraphicsQuality';

describe('vision3d graphics quality profiles', () => {
  it('provides four bounded profiles without changing scene or data settings', () => {
    expect(Object.keys(GRAPHICS_QUALITY_PROFILES).sort()).toEqual(['automatic','balanced','economy','high']);
    expect(GRAPHICS_QUALITY_PROFILES.economy).toEqual({ pixelRatio: 0.75, maxFps: 30, shadows: false });
    expect(GRAPHICS_QUALITY_PROFILES.balanced.maxFps).toBeLessThan(GRAPHICS_QUALITY_PROFILES.high.maxFps);
    expect(GRAPHICS_QUALITY_PROFILES.automatic.pixelRatio).toBeGreaterThan(0);
  });
});
