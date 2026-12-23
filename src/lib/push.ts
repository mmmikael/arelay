/** Push notifications for this browser. */
export type PushState = 'unsupported' | 'blocked' | 'off' | 'on';

const WORKER_URL = '/service-worker.js';

function isSupported(): boolean {
	return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function currentSubscription(): Promise<PushSubscription | null> {
	if (!isSupported()) return null;
	const registration = await navigator.serviceWorker.getRegistration('/');
	return (await registration?.pushManager.getSubscription()) ?? null;
}

export async function pushState(): Promise<PushState> {
	if (!isSupported()) return 'unsupported';
	if (Notification.permission === 'denied') return 'blocked';
	return (await currentSubscription()) ? 'on' : 'off';
}

async function request(method: 'POST' | 'DELETE', body: unknown): Promise<void> {
	const res = await fetch('/api/account/push', {
		method,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
	if (!res.ok) {
		const result = await res.json().catch(() => null);
		throw new Error(result?.error || 'Could not change push notifications');
	}
}

export async function turnOnPush(publicKey: string): Promise<void> {
	if ((await Notification.requestPermission()) !== 'granted') {
		throw new Error('Your browser did not allow notifications.');
	}
	await navigator.serviceWorker.register(WORKER_URL, {
		type: import.meta.env.DEV ? 'module' : 'classic'
	});
	const registration = await navigator.serviceWorker.ready;
	const subscription = await registration.pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: publicKey
	});
	try {
		await request('POST', subscription.toJSON());
	} catch (err) {
		await subscription.unsubscribe();
		throw err;
	}
}

export async function turnOffPush(): Promise<void> {
	const subscription = await currentSubscription();
	if (!subscription) return;
	const { endpoint } = subscription;
	await subscription.unsubscribe();
	await request('DELETE', { endpoint });
}
