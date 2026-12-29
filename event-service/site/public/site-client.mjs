import { firstDelay, reconnectDelay } from './wire.mjs';

const path = '/api/site';
const pace = ms => new Promise(resolve => setTimeout(resolve, ms));

export class SiteError extends Error {
  constructor(response, body) {
    super(body.error ?? '活动服务暂不可用。');
    this.status = response.status;
    this.code = body.code;
  }
}

export function siteClient(base = new URL('.', location.href)) {
  const address = suffix => new URL(`${base.pathname.replace(/\/$/, '')}${path}${suffix}`, base.origin);

  const request = async (suffix, method = 'GET', body) => {
    const response = await fetch(address(suffix), {
      method, credentials: 'same-origin',
      headers: body && { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const value = await response.json();
    if (!response.ok) throw new SiteError(response, value);
    return value;
  };

  function connect(onState, onEvent) {
    let socket, timer, beat, last, attempts = 0, stopped = false;
    const dial = () => {
      const url = address('/socket');
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(url);
      socket.onmessage = ({ data }) => {
        last = Date.now();
        if (data === 'ready') {
          onState(true);
          beat = setInterval(() => {
            if (Date.now() - last > 12_000) socket.close();
            else if (socket.readyState === WebSocket.OPEN) socket.send('ping');
          }, 4000);
          return;
        }
        if (data === 'pong') {
          attempts = 0;
          return;
        }
        onEvent?.(data);
      };
      socket.onclose = () => {
        clearInterval(beat);
        if (stopped) return;
        onState(false);
        timer = setTimeout(dial, reconnectDelay(attempts++));
      };
    };
    timer = setTimeout(dial, firstDelay());
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(beat);
      socket?.close();
    };
  }

  async function waitForCheckIn(id, signal) {
    for (let delay = 800; ; delay = Math.min(delay * 2, 8000)) {
      await pace(delay / 2 + Math.random() * delay / 2);
      signal?.throwIfAborted();
      let receipt;
      try {
        receipt = await request('/check-ins/' + id);
      } catch (error) {
        if (!(error instanceof TypeError) && !(error instanceof SiteError && error.status === 503)) throw error;
      }
      if (receipt?.status === 'confirmed') return receipt;
    }
  }
  return { request, connect, waitForCheckIn,
    checkIn: ({ id = crypto.randomUUID(), phone } = {}) => request('/check-ins', 'POST', { id, phone }),
  };
}
