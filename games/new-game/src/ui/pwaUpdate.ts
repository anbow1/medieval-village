// PWA Service Worker registration + one-tap "Update available" banner for GitHub Pages / iPad Home Screen.
// When a new service worker is installed while an older controller is active, surfaces a compact banner
// so the user can refresh with a single tap instead of guessing whether the cache has rotated.

import type { LangCode } from '../config.ts';
import { STRINGS } from './strings.ts';

let currentLang: LangCode = 'en';
let bannerEl: HTMLDivElement | null = null;
let waitingWorker: ServiceWorker | null = null;
let refreshing = false;

function renderBannerText(): void {
  if (!bannerEl) return;
  const s = STRINGS[currentLang];
  const label = bannerEl.querySelector('.pwa-upd-text');
  const btn = bannerEl.querySelector('.pwa-upd-btn');
  if (label) label.textContent = s.pwaUpdateAvailable;
  if (btn) btn.textContent = s.pwaUpdateRefresh;
}

function showUpdateBanner(worker: ServiceWorker): void {
  waitingWorker = worker;
  if (!bannerEl) {
    bannerEl = document.createElement('div');
    bannerEl.className = 'pwa-update-banner';
    bannerEl.setAttribute('role', 'status');

    const icon = document.createElement('span');
    icon.className = 'pwa-upd-icon';
    icon.textContent = '↻';

    const text = document.createElement('span');
    text.className = 'pwa-upd-text';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pwa-upd-btn';
    btn.addEventListener('click', () => {
      if (waitingWorker) {
        btn.setAttribute('disabled', 'true');
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        // Fallback reload if controllerchange does not fire within 1.2s (older Safari edge cases)
        window.setTimeout(() => {
          if (!refreshing) {
            refreshing = true;
            window.location.reload();
          }
        }, 1200);
      } else {
        window.location.reload();
      }
    });

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'pwa-upd-close';
    close.textContent = '✕';
    close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', () => {
      bannerEl?.classList.add('hidden');
    });

    bannerEl.append(icon, text, btn, close);
    document.body.appendChild(bannerEl);
  }
  renderBannerText();
  bannerEl.classList.remove('hidden');
}

export function setPwaUpdaterLang(lang: LangCode): void {
  currentLang = lang;
  renderBannerText();
}

export function registerPwaUpdater(lang: LangCode): void {
  currentLang = lang;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const shouldRegister =
    window.location.protocol === 'https:' || new URLSearchParams(window.location.search).has('sw');
  if (!shouldRegister) return;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  navigator.serviceWorker
    .register('./sw.js')
    .then((registration) => {
      if (registration.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner(registration.waiting);
      }

      const trackInstalling = (worker: ServiceWorker | null): void => {
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateBanner(worker);
          }
        });
      };

      if (registration.installing) trackInstalling(registration.installing);
      registration.addEventListener('updatefound', () => {
        trackInstalling(registration.installing);
      });

      // Re-check for a fresh GitHub Pages deploy when returning to the PWA tab / home-screen app
      let lastCheckMs = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        const now = Date.now();
        if (now - lastCheckMs < 60_000) return;
        lastCheckMs = now;
        registration.update().catch(() => undefined);
      });
    })
    .catch(() => undefined);
}
