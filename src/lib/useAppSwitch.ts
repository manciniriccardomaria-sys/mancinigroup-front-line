import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { onAuthStateChanged, signInWithCustomToken, type Auth, type User } from 'firebase/auth';

const localOrigin = 'https://frontline.mancinigroup.org';
const otherOrigin = 'https://energia.mancinigroup.org';
const endpoint = import.meta.env.VITE_APP_SWITCH_ENDPOINT as string | undefined;
// Keep the browser protocol in sync with the other Mancini Group app.
const marker = 'mancini-switch';
const readyMessage = 'mancini-switch:ready';
const resultMessage = 'mancini-switch:result';
const pairedMessage = 'mancini-switch:paired';
const requestTimeout = 20_000;
const pairingTimeout = 10 * 60_000;
const fallback = 'Passaggio non riuscito. Puoi continuare con il tuo accesso abituale.';
const denied = 'Il profilo non è abilitato in entrambi i gestionali.';
const differentUser = 'Questo gestionale è aperto con un altro profilo. Esci e accedi con lo stesso account.';
const pairingNotice = 'Accedi una volta con lo stesso account per collegare i due gestionali in questo browser.';

type SwitchResult = { uid: string; customToken: string; receipt: string }
  | { uid: string; challenge: string }
  | { error: string };

export const otherAppUrl = otherOrigin + '/';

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
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState('');
  const [switchNotice, setSwitchNotice] = useState('');

  useEffect(() => () => closeOutgoing.current?.(), []);

  useEffect(() => {
    const opener = window.opener as Window | null;
    const url = new URL(window.location.href);
    if (!auth || !endpoint || url.origin !== localOrigin || !opener || !url.searchParams.has(marker)) {
      return;
    }

    const destinationAuth = auth;
    const sourceTab = opener;
    const controller = new AbortController();
    let unsubscribe: (() => void) | undefined;
    let timeout = window.setTimeout(() => finish(fallback), requestTimeout + 5_000);

    function cleanup() {
      controller.abort();
      window.clearTimeout(timeout);
      window.removeEventListener('message', receive);
      unsubscribe?.();
    }

    function finish(error = '') {
      if (controller.signal.aborted) return;
      cleanup();
      const currentUrl = new URL(window.location.href);
      currentUrl.searchParams.delete(marker);
      window.history.replaceState(window.history.state, '', currentUrl.href);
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
        setSwitching(true);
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
          sourceTab.postMessage({ type: pairedMessage, receipt }, otherOrigin);
          finish();
        } catch {
          finish(fallback);
        }
      });
    }

    async function receive(event: MessageEvent) {
      if (event.origin !== otherOrigin || event.source !== sourceTab || event.data?.type !== resultMessage) return;
      window.removeEventListener('message', receive);
      const result = event.data.result;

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

    queueMicrotask(() => {
      if (!controller.signal.aborted) setSwitching(true);
    });
    window.addEventListener('message', receive);
    sourceTab.postMessage({ type: readyMessage }, otherOrigin);
    return cleanup;
  }, [auth]);

  function openOtherApp(event: MouseEvent<HTMLAnchorElement>) {
    const sourceUser = auth?.currentUser;
    if (!sourceUser || !endpoint || window.location.origin !== localOrigin ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;

    const url = new URL(otherAppUrl);
    url.searchParams.set(marker, '1');
    closeOutgoing.current?.();

    const tab = window.open(url.href, '_blank');
    if (!tab) return;
    event.preventDefault();

    const targetTab = tab;
    const user = sourceUser;
    const controller = new AbortController();
    let timeout = window.setTimeout(cleanup, requestTimeout);
    let waitingForPair = false;
    let exchangeStarted = false;

    function cleanup() {
      controller.abort();
      window.clearTimeout(timeout);
      window.removeEventListener('message', handleMessage);
      closeOutgoing.current = undefined;
    }

    async function exchange() {
      let result: SwitchResult = { error: fallback };
      try {
        const response = await requestSwitch(user, controller.signal);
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
      if (auth?.currentUser !== user) result = { error: fallback };

      if ('challenge' in result) {
        waitingForPair = true;
        window.clearTimeout(timeout);
        timeout = window.setTimeout(cleanup, pairingTimeout + 5_000);
      } else {
        if ('receipt' in result && typeof result.receipt === 'string') saveReceipt(user.uid, result.receipt);
        cleanup();
      }
      targetTab.postMessage({ type: resultMessage, result }, otherOrigin);
    }

    function handleMessage(event: MessageEvent) {
      if (event.origin !== otherOrigin || event.source !== targetTab) return;
      if (event.data?.type === pairedMessage && waitingForPair) {
        if (auth?.currentUser === user && typeof event.data.receipt === 'string') {
          saveReceipt(user.uid, event.data.receipt);
        }
        cleanup();
      } else if (event.data?.type === readyMessage && !exchangeStarted) {
        exchangeStarted = true;
        void exchange();
      }
    }

    closeOutgoing.current = cleanup;
    window.addEventListener('message', handleMessage);
  }

  return { openOtherApp, switching, switchError, switchNotice };
}
