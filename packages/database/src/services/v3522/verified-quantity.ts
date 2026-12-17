/** Highest verified quantity found for a monotone feasible prefix. Does not reserve resources.
 *  For non-monotone constraints this is a safe verified candidate, not an exhaustive optimizer.
 *  Null means a recognized feasibility failure; exceptions from the caller are propagated.
 */
export async function verifiedQuantity<T>(upper:number,check:(quantity:number)=>Promise<T|null>):Promise<{quantity:number;value:T|null}> {
  if(!Number.isSafeInteger(upper)||upper<0)throw new RangeError('Invalid quantity bound');
  if(upper===0)return {quantity:0,value:null};
  const top=await check(upper);if(top!==null)return {quantity:upper,value:top};
  let lo=1,hi=upper-1,best=0,value:T|null=null;
  while(lo<=hi){const n=Math.floor((lo+hi)/2);const candidate=await check(n);
    if(candidate!==null){best=n;value=candidate;lo=n+1;}else hi=n-1;
  }
  return {quantity:best,value};
}
