// Navigation façon iOS : une pile d'écrans par onglet, l'écran poussé glisse depuis la droite,
// l'écran du dessous recule d'un tiers ; on revient en glissant le doigt depuis le bord gauche.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../src/components/Icon.jsx';

const NavCtx = createContext({ push() {}, pop() {}, depth: 1, active: true });
export const useNav = () => useContext(NavCtx);

/**
 * `root` = premier écran ; `render(screen)` transforme { name, props } en élément.
 * `register({ depth, pop })` permet au bouton Retour d'Android de dépiler l'onglet actif.
 */
export function Stack({ root, render, active, register }) {
  const [entries, setEntries] = useState([{ id: 0, screen: root, phase: 'idle' }]);
  const nextId = useRef(1);
  const nodes = useRef(new Map());

  const push = useCallback((name, props = {}) => {
    setEntries((es) => (es.some((e) => e.phase === 'leave') ? es : [...es, { id: nextId.current++, screen: { name, props }, phase: 'enter' }]));
  }, []);
  const pop = useCallback(() => {
    setEntries((es) => {
      const live = es.filter((e) => e.phase !== 'leave');
      if (live.length < 2) return es;
      const top = live[live.length - 1];
      return es.map((e) => (e.id === top.id ? { ...e, phase: 'leave' } : e));
    });
  }, []);
  const popToRoot = useCallback(() => setEntries((es) => es.slice(0, 1)), []);
  const remove = useCallback((id) => setEntries((es) => es.filter((e) => e.id !== id)), []);
  const settle = useCallback((id) => setEntries((es) => es.map((e) => (e.id === id && e.phase === 'enter' ? { ...e, phase: 'idle' } : e))), []);

  const live = entries.filter((e) => e.phase !== 'leave');
  useEffect(() => { register?.({ depth: live.length, pop, popToRoot, push, topName: live[live.length - 1]?.screen.name }); });

  // Glisser depuis le bord gauche pour revenir (suit le doigt, puis termine ou annule)
  const drag = useRef(null);
  const onEdgeDown = (e) => {
    if (live.length < 2) return;
    const top = nodes.current.get(live[live.length - 1].id);
    const below = nodes.current.get(live[live.length - 2].id);
    if (!top || !below) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { x0: e.clientX, t0: performance.now(), top, below, w: top.offsetWidth, dx: 0, lastX: e.clientX, lastT: performance.now(), v: 0 };
    top.style.transition = 'none'; below.style.transition = 'none';
    below.querySelector(':scope > .scr-dim')?.style.setProperty('transition', 'none');
  };
  const onEdgeMove = (e) => {
    const d = drag.current; if (!d) return;
    const dx = Math.max(0, e.clientX - d.x0);
    const now = performance.now();
    d.v = (e.clientX - d.lastX) / Math.max(1, now - d.lastT); d.lastX = e.clientX; d.lastT = now; d.dx = dx;
    const p = Math.min(1, dx / d.w);
    d.top.style.transform = `translate3d(${dx}px,0,0)`;
    d.below.style.transform = `translate3d(${-28 * (1 - p)}%,0,0)`;
    const dim = d.below.querySelector(':scope > .scr-dim'); if (dim) dim.style.opacity = String(0.18 * (1 - p));
  };
  const onEdgeUp = () => {
    const d = drag.current; if (!d) return; drag.current = null;
    const done = d.dx > d.w * 0.33 || d.v > 0.45;
    const ease = 'transform .34s cubic-bezier(.32,.72,0,1)';
    d.top.style.transition = ease; d.below.style.transition = ease;
    const dim = d.below.querySelector(':scope > .scr-dim');
    if (dim) { dim.style.transition = 'opacity .34s cubic-bezier(.32,.72,0,1)'; dim.style.opacity = done ? '0' : ''; }
    const id = live[live.length - 1].id;
    if (done) {
      d.top.style.transform = 'translate3d(100%,0,0)';
      d.below.style.transform = 'translate3d(0,0,0)';
      setTimeout(() => {
        remove(id);
        [d.below, dim].forEach((n) => n && n.removeAttribute('style'));
      }, 330);
    } else {
      d.top.style.transform = ''; d.below.style.transform = '';
      setTimeout(() => { [d.top, d.below, dim].forEach((n) => n && n.removeAttribute('style')); }, 360);
    }
  };

  return (
    <div className="stack">
      {entries.map((e, i) => {
        const isTop = e.id === live[live.length - 1]?.id;
        const below = e.phase !== 'leave' && entries.slice(i + 1).some((x) => x.phase !== 'leave');
        return (
          <div key={e.id} ref={(n) => (n ? nodes.current.set(e.id, n) : nodes.current.delete(e.id))}
            className={`scr ${i > 0 ? 'pushed' : ''} ${below ? 'below' : ''} ${e.phase === 'enter' ? 'enter' : ''} ${e.phase === 'leave' ? 'leave' : ''}`}
            aria-hidden={!isTop}
            onAnimationEnd={(ev) => { if (ev.target !== ev.currentTarget) return; if (e.phase === 'leave') remove(e.id); else if (e.phase === 'enter') settle(e.id); }}>
            <Frame value={{ push, pop, popToRoot, depth: i + 1, active: active && isTop, prevTitle: entries[i - 1]?.screen.props?.title }}>
              {render(e.screen)}
            </Frame>
            {i > 0 && isTop && <div className="edge" onPointerDown={onEdgeDown} onPointerMove={onEdgeMove} onPointerUp={onEdgeUp} onPointerCancel={onEdgeUp} />}
            <div className="scr-dim" />
          </div>
        );
      })}
    </div>
  );
}

