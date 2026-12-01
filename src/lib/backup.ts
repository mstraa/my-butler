import { format } from 'date-fns';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { SQLiteDatabase } from 'expo-sqlite';

import { nowStamp } from '@/lib/dates';

/*
 * Sauvegarde de la base : une copie complète de butler.db, faite par SQLite lui-même (VACUUM INTO)
 * pour rester cohérente même si l'app écrit au même moment (le journal WAL est inclus).
 * Le fichier obtenu s'ouvre tel quel avec n'importe quel outil SQLite.
 * Les photos des envies vivent à part, dans les documents de l'app : elles ne sont pas dans la copie.
 */

// Type générique : un type « SQLite » pousse certains fournisseurs Android à changer l'extension.
const MIME = 'application/octet-stream';
const LAST_KEY = 'derniere_sauvegarde';

/** Écrit une copie de la base dans le cache de l'app et renvoie le fichier. */
async function snapshot(db: SQLiteDatabase) {
  const dir = new Directory(Paths.cache, 'sauvegardes');
  if (dir.exists) dir.delete(); // une seule copie à la fois : rien ne s'accumule dans le cache
  dir.create({ intermediates: true });
  const file = new File(dir, `my-personal-life-${format(new Date(), 'yyyy-MM-dd-HHmm')}.db`);
  // VACUUM INTO attend un chemin de fichier, pas une adresse file://.
  const path = decodeURIComponent(file.uri.replace(/^file:\/\//, ''));
  await db.execAsync(`VACUUM INTO '${path.replaceAll("'", "''")}'`);
  if (!file.exists || !file.size) throw new Error('La copie de la base est vide.');
  return file;
}

async function markDone(db: SQLiteDatabase) {
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    LAST_KEY, nowStamp(),
  );
}

/** Instant (`YYYY-MM-DDTHH:mm`) de la dernière sauvegarde, ou null. */
export async function getLastBackup(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', LAST_KEY);
  return row?.value ?? null;
}

/**
 * Enregistre la copie dans un dossier choisi par l'utilisateur (Téléchargements, carte SD, Drive…).
 * Renvoie le nom du fichier, ou null si l'utilisateur ferme le sélecteur.
 */
export async function saveBackupToFolder(db: SQLiteDatabase) {
  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync();
  } catch {
    return null; // sélecteur fermé sans choisir
  }
  const copy = await snapshot(db);
  const dest = dir.createFile(copy.name, MIME);
  dest.write(await copy.bytes());
  await markDone(db);
  return dest.name || copy.name;
}

/** Ouvre la feuille de partage Android avec la copie (Drive, e-mail, Quick Share…). */
export async function shareBackup(db: SQLiteDatabase) {
  if (!(await Sharing.isAvailableAsync())) throw new Error("Le partage n'est pas disponible sur cet appareil.");
  const copy = await snapshot(db);
  await Sharing.shareAsync(copy.uri, { mimeType: MIME, dialogTitle: 'Sauvegarder la base' });
  // Pas de date ici : Android ne dit pas si l'envoi est allé au bout (feuille fermée = rien d'envoyé).
}
