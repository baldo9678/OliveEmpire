import { packagingIllustration } from './stock-presentation';
import { AlphaArt } from '../../../art/AlphaArt';
/** Category illustrations, not exact catalogue assets or physical capacity. */
export function StockArt({product,format,location}: {product:string;format?:string|null;location?:string}) {
 const pallet=product==='PACKAGING'?packagingIllustration(format):null;
 if(pallet)return <img loading="lazy" className="oe-stock-art oe-alpha-art" src={'/oe-riviera/'+pallet} alt="" style={{objectFit:'contain'}}/>;
 const container=location==='container'||product==='CONTAINER'||format==='PK04';
 const tank=location==='inox_tank'||location==='mensa_silo';
 const bottle=product==='OIL'||['PK05','PK06','PK07'].includes(format??'');
 const fallback=<svg className="oe-stock-art" viewBox="0 0 120 76" aria-hidden="true"><ellipse cx="60" cy="65" rx="41" ry="6" fill="#bbc0a5"/>{format==='PK08'?<g><rect x="28" y="16" width="64" height="48" rx="5" fill="#e2e4d8" stroke="#798680" strokeWidth="3"/><path d="M28 32 H92 M28 48 H92 M49 16 V64 M71 16 V64" stroke="#798680" strokeWidth="2"/><rect x="25" y="64" width="70" height="5" fill="#9b8a67"/></g>:format==='PK07'?<g><rect x="37" y="19" width="46" height="46" rx="3" fill="#a6ae87"/><path d="M49 19 V11 H70 V19" fill="none" stroke="#75835e" strokeWidth="4"/><rect x="43" y="32" width="34" height="22" fill="#ede4c9"/></g>:container||tank?<g><path d="M35 21 V58 Q60 72 85 58 V21" fill={location==='inox_tank'?'#9caeae':format==='PK08'?'#c2c8bc':'#b59d64'}/><ellipse cx="60" cy="21" rx="25" ry="9" fill="#d5d9c8"/><path d="M35 35 Q60 48 85 35 M35 50 Q60 63 85 50" fill="none" stroke="#748477" strokeWidth="3"/></g>:product==='FRESH_OLIVES'?<g><path d="M22 37 H98 L89 62 H31 Z" fill="#b89862"/><path d="M28 45 H92 M32 54 H88" stroke="#826d49" strokeWidth="3"/>{[0,1,2,3,4,5,6].map(i=><ellipse key={i} cx={30+i*10} cy={33+(i%2)*5} rx="8" ry="6" fill={i%2?'#536b3c':'#819454'}/>)}</g>:bottle?<g><path d="M51 12 H69 V24 L78 36 V61 Q60 69 42 61 V36 L51 24 Z" fill="#667a40"/><rect x="51" y="8" width="18" height="8" rx="2" fill="#8b7047"/><rect x="45" y="39" width="30" height="17" rx="2" fill="#e6dfbd"/><ellipse cx="60" cy="47" rx="7" ry="4" fill="#8d9c61"/></g>:<g><rect x="35" y="25" width="50" height="39" rx="7" fill={product==='PACKAGING'?'#c8af82':'#a3b87c'}/><rect x="34" y="19" width="52" height="9" rx="2" fill="#867a54"/><rect x="42" y="38" width="36" height="16" rx="2" fill="#ede4c9"/></g>}</svg>;
 const name=format==='PK08'?'ibc':format==='PK04'?'drum':location==='inox_tank'?'inox':format==='PK07'?'tin':format==='PK05'||format==='PK06'?'bottle':null;
 const art=location==='mensa_silo'?'silo':format==='PK03'?'bucket':['PK01','PK02','PK09','PK10'].includes(format??'')?'jar':product==='OIL'?'oil':null;
 if(!name&&art)return <img loading="lazy" className="oe-stock-art oe-alpha-art" src={'/oe-riviera/'+art+'.webp'} alt=""/>;
 return name?<AlphaArt name={name} className="oe-stock-art" fallback={fallback}/>:fallback;
}
