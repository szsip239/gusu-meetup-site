import { firstDelay, reconnectDelay } from '../public/wire.mjs';

export function connectBrowserSocket(url, onState, onEvent, {
  Socket = WebSocket, later = setTimeout, cancel = clearTimeout, random = Math.random, now = Date.now,
} = {}) {
  let retry;
  let stopCurrent;
  let attempts = 0;
  let stopped = false;

  function dial() {
    const socket = new Socket(url);
    const interval = 17_000 + Math.round(random() * 2000);
    let beat;
    let sentAt = 0;
    let deadline = later(disconnected, 10_000);
    let established = false;
    let active = true;

    function release() {
      active = false;
      cancel(beat);
      cancel(deadline);
      socket.onmessage = null;
      socket.onclose = null;
      if (socket.readyState < 2) socket.close();
    }

    function disconnected() {
      if (!active || stopped) return;
      release();
      onState(false);
      retry = later(dial, reconnectDelay(attempts++));
    }

    function ping() {
      if (socket.readyState !== 1) return disconnected();
      sentAt = now();
      socket.send('ping');
      deadline = later(disconnected, 6000);
    }

    stopCurrent = release;
    socket.onclose = disconnected;
    socket.onmessage = ({ data }) => {
      if (data === 'ready' && !established) {
        established = true;
        cancel(deadline);
        beat = later(ping, interval);
        onState(true);
      } else if (data === 'pong' && established) {
        cancel(deadline);
        attempts = 0;
        beat = later(ping, Math.max(0, interval - (now() - sentAt)));
      } else {
        onEvent?.(data);
      }
    };
  }

  retry = later(dial, firstDelay());
  return () => {
    stopped = true;
    cancel(retry);
    stopCurrent?.();
  };
}
