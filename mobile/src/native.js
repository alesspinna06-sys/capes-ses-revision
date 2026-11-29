// Liens avec Android (Capacitor) : bouton Retour, lien d'association capesses://, barre d'état.
// Dans un navigateur (essais), tout est ignoré sans erreur.
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';

export const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

/** `onBack()` renvoie true s'il a géré le retour ; sinon l'app passe en arrière-plan. */
export function onBackButton(onBack) {
  if (!isNative()) return () => {};
  const h = CapApp.addListener('backButton', () => { if (!onBack()) CapApp.minimizeApp().catch(() => CapApp.exitApp()); });
  return () => { h.then((x) => x.remove()).catch(() => {}); };
}

/** Lien capesses://pair?… ouvert depuis l'appareil photo du téléphone ou un message. */
export function onDeepLink(fn) {
  if (!isNative()) return () => {};
  CapApp.getLaunchUrl().then((r) => r?.url && fn(r.url)).catch(() => {});
  const h = CapApp.addListener('appUrlOpen', (e) => e?.url && fn(e.url));
  return () => { h.then((x) => x.remove()).catch(() => {}); };
}

export function setBars(dark, color) {
  if (!isNative()) return;
  StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => {});
  if (color) StatusBar.setBackgroundColor({ color }).catch(() => {});
}

export async function appVersion() {
  try { if (isNative()) return (await CapApp.getInfo()).version; } catch { /* navigateur */ }
  return typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';
}
