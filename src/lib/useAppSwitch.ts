import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { signInWithCustomToken, type Auth } from 'firebase/auth';

const localOrigin = 'https://frontline.mancinigroup.org';
const otherOrigin = 'https://energia.mancinigroup.org';
const endpoint = import.meta.env.VITE_APP_SWITCH_ENDPOINT as string | undefined;
// Keep these message types in sync with the other Mancini Group app.
const marker = 'mancini-switch';
const readyMessage = 'mancini-switch:ready';
const resultMessage = 'mancini-switch:result';
const fallback = 'Passaggio non riuscito. Puoi continuare con il tuo accesso abituale.';

type SwitchResult = { uid: string; customToken: string } | { error: string };

export const appSwitchPilotEmail = 'manciniriccardo9@gmail.com';
export const otherAppUrl = otherOrigin + '/';

export function useAppSwitch(auth: Auth | null) {
  const closeOutgoing = useRef<() => void>(undefined);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState('');

  useEffect(() => () => closeOutgoing.current?.(), []);

  useEffect(() => {
    const opener = window.opener as Window | null;
    const url = new URL(window.location.href);
    if (!auth || !endpoint || url.origin !== localOrigin || !opener || !url.searchParams.has(marker)) {
      return;
    }

    const destinationAuth = auth;
    let active = true;
    const timeout = window.setTimeout(() => finish(fallback), 25_000);

    function finish(error = '') {
      if (!active) return;
      active = false;
      window.clearTimeout(timeout);
      window.removeEventListener('message', receive);
      const currentUrl = new URL(window.location.href);
      currentUrl.searchParams.delete(marker);
      window.history.replaceState(window.history.state, '', currentUrl.href);
      setSwitching(false);
      setSwitchError(error);
    }

    async function receive(event: MessageEvent) {
      if (event.origin !== otherOrigin || event.source !== opener || event.data?.type !== resultMessage) return;
      window.removeEventListener('message', receive);
      const result = event.data.result;

      try {
        if (typeof result?.error === 'string') {
          finish(result.error);
          return;
        }
        if (typeof result?.uid !== 'string' || typeof result?.customToken !== 'string') throw new Error();
        await destinationAuth.authStateReady();
        if (!active) return;

        if (destinationAuth.currentUser && destinationAuth.currentUser.uid !== result.uid) {
          finish('Questo gestionale è aperto con un altro profilo. Esci prima di passare al nuovo profilo.');
          return;
        }
        if (!destinationAuth.currentUser) {
          window.clearTimeout(timeout);
          await signInWithCustomToken(destinationAuth, result.customToken);
        }
        finish();
      } catch {
        finish(fallback);
      }
    }

    queueMicrotask(() => {
      if (active) setSwitching(true);
    });
    window.addEventListener('message', receive);
    opener.postMessage({ type: readyMessage }, otherOrigin);
    return () => {
      active = false;
      window.clearTimeout(timeout);
      window.removeEventListener('message', receive);
    };
  }, [auth]);

  function openOtherApp(event: MouseEvent<HTMLAnchorElement>) {
    const user = auth?.currentUser;
    if (!user || !endpoint || window.location.origin !== localOrigin ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;

    const url = new URL(otherAppUrl);
    url.searchParams.set(marker, '1');
    closeOutgoing.current?.();

    const tab = window.open(url.href, '_blank');
    if (!tab) return;
    event.preventDefault();

    const sourceUser = user;
    const exchangeUrl = endpoint;
    const controller = new AbortController();
    const timeout = window.setTimeout(cleanup, 20_000);

    function cleanup() {
      controller.abort();
      window.clearTimeout(timeout);
      window.removeEventListener('message', send);
      closeOutgoing.current = undefined;
    }

    async function send(event: MessageEvent) {
      if (event.origin !== otherOrigin || event.source !== tab || event.data?.type !== readyMessage) return;
      window.removeEventListener('message', send);
      let result: SwitchResult = { error: fallback };

      try {
        const token = await sourceUser.getIdToken();
        const response = await fetch(exchangeUrl, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
          redirect: 'error',
        });
        if (response.ok && auth?.currentUser === sourceUser) {
          const { uid, customToken } = await response.json();
          if (typeof uid === 'string' && typeof customToken === 'string') result = { uid, customToken };
        } else if (response.status === 403) {
          const denied = await response.json().catch(() => null);
          result = { error: denied?.code === 'email-unverified'
            ? 'Per lo switch, verifica lo stesso indirizzo email in entrambi i gestionali.'
            : 'Il profilo non è abilitato allo switch. Puoi accedere con le tue credenziali.' };
        }
      } catch {
        // The destination still offers its usual login if the exchange fails.
      } finally {
        if (!controller.signal.aborted) {
          tab?.postMessage({ type: resultMessage, result }, otherOrigin);
          cleanup();
        }
      }
    }

    closeOutgoing.current = cleanup;
    window.addEventListener('message', send);
  }

  return { openOtherApp, switching, switchError };
}
