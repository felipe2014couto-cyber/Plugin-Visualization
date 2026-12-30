import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const redirectSource = readFileSync('.config/pims-vision-dashboard-redirect.js', 'utf8');

async function settleRoute(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function runRoute(url: string, payload: unknown) {
  const listeners: Record<string, Array<() => void>> = {};
  const replacements: string[] = [];
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const location = {
    pathname: new URL(url).pathname,
    origin: new URL(url).origin,
    replace: (nextUrl: string) => replacements.push(nextUrl),
  };
  const history = {
    pushState: jest.fn((_data: unknown, _unused: string, nextUrl?: string | URL | null) => {
      if (nextUrl) { location.pathname = new URL(nextUrl, location.origin).pathname; }
    }),
    replaceState: jest.fn((_data: unknown, _unused: string, nextUrl?: string | URL | null) => {
      if (nextUrl) { location.pathname = new URL(nextUrl, location.origin).pathname; }
    }),
  };
  const window = {
    location,
    history,
    addEventListener: (name: string, callback: () => void) => { listeners[name] = [...(listeners[name] ?? []), callback]; },
  };
  const document = { querySelector: () => ({ getAttribute: () => '/grafana/' }) };
  const fetch = jest.fn((requestUrl: string, init?: RequestInit) => {
    requests.push({ url: requestUrl, init });
    return Promise.resolve({ ok: true, json: () => Promise.resolve(payload) });
  });
  vm.runInNewContext(redirectSource, { document, window, fetch, URL, URLSearchParams, decodeURIComponent });
  return { history, listeners, location, replacements, requests };
}

describe('Grafana dashboard app route', () => {
  it('routes a tagged 2D dashboard to the app with its UID and no 3D module', async () => {
    const result = runRoute('https://grafana.example/grafana/d/dash-2d/display', {
      dashboard: { uid: 'dash-2d', tags: ['pims-vision'], pimsVision: { elements: [] } },
    });

    await settleRoute();
    expect(result.requests[0].url).toBe('/grafana/api/dashboards/uid/dash-2d');
    expect(result.requests[0].init).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });
    expect(result.replacements).toEqual(['/grafana/a/pims-vision-app?dashboardUid=dash-2d']);
  });

  it('routes a tagged 3D dashboard directly to Visão 3D using server project metadata', async () => {
    const result = runRoute('https://grafana.example/grafana/d/dash-3d/scene', {
      dashboard: { uid: 'dash-3d', tags: ['pims-vision'], pimsVision: { vision3dProject: { scenes: [] } } },
    });

    await settleRoute();
    expect(result.replacements).toEqual(['/grafana/a/pims-vision-app?dashboardUid=dash-3d&module=vision3d']);
  });

  it('leaves ordinary Grafana dashboards and untagged records in place', async () => {
    const result = runRoute('https://grafana.example/grafana/d/other/ordinary', {
      dashboard: { uid: 'other', tags: ['operations'], pimsVision: { elements: [] } },
    });

    await settleRoute();
    expect(result.replacements).toEqual([]);
  });

  it('preserves an explicitly published native 3D operational panel', async () => {
    const result = runRoute('https://grafana.example/grafana/d/dash-native/scene', {
      dashboard: {
        uid: 'dash-native',
        tags: ['pims-vision'],
        pimsVision: { vision3dProject: { scenes: [] } },
        panels: [{ type: 'pims-display-preview-panel', options: { operational3d: { dashboardUid: 'dash-native' } } }],
      },
    });

    await settleRoute();
    expect(result.replacements).toEqual([]);
  });

  it('ignores a stale response after SPA navigation leaves the dashboard route', async () => {
    const result = runRoute('https://grafana.example/grafana/d/dash-2d/display', {
      dashboard: { uid: 'dash-2d', tags: ['pims-vision'], pimsVision: { elements: [] } },
    });
    result.history.pushState(null, '', '/grafana/a/pims-vision-app');

    await settleRoute();
    expect(result.replacements).toEqual([]);
  });
});
