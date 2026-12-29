// 入口文件保持同源，COS 只加载本次构建指定且完整性匹配的文件。
export function loadResources(prefix, resources, fullFont) {
  const remote = prefix + fullFont.slice(1);
  const critical = document.getElementById('critical');
  function watchFont() {
    for (const face of document.fonts) {
      if (face.family !== 'Bang' || face.status !== 'loading' || face.unicodeRange.includes(',')) continue;
      document.fonts.removeEventListener('loading', watchFont);
      setTimeout(() => {
        if (face.status === 'loading') critical.textContent = critical.textContent.replace(remote, fullFont);
      }, 2000);
      break;
    }
  }
  document.fonts.addEventListener('loading', watchFont);
  watchFont();
  for (const { path, integrity, kind } of resources) {
    const script = kind === 'script';
    const el = document.createElement(script ? 'script' : 'link');
    if (!script) el.rel = 'stylesheet';
    const attr = script ? 'src' : 'href';
    el.integrity = integrity;
    el.crossOrigin = 'anonymous';
    el[attr] = prefix + path.slice(1);
    const timer = setTimeout(local, 2500);
    function local() {
      clearTimeout(timer);
      el.onerror = null;
      const copy = document.createElement(el.localName);
      if (!script) copy.rel = "stylesheet";
      copy.integrity = integrity;
      copy[attr] = path;
      el.replaceWith(copy);
    }
    el.onerror = local;
    el.onload = () => clearTimeout(timer);
    document.head.append(el);
  }
}
