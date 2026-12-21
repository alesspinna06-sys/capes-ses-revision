// Prépare le projet Android créé par « npx cap add android » (lancé par GitHub, voir .github/workflows/release.yml) :
// version, appareil photo, liens capesses://, connexions vers le PC en http, icône et écran de démarrage.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const [maj, min, pat] = pkg.version.split('.').map(Number);
const code = maj * 10000 + min * 100 + pat;
const app = path.join(root, 'android', 'app');
const res = path.join(app, 'src', 'main', 'res');

function edit(file, fn) {
  const before = fs.readFileSync(file, 'utf8');
  const after = fn(before);
  if (after === before) throw new Error(`Rien modifié dans ${file}`);
  fs.writeFileSync(file, after);
}

// 1. Numéro de version (identique au logiciel du PC)
edit(path.join(app, 'build.gradle'), (s) => s
  .replace(/versionCode\s+\d+/, `versionCode ${code}`)
  .replace(/versionName\s+"[^"]*"/, `versionName "${pkg.version}"`));

// 2. Manifeste : appareil photo (scanner, photos des cours), http vers le PC, lien capesses://pair
edit(path.join(app, 'src', 'main', 'AndroidManifest.xml'), (s) => {
  if (!s.includes('android.permission.CAMERA')) {
    s = s.replace('<uses-permission android:name="android.permission.INTERNET" />',
      '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.CAMERA" />\n    <uses-feature android:name="android.hardware.camera" android:required="false" />');
  }
  if (!s.includes('FOREGROUND_SERVICE_MEDIA_PLAYBACK')) {
    s = s.replace('<uses-permission android:name="android.permission.INTERNET" />',
      '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />\n    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" />\n    <uses-permission android:name="android.permission.WAKE_LOCK" />\n    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />');
  }
  if (!s.includes('PodcastPlayerService')) {
    s = s.replace('</application>', '    <service android:name=".PodcastPlayerService" android:exported="false" android:foregroundServiceType="mediaPlayback" />\n    </application>');
  }
  if (!s.includes('REQUEST_INSTALL_PACKAGES')) {
    s = s.replace('<uses-permission android:name="android.permission.INTERNET" />',
      '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />');
  }
  // Pas de copie vers la sauvegarde Google : elle contiendrait les clés Gemini et Azure gardées dans l'app
  s = s.replace('android:allowBackup="true"', 'android:allowBackup="false"');
  if (!s.includes('StudyWidget')) {
    s = s.replace('</application>', `    <receiver android:name=".StudyWidget" android:exported="false" android:label="CAPES SES">
            <intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE" /></intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/widget_study_info" />
        </receiver>
        <receiver android:name=".ReminderReceiver" android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>
    </application>`);
  }
  if (!s.includes('usesCleartextTraffic')) s = s.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
  if (!s.includes('android:scheme="capesses"')) {
    s = s.replace(/(<activity[\s\S]*?android:name="\.MainActivity"[\s\S]*?<\/intent-filter>)/, `$1

            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="capesses" android:host="pair" />
                <data android:scheme="capesses" android:host="open" />
            </intent-filter>`);
  }
  return s;
});

// 3. Icône et écran de démarrage (remplacent ceux de Capacitor)
for (const d of fs.readdirSync(res)) {
  if (!/^drawable/.test(d)) continue;
  for (const f of ['splash.png']) { const p = path.join(res, d, f); if (fs.existsSync(p)) fs.unlinkSync(p); }
}
const mine = path.join(root, 'mobile', 'android-res');
for (const d of fs.readdirSync(mine)) {
  fs.mkdirSync(path.join(res, d), { recursive: true });
  for (const f of fs.readdirSync(path.join(mine, d))) fs.copyFileSync(path.join(mine, d, f), path.join(res, d, f));
}
// 4. Code Android propre à l'app (podcasts avec la voix du téléphone, rangés dans Musique) : remplace MainActivity
const javaDir = path.join(app, 'src', 'main', 'java', 'fr', 'capes', 'ses', 'mobile');
fs.mkdirSync(javaDir, { recursive: true });
const srcJava = path.join(root, 'mobile', 'android-src');
for (const f of fs.readdirSync(srcJava)) fs.copyFileSync(path.join(srcJava, f), path.join(javaDir, f));

// Vérification : tout est en place
const man = fs.readFileSync(path.join(app, 'src', 'main', 'AndroidManifest.xml'), 'utf8');
for (const k of ['android:allowBackup="false"', 'StudyWidget', 'ReminderReceiver', 'REQUEST_INSTALL_PACKAGES', 'android:host="open"', 'android.permission.CAMERA', 'usesCleartextTraffic', 'android:scheme="capesses"', 'PodcastPlayerService', 'FOREGROUND_SERVICE_MEDIA_PLAYBACK']) {
  if (!man.includes(k)) throw new Error(`Manifeste Android : ${k} manquant`);
}

console.log(`Projet Android prêt : version ${pkg.version} (${code}).`);
