import { parentPort, workerData } from 'node:worker_threads';
import { packImport, readImportXlsxHere } from './parse';

/** One task list per worker: read it, post its rows or the plain refusal, and exit. */
export interface ImportWorkerData {
  bytes: Uint8Array;
  maxRows: number;
}

const { bytes, maxRows } = workerData as ImportWorkerData;
void readImportXlsxHere(Buffer.from(bytes), maxRows).then((r) => parentPort?.postMessage('error' in r ? r : packImport(r)));
