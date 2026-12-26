import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

// This file is evaluated before Vite sets NODE_ENV during `vite dev`, so do not gate
// dev-only CSP on NODE_ENV here. Dev CSP fixes live in hooks.server.ts instead.
const isProductionBuild = process.env.NODE_ENV === 'production' || process.argv.includes('preview');

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			preprocess: vitePreprocess(),
			alias: { $lib: 'src/lib', $plugins: 'src/plugins' },
			adapter: adapter({ out: 'build' }),
			// Registered when someone turns on push notifications, not for every visitor.
			serviceWorker: { register: false },
			// Checked in hooks.server.ts instead, which lets agents leave out the content type.
			csrf: { trustedOrigins: ['*'] },
			csp: {
				mode: 'auto',
				directives: {
					'default-src': ['self'],
					'base-uri': ['none'],
					'connect-src': ['self', 'ws:', 'wss:'],
					'font-src': ['self', 'https://fonts.gstatic.com'],
					'form-action': ['self'],
					'frame-ancestors': ['none'],
					'frame-src': ['self', 'blob:', 'https:'],
					'img-src': ['self', 'blob:', 'data:', 'https:'],
					'manifest-src': ['self'],
					'media-src': ['self', 'blob:', 'https:'],
					'object-src': ['none'],
					'script-src': ['self'],
					'style-src': ['self', 'unsafe-inline', 'https://fonts.googleapis.com'],
					'worker-src': ['self', 'blob:'],
					...(isProductionBuild ? { 'upgrade-insecure-requests': true } : {})
				}
			}
		})
	],
	test: { include: ['src/**/*.{test,spec}.ts'], environment: 'node' }
});
