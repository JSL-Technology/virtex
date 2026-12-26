import { computeDocument } from '/home/user/virtex/apps/backend/api/src/app/invoices/sales-tax.engine';
import { EcfXmlBuilderService } from '/home/user/virtex/apps/backend/api/src/app/einvoicing/regimes/do/ecf-xml-builder.service';
import { TaxTreatment } from '/home/user/virtex/apps/backend/api/src/app/invoices/entities/invoice-line-item.entity';
const b = new EcfXmlBuilderService();
let seed = 42; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
for (const [label, minL, maxL] of [['1-5 líneas', 1, 5], ['6-20 líneas', 6, 20], ['21-60 líneas', 21, 60]] as const) {
  let diff = 0, block = 0; const N = 2000;
  for (let i = 0; i < N; i++) {
    const n = minL + Math.floor(rnd() * (maxL - minL + 1));
    const lines = Array.from({ length: n }, () => ({ q: 1 + Math.floor(rnd() * 4), p: Math.round((5 + rnd() * 495) * 100) / 100, r: rnd() < 0.85 ? 0.18 : 0.16 }));
    const doc: any = computeDocument({ countryCode: 'DO', currencyCode: 'DOP', statutoryTaxRates: [0, 0.16, 0.18],
      lines: lines.map((l) => ({ quantity: l.q, unitPrice: l.p, taxTreatment: TaxTreatment.TAXED, taxRate: l.r, isService: false })) } as any);
    const x = b.montoTotal({ tipoECF: '32', items: lines.map((l) => ({ nombre: 'a', indicadorBienoServicio: '1', cantidad: l.q, precioUnitario: l.p, itbisTasa: l.r })) } as any);
    const d = Math.abs(Math.round((doc.total - x) * 100) / 100);
    if (d > 0) diff++; if (d > 0.05) block++;
  }
  console.log(`${label}: total distinto ${(100*diff/N).toFixed(1)}% | emisión bloqueada (>0.05) ${(100*block/N).toFixed(1)}%`);
}
