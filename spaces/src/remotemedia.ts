// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Offline mode comes on while pictures and clips from the web are on screen.
 *
 * Each is stopped and replaced where it stands: in both panes, in a show, in an
 * embedded page. The page is not drawn again for it: the switch may have been
 * turned in another tab, and a redraw would take the caret out of a line that
 * somebody is typing in here.
 */
import { isRemoteUrl } from '../../kernel/src/net.ts'
import { remotePlaceholder } from './render.ts'
import { t } from './i18n'

type Media = HTMLImageElement | HTMLVideoElement | HTMLAudioElement

/** `ask` is the placeholder's button: the reader wants it after all. */
export function takeDownRemote(root: ParentNode, ask: (src: string) => void): void {
  for (const el of root.querySelectorAll<Media>('img, video, audio')) {
    const src = el.getAttribute('src') ?? ''
    if (el instanceof HTMLVideoElement && isRemoteUrl(el.getAttribute('poster') ?? '')) el.removeAttribute('poster')
    if (!src || !isRemoteUrl(src)) continue
    // a clip taken off the page goes on loading until it is told to stop
    el.removeAttribute('src')
    if (el instanceof HTMLMediaElement) { el.pause(); el.load() }
    const host = new URL(src, document.baseURI).host
    const [line, action] = el instanceof HTMLImageElement ? [t('Image from {host}', { host }), t('Load this image')]
      : el instanceof HTMLAudioElement ? [t('Audio from {host}', { host }), t('Load this audio')]
        : [t('Video from {host}', { host }), t('Load this video')]
    const box = remotePlaceholder(src, { alt: el.getAttribute('alt') ?? '' }, { editable: true }, line, action)
    box.querySelector('button')!.addEventListener('click', (e) => { e.preventDefault(); ask(src) })
    el.replaceWith(box)
  }
}
