// Modifier, mettre de côté ou supprimer une flashcard (feuille du bas) ; repart vers le PC à la synchronisation.
import { useEffect, useState } from 'react';
import Icon from '../../src/components/Icon.jsx';
import { deleteCard, getCard, putCard } from '../../src/lib/db.js';
import { Sheet, useToast } from './ui.jsx';
import { syncSoon } from './sync.js';

export function CardSheet({ card, open, onClose, onSaved, onRemoved }) {
  const toast = useToast();
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [sure, setSure] = useState(false);
  useEffect(() => { if (open && card) { setFront(card.front || ''); setBack(card.back || ''); setSure(false); } }, [open, card?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (patch, msg) => {
    const fresh = (await getCard(card.id)) || card;
    const next = { ...fresh, ...patch, updatedAt: Date.now() };
    await putCard(next); syncSoon(); toast({ type: 'success', text: msg }); onClose(); onSaved?.(next);
  };
  if (!card) return null;
  return (
    <Sheet open={open} onClose={onClose} title="Modifier la carte">
      <div className="label" style={{ marginTop: 0 }}>Question</div>
      <textarea className="field" style={{ minHeight: 70 }} value={front} onChange={(e) => setFront(e.target.value)} aria-label="Question" />
      <div className="label">Réponse</div>
      <textarea className="field" style={{ minHeight: 110 }} value={back} onChange={(e) => setBack(e.target.value)} aria-label="Réponse" />
      <div className="btn-row" style={{ flexDirection: 'column', marginTop: 14 }}>
        <button className="mbtn" disabled={!front.trim() || !back.trim()} onClick={() => save({ front: front.trim(), back: back.trim() }, 'Carte modifiée.')}><Icon name="check" size={17} /> Enregistrer</button>
        <button className="mbtn plain" onClick={() => save({ suspended: !card.suspended }, card.suspended ? 'Carte remise dans les révisions.' : 'Carte mise de côté : elle ne sera plus proposée.')}><Icon name={card.suspended ? 'play' : 'pause'} size={17} /> {card.suspended ? 'Remettre en révision' : 'Mettre de côté'}</button>
        <button className="mbtn danger" onClick={async () => { if (!sure) { setSure(true); return; } await deleteCard(card.id); syncSoon(); toast({ text: 'Carte supprimée.' }); onClose(); onRemoved?.(card.id); }}><Icon name="trash" size={17} /> {sure ? 'Toucher encore pour supprimer' : 'Supprimer la carte'}</button>
      </div>
    </Sheet>
  );
}
