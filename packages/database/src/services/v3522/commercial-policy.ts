import type { WorldV3522 } from './context';
import { npcLiquidationActive } from './npc-liquidation-curve';
import { maybeOne, type Queryable } from '../../db';
export const commercialV11C = (w: WorldV3522) => npcLiquidationActive(String(w.alpha?.scenario ?? ''));
export const nationalAgentTypes = ['Nazionale', 'Direttore grandi clienti', 'Key Account GDO'];
export async function hasNationalAgent(q: Queryable, companyId: string, at: Date, district?: string): Promise<boolean> {
  return !!await maybeOne(q, `SELECT 1 FROM com_agents WHERE company_id=$1 AND agent_type=ANY($2::text[]) AND status IN ('active','notice') AND period_started_at <= $3 AND period_ends_at > $3 AND ($4::text IS NULL OR (agent_type='Key Account GDO' AND home_district=$4) OR (agent_type<>'Key Account GDO' AND split_part(home_district,'-',1)=split_part($4,'-',1))) LIMIT 1`, [companyId,nationalAgentTypes,at,district??null]);
}

/** Grossista is the wholesale distributor channel for commission purposes in the industrial alpha. */
export const commissionChannel = (w:WorldV3522, channel:string):string => commercialV11C(w) && channel === 'grossista' ? 'distributore' : channel;
