/** Global client state + a tiny event bus. */
export const state = {
  session: null,
  me: null,
  online: new Set(),
  unreadNotifs: 0,
  unreadMsgs: 0,
  demoPresent: false,
  pushActive: false,
  activeChatId: null,
  chatVisible: true
};

const listeners = new Map();

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => {
    const set = listeners.get(event);
    if (set) set.delete(fn);
  };
}

export function emit(event, detail) {
  const set = listeners.get(event);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn(detail);
    } catch (err) {
      console.error('[bus] listener failed for', event, err);
    }
  }
}

export function resetState() {
  state.session = null;
  state.me = null;
  state.online = new Set();
  state.unreadNotifs = 0;
  state.unreadMsgs = 0;
  state.demoPresent = false;
  state.pushActive = false;
  state.activeChatId = null;
  state.chatVisible = true;
  listeners.clear();
}
