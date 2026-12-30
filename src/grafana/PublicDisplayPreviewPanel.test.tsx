import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PanelProps } from '@grafana/data';
import { createDisplayDocument } from '../display';
import { PublicDisplayPreviewPanel } from './PublicDisplayPreviewPanel';
import type { NativeShareOptions } from './nativeShareDashboard';
import { createSceneProject } from '../vision3d/scene/SceneProject';
import { createEmptyScene } from '../vision3d/scene/SceneDocument';

jest.mock('@grafana/runtime', () => ({
  getAppEvents: () => ({ publish: jest.fn() }),
  locationService: { getSearch: () => new URLSearchParams(), partial: jest.fn() },
  RefreshEvent: jest.fn(),
}));
jest.mock('../display/components/DisplayEditor/DisplaySurface', () => ({
  DisplaySurface: ({ fitToContainer }: { fitToContainer?: boolean }) => <svg data-testid="display-surface" data-fit={String(fitToContainer)} />,
}));
jest.mock('../components/TimeRangeBar/TimeRangeBar', () => ({
  TimeRangeBar: () => <div data-testid="public-time-bar">Tempo</div>,
}));
jest.mock('../vision3d/components/OperationalSceneViewer', () => ({
  OperationalSceneViewer: ({ dashboardUid, historicalAt, historicalFrom }: { dashboardUid: string; historicalAt: number; historicalFrom: number }) => <div data-testid="operational-scene-viewer" data-dashboard-uid={dashboardUid} data-at={historicalAt} data-from={historicalFrom} />,
}));

describe('PublicDisplayPreviewPanel layout', () => {
  it('keeps presentation controls above a fitted display and the time bar below it in both themes', () => {
    const props = {
      data: { series: [] },
      options: { display: createDisplayDocument({ name: 'Display público' }), refIds: {} },
      timeRange: { from: { valueOf: () => 1000 }, to: { valueOf: () => 2000 }, raw: { from: 'now-1h', to: 'now' } },
    } as unknown as PanelProps<NativeShareOptions>;
    render(<PublicDisplayPreviewPanel {...props} />);
    const panel = screen.getByTestId('public-display-preview-panel');
    expect(panel).toHaveAttribute('data-display-theme', 'dark');
    expect(within(panel).getByRole('button', { name: 'Apresentação' })).toBeInTheDocument();
    expect(screen.getByTestId('display-surface')).toHaveAttribute('data-fit', 'true');
    expect(panel.lastElementChild).toBe(screen.getByTestId('public-time-bar'));
    fireEvent.click(within(panel).getByRole('button', { name: 'Claro' }));
    expect(panel).toHaveAttribute('data-display-theme', 'light');
    fireEvent.click(within(panel).getByRole('button', { name: 'Escuro' }));
    expect(panel).toHaveAttribute('data-display-theme', 'dark');
  });

  it('renders its own presentation surface above the public dashboard without changing Grafana elements', () => {
    const previousPath = window.location.pathname + window.location.search;
    window.history.replaceState(null, '', '/public-dashboards/test-token?kiosk=1&autofitpanels=true');
    const props = {
      data: { series: [] },
      options: { display: createDisplayDocument({ name: 'Display público' }), refIds: {} },
      timeRange: { from: { valueOf: () => 1000 }, to: { valueOf: () => 2000 }, raw: { from: 'now-1h', to: 'now' } },
    } as unknown as PanelProps<NativeShareOptions>;
    const { unmount } = render(<PublicDisplayPreviewPanel {...props} />);
    const panel = screen.getByTestId('public-display-preview-panel');
    expect(panel.parentElement).toBe(window.document.body);
    expect(within(panel).getByRole('button', { name: 'Sair da apresentação' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(panel).getByRole('button', { name: 'Sair da apresentação' }));
    expect(within(screen.getByTestId('public-display-preview-panel')).getByRole('button', { name: 'Apresentação' })).toHaveAttribute('aria-pressed', 'false');
    unmount();
    window.history.replaceState(null, '', previousPath);
  });

  it('routes 3D dashboard options to the read-only scene viewer with Grafana time bounds', () => {
    const props = {
      data: { series: [] },
      options: {
        display: createDisplayDocument({ name: 'Projeto 3D' }),
        refIds: {},
        operational3d: { dashboardUid: 'dashboard-3d', project: createSceneProject(createEmptyScene()) },
      },
      timeRange: { from: { valueOf: () => 1000 }, to: { valueOf: () => 9000 }, raw: { from: 'now-8h', to: 'now' } },
    } as unknown as PanelProps<NativeShareOptions>;
    render(<PublicDisplayPreviewPanel {...props} />);
    expect(screen.getByTestId('operational-scene-viewer')).toHaveAttribute('data-dashboard-uid', 'dashboard-3d');
    expect(screen.getByTestId('operational-scene-viewer')).toHaveAttribute('data-at', '9000');
    expect(screen.getByTestId('operational-scene-viewer')).toHaveAttribute('data-from', '1000');
    expect(screen.queryByTestId('display-surface')).toBeNull();
  });
});
