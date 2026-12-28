import type { HornSampleMeta, MidiSong, SoundItem } from '../types/sound';

const DB_NAME = 'cabdeck_local_audio_v1';
const DB_VERSION = 2;
const STORE_SOUNDS = 'custom_sounds';
const STORE_MIDI = 'midi_files';
const STORE_HORN_SAMPLES = 'horn_samples';

export interface StoredCustomSoundRecord {
  meta: SoundItem;
  blob: Blob;
}

export interface StoredMidiRecord {
  song: MidiSong;
  bytes: ArrayBuffer;
}

export interface StoredHornSampleRecord {
  meta: HornSampleMeta;
  blob: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_SOUNDS)) {
        db.createObjectStore(STORE_SOUNDS, { keyPath: 'meta.id' });
      }
      if (!db.objectStoreNames.contains(STORE_MIDI)) {
        db.createObjectStore(STORE_MIDI, { keyPath: 'song.id' });
      }
      if (!db.objectStoreNames.contains(STORE_HORN_SAMPLES)) {
        db.createObjectStore(STORE_HORN_SAMPLES, { keyPath: 'meta.id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open local audio storage.'));
  });
}

// --- Custom Soundboard Audio Files ---

export async function saveCustomSoundRecord(record: StoredCustomSoundRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SOUNDS, 'readwrite');
    tx.objectStore(STORE_SOUNDS).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Could not save audio file locally.'));
    };
  });
}

export async function getAllCustomSoundRecords(): Promise<StoredCustomSoundRecord[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SOUNDS, 'readonly');
      const req = tx.objectStore(STORE_SOUNDS).getAll();
      req.onsuccess = () => {
        db.close();
        resolve((req.result as StoredCustomSoundRecord[]) ?? []);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Could not read saved audio files.'));
      };
    });
  } catch {
    return [];
  }
}

export async function getCustomSoundBlob(id: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SOUNDS, 'readonly');
      const req = tx.objectStore(STORE_SOUNDS).get(id);
      req.onsuccess = () => {
        db.close();
        const record = req.result as StoredCustomSoundRecord | undefined;
        resolve(record?.blob ?? null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Could not load saved audio file.'));
      };
    });
  } catch {
    return null;
  }
}

export async function deleteCustomSoundRecord(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SOUNDS, 'readwrite');
    tx.objectStore(STORE_SOUNDS).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Could not delete saved audio file.'));
    };
  });
}

export async function updateCustomSoundMeta(meta: SoundItem): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SOUNDS, 'readwrite');
    const store = tx.objectStore(STORE_SOUNDS);
    const getReq = store.get(meta.id);
    getReq.onsuccess = () => {
      const existing = getReq.result as StoredCustomSoundRecord | undefined;
      if (existing) {
        store.put({ ...existing, meta });
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Could not update sound details.'));
    };
  });
}

// --- Saved MIDI Files ---

export async function saveMidiRecord(record: StoredMidiRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MIDI, 'readwrite');
    tx.objectStore(STORE_MIDI).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Could not save MIDI file locally.'));
    };
  });
}

export async function getAllMidiRecords(): Promise<StoredMidiRecord[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_MIDI, 'readonly');
      const req = tx.objectStore(STORE_MIDI).getAll();
      req.onsuccess = () => {
        db.close();
        resolve((req.result as StoredMidiRecord[]) ?? []);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Could not load saved MIDI files.'));
      };
    });
  } catch {
    return [];
  }
}

export async function deleteMidiRecord(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MIDI, 'readwrite');
    tx.objectStore(STORE_MIDI).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Could not delete MIDI file.'));
    };
  });
}

// --- Saved Telolet Horn Samples (Primary + Per-Note Overrides) ---

export async function saveHornSampleRecord(record: StoredHornSampleRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_HORN_SAMPLES, 'readwrite');
    tx.objectStore(STORE_HORN_SAMPLES).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Could not save horn sample locally.'));
    };
  });
}

export async function getAllHornSampleRecords(): Promise<StoredHornSampleRecord[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_HORN_SAMPLES, 'readonly');
      const req = tx.objectStore(STORE_HORN_SAMPLES).getAll();
      req.onsuccess = () => {
        db.close();
        resolve((req.result as StoredHornSampleRecord[]) ?? []);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Could not load saved horn samples.'));
      };
    });
  } catch {
    return [];
  }
}

export async function deleteHornSampleRecord(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_HORN_SAMPLES, 'readwrite');
    tx.objectStore(STORE_HORN_SAMPLES).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Could not remove horn sample.'));
    };
  });
}
