/**
 * Servizi database del motore 3.5.22 (M01). Usati solo per mondi `engine_version = '3.5.22'`; riusano le
 * infrastrutture conformi (transazioni, scheduler, ledger, outbox, idempotenza, prenotazioni di cassa, lotti).
 */
import type { HandlerRegistry } from '../scheduler';
import { jobHandlersV3522, type JobKindRegistry } from './jobs';
import { seasonHandlersV3522 } from './world';
import { completeIrrigationInstall } from './irrigation';

export * from './context';
export * from './world';
export * from './company';
export * from './reservations';
export * from './jobs';
export * from './shell';
export * from './land';
export * from './agronomy';
export * from './irrigation';

/** Registro completo degli handler v3.5.22 per un worker con `engineVersion: '3.5.22'`. */
export function handlersV3522(kinds: JobKindRegistry = {}): HandlerRegistry {
  return {
    ...seasonHandlersV3522, ...jobHandlersV3522(kinds),
    IRRIGATION_INSTALL_COMPLETE: async ({ tx, event, logicalNow }) => { await completeIrrigationInstall(tx, String(event.payload.plotId), logicalNow); },
  };
}
