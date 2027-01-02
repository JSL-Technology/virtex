/**
 * Executable proof that an e-CF is built, validated, signed and addressed correctly.
 *
 * ## What this exists to stop from happening again
 *
 * The comprobante the product transmitted carried eleven elements. Everything else the DGII's
 * schema marks mandatory was absent — the authorization expiry, the payment breakdown, the coded
 * municipality, the namespace itself — and nothing validated the document before spending an e-NCF
 * on it, so the first sign of a problem was a rejection with the number already consumed. The
 * printed QR quoted a total computed by different code from the one in the XML, so on a document
 * with enough lines the two could disagree by cents and the DGII's timbre lookup would not resolve.
 *
 * This drives the real builder, validator and signer with real certificate material and checks the
 * output. It needs no network: everything up to transmission is local, and transmission is the one
 * part a CI run cannot exercise.
 *
 * Until 2026-12 it printed «CONFORME AL FORMATO DE LA DGII» without ever reading the DGII's schema,
 * and not one document type validated against it (audit 2026-12-10, C-10). It now validates the
 * built AND the signed comprobante against the official XSD with libxml2; the ten types, one by
 * one, are `ecf-xsd-conformance.spec.ts`'s subject.
 */
import 'reflect-metadata';
import { DOMParser } from '@xmldom/xmldom';
import { SignedXml } from 'xml-crypto';

import {
  EcfXmlBuilderService,
  EcfBuildContext,
} from '../../apps/backend/api/src/app/einvoicing/regimes/do/ecf-xml-builder.service';
import { EcfValidatorService } from '../../apps/backend/api/src/app/einvoicing/regimes/do/ecf-validator.service';
import { EcfSignerService } from '../../apps/backend/api/src/app/einvoicing/regimes/do/ecf-signer.service';
import { CertificateVaultService } from '../../apps/backend/api/src/app/einvoicing/services/certificate-vault.service';
import {
  provinceCode,
  paymentFormCode,
  unitOfMeasureCode,
} from '../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-catalogues';
import { PaymentMethod } from '../../apps/backend/api/src/app/invoices/entities/invoice.entity';
import { DgiiEventXmlBuilder } from '../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-event-xml.builder';
import { DgiiSchemaValidatorService } from '../../apps/backend/api/src/app/einvoicing/regimes/do/dgii-schema-validator.service';
import { dayFirstTimestamp, fiscalDate, marketTimeZone } from '../../apps/backend/api/src/app/shared/fiscal-clock';
import { makeTestCertificate } from './support/test-certificate';

const failures: string[] = [];
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
}

function baseContext(): EcfBuildContext {
  return {
    tipoECF: '31',
    eNCF: 'E310000000001',
    fechaVencimientoSecuencia: '31-12-2027',
    tipoIngresos: '01',
    tipoPago: '1',
    formasPago: [{ forma: paymentFormCode(PaymentMethod.CASH), monto: 3540 }],
    fechaEmision: '31-08-2026',
    fechaHoraFirma: '31-08-2026 10:15:00',
    emisor: {
      rnc: '131190316',
      razonSocial: 'Sonda Comercial SRL',
      nombreComercial: 'Sonda',
      direccion: 'Av. Winston Churchill 1099',
      // Santo Domingo Este, as a company of the province declares it (`fiscal_profile.municipio`).
      municipio: '320100',
      provincia: provinceCode('32') ?? undefined,
      telefono: '8095550100',
      correo: 'facturacion@sonda.example',
      numeroFacturaInterna: 'FAC-00000001',
    },
    comprador: { rnc: '101234563', razonSocial: 'Cliente Crédito Fiscal SRL' },
    items: [
      {
        nombre: 'Mercancía gravada', indicadorBienoServicio: '1', cantidad: 2,
        unidadMedida: unitOfMeasureCode('UND'), precioUnitario: 1000, itbisTasa: 0.18,
      },
      {
        nombre: 'Servicio profesional', indicadorBienoServicio: '2', cantidad: 1.5,
        unidadMedida: unitOfMeasureCode('HR'), precioUnitario: 400, itbisTasa: 0.18,
      },
      {
        nombre: 'Libro exento', indicadorBienoServicio: '1', cantidad: 1,
        precioUnitario: 300, itbisTasa: 0, exento: true,
      },
      {
        nombre: 'Exportación tasa cero', indicadorBienoServicio: '1', cantidad: 1,
        precioUnitario: 200, itbisTasa: 0, exento: false,
      },
    ],
  };
}

