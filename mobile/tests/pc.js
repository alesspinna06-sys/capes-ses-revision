// Faux « logiciel du PC » pour les essais : la vraie base et les vraies réponses de synchronisation, sans l'interface.
import * as db from '../../src/lib/db.js';
import { answer } from '../../src/lib/phoneLibrary.js';
window.pc = { db, answer };