function Frame({ value, children }) {
  const v = useMemo(() => value, [value.push, value.pop, value.depth, value.active, value.prevTitle]); // eslint-disable-line react-hooks/exhaustive-deps
  return <NavCtx.Provider value={v}>{children}</NavCtx.Provider>;
}

/**
 * Page avec grand titre : en défilant, le titre passe dans la barre du haut qui devient du verre.
 * `onRefresh` : tirer vers le bas pour lancer (ex. synchroniser).
 */
export function Page({ title, sub, large = true, right, back, children, onRefresh, noTabs, onScroll, scrollRef, className = '' }) {
  const nav = useNav();
  const pageRef = useRef(null);
  const sRef = useRef(null);
  const raf = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const pull = useRef({ y0: null, d: 0 });

  useLayoutEffect(() => { if (scrollRef) scrollRef.current = sRef.current; });
  const handleScroll = () => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const el = sRef.current; if (!el || !pageRef.current) return;
      const sc = large ? Math.min(1, Math.max(0, (el.scrollTop - 18) / 30)) : 1;
      pageRef.current.style.setProperty('--sc', sc.toFixed(3));
      onScroll?.(el);
    });
  };

  const onTouchStart = (e) => { if (onRefresh && sRef.current.scrollTop <= 0 && !refreshing) pull.current = { y0: e.touches[0].clientY, d: 0 }; };
  const onTouchMove = (e) => {
    const p = pull.current; if (p.y0 == null) return;
    const d = e.touches[0].clientY - p.y0;
    if (d <= 0) { p.d = 0; pageRef.current.style.setProperty('--pull', '0'); return; }
    p.d = d;
    pageRef.current.style.setProperty('--pull', Math.min(1, d / 90).toFixed(3));
  };
  const onTouchEnd = async () => {
    const p = pull.current; if (p.y0 == null) return;
    pull.current = { y0: null, d: 0 };
    if (p.d > 90 && onRefresh) {
      setRefreshing(true); pageRef.current.style.setProperty('--pull', '1');
      try { await onRefresh(); } finally { setRefreshing(false); pageRef.current?.style.setProperty('--pull', '0'); }
    } else pageRef.current.style.setProperty('--pull', '0');
  };

  const showBack = back !== false && nav.depth > 1;
  return (
    <div className={`page ${noTabs ? 'no-tabs' : ''} ${className}`} ref={pageRef}>
      <div className={`navbar ${large ? '' : 'solid'}`}>
        <div className="navbar-bg" />
        <div className="nav-left">
          {showBack && (
            <button className="nav-back" onClick={nav.pop} aria-label="Retour">
              <Icon name="left" size={26} /><span>{typeof back === 'string' ? back : nav.prevTitle || 'Retour'}</span>
            </button>
          )}
        </div>
        <div className="nav-title">{title}</div>
        <div className="nav-right">{right}</div>
      </div>
      {onRefresh && <div className={`ptr ${refreshing ? 'spin' : ''}`}><Icon name="refresh" size={22} /></div>}
      <div className="page-scroll" ref={sRef} onScroll={handleScroll} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
        {large && <h1 className="large-title">{title}</h1>}
        {large && sub && <div className="large-sub">{sub}</div>}
        {children}
      </div>
    </div>
  );
}
