import { useState as useEmptyOilState } from 'react';
import { post as emptyOilPost } from '../../api';
import { Button as EmptyOilButton } from '../../../ui/primitives';
export function EmptyOilVesselAction({id,name,onDone,label="Svuota cisterna"}:{id:string;name:string;onDone:()=>void;label?:string}) {
 const [busy,setBusy]=useEmptyOilState(false);const [message,setMessage]=useEmptyOilState('');
 async function run(){setBusy(true);setMessage('');try{
 const url=`/warehouse/locations/${id}/empty-oil`;
 const q=await emptyOilPost<{token:string;litres:string;value:string;count:number;remainingLitres:string}>(url,{});
 if(!window.confirm(`Scartare da ${name} ${q.litres} L liberi (${q.count} lotti), perdita ${q.value} €? Olio non scartato: ${q.remainingLitres} L. Operazione definitiva.`))return;
 await emptyOilPost(url,{expectedToken:q.token});setMessage(`${q.litres} L scartati.`);onDone();
 }catch(e){setMessage(e instanceof Error?e.message:'Svuotamento non riuscito');}finally{setBusy(false);}}
 return <div className="oe-stack"><EmptyOilButton variant="secondary" loading={busy} onClick={()=>void run()}>{label}</EmptyOilButton>{message?<p role="status">{message}</p>:null}</div>;
}
