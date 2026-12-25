/** Offline-Betrieb, Installation und Hinweis auf neue Versionen. */
export function setUpPwa({ installButton, updateButton, hasWork }) {
  let installPrompt = null;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
    installButton.hidden = false;
  });
  installButton.addEventListener('click', () => {
    installButton.hidden = true;
    installPrompt?.prompt();
  });
  addEventListener('appinstalled', () => {
    installButton.hidden = true;
  });

  // Unter „localhost“ wird entwickelt; dort würde der Cache Änderungen verdecken.
  // Offline-Tests laufen lokal über 127.0.0.1.
  if (!('serviceWorker' in navigator) || location.hostname === 'localhost') return;

  let reloading = false;
  updateButton.addEventListener('click', async () => {
    if (hasWork() && !confirm('Neue Version laden? Die geöffnete Datei und die Einteilung werden geschlossen.')) return;
    const registration = await navigator.serviceWorker.getRegistration();
    reloading = true;
    if (registration?.waiting) registration.waiting.postMessage('activate');
    else location.reload();
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) location.reload();
  });
  navigator.serviceWorker
    .register('sw.js')
    .then((registration) => {
      const offer = (worker) => {
        // Ohne Controller ist es die Erstinstallation, kein Update.
        if (worker?.state === 'installed' && navigator.serviceWorker.controller) updateButton.hidden = false;
      };
      offer(registration.waiting);
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        worker.addEventListener('statechange', () => offer(worker));
      });
    })
    .catch((error) => console.warn('Offline-Betrieb nicht verfügbar', error));
}
