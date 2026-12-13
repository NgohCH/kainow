import { parentPort, workerData } from 'node:worker_threads';
import { packSheets, type SheetSpec } from './sheets';
import { readSheetsHere } from './sheets-read';

/** One file per worker: read it, post its rows or the plain refusal, and exit. */
export interface SheetsWorkerData {
  bytes: Uint8Array;
  specs: readonly SheetSpec[];
  ignoredSheets: readonly string[];
}

const { bytes, specs, ignoredSheets } = workerData as SheetsWorkerData;
void readSheetsHere(Buffer.from(bytes), specs, ignoredSheets).then((r) => parentPort?.postMessage('error' in r ? r : packSheets(r)));
