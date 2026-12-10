import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { onAuthStateChanged, signInWithCustomToken, type Auth, type User } from 'firebase/auth';

const localOrigin = 'https://frontline.mancinigroup.org';
const otherOrigin = 'https://energia.mancinigroup.org';
const otherAppName = 'Energia';
const endpoint = import.meta.env.VITE_APP_SWITCH_ENDPOINT as string | undefined;
// Keep the browser protocol in sync with the other Mancini Group app.
const marker = 'mancini-switch';
const readyMessage = 'mancini-switch:ready';
const resultMessage = 'mancini-switch:result';
const pairedMessage = 'mancini-switch:paired';
const settledMessage = 'mancini-switch:settled';
const findTabMessage = 'mancini-switch:find-tab';
const connectTabMessage = 'mancini-switch:connect-tab';
const bridgePath = '/app-switch-tab/index.html';
const workerPath = '/app-switch-tab/worker.js';
const requestTimeout = 20_000;
const pairingTimeout = 10 * 60_000;
const fallback = 'Passaggio non riuscito. Puoi continuare con il tuo accesso abituale.';
const denied = 'Il profilo non è abilitato in entrambi i gestionali.';
const differentUser = 'Questo gestionale è aperto con un altro profilo. Esci e accedi con lo stesso account.';
const pairingNotice = 'Accedi una volta con lo stesso account per collegare i due gestionali in questo browser.';

type SwitchResult = { uid: string; customToken: string; receipt: string }
  | { uid: string; challenge: string }
  | { error: string };

type RelatedTab = { window: Window; name: string };
type Peer = {
  listen: (onMessage: (data: MessageEvent['data']) => void) => () => void;
  send: (data: object) => void;
  close?: () => void;
};

export const otherAppUrl = otherOrigin + '/';

function tabName(origin: string) {
  return `mancini-tab:${new URL(origin).hostname}:`;
}

function windowPeer(tab: Window): Peer {
  return {
    listen(onMessage) {
      function receive(event: MessageEvent) {
        if (event.origin === otherOrigin && event.source === tab) onMessage(event.data);
      }
      window.addEventListener('message', receive);
      return () => window.removeEventListener('message', receive);
    },
    send(data) {
      tab.postMessage(data, otherOrigin);
    },
  };
}

function portPeer(port: MessagePort): Peer {
  return {
    listen(onMessage) {
      port.onmessage = event => onMessage(event.data);
      return () => { port.onmessage = null; };
    },
    send(data) {
      port.postMessage(data);
    },
    close() {
      // Let a terminal message already enqueued on the other tab arrive.
      window.setTimeout(() => port.close(), 1_000);
    },
  };
}

function receiptKey(uid: string) {
  return `mancini-switch:${uid}`;
}

function readReceipt(uid: string) {
  try {
    return window.localStorage.getItem(receiptKey(uid)) ?? '';
  } catch {
    return '';
  }
}

function saveReceipt(uid: string, receipt: string) {
  try {
    window.localStorage.setItem(receiptKey(uid), receipt);
  } catch {
    // Switching is still available when browser storage is restricted.
  }
}

async function requestSwitch(user: User, signal: AbortSignal, challenge?: string) {
  const headers = new Headers({ Authorization: `Bearer ${await user.getIdToken()}` });
  if (challenge) {
    headers.set('X-App-Switch-Challenge', challenge);
  } else {
    const receipt = readReceipt(user.uid);
    if (receipt) headers.set('X-App-Switch-Receipt', receipt);
  }

  return fetch(endpoint!, { method: 'POST', headers, signal, redirect: 'error' });
}

