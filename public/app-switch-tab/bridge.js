const counterpart = {
  'https://frontline.mancinigroup.org': 'https://energia.mancinigroup.org',
  'https://energia.mancinigroup.org': 'https://frontline.mancinigroup.org',
}[location.origin];

if (counterpart && window.parent !== window && 'serviceWorker' in navigator) {
  const worker = navigator.serviceWorker.register('./worker.js')
    .then(() => navigator.serviceWorker.ready)
    .then(registration => registration.active, () => null);

  window.addEventListener('message', async event => {
    if (event.origin !== counterpart || event.source !== window.parent ||
        event.data?.type !== 'mancini-switch:find-tab' || event.ports.length !== 2) return;

    const [reply, connection] = event.ports;
    const active = await worker;
    if (!active) {
      reply.postMessage(false);
      reply.close();
      connection.close();
      return;
    }
    active.postMessage({ type: event.data.type }, [reply, connection]);
  });
}
