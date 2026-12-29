export function releaseMedia(prefix, assets = {}, doc = document) {
  const clean = (key) => String(key ?? '').replace(/^\/+/, '');
  const local = (path) => {
    const key = clean(path);
    return key ? (assets[key] ?? '/' + key) : '';
  };
  const images = new Set(
    Object.values(assets)
      .filter((url) => url.startsWith('/immutable/assets/'))
      .map((url) => url.slice(1)),
  );
  const dynamic = /^(uploads|portraits)\//;
  const failed = new Set();
  const playing = new WeakSet();

  function keyFor(raw) {
    if (!raw?.startsWith(prefix)) return '';
    const key = raw.slice(prefix.length);
    return images.has(key) || dynamic.test(key) ? key : '';
  }

  function useCopy(target) {
    if (target.tagName === 'IMG') {
      const key = keyFor(target.currentSrc || target.src);
      if (!key) {
        if (!target.src) return;
        const url=new URL(target.src,doc.baseURI);
        if (url.origin===new URL(doc.baseURI).origin && /^\/uploads\/.*\.webp$/.test(url.pathname)) {
          target.removeAttribute('srcset');
          target.src=local('assets/img/hero-main.jpg');
          target.alt='素材暂不可用';
        }
        return;
      }
      failed.add(key);
      if (target.srcset) {
        target.srcset = target.srcset.replace(/[^\s,]+/g, (value) => {
          const candidate = keyFor(value);
          return candidate ? local(candidate) : value;
        });
      }
      const source = keyFor(target.src);
      if (source) target.src = local(source);
      return;
    }
    if (target.tagName !== 'VIDEO') return;
    const key = keyFor(target.currentSrc || target.src);
    if (key) {
      failed.add(key);
      const poster = keyFor(target.poster);
      if (poster) target.poster = local(poster);
      const position = target.currentTime;
      target.src = local(key);
      if (position) target.currentTime = position;
      if (playing.has(target)) target.play();
      return;
    }
    const source = new URL(target.src, doc.baseURI);
    if (/^\/uploads\/[^/]+\.mp4$/.test(source.pathname) && source.origin === new URL(doc.baseURI).origin) {
      const message = doc.createElement('p');
      message.setAttribute('role', 'status');
      message.textContent = '暂时无法播放';
      if (target.poster && message.prepend) {
        const cover=doc.createElement('img');
        cover.className='shot';
        cover.src=target.poster;
        message.prepend(cover);
      }
      target.replaceWith(message);
    }
  }
  doc.addEventListener('error', ({ target }) => useCopy(target), true);

  const timers = new WeakMap();
  function cancel(target) {
    clearTimeout(timers.get(target));
    timers.delete(target);
  }
  function watch(target) {
    cancel(target);
    const video = target.tagName === 'VIDEO';
    const src = target.src;
    if (!keyFor(src) || (video ? target.readyState : target.complete)) return;
    timers.set(
      target,
      setTimeout(
        () => {
          timers.delete(target);
          if (!target.isConnected || target.src !== src) return;
          if (video ? target.readyState || target.buffered.length : target.naturalWidth || target.complete) return;
          useCopy(target);
        },
        video ? 6000 : 4000,
      ),
    );
  }

  if (doc.defaultView) {
    doc.addEventListener('play', ({ target }) => playing.add(target), true);
    doc.addEventListener('pause', ({ target }) => {
      if (!target.error) playing.delete(target);
    }, true);
    const { MutationObserver, IntersectionObserver } = doc.defaultView;
    const lazy = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) {
          lazy.unobserve(target);
          watch(target);
        }
      }
    });
    function track(el) {
      if (el.tagName === 'IMG' && el.loading === 'lazy') lazy.observe(el);
      else watch(el);
    }
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') track(record.target);
        for (const el of record.addedNodes) {
          if (el.matches?.('img,video')) track(el);
          el.querySelectorAll?.('img,video').forEach(track);
        }
      }
    }).observe(doc, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
    for (const event of ['load', 'progress', 'loadedmetadata', 'error']) {
      doc.addEventListener(event, ({ target }) => cancel(target), true);
    }
    doc.querySelectorAll('img,video').forEach(track);
  }

  return {
    preferred(path) {
      const sameOrigin = local(path);
      const key = sameOrigin.slice(1);
      if ((!images.has(key) && !dynamic.test(key)) || failed.has(key)) return sameOrigin;
      return prefix + key;
    },
    local,
  };
}
