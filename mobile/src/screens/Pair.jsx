import { useEffect, useRef, useState } from 'react';
import Icon from '../../../src/components/Icon.jsx';
import { Page } from '../nav.jsx';
import { Group, Row, useToast, ago } from '../ui.jsx';
import { pair, parsePair, syncNow, unpair, useSync } from '../sync.js';

/** Lit un QR code avec la caméra : BarcodeDetector si le téléphone l'a, sinon jsQR. */
function useScanner(onCode) {
  const videoRef = useRef(null);
  const [on, setOn] = useState(false);
  const [err, setErr] = useState('');
  const stop = useRef(() => {});

  const start = async () => {
    setErr('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      setOn(true);
      await new Promise((r) => requestAnimationFrame(r));
      const v = videoRef.current;
      v.srcObject = stream; await v.play();
      let detector = null;
      if ('BarcodeDetector' in window) { try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { detector = null; } }
      const jsQR = detector ? null : (await import('jsqr')).default;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      let alive = true; let timer = 0;
      const tick = async () => {
        if (!alive) return;
        try {
          if (v.readyState >= 2) {
            let text = '';
            if (detector) { const r = await detector.detect(v); text = r[0]?.rawValue || ''; }
            else {
              const w = 640; const h = Math.round((v.videoHeight / v.videoWidth) * w) || 480;
              canvas.width = w; canvas.height = h; ctx.drawImage(v, 0, 0, w, h);
              const img = ctx.getImageData(0, 0, w, h);
              text = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' })?.data || '';
            }
            if (text && onCode(text)) { stop.current(); return; }
          }
        } catch { /* image suivante */ }
        timer = setTimeout(tick, 180);
      };
      stop.current = () => { alive = false; clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()); setOn(false); };
      tick();
    } catch (e) {
      setOn(false);
      setErr(/Permission|NotAllowed/i.test(e.name + e.message) ? "L'app n'a pas accès à l'appareil photo : autorise-le dans les réglages Android (Applis › CAPES SES › Autorisations)." : "Impossible d'ouvrir l'appareil photo. Colle le lien à la place.");
    }
  };
  useEffect(() => () => stop.current(), []);
  return { videoRef, on, err, start, stop: () => stop.current() };
}

export default function Pair({ link: initial }) {
  const toast = useToast();
  const sync = useSync();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const connect = async (raw) => {
    const p = parsePair(raw);
    if (!p) { toast({ type: 'error', text: "Ce n'est pas le QR code du logiciel (Réglages › Téléphone sur le PC)." }); return false; }
    setBusy(true);
    try {
      const host = await pair(p);
      navigator.vibrate?.(20);
      toast({ type: 'success', text: `Associé à ${host} ✓ Récupération des cours…` });
      const r = await syncNow();
      toast({ type: 'success', text: r.received ? `${r.received} élément${r.received > 1 ? 's' : ''} récupéré${r.received > 1 ? 's' : ''} du PC.` : 'Tout est à jour.' });
    } catch (e) { toast({ type: 'error', text: e.message }); }
    finally { setBusy(false); }
    return true;
  };
  const scan = useScanner((code) => { if (!parsePair(code)) return false; connect(code); return true; });

  useEffect(() => { if (initial) connect(initial); }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps

  const p = sync.pair;
  return (
    <Page title="Associer au PC" noTabs>
      {p && (
        <Group title="Associé">
          <Row icon="monitor" color="#22c55e" title={p.host || 'PC'} sub={`Dernière synchronisation : ${ago(p.lastAt)}${p.ts ? ' · Tailscale' : ''}`} />
          <Row icon="refresh" color="#0ea5e9" title={sync.busy ? 'Synchronisation…' : 'Synchroniser maintenant'} sub={sync.error || undefined} chevron={false}
            onClick={sync.busy ? undefined : () => syncNow().then(() => toast({ type: 'success', text: 'Synchronisé ✓' }), (e) => toast({ type: 'error', text: e.message }))} />
          <Row icon="x" color="#ef4444" title="Dissocier" sub="Tes cours restent sur le téléphone" chevron={false}
            onClick={() => { unpair(); toast({ text: 'App dissociée du PC.' }); }} />
        </Group>
      )}

      <div className="group-title">{p ? 'Associer de nouveau' : 'Scanner le QR code du PC'}</div>
      <div className="hint" style={{ marginTop: 0 }}>Sur le PC : logiciel CAPES SES › <b>Réglages › Téléphone</b> › active l'accès, puis vise le QR code « Application Android ».</div>
      {scan.on ? (
        <div className="scan">
          <video ref={scan.videoRef} playsInline muted />
          <div className="frame" />
          <div className="msg">Vise le QR code du PC</div>
        </div>
      ) : (
        <button className="big-pick" style={{ marginBottom: 12 }} disabled={busy} onClick={scan.start}><Icon name="camera" size={34} />{busy ? 'Connexion…' : 'Scanner le QR code'}</button>
      )}
      {scan.on && <button className="mbtn plain" onClick={scan.stop}>Arrêter la caméra</button>}
      {scan.err && <div className="hint" style={{ color: 'var(--danger)' }}>{scan.err}</div>}

      <div className="label">Ou colle le lien affiché sur le PC</div>
      <textarea className="field" style={{ minHeight: 80 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="http://192.168.…:47821/?t=…" />
      <button className="mbtn soft" style={{ marginTop: 10 }} disabled={!text.trim() || busy} onClick={() => connect(text)}><Icon name="link" size={18} /> Associer</button>
      <div className="hint">À la maison, le téléphone et le PC doivent être sur le même Wi-Fi. Ailleurs, installe Tailscale sur les deux (même compte) : l'app l'utilisera toute seule.</div>
    </Page>
  );
}
