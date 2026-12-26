import * as settings from '$app/env/private';

/** The server's settings. Add new ones to `src/env.ts`, or they are missing here. */
export const env: Partial<Record<keyof typeof settings, string>> = settings;
