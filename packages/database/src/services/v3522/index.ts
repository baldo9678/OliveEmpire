import { returnFromVacation } from './vacation';
import { saturationPlanDeadline } from './revolving';
import { inactivityCheck } from './account';
/**
 * Servizi database del motore 3.5.22 (M01). Usati solo per mondi `engine_version = '3.5.22'`; riusano le
 * infrastrutture conformi (transazioni, scheduler, ledger, outbox, idempotenza, prenotazioni di cassa, lotti).
 */
import type { HandlerRegistry } from '../scheduler';
import { jobHandlersV3522, type JobKindRegistry } from './jobs';
import { seasonHandlersV3522 } from './world';
import { completeIrrigationInstall } from './irrigation';
import { deliverMaterial } from './agri-assets';
import { completeCleaning, containerReturnArrived, deliverPackaging, processContainerReturns } from './warehouse';
import { siteTransferArrival } from './site-transfers';
import { b2bShipCheck } from './satisfaction';
import { ecomArrival } from './ecommerce';
import { closeTender, gdoDeliveryCheck, gdoDeliveryDue } from './gdo-contracts';
import { agentPeriodEnd, agentProspect, fairOpen } from './agents-fairs';
import { containerTransferArrival, containerTransferReturn } from './container-transfers';
import { completePack } from './packaging';
import { departContract, deliverContract } from './market';
import { settleSupplierPayable } from './supplier-credit';
import { closeAuction } from './auctions';
import { maybeOne } from '../../db';
import { completePass, harvestTick, startPass } from './agri-ops';
import { agriSlotUpdate } from './agri-season';
import { completeRenewal } from './agri-planning';
import { assetReady, completeAssetUpgrade, completeExpansion } from './industry';
import { completeBlend } from './industry-oil';
import { completeCampaign, completeIndustryJob, constructionStep, queueRecheck, scrapSmallOliveSilosWorldTx } from './industry-pipeline';
import { loadWorldV3522 } from './context';
import { completeRetailBuild, completeRetailExpansion, retailTick } from './retail';
import { collectReceivable } from './receivables';
import { b2bArrival, refreshB2BDispatch, b2bOrderWindow, expireB2BOffer } from './b2b-pipeline';
import { payInstallment } from './loans';
import { payTax } from './taxes';
import { refreshCreditStatus } from './credit';
import { completeCenterWork, completeResearch, researchStepDue } from './research';
import { completeRetrofit } from './retrofit';
import { closeConsortiumAuction, consortiumContractDeadline } from './consortium';
import { closeElection, councillorActivityCheck } from './consortium-gov';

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
export * from './industrial-assistant';
export * from './supplier-credit';
export * from './auctions';
export * from './agri-ops';
export * from './agri-season';
export * from './agri-planning';
export * from './industry';
export * from './industry-oil';
export * from './oil-homogenize';
export * from './industry-pipeline';
export * from './industry-lifecycle';
export * from './warehouse';
export * from './packaging';
export * from './freight';
export * from './market';

