// Petits composants communs de l'app mobile : contrôle segmenté, feuille du bas, listes, notifications.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../src/components/Icon.jsx';

export function Seg({ value, onChange, options }) {
  const i = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className="seg" style={{ '--n': options.length, '--i': i }} role="tablist">
      <span className="seg-pill" />
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Group({ title, color, children }) {
  return (
    <>
      {title && <div className="group-title">{color && <span className="dot" style={{ background: color }} />}{title}</div>}
      <div className="group">{children}</div>
    </>
  );
}

export function Row({ icon, color, title, sub, end, onClick, chevron = !!onClick, plain }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className={`row-i ${plain || !icon ? 'plain' : ''}`} onClick={onClick}>
      {icon && <span className="ic" style={color ? { background: color } : undefined}><Icon name={icon} size={18} /></span>}
      <span className="main"><span className="t">{title}</span>{sub && <span className="s" style={{ display: 'block' }}>{sub}</span>}</span>
      {(end || chevron) && <span className="end">{end}{chevron && <Icon name="right" size={18} className="chev" />}</span>}
    </Tag>
  );
}

/** Feuille qui monte du bas (sommaire, choix…) ; se ferme d'un toucher sur le fond ou avec Retour. */
export function Sheet({ open, onClose, title, children }) {
  const [shown, setShown] = useState(open);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (open) { setShown(true); setClosing(false); }
    else if (shown) { setClosing(true); const t = setTimeout(() => { setShown(false); setClosing(false); }, 280); return () => clearTimeout(t); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { e.preventDefault(); onClose(); };
    window.addEventListener('m-back', h);
    return () => window.removeEventListener('m-back', h);
  }, [open, onClose]);
  if (!shown) return null;
  return createPortal(
    <div className={`sheet-wrap ${closing ? 'closing' : ''}`}>
      <div className="sheet-bg" onClick={onClose} />
      <div className="sheet glass" role="dialog" aria-label={title}>
        <div className="grabber" />
        {title && <h3>{title}</h3>}
        {children}
      </div>
    </div>,
    document.body,
  );
}

export const Bar = ({ value }) => <div className="prog"><i style={{ '--p': Math.max(0, Math.min(1, value || 0)) }} /></div>;

// --- Notifications en haut de l'écran ---
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function Toasts({ children }) {
  const [list, setList] = useState([]);
  const id = useRef(0);
  const toast = useCallback((t) => {
    const x = { id: ++id.current, type: 'info', ...(typeof t === 'string' ? { text: t } : t) };
    setList((l) => [...l.slice(-2), x]);
    setTimeout(() => setList((l) => l.map((y) => (y.id === x.id ? { ...y, out: true } : y))), x.type === 'error' ? 5200 : 3200);
    setTimeout(() => setList((l) => l.filter((y) => y.id !== x.id)), x.type === 'error' ? 5600 : 3600);
  }, []);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div className="toasts" aria-live="polite">
        {list.map((t) => (
          <div key={t.id} className={`toast glass ${t.type} ${t.out ? 'out' : ''}`} onClick={() => setList((l) => l.filter((y) => y.id !== t.id))}>
            <Icon name={t.type === 'error' ? 'alert' : t.type === 'success' ? 'check' : 'sparkles'} size={18} />
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
export function ago(t) {
  if (!t) return 'jamais';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
}
