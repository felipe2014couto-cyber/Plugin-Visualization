// Runs inside the sandboxed iframe, where the unscaled content can be measured.
export const programmingFitStyle = `
html, body {
  width: 100%;
  height: 100%;
  overflow: hidden !important;
  scrollbar-width: none;
}
body { margin: 0; }
#pims-programming-content {
  display: flow-root;
  position: relative;
  width: max-content;
  transform-origin: top left;
}
#pims-programming-content[data-viewport-layout] {
  width: 100%;
  height: 100%;
}
#pims-programming-content::-webkit-scrollbar,
#pims-programming-content *::-webkit-scrollbar {
  display: none;
}
`;

export const programmingFitScript = `
(() => {
  const content = document.getElementById('pims-programming-content');
  const viewport = document.documentElement;
  let animationFrame = 0;

  function fit() {
    animationFrame = 0;
    const children = Array.from(content.children).filter((child) => {
      return !['SCRIPT', 'STYLE', 'TEMPLATE'].includes(child.tagName) && getComputedStyle(child).display !== 'none';
    });
    // Existing panels can take up the viewport with an absolute root.
    const viewportLayout = children.length > 0 && children.every((child) => {
      const position = getComputedStyle(child).position;
      return position === 'absolute' || position === 'fixed';
    }) && !Array.from(content.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    content.toggleAttribute('data-viewport-layout', viewportLayout);

    const width = Math.max(content.offsetWidth, content.scrollWidth);
    const height = Math.max(content.offsetHeight, content.scrollHeight);
    const scale = width && height && viewport.clientWidth && viewport.clientHeight
      ? Math.min(viewport.clientWidth / width, viewport.clientHeight / height)
      : 1;
    const transform = 'scale(' + scale + ')';
    if (content.style.transform !== transform) {
      content.style.transform = transform;
    }
  }

  function scheduleFit() {
    if (!animationFrame) {
      animationFrame = requestAnimationFrame(fit);
    }
  }

  const resizeObserver = new ResizeObserver(scheduleFit);
  resizeObserver.observe(content);
  resizeObserver.observe(viewport);
  const mutationObserver = new MutationObserver((mutations) => {
    if (mutations.some((mutation) => mutation.target !== content || mutation.type !== 'attributes')) {
      scheduleFit();
    }
  });
  mutationObserver.observe(content, { childList: true, subtree: true, attributes: true, characterData: true });
  window.addEventListener('resize', scheduleFit);
  document.addEventListener('load', scheduleFit, true);
  document.fonts?.ready.then(scheduleFit);
  fit();
})();
`;
