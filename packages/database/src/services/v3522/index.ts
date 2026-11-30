/**
 * Servizi database del motore 3.5.22 (M01). Usati solo per mondi `engine_version = '3.5.22'`; riusano le
 * infrastrutture conformi (transazioni, scheduler, ledger, outbox, idempotenza, prenotazioni di cassa, lotti).
 */
import type { HandlerRegistry } from '../scheduler';
import { jobHandlersV3522, type JobKindRegistry } from './jobs';
import { seasonHandlersV3522 } from './world';
import { completeIrrigationInstall } from './irrigation';
import { deliverMaterial } from './agri-assets';
import { completePass, harvestTick, startPass } from './agri-ops';
import { agriSlotUpdate } from './agri-season';
import { completeRenewal } from './agri-planning';

export * from './context';
export * from './world';
export * from './company';
export * from './reservations';
export * from './jobs';
export * from './shell';
export * from './land';
export * from './agronomy';
export * from './irrigation';
export * from './agri-assets';
export * from './agri-ops';
export * from './agri-season';
export * from './agri-planning';

/** Registro completo degli handler v3.5.22 per un worker con `engineVersion: '3.5.22'`. */
export function handlersV3522(kinds: JobKindRegistry = {}): HandlerRegistry {
  return {
    ...seasonHandlersV3522, ...jobHandlersV3522(kinds),
    IRRIGATION_INSTALL_COMPLETE: async ({ tx, event, logicalNow }) => { await completeIrrigationInstall(tx, String(event.payload.plotId), logicalNow); },
    AGRI_MATERIAL_DELIVERY: async ({ tx, event, logicalNow }) => { await deliverMaterial(tx, String(event.payload.orderId), logicalNow); },
    AGRI_PASS_START: async ({ tx, event, logicalNow }) => { await startPass(tx, String(event.payload.passId), logicalNow); },
    AGRI_HARVEST_TICK: async ({ tx, event, logicalNow }) => { await harvestTick(tx, String(event.payload.passId), logicalNow); },
    AGRI_PASS_COMPLETE: async ({ tx, event, logicalNow }) => { await completePass(tx, String(event.payload.passId), logicalNow); },
    AGRI_RENEWAL_COMPLETE: async ({ tx, event, logicalNow }) => { await completeRenewal(tx, String(event.payload.renewalId), logicalNow); },
    AGRI_SLOT_UPDATE: async ({ tx, event, logicalNow }) => { await agriSlotUpdate(tx, event.world_id, Number(event.payload.seasonNo), Number(event.payload.slot), logicalNow); },
  };
}
