export function firstOrderAt(epochMs:number,seasonSeconds:number):number{return epochMs+seasonSeconds*1000;}
export function alignedOrderWindow(first:number,requested:number,windowH:number):number {const step=windowH*3600000;if(!(step>0))throw new Error('Finestra non valida');return first+Math.max(0,Math.ceil((requested-first)/step-1e-10))*step;}
