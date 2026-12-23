/// <reference types="@sveltejs/kit" />
/// <reference lib="webworker" />

// Shows notifications and nothing else. It has no fetch handler and keeps no cache, so
// decrypted pages are never stored here.
const worker = self as unknown as ServiceWorkerGlobalScope;

worker.addEventListener('install', () => void worker.skipWaiting());
worker.addEventListener('activate', (event) => event.waitUntil(worker.clients.claim()));

worker.addEventListener('push', (event) => {
	let message = 'Your agents need you.';
	try {
		message = event.data?.json().message ?? message;
	} catch {
		// Keep the general message.
	}
	event.waitUntil(
		worker.registration.showNotification('Agent Relay', {
			body: message,
			icon: '/icon-192.png',
			badge: '/icon-192.png',
			// A newer count replaces the older one.
			tag: 'attention'
		})
	);
});

worker.addEventListener('notificationclick', (event) => {
	event.notification.close();
	event.waitUntil(
		(async () => {
			const windows = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true });
			const open = windows.find((client) => new URL(client.url).pathname.startsWith('/portal'));
			await (open ? open.focus() : worker.clients.openWindow('/portal'));
		})()
	);
});

export {};
