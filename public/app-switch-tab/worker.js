self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));

self.addEventListener('message', event => {
  const bridge = new URL('./index.html', self.location);
  if (event.source?.url !== bridge.href || event.source.frameType !== 'nested' ||
      event.data?.type !== 'mancini-switch:find-tab' || event.ports.length !== 2) return;

  event.waitUntil(connectToTab(...event.ports));
});

async function connectToTab(reply, connection) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const tab = clients.find(client =>
    (client.frameType === 'top-level' || client.frameType === 'auxiliary') &&
    !new URL(client.url).pathname.startsWith('/app-switch-tab/')
  );

  if (tab) {
    tab.postMessage({ type: 'mancini-switch:connect-tab' }, [connection]);
    reply.postMessage(true);
  } else {
    connection.close();
    reply.postMessage(false);
  }
  reply.close();

  // Browser policies can reject script-driven focus for independently opened tabs.
  if (tab && !tab.focused) await tab.focus().catch(() => undefined);
}
