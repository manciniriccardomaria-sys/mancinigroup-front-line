import { deleteField, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import type { CallTask } from './callCenter';
import { getTaskLastActionDate } from './callHistory';
import { db } from './firebase';
import { getItalyDate } from './lib/utils';

export function isTaskAcquired(task: CallTask): boolean {
  return Boolean(task.acquisition) || task.status === 'ripreso';
}

export function getTaskAcquisitionDate(task: CallTask): string {
  if (task.acquisition?.recordedAt) return getItalyDate(task.acquisition.recordedAt.toDate());
  return task.status === 'ripreso' ? getTaskLastActionDate(task) : '';
}

export function canRegisterAcquisition(task: CallTask): boolean {
  return task.status !== 'da_chiamare' && !isTaskAcquired(task);
}

export function saveCallAcquisition(task: CallTask, register: boolean): Promise<void> {
  const ref = doc(db, 'call_tasks', task.id);
  return runTransaction(db, async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error('La chiamata non è più disponibile.');

    const current = { ...snapshot.data(), id: snapshot.id } as CallTask;
    if (register) {
      if (isTaskAcquired(current)) return;
      if (!canRegisterAcquisition(current)) {
        throw new Error('La chiamata risulta ancora da effettuare. Aggiorna prima il suo stato.');
      }
      transaction.update(ref, { acquisition: { recorded: true, recordedAt: serverTimestamp() } });
    } else if (current.acquisition) {
      if (!task.acquisition?.recordedAt?.isEqual(current.acquisition.recordedAt)) {
        throw new Error('L’acquisizione è cambiata. Controlla l’elenco e riprova.');
      }
      transaction.update(ref, { acquisition: deleteField() });
    }
  });
}
