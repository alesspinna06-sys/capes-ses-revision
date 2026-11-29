import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { SettingsProvider } from '../../src/lib/settings.jsx';
import { Toasts } from './ui.jsx';
import '@fontsource/kalam/400.css';
import '@fontsource/kalam/700.css';
import '@fontsource/caveat/600.css';
import '@fontsource/caveat/700.css';
import '@fontsource/shantell-sans/400.css';
import '@fontsource/shantell-sans/700.css';
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import '../../src/styles/global.css';
import '../../src/styles/course-styles.css';
import '../../src/styles/themes.css';
import './mobile.css';

// Premier lancement : le téléphone garde le verre et les animations (le PC les coupe sur les petites machines)
try {
  const KEY = 'capes-ses-settings';
  const s = JSON.parse(localStorage.getItem(KEY) || '{}');
  if (!('liteMode' in s)) localStorage.setItem(KEY, JSON.stringify({ ...s, liteMode: false, motion: 'full' }));
} catch { /* stockage indisponible */ }

document.body.classList.add('m');
createRoot(document.getElementById('root')).render(
  <SettingsProvider>
    <Toasts>
      <App />
    </Toasts>
  </SettingsProvider>
);
