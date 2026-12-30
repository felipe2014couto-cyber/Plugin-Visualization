(() => {
  const base = document.querySelector('base')?.getAttribute('href') ?? '/';
  const baseUrl = new URL(base, window.location.origin);
  const basePath = baseUrl.pathname.replace(/\/$/, '');
  let requestId = 0;

  const redirectPimsVisionDashboard = () => {
    const path = window.location.pathname;
    const relativePath = basePath && path.startsWith(`${basePath}/`)
      ? path.slice(basePath.length)
      : path;
    const match = relativePath.match(/^\/d\/([^/]+)/);
    const currentRequestId = ++requestId;
    if (!match) {
      return;
    }

    let uid;
    try {
      uid = decodeURIComponent(match[1]);
    } catch {
      return;
    }

    fetch(`${basePath}/api/dashboards/uid/${encodeURIComponent(uid)}`, {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then((response) => response.ok ? response.json() : undefined)
      .then((payload) => {
        const dashboard = payload?.dashboard;
        const currentPath = window.location.pathname;
        const currentRelativePath = basePath && currentPath.startsWith(`${basePath}/`)
          ? currentPath.slice(basePath.length)
          : currentPath;
        const currentMatch = currentRelativePath.match(/^\/d\/([^/]+)/);
        if (currentRequestId !== requestId || !currentMatch || decodeURIComponent(currentMatch[1]) !== uid) {
          return;
        }

        if (!dashboard?.tags?.includes('pims-vision') || !dashboard.pimsVision) {
          return;
        }

        const publishedOperational3d = Array.isArray(dashboard.panels) && dashboard.panels.some((panel) => {
          const operational3d = panel?.options?.operational3d;
          return panel?.type === 'pims-display-preview-panel' && operational3d?.dashboardUid === uid;
        });
        if (publishedOperational3d) {
          return;
        }

        const appUrl = new URL(`${basePath}/a/pims-vision-app`, window.location.origin);
        appUrl.searchParams.set('dashboardUid', uid);
        if (dashboard.pimsVision.vision3dProject) {
          appUrl.searchParams.set('module', 'vision3d');
        }
        window.location.replace(`${appUrl.pathname}${appUrl.search}`);
      })
      .catch(() => {});
  };

  const originalPushState = window.history.pushState;
  window.history.pushState = function (...args) {
    originalPushState.apply(this, args);
    redirectPimsVisionDashboard();
  };

  const originalReplaceState = window.history.replaceState;
  window.history.replaceState = function (...args) {
    originalReplaceState.apply(this, args);
    redirectPimsVisionDashboard();
  };

  window.addEventListener('popstate', redirectPimsVisionDashboard);
  redirectPimsVisionDashboard();
})();
