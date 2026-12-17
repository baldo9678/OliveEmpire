/** Scenario informativo: non autorizza operazioni, non promette vendite. */
export function economicScenario(input: { quantity: number; net: number; content: number; conversion: number; commission: number | null; price: number | null; extra: number }) {
  const {quantity,net,content,conversion,commission,price,extra}=input;
  if (![quantity,net,content,conversion,extra].every(Number.isFinite) || quantity<=0 || net<=0 || content<0 || conversion<0 || extra<0) return null;
  const units=Math.floor(quantity/net); if (!Number.isSafeInteger(units) || units>1e9) return null;
  const used=units*net, residual=Math.max(0,quantity-used), material=units*content, incremental=units*conversion+extra, total=material+incremental;
  const validRate=commission!==null && Number.isFinite(commission) && commission>=0 && commission<1;
  const gross=price!==null && Number.isFinite(price) && price>0 ? units*price : null;
  const fee=gross!==null && validRate ? gross*commission! : null;
  const contribution=fee!==null && gross!==null ? gross-fee-total : null;
  return {units,used,residual,material,incremental,total,gross,fee,contribution,margin:contribution!==null && gross!==null && gross>0?contribution/gross:null,breakEven:validRate&&units>0?total/units/(1-commission!):null};
}
