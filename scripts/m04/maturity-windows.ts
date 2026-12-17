/** MIG-DISC-22 — Diagnostica maturazione per cultivar, Balance 3.5.22.17. Sola lettura. */
import { loadBalance } from "@olive/balance/v3522";
import { cultivarHarvestWindows, harvestMaturityThresholds, harvestMaturity, compatibleTableMethods } from "@olive/simulation/v3522";

const reg = loadBalance();
const fmt = (n: number) => Number(n.toFixed(3));
const out: string[] = [];
out.push(`# Diagnostica maturazione - Balance ${reg.version}`, "");
out.push(`Parametri: ${JSON.stringify(reg.param("agriculture.harvest_maturity"))}`, "");
out.push("| Cultivar | Finestra mensa | Verdi h | Invaiate h | Nere h | Finestra olio | Precoce h | Ottimale h | Tardiva h | Metodi verdi | Metodi invaiate | Metodi nere |");
out.push("|---|---|---|---|---|---|---|---|---|---|---|---|");
const issues: string[] = [];
for (const c of Object.keys(reg.document.cultivars)) {
  const w = cultivarHarvestWindows(reg,c);
  const t = harvestMaturityThresholds(reg,c);
  const phases = (win: [number,number], thresholds: [number,number]) => {
    const bounds = [win[0], ...thresholds.map(x => Math.max(win[0],Math.min(win[1],x))), win[1]];
    return bounds.slice(1).map((x,i) => fmt(x-bounds[i]!));
  };
  const td = w.table ? phases(w.table,t.table) : ["—","—","—"];
  const od = phases(w.oil,t.oil);
  const methods = (["green","turning","black"] as const).map(m => w.table ? compatibleTableMethods(reg,c,m).join(", ") || "—" : "—");
  if (od.some(x => x <= 0)) issues.push(`${c}: fase olio non raggiungibile`);
  if (w.table && td.some(x => Number(x) <= 0)) issues.push(`${c}: fase mensa non raggiungibile`);
  if (w.table && harvestMaturity(reg,t.table[0],c).table !== "turning") issues.push(`${c}: transizione mensa errata`);
  if (harvestMaturity(reg,t.oil[0],c).oil !== "optimal") issues.push(`${c}: transizione olio errata`);
  if (w.table && methods.every(x => x === "—")) issues.push(`${c}: nessun metodo mensa compatibile`);
  out.push(`| ${c} | ${w.table?.join("–") ?? "—"} | ${td.join(" | ")} | ${w.oil.join("–")} | ${od.join(" | ")} | ${methods.join(" | ")} |`);
}
out.push("", `Anomalie rilevate: ${issues.length}`, ...issues);
console.log(out.join("\n"));
if (issues.length) process.exitCode = 1;