async function main(): Promise<void> {
  const builder = new EcfXmlBuilderService();
  const validator = new EcfValidatorService();
  // ITBIS rates in force (Ley 253-12), as statutory_tax_rates returns them for a 2026 date.
  const DO_ITBIS = [0.18, 0.16, 0];
  const signer = new EcfSignerService();
  const schema = new DgiiSchemaValidatorService();

  const ctx = baseContext();
  const montoTotal = builder.montoTotal(ctx);
  ctx.formasPago = [{ forma: '01', monto: montoTotal }];

  // ── Structure ───────────────────────────────────────────────────────────────
  const xml = builder.build(ctx);
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const text = (tag: string): string | null => {
    const node = doc.getElementsByTagName(tag)[0];
    return node ? (node.textContent ?? '').trim() : null;
  };

  const violations = await schema.validateUnsigned(xml, 'e-CF 31 v.1.0.xsd', 'ECF');
  check('el comprobante valida contra el XSD oficial de la DGII (e-CF 31 v1.0)', violations.length === 0,
    violations.map((v) => v.message).join(' | '));
  check('IdDoc lleva la fecha de vencimiento de la secuencia',
    text('FechaVencimientoSecuencia') === '31-12-2027', text('FechaVencimientoSecuencia') ?? 'ausente');
  check('no declara envío diferido sin autorización de la DGII', text('IndicadorEnvioDiferido') === null);
  check('una venta al contado declara su forma de pago', text('FormaPago') === '1', text('FormaPago') ?? 'ausente');
  check('el municipio es el código de seis dígitos del catálogo', text('Municipio') === '320100',
    text('Municipio') ?? 'ausente');
  check('la provincia es el código de seis dígitos del catálogo', text('Provincia') === '320000',
    text('Provincia') ?? 'ausente');
  check('el emisor declara su nombre comercial', text('NombreComercial') === 'Sonda');
  check('el comprador queda identificado', text('RNCComprador') === '101234563');

  // ── Tax buckets ─────────────────────────────────────────────────────────────
  check('separa el monto gravado del exento',
    text('MontoGravadoI1') === '2600.00' && text('MontoExento') === '300.00',
    `gravado ${text('MontoGravadoI1')}, exento ${text('MontoExento')}`);
  check('la tasa cero se declara aparte del exento',
    text('MontoGravadoI3') === '200.00', text('MontoGravadoI3') ?? 'ausente');

  const indicadores = Array.from({ length: doc.getElementsByTagName('IndicadorFacturacion').length })
    .map((_, i) => doc.getElementsByTagName('IndicadorFacturacion')[i].textContent);
  check('el indicador de facturación distingue exento (4) de tasa cero (3)',
    indicadores.includes('4') && indicadores.includes('3'), indicadores.join(','));

  const services = doc.getElementsByTagName('IndicadorBienoServicio');
  const kinds = Array.from({ length: services.length }).map((_, i) => services[i].textContent);
  check('cada línea declara si es bien o servicio', kinds.includes('1') && kinds.includes('2'), kinds.join(','));
  check('la línea de servicio lleva su unidad de medida (19 = Hora)', xml.includes('<UnidadMedida>19</UnidadMedida>'));

  // ── The total is one number ─────────────────────────────────────────────────
  check('el total del XML coincide con el que se firma en el QR',
    text('MontoTotal') === montoTotal.toFixed(2),
    `XML ${text('MontoTotal')}, QR ${montoTotal.toFixed(2)}`);

  // ── Validation ──────────────────────────────────────────────────────────────
  check('un comprobante completo pasa la validación previa',
    validator.validate(ctx, montoTotal, DO_ITBIS).length === 0,
    validator.validate(ctx, montoTotal, DO_ITBIS).map((i) => i.field).join(','));

  const noExpiry = { ...baseContext(), fechaVencimientoSecuencia: undefined };
  check('se rechaza un comprobante sin vencimiento de secuencia',
    validator.validate(noExpiry, montoTotal, DO_ITBIS).some((i) => i.field === 'FechaVencimientoSecuencia'));

  const noBuyer = { ...baseContext(), comprador: undefined };
  check('se rechaza un crédito fiscal sin comprador identificado',
    validator.validate(noBuyer, montoTotal, DO_ITBIS).some((i) => i.field === 'RNCComprador'));

  const bigConsumo = { ...baseContext(), tipoECF: '32', eNCF: 'E320000000001', comprador: undefined };
  check('se exige identificar al comprador en consumo sobre el umbral',
    validator.validate(bigConsumo, 300_000, DO_ITBIS).some((i) => i.field === 'RNCComprador'));

  const mismatchedPayment = baseContext();
  mismatchedPayment.formasPago = [{ forma: '01', monto: 1 }];
  check('se rechaza un desglose de pago que no suma el total',
    validator.validate(mismatchedPayment, montoTotal, DO_ITBIS).some((i) => i.field === 'TablaFormasPago'));

  const creditNote = { ...baseContext(), tipoECF: '34', eNCF: 'E340000000001' };
  check('se exige la referencia al comprobante modificado en una nota',
    validator.validate(creditNote, montoTotal, DO_ITBIS).some((i) => i.field === 'InformacionReferencia'));

  // ── Foreign currency ────────────────────────────────────────────────────────
  const foreign = baseContext();
  foreign.otraMoneda = { tipoMoneda: 'USD', tipoCambio: 58.5 };
  const foreignXml = builder.build(foreign);
  check('una factura en divisa declara su moneda y su tasa', foreignXml.includes('<TipoMoneda>USD</TipoMoneda>'));
  check('una factura en divisa valida contra el XSD',
    (await schema.validateUnsigned(foreignXml, 'e-CF 31 v.1.0.xsd', 'ECF')).length === 0);

  // ── Signature ───────────────────────────────────────────────────────────────
  {
    const { pfx, password, certPem } = makeTestCertificate();
    const vault = new CertificateVaultService({
      get: (key: string) => (key === 'SIGNING_CERT_ENCRYPTION_KEY' ? 'clave-de-prueba-para-certificados' : undefined),
    } as never);

    check('el certificado sobrevive el cifrado en reposo', (await vault.decrypt(await vault.encrypt(pfx))).equals(pfx));

    const loaded = vault.parsePkcs12(pfx, password);
    const signed = signer.sign(xml, loaded, 'ECF');
    check('el comprobante se firma', signed.includes('SignatureValue'));

    const signedDoc = new DOMParser().parseFromString(signed, 'text/xml');
    const signatureNode = signedDoc.getElementsByTagName('Signature')[0];
    const verifier = new SignedXml({ publicCert: certPem });
    verifier.loadSignature(signatureNode as never);
    check('la firma verifica criptográficamente', verifier.checkSignature(signed));
    const signedViolations = await schema.validate(signed, 'e-CF 31 v.1.0.xsd');
    check('el comprobante FIRMADO valida contra el XSD oficial', signedViolations.length === 0,
      signedViolations.map((v) => v.message).join(' | '));

    const code = signer.securityCode(signed);
    check('el código de seguridad son seis caracteres', code.length === 6, code);

    // ── Factura de consumo below RD$250,000: the full E32 is kept, its summary is sent ──────
    const consumo = { ...baseContext(), tipoECF: '32', eNCF: 'E320000000001', comprador: undefined, fechaVencimientoSecuencia: undefined };
    const signedConsumo = signer.sign(builder.build(consumo), loaded, 'ECF');
    const rfce = builder.buildRfce(consumo, signer.securityCode(signedConsumo));
    const signedRfce = signer.sign(rfce, loaded, 'RFCE');
    const rfceViolations = await schema.validate(signedRfce, 'RFCE 32 v.1.0.xsd');
    check('el RFCE de una E32 firmada valida, firmado, contra RFCE 32 v.1.0.xsd', rfceViolations.length === 0,
      rfceViolations.map((v) => v.message).join(' | '));
    check('el RFCE lleva el código de seguridad de la E32 completa',
      rfce.includes(`<CodigoSeguridadeCF>${signer.securityCode(signedConsumo)}</CodigoSeguridadeCF>`));

    // ── The rest of the cycle: the two messages that are not comprobantes ─────
    //
    // Both had transport code and endpoints and nothing else — no builder, no signature, no route —
    // so a taxpayer could neither answer a supplier's comprobante nor declare numbers it would
    // never use. Both are obligations under Norma 01-2020, not conveniences.
    const lifecycle = new DgiiEventXmlBuilder();

    const approval = lifecycle.buildCommercialApproval({
      rncEmisor: '130862346',
      rncComprador: '101010101',
      eNCF: 'E310000000042',
      fechaEmision: '15-08-2026',
      montoTotal: 1180,
      estado: '2',
      detalleMotivoRechazo: 'La mercancía no fue recibida.',
      fechaHoraAprobacion: dayFirstTimestamp('America/Santo_Domingo'),
    });
    check('la aprobación comercial identifica a ambas partes',
      approval.includes('<RNCEmisor>130862346</RNCEmisor>') &&
      approval.includes('<RNCComprador>101010101</RNCComprador>'));
    check('un rechazo comercial lleva su motivo',
      approval.includes('<Estado>2</Estado>') && approval.includes('<DetalleMotivoRechazo>'));

    const signedApproval = signer.sign(approval, loaded, 'ACECF');
    const approvalDoc = new DOMParser().parseFromString(signedApproval, 'text/xml');
    const approvalVerifier = new SignedXml({ publicCert: certPem });
    approvalVerifier.loadSignature(approvalDoc.getElementsByTagName('Signature')[0] as never);
    check('la aprobación comercial se firma y verifica', approvalVerifier.checkSignature(signedApproval));
    const approvalViolations = await schema.validate(signedApproval, 'ACECF v.1.0.xsd');
    check('la aprobación comercial firmada valida contra ACECF v.1.0.xsd', approvalViolations.length === 0,
      approvalViolations.map((v) => v.message).join(' | '));

    const annulment = lifecycle.buildSequenceVoid({
      rnc: '130862346',
      fechaHoraAnulacion: dayFirstTimestamp('America/Santo_Domingo'),
      ranges: [
        { tipoECF: '31', desde: 'E310000000042', hasta: 'E310000000050' },
        { tipoECF: '32', desde: 'E320000000001', hasta: 'E320000000001' },
      ],
    });
    // 42 through 50 inclusive is nine numbers. An off-by-one here is a number the DGII still
    // expects to receive.
    check('la anulación cuenta los e-NCF de extremo a extremo',
      annulment.includes('<CantidadeNCFAnulados>9</CantidadeNCFAnulados></Anulacion>') &&
      annulment.includes('<RncEmisor>130862346</RncEmisor><CantidadeNCFAnulados>10</CantidadeNCFAnulados>'));

    const signedAnnulment = signer.sign(annulment, loaded, 'ANECF');
    const annulmentDoc = new DOMParser().parseFromString(signedAnnulment, 'text/xml');
    const annulmentVerifier = new SignedXml({ publicCert: certPem });
    annulmentVerifier.loadSignature(annulmentDoc.getElementsByTagName('Signature')[0] as never);
    check('la anulación de rango se firma y verifica', annulmentVerifier.checkSignature(signedAnnulment));
    const annulmentViolations = await schema.validate(signedAnnulment, 'ANECF v.1.0.xsd');
    check('la anulación firmada valida contra ANECF v.1.0.xsd', annulmentViolations.length === 0,
      annulmentViolations.map((v) => v.message).join(' | '));

    // ── Fiscal clock ─────────────────────────────────────────────────────────
    //
    // 2026-09-01T00:30Z is 2026-08-31 20:30 in Santo Domingo. Stamped from the server clock, this
    // comprobante was signed with a date LATER than its own emission date and reported a month
    // late; the DGII rejects the first and an auditor finds the second.
    const lateEvening = new Date('2026-09-01T00:30:00Z');
    // A Dominican company's zone, as it is given one at creation (L-9c).
    const zone = marketTimeZone('DO');
    check('la marca de tiempo fiscal usa la zona del contribuyente',
      dayFirstTimestamp(zone, lateEvening) === '31-08-2026 20:30:00', dayFirstTimestamp(zone, lateEvening));
    check('una venta de la noche del último día del mes no salta de período',
      fiscalDate(zone, lateEvening) === '2026-08-31', fiscalDate(zone, lateEvening));
  }

  console.log(
    failures.length
      ? `\nFAILURES:\n${failures.map((f) => `  - ${f}`).join('\n')}`
      : '\nEL e-CF 31 SE CONSTRUYE, VALIDA CONTRA EL XSD OFICIAL DE LA DGII Y SE FIRMA. ' +
          'ACECF y ANECF también validan firmados. (Los diez tipos: ecf-xsd-conformance.spec.ts. RFCE incluido. Sin cubrir aquí: la transmisión real.)',
  );
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
