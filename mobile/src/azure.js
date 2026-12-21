// Voix Azure sur le téléphone : la clé reste dans le téléphone (localStorage), jamais dans le code ni envoyée au PC.
const K = 'm-azure';
export function azureCred() {
  try { const c = JSON.parse(localStorage.getItem(K) || 'null'); return c?.key ? c : null; } catch { return null; }
}
export function setAzureCred(key, region) {
  try {
    if (!key) localStorage.removeItem(K);
    else localStorage.setItem(K, JSON.stringify({ key: key.trim(), region: (region || 'westeurope').trim().toLowerCase() }));
  } catch { /* */ }
}
export const AZURE_REGIONS = ['westeurope', 'francecentral', 'northeurope', 'switzerlandnorth', 'uksouth', 'eastus', 'westus2', 'canadacentral'];

/** Voix françaises (et multilingues) de la région, les meilleures d'abord. */
export async function azureVoices(cred = azureCred()) {
  if (!cred) throw new Error('Pas de clé Azure.');
  const r = await fetch(`https://${cred.region}.tts.speech.microsoft.com/cognitiveservices/voices/list`, { headers: { 'Ocp-Apim-Subscription-Key': cred.key } });
  if (r.status === 401 || r.status === 403) throw new Error('Clé Azure refusée : vérifie la clé et la région.');
  if (!r.ok) throw new Error(`Azure a répondu ${r.status}.`);
  const list = await r.json();
  return list
    .filter((v) => /^fr-/i.test(v.Locale) || /Multilingual/i.test(v.ShortName))
    .map((v) => ({ id: v.ShortName, name: v.LocalName || v.DisplayName, locale: v.Locale, gender: v.Gender, multi: /Multilingual/i.test(v.ShortName) }))
    .sort((a, b) => (a.locale === 'fr-FR' ? 0 : 1) - (b.locale === 'fr-FR' ? 0 : 1) || a.multi - b.multi || a.name.localeCompare(b.name));
}
export const azureLabel = (v) => `${v.name} · ${v.gender === 'Female' ? 'femme' : v.gender === 'Male' ? 'homme' : 'voix'}${v.locale !== 'fr-FR' ? ` (${v.locale})` : ''}${v.multi ? ' · multilingue' : ''}`;