/** Registro completo degli handler v3.5.22 per un worker con `engineVersion: '3.5.22'`. */
export function handlersV3522(kinds: JobKindRegistry = {}): HandlerRegistry {
  return {
    ...seasonHandlersV3522, ...jobHandlersV3522(kinds),
    IRRIGATION_INSTALL_COMPLETE: async ({ tx, event, logicalNow }) => { await completeIrrigationInstall(tx, String(event.payload.plotId), logicalNow); },
    AGRI_MATERIAL_DELIVERY: async ({ tx, event, logicalNow }) => { await deliverMaterial(tx, String(event.payload.orderId), logicalNow); },
    PKG_ORDER_DELIVERY: async ({ tx, event, logicalNow }) => { await deliverPackaging(tx, String(event.payload.orderId), logicalNow); },
    // P0-13: saldo automatico del debito verso fornitore al giorno di saldo (idempotente; se scaduto si riprova la settimana dopo)
    INVOICE_DUE: async ({ tx, event, logicalNow }) => { await settleSupplierPayable(tx, String(event.payload.commitmentId), logicalNow, 'due'); },
    // M06-S03: chiusura e liquidazione dell'asta (idempotente, offline)
    AUCTION_CLOSE: async ({ tx, event, logicalNow }) => { await closeAuction(tx, String(event.payload.auctionId), logicalNow); },
    AGRI_PASS_START: async ({ tx, event, logicalNow }) => { await startPass(tx, String(event.payload.passId), logicalNow); },
    AGRI_HARVEST_TICK: async ({ tx, event, logicalNow }) => { await harvestTick(tx, String(event.payload.passId), logicalNow); },
    AGRI_PASS_COMPLETE: async ({ tx, event, logicalNow }) => { await completePass(tx, String(event.payload.passId), logicalNow); },
    AGRI_RENEWAL_COMPLETE: async ({ tx, event, logicalNow }) => { await completeRenewal(tx, String(event.payload.renewalId), logicalNow); },
    IND_EXPANSION_COMPLETE: async ({ tx, event, logicalNow }) => { await completeExpansion(tx, String(event.payload.expansionId), logicalNow); },
    IND_ASSET_READY: async ({ tx, event, logicalNow }) => { await assetReady(tx, String(event.payload.assetId), logicalNow); },
    IND_UPGRADE_COMPLETE: async ({ tx, event, logicalNow }) => { await completeAssetUpgrade(tx, String(event.payload.upgradeId), logicalNow); },
    IND_BLEND_COMPLETE: async ({ tx, event, logicalNow }) => { await completeBlend(tx, String(event.payload.jobId), logicalNow); },
    IND_CONSTRUCTION_STEP: async ({ tx, event, logicalNow }) => { await constructionStep(tx, String(event.payload.siteId), logicalNow); },
    IND_JOB_COMPLETE: async ({ tx, event, logicalNow }) => {
      const id = String(event.payload.jobId);
      const k = await maybeOne<{ kind: string }>(tx, 'SELECT kind FROM ind_jobs WHERE id = $1', [id]);
      if (k?.kind === 'pack') await completePack(tx, id, logicalNow); else await completeIndustryJob(tx, id, logicalNow);
    },
    PKG_CONTAINER_CLEAN: async ({ tx, event, logicalNow }) => { await completeCleaning(tx, String(event.payload.containerId), Number(event.payload.cycle), logicalNow); },
    MKT_CONTRACT_DEPART: async ({ tx, event, logicalNow }) => { await departContract(tx, String(event.payload.contractId), logicalNow); },
    CONTRACT_DELIVERY: async ({ tx, event, logicalNow }) => { await deliverContract(tx, String(event.payload.contractId), logicalNow); },
    CONTAINER_RETURN: async ({ tx, event, logicalNow }) => { await processContainerReturns(tx, event.world_id, logicalNow); },
    IND_CAMPAIGN_COMPLETE: async ({ tx, event, logicalNow }) => { await completeCampaign(tx, String(event.payload.campaignId), logicalNow); },
    // 3.5.22.9: centro vendita, crediti verso clienti, aggregazione B2B (idempotenti, offline)
    RETAIL_BUILD_COMPLETE: async ({ tx, event, logicalNow }) => { if(event.payload.expansionId) await completeRetailExpansion(tx,String(event.payload.expansionId),logicalNow); else await completeRetailBuild(tx, String(event.payload.centerId), logicalNow); },
    RETAIL_TICK: async ({ tx, event, logicalNow }) => { await retailTick(tx, String(event.payload.centerId), logicalNow); },
    IND_QUEUE_RECHECK: async ({ tx, event, logicalNow }) => { await queueRecheck(tx, await loadWorldV3522(tx, event.world_id), event.payload as never, logicalNow); },
    RECEIVABLE_DUE: async ({ tx, event, logicalNow }) => { await collectReceivable(tx, String(event.payload.receivableId), logicalNow); },
    LOAN_PAYMENT: async ({ tx, event, logicalNow }) => { await payInstallment(tx, String(event.payload.loanId), Number(event.payload.n), logicalNow); },
    TAX_PAYMENT: async ({ tx, event, logicalNow }) => { await payTax(tx, String(event.payload.companyId), Number(event.payload.seasonNo), logicalNow); },
    RD_STEP: async ({ tx, event, logicalNow }) => { await researchStepDue(tx, String(event.payload.projectId), Number(event.payload.n), logicalNow); },
    RD_COMPLETE: async ({ tx, event, logicalNow }) => { await completeResearch(tx, String(event.payload.projectId), logicalNow); },
    RD_CENTER_COMPLETE: async ({ tx, event, logicalNow }) => { await completeCenterWork(tx, String(event.payload.workId), logicalNow); },
    IND_RETROFIT_COMPLETE: async ({ tx, event, logicalNow }) => { await completeRetrofit(tx, String(event.payload.retrofitId), logicalNow); },
    // M10-S01: chiusura delle aste consortili e scadenza delle commesse (idempotenti, offline)
    CONS_AUCTION_CLOSE: async ({ tx, event, logicalNow }) => { await closeConsortiumAuction(tx, String(event.payload.contractId), logicalNow); },
    CONS_CONTRACT_DEADLINE: async ({ tx, event, logicalNow }) => { await consortiumContractDeadline(tx, String(event.payload.contractId), logicalNow); },
    // M10-S02: decadenza dei consiglieri per inattività e chiusura delle votazioni straordinarie (offline, idempotenti)
    CONS_BOARD_INACTIVITY: async ({ tx, event, logicalNow }) => { await councillorActivityCheck(tx, String(event.payload.memberId), logicalNow); },
    CONS_ELECTION_CLOSE: async ({ tx, event, logicalNow }) => { await closeElection(tx, String(event.payload.electionId), logicalNow); },
    CREDIT_STATUS_CHECK: async ({ tx, event, logicalNow }) => { await refreshCreditStatus(tx, event.world_id, String(event.payload.companyId), logicalNow); },
    // Eventi già in calendario: il vecchio raggruppamento non è più necessario.
    B2B_AGGREGATION_CLOSE: async ({ tx, event, logicalNow }) => { await refreshB2BDispatch(tx, await loadWorldV3522(tx, event.world_id), String(event.payload.companyId), logicalNow); },
    CONTAINER_RETURN_ARRIVAL: async ({ tx, event, logicalNow }) => { await containerReturnArrived(tx, String(event.payload.returnId), logicalNow); },
    SITE_TRANSFER_ARRIVAL: async ({ tx, event, logicalNow }) => { await siteTransferArrival(tx, String(event.payload.transferId), logicalNow); },
    AGENT_PROSPECT: async ({ tx, event, logicalNow }) => { await agentProspect(tx, event.payload as { agentId: string; periodNo: number; idx: number }, logicalNow); },
    AGENT_PERIOD_END: async ({ tx, event, logicalNow }) => { await agentPeriodEnd(tx, event.payload as { agentId: string; periodNo: number }, logicalNow); },
    FAIR_OPEN: async ({ tx, event, logicalNow }) => { await fairOpen(tx, event.world_id, event.payload as { fair: string; season: number }, logicalNow); },
    CONTAINER_TRANSFER_ARRIVAL: async ({ tx, event, logicalNow }) => { await containerTransferArrival(tx, String(event.payload.transferId), logicalNow); },
    CONTAINER_TRANSFER_RETURN: async ({ tx, event, logicalNow }) => { await containerTransferReturn(tx, String(event.payload.transferId), logicalNow); },
    GDO_TENDER_CLOSE: async ({ tx, event, logicalNow }) => { await closeTender(tx, String(event.payload.tenderId), logicalNow); },
    GDO_DELIVERY_DUE: async ({ tx, event, logicalNow }) => { await gdoDeliveryDue(tx, String(event.payload.deliveryId), logicalNow); },
    GDO_DELIVERY_CHECK: async ({ tx, event, logicalNow }) => { await gdoDeliveryCheck(tx, event.payload as { deliveryId?: string; contractId?: string; kind: string }, logicalNow); },
    ECOM_ARRIVAL: async ({ tx, event, logicalNow }) => { await ecomArrival(tx, String(event.payload.orderId), logicalNow); },
    B2B_OFFER_EXPIRE: async ({ tx, event, logicalNow }) => { await expireB2BOffer(tx, String(event.payload.orderId), logicalNow); },
    B2B_SHIP_CHECK: async ({ tx, event, logicalNow }) => { await b2bShipCheck(tx, String(event.payload.orderId), logicalNow); },
    B2B_ARRIVAL: async ({ tx, event, logicalNow }) => { await b2bArrival(tx, String(event.payload.orderId), logicalNow); },
    B2B_ORDER_WINDOW: async ({ tx, event, logicalNow }) => { await b2bOrderWindow(tx, await loadWorldV3522(tx, event.world_id), String(event.payload.companyId), logicalNow); },
    AGRI_SLOT_UPDATE: async ({ tx, event, logicalNow }) => { await agriSlotUpdate(tx, event.world_id, Number(event.payload.seasonNo), Number(event.payload.slot), logicalNow); await scrapSmallOliveSilosWorldTx(tx,event.world_id,logicalNow); },
    // M11-S02 (3.5.22.14)
    VACATION_END: async ({ tx, event, logicalNow }) => { await returnFromVacation(tx, String(event.payload.vacationId), logicalNow, 'auto'); },
    FIN_SATURATION_PLAN_DEADLINE: async ({ tx, event, logicalNow }) => { await saturationPlanDeadline(tx, String(event.payload.revolvingId), logicalNow); },
    ACCOUNT_INACTIVITY_CHECK: async ({ tx, event, logicalNow }) => { await inactivityCheck(tx, event.world_id, String(event.payload.userId), new Date(String(event.payload.periodStart)), logicalNow); },
  };
}
export * from './commercial';
export * from './commercial-s02';
export * from './customers';
export * from './retail';
export * from './receivables';
export * from './b2b-pipeline';
export * from './alpha-npc-bulk';
export * from './alpha-npc-semi';
export * from './site-transfers';
export * from './satisfaction';
export * from './ecommerce';
export * from './gdo-contracts';
export * from './agents-fairs';
export * from './container-transfers';
export * from './distributors';
export * from './alpha-npc-supply';
export * from './nrv';
export * from './private-campaigns';
export * from './retail-marketing';
export * from './finance';
export * from './loans';
export * from './taxes';
export * from './credit';
export * from './financing-targets';
export * from './research';
export * from './retrofit';
export * from './consortium';
export * from './consortium-gov';
export * from './management';
export * from './progression';
export * from './revolving';
export * from './account';
export * from './vacation';
export * from './vacation-state';
export * from './premium';
export * from './commercial-s03';
export * from './alpha-npc';
export * from './conferenti-anteprima';
export * from './conferenti-quota';
