// À importer avant tout le reste : settings.jsx lit les réglages dès son chargement.
// Premier lancement : le téléphone garde le verre et les animations (le PC les coupe sur les petites machines)
try {
  const KEY = 'capes-ses-settings';
  const s = JSON.parse(localStorage.getItem(KEY) || '{}');
  if (!('liteMode' in s)) localStorage.setItem(KEY, JSON.stringify({ ...s, liteMode: false, motion: 'full' }));
} catch { /* stockage indisponible */ }
