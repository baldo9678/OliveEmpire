import { AlphaArt } from '../../../art/AlphaArt';
/** Decorative schematics only: neither physical layout nor capacity. */
export function FactoryArt({kind, family, underground}: {kind:string; underground?:boolean; family?:string|null}) {
 const tank=kind==='inox'||kind==='silo_block';
 const fallback=<svg viewBox="0 0 180 110" aria-hidden="true" className="oe-factory-art"><path d="M8 83 L90 48 L172 83 L90 108 Z" fill="#c7c9ae"/>{kind==='site'?<g><path d="M28 42 L104 42 L151 62 L75 62 Z" fill="#758761"/><path d="M28 42 L28 80 L75 99 L75 62 Z" fill="#c3b397"/><path d="M75 62 L151 62 L151 88 L75 99 Z" fill="#e6dfc9"/><path d="M25 42 L63 20 L107 42 L151 62 L75 62 Z" fill="#667a51"/><path d="M89 70 H117 V93 L89 97 Z" fill="#536257"/></g>:tank?<g><path d="M54 32 V78 Q90 98 126 78 V32" fill={kind==='inox'?'#9caeae':'#c6af78'}/><ellipse cx="90" cy="32" rx="36" ry="13" fill="#e3e7df"/><path d="M111 42 V79" stroke="#748784" strokeWidth="6"/><path d="M65 85 V95 M115 85 V95" stroke="#596662" strokeWidth="5"/></g>:<g><path d="M35 64 L108 64 L145 78 L72 91 L35 79 Z" fill="#728481"/><path d="M43 40 H112 V73 H43 Z" fill="#a8b9b5"/><path d="M43 40 L60 28 H128 L112 40 Z" fill="#d4ddda"/><path d="M112 40 L128 28 V60 L112 73 Z" fill="#758985"/>{family==='FR'?<ellipse cx="77" cy="56" rx="19" ry="12" fill="#54716a"/>:family==='CR'?<path d="M50 46 H102 M50 53 H102 M50 60 H102" stroke="#526a65" strokeWidth="3"/>:<rect x="55" y="46" width="42" height="16" rx="3" fill="#54716a"/>}<path d="M48 75 V88 M112 75 V85" stroke="#53645e" strokeWidth="5"/></g>}</svg>;
 const name=kind==='site'?'site':kind==='inox'?'inox':kind==='machine'&&family==='FR'?'mill':kind==='machine'&&family==='CR'?'grader':null;
 const machines:Record<string,string>={DN:'pitter',AF:'slicer',RI:'filler',CO:'mix',PT:'paste',IM:'bottler',CF:'packer',ST:'steril'};
 const art=kind==='silo_block'?(underground?'buried':'silo'):kind==='machine'?machines[family??'']:null;
 if(art)return <img loading="lazy" decoding="async" className="oe-factory-art oe-alpha-art" src={'/oe-riviera/'+art+'.webp'} alt=""/>;
 return name?<AlphaArt name={name} className="oe-factory-art" fallback={fallback}/>:fallback;
}
