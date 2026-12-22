/** Verifica la quantità acquistabile sul medesimo tetto distrettuale del mercato NPC.
 * Solo stima: l'acquisto deve ricontrollare i limiti sotto lock nella stessa transazione. */
export type QuotaConferenti={mensaGrammi:number;olioGrammi:number;residuoMensaGrammi:number;residuoOlioGrammi:number;residuoDistrettoGrammi:number};
export function verificaQuotaConferenti(x:QuotaConferenti):{ammissibile:boolean;motivi:string[]} {
 for(const [k,v] of Object.entries(x))if(!Number.isSafeInteger(v)||v<0)throw new Error(`Quota ${k} non valida`);
 const motivi:string[]=[];
 if(x.mensaGrammi>x.residuoMensaGrammi)motivi.push('Limite aziendale mensa insufficiente');
 if(x.olioGrammi>x.residuoOlioGrammi)motivi.push('Limite aziendale olio insufficiente');
 if(BigInt(x.mensaGrammi)+BigInt(x.olioGrammi)>BigInt(x.residuoDistrettoGrammi))motivi.push('Bacino distrettuale condiviso insufficiente');
 if(x.mensaGrammi===0&&x.olioGrammi===0)motivi.push('Nessuna quantità selezionata');
 return {ammissibile:motivi.length===0,motivi};
}
