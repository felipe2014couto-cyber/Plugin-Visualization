export type GraphicsQualityProfile = 'automatic' | 'economy' | 'balanced' | 'high';

export const GRAPHICS_QUALITY_PROFILES: Record<GraphicsQualityProfile, { pixelRatio: number; maxFps: number; shadows: boolean }> = {
  automatic: { pixelRatio: 1.5, maxFps: 60, shadows: false },
  economy: { pixelRatio: 0.75, maxFps: 30, shadows: false },
  balanced: { pixelRatio: 1, maxFps: 45, shadows: false },
  high: { pixelRatio: 1.5, maxFps: 60, shadows: true },
};
