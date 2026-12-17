import { useState, type ReactNode } from 'react';
/** Illustrations of families, never exact size, ownership or capacity. */
export function AlphaArt({name,fallback,className=''}:{name:string;fallback:ReactNode;className?:string}) {
 const [failed,setFailed]=useState<string|null>(null);
 return failed===name? <>{fallback}</>:<img className={`${className} oe-alpha-art`} src={`${import.meta.env.BASE_URL}oe-alpha/${name}.webp`} alt="" loading="lazy" decoding="async" onError={()=>setFailed(name)}/>;
}
