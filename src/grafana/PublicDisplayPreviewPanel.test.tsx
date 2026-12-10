import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PanelProps } from '@grafana/data';
import { createDisplayDocument } from '../display';
import { PublicDisplayPreviewPanel } from './PublicDisplayPreviewPanel';
import type { NativeShareOptions } from './nativeShareDashboard';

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
});