export function useAppSwitch(auth: Auth | null) {
  const closeOutgoing = useRef<() => void>(undefined);
  const relatedTab = useRef<RelatedTab>(undefined);
  const bridgeFrame = useRef<HTMLIFrameElement>(null);
  const cancelSearch = useRef<() => void>(undefined);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState('');
  const [switchNotice, setSwitchNotice] = useState('');

  const rememberTab = useCallback((tab: Window, name: unknown) => {
    if (typeof name === 'string' && name.startsWith(tabName(otherOrigin))) {
      relatedTab.current = { window: tab, name };
    }
  }, []);

  useEffect(() => {
    if (!auth || !endpoint || window.location.origin !== localOrigin || window.top !== window) return;

    const browserName = tabName(localOrigin);
    if (!window.name.startsWith(browserName)) window.name = browserName + crypto.randomUUID();

    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = otherOrigin + bridgePath;
    frame.title = 'Collegamento schede Mancini Group';
    frame.addEventListener('load', () => { frame.dataset.loaded = '1'; }, { once: true });
    bridgeFrame.current = frame;
    document.body.appendChild(frame);

    const destinationAuth = auth;
    let closeIncoming: (() => void) | undefined;

    function startIncoming(peer: Peer, opener?: Window) {
      closeIncoming?.();

      const controller = new AbortController();
      let unsubscribe: (() => void) | undefined;
      let timeout = window.setTimeout(() => finish(fallback), requestTimeout + 5_000);
      const stopListening = peer.listen(receive);

      function cleanup() {
        controller.abort();
        window.clearTimeout(timeout);
        stopListening();
        peer.close?.();
        unsubscribe?.();
      }

      function finish(error = '') {
        if (controller.signal.aborted) return;
        peer.send({ type: settledMessage });
        cleanup();
        if (opener) {
          const url = new URL(window.location.href);
          url.searchParams.delete(marker);
          window.history.replaceState(window.history.state, '', url.href);
        }
        setSwitching(false);
        setSwitchError(error);
        setSwitchNotice('');
      }

      function pairAfterLogin(uid: string, challenge: string) {
        window.clearTimeout(timeout);
        timeout = window.setTimeout(() => finish(fallback), pairingTimeout);

        unsubscribe = onAuthStateChanged(destinationAuth, async (user) => {
          if (!user) {
            setSwitching(false);
            setSwitchError('');
            setSwitchNotice(pairingNotice);
            return;
          }
          if (user.uid !== uid) {
            setSwitching(false);
            setSwitchNotice('');
            setSwitchError(differentUser);
            return;
          }

          unsubscribe?.();
          if (opener) setSwitching(true);
          setSwitchError('');
          setSwitchNotice('');
          window.clearTimeout(timeout);
          timeout = window.setTimeout(() => finish(fallback), requestTimeout);
          try {
            const response = await requestSwitch(user, controller.signal, challenge);
            if (!response.ok) throw new Error();
            const { receipt } = await response.json();
            if (controller.signal.aborted || destinationAuth.currentUser !== user) return;
            if (typeof receipt !== 'string') throw new Error();
            saveReceipt(uid, receipt);
            peer.send({ type: pairedMessage, receipt });
            finish();
          } catch {
            finish(fallback);
          }
        });
      }

      let received = false;
      async function receive(data: MessageEvent['data']) {
        if (data?.type !== resultMessage || received) return;
        received = true;
        if (opener) rememberTab(opener, data.name);
        const result = data.result;

        try {
          if (typeof result?.error === 'string') {
            finish(result.error);
            return;
          }
          if (typeof result?.uid !== 'string') throw new Error();

          if (typeof result.challenge === 'string') {
            pairAfterLogin(result.uid, result.challenge);
            return;
          }
          if (typeof result.customToken !== 'string') throw new Error();
          await destinationAuth.authStateReady();
          if (controller.signal.aborted) return;

          if (destinationAuth.currentUser && destinationAuth.currentUser.uid !== result.uid) {
            finish(differentUser);
            return;
          }
          if (!destinationAuth.currentUser) {
            window.clearTimeout(timeout);
            setSwitching(true);
            await signInWithCustomToken(destinationAuth, result.customToken);
          }
          if (typeof result.receipt === 'string' && !controller.signal.aborted) {
            saveReceipt(result.uid, result.receipt);
          }
          finish();
        } catch {
          finish(fallback);
        }
      }

      closeIncoming = cleanup;
      if (opener) queueMicrotask(() => {
        if (!controller.signal.aborted) setSwitching(true);
      });
      peer.send({ type: readyMessage, name: window.name });
    }

    function connectWindow(event: MessageEvent) {
      if (event.origin !== otherOrigin || !event.source ||
          event.data?.type !== connectTabMessage || event.ports.length !== 1) return;
      rememberTab(event.source as Window, event.data.name);
      startIncoming(portPeer(event.ports[0]));
    }

    function connectFromWorker(event: MessageEvent) {
      if (!(event.source instanceof ServiceWorker) || event.source.scriptURL !== localOrigin + workerPath ||
          event.data?.type !== connectTabMessage || event.ports.length !== 1) return;
      window.focus();
      startIncoming(portPeer(event.ports[0]));
    }

    window.addEventListener('message', connectWindow);
    navigator.serviceWorker?.addEventListener('message', connectFromWorker);

    const url = new URL(window.location.href);
    const opener = window.opener as Window | null;
    if (opener && url.searchParams.has(marker)) {
      startIncoming(windowPeer(opener), opener);
    }

    return () => {
      cancelSearch.current?.();
      closeOutgoing.current?.();
      closeIncoming?.();
      window.removeEventListener('message', connectWindow);
      navigator.serviceWorker?.removeEventListener('message', connectFromWorker);
      bridgeFrame.current = null;
      frame.remove();
    };
  }, [auth, rememberTab]);

  function startOutgoing(sourceUser: User, peer: Peer, tab?: Window) {
    closeOutgoing.current?.();

    const controller = new AbortController();
    let timeout = window.setTimeout(cleanup, requestTimeout);
    let waitingForPair = false;
    let exchangeStarted = false;
    const stopListening = peer.listen(handleMessage);

    function cleanup() {
      controller.abort();
      window.clearTimeout(timeout);
      stopListening();
      peer.close?.();
      closeOutgoing.current = undefined;
    }

    async function exchange() {
      let result: SwitchResult = { error: fallback };
      try {
        const response = await requestSwitch(sourceUser, controller.signal);
        if (response.ok || response.status === 409) {
          const body = await response.json();
          if (typeof body?.uid === 'string' &&
              (typeof body.challenge === 'string' || typeof body.customToken === 'string')) result = body;
        } else if (response.status === 403) {
          result = { error: denied };
        }
      } catch {
        // The destination still offers its usual login if the exchange fails.
      }
      if (controller.signal.aborted) return;
      if (auth?.currentUser !== sourceUser) result = { error: fallback };

      if ('challenge' in result) {
        waitingForPair = true;
        window.clearTimeout(timeout);
        timeout = window.setTimeout(cleanup, pairingTimeout + 5_000);
      } else if ('receipt' in result && typeof result.receipt === 'string') {
        saveReceipt(sourceUser.uid, result.receipt);
      }
      peer.send({ type: resultMessage, result, name: window.name });
      if (!waitingForPair && !peer.close) cleanup();
    }

    function handleMessage(data: MessageEvent['data']) {
      if (data?.type === pairedMessage && waitingForPair) {
        if (auth?.currentUser === sourceUser && typeof data.receipt === 'string') {
          saveReceipt(sourceUser.uid, data.receipt);
        }
        cleanup();
      } else if (data?.type === settledMessage) {
        cleanup();
      } else if (data?.type === readyMessage && !exchangeStarted) {
        if (tab) rememberTab(tab, data.name);
        exchangeStarted = true;
        void exchange();
      }
    }

    closeOutgoing.current = cleanup;
  }

  function focusRelated(user: User) {
    const tab = relatedTab.current;
    if (!tab || tab.window.closed) return false;

    const focused = window.open('', tab.name);
    if (focused !== tab.window) {
      // The named tab may have been closed or navigated after it was linked.
      focused?.close();
      relatedTab.current = undefined;
      return false;
    }

    const channel = new MessageChannel();
    startOutgoing(user, portPeer(channel.port1), tab.window);
    tab.window.postMessage({ type: connectTabMessage, name: window.name }, otherOrigin, [channel.port2]);
    return true;
  }

  function findExistingTab(user: User, frame: HTMLIFrameElement, openNewTab: () => void) {
    const reply = new MessageChannel();
    const connection = new MessageChannel();
    const timeout = window.setTimeout(() => finish(false), 1_500);
    let finished = false;

    function release() {
      if (finished) return false;
      finished = true;
      cancelSearch.current = undefined;
      window.clearTimeout(timeout);
      frame.removeEventListener('load', send);
      reply.port1.close();
      return true;
    }

    function finish(found: boolean) {
      if (!release()) return;

      if (!found || auth?.currentUser !== user) {
        connection.port1.close();
        if (auth?.currentUser === user) openNewTab();
        return;
      }

      startOutgoing(user, portPeer(connection.port1));
      window.setTimeout(() => {
        if (bridgeFrame.current === frame && document.hasFocus()) setSwitchNotice(`${otherAppName} è già aperto. Seleziona la sua scheda nel browser.`);
      }, 350);
    }

    function send() {
      frame.contentWindow?.postMessage({ type: findTabMessage }, otherOrigin, [reply.port2, connection.port2]);
    }

    cancelSearch.current = () => {
      if (release()) connection.port1.close();
    };
    reply.port1.onmessage = event => finish(event.data === true);
    if (frame.dataset.loaded) send();
    else frame.addEventListener('load', send, { once: true });
  }

  function openOtherApp(event: MouseEvent<HTMLAnchorElement>) {
    const user = auth?.currentUser;
    if (!user || !endpoint || window.location.origin !== localOrigin ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;

    event.preventDefault();
    if (cancelSearch.current) return;
    setSwitchNotice('');

    if (focusRelated(user)) return;

    function openNewTab() {
      if (!user) return;
      const url = new URL(otherAppUrl);
      url.searchParams.set(marker, '1');
      const tab = window.open(url.href, '_blank');
      if (tab) startOutgoing(user, windowPeer(tab), tab);
      else window.location.assign(otherAppUrl);
    }

    if (bridgeFrame.current && 'serviceWorker' in navigator) {
      findExistingTab(user, bridgeFrame.current, openNewTab);
    } else {
      openNewTab();
    }
  }

  return { openOtherApp, switching, switchError, switchNotice };
}
