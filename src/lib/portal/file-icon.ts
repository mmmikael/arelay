import FileIcon from '@lucide/svelte/icons/file';
import FileCode from '@lucide/svelte/icons/file-code';
import FileImage from '@lucide/svelte/icons/file-image';
import FileText from '@lucide/svelte/icons/file-text';
import FileType from '@lucide/svelte/icons/file-type';
import type { IconProps } from '@lucide/svelte';
import type { Component } from 'svelte';
import type { PreviewKind } from '$lib/artifacts';

export function fileIcon(kind: PreviewKind): { icon: Component<IconProps>; color: string } {
	switch (kind) {
		case 'image':
			return { icon: FileImage, color: 'text-purple-500' };
		case 'html':
			return { icon: FileCode, color: 'text-orange-500' };
		case 'pdf':
			return { icon: FileType, color: 'text-red-500' };
		case 'markdown':
		case 'text':
			return { icon: FileText, color: 'text-slate-500 dark:text-slate-400' };
		default:
			return { icon: FileIcon, color: 'text-slate-400 dark:text-slate-500' };
	}
}
