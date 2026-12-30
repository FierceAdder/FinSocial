import { useSyncExternalStore } from 'react';

// index.html sets the first theme before anything is painted; keep the two in step.
const KEY = 'finsocial_theme';
const BAR = { light: '#ffffff', dark: '#17181b' };
const root = () => document.documentElement;
const systemDark = () => window.matchMedia?.('(prefers-color-scheme: dark)');
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;

export const getTheme = () => (root().dataset.theme === 'dark' ? 'dark' : 'light');

function saved() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

function apply(theme) {
  root().dataset.theme = theme;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', BAR[theme]);
  window.dispatchEvent(new Event('themechange'));
}

/** Switches theme. The new one opens as a circle from `origin`, the button that was pressed. */
export function toggleTheme(origin) {
  const next = getTheme() === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(KEY, next); } catch { /* private mode: lasts until reload */ }
  if (!document.startViewTransition || calm() || !origin) { apply(next); return; }
  const box = origin.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  root().classList.add('theme-switching');
  const change = document.startViewTransition(() => apply(next));
  change.ready.then(() => root().animate(
    { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
    { duration: 480, easing: 'cubic-bezier(.77,0,.175,1)', pseudoElement: '::view-transition-new(root)' },
  )).catch(() => {});
  change.finished.finally(() => root().classList.remove('theme-switching'));
}

/** Until somebody chooses, the theme follows the device. */
export function followDevice() {
  systemDark()?.addEventListener?.('change', (e) => { if (!saved()) apply(e.matches ? 'dark' : 'light'); });
}

const subscribe = (fn) => {
  window.addEventListener('themechange', fn);
  return () => window.removeEventListener('themechange', fn);
};
export const useTheme = () => useSyncExternalStore(subscribe, getTheme);

/** The current value of a CSS colour variable, for charts drawn on a canvas. */
export const cssColor = (name) => getComputedStyle(root()).getPropertyValue(name).trim();
