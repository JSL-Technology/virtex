import type { EcfOfflineProfile, SchemaChild } from '@virtex/shared/ecf';

/**
 * The order the DGII's schemas give a ticket's elements, as a kit carries it: the parts of the
 * e-CF 32 and 31 (v.1.0) a sale at the till uses. `!` marks a required child and `*` one that repeats.
 */
const PARTS: Record<string, Record<string, string>> = {
  'e-CF 32 v.1.0.xsd': {
    ECF:
      'Encabezado! DetallesItems! Subtotales DescuentosORecargos Paginacion InformacionReferencia ' +
      'FechaHoraFirma!',
    'ECF/Encabezado':
      'Version! IdDoc! Emisor! Comprador! InformacionesAdicionales Transporte Totales! OtraMoneda',
    'ECF/Encabezado/IdDoc':
      'TipoeCF! eNCF! IndicadorEnvioDiferido IndicadorMontoGravado IndicadorServicioTodoIncluido ' +
      'TipoIngresos! TipoPago! FechaLimitePago TerminoPago TablaFormasPago TipoCuentaPago NumeroCuentaPago ' +
      'BancoPago FechaDesde FechaHasta TotalPaginas',
    'ECF/Encabezado/IdDoc/TablaFormasPago':
      'FormaDePago!*',
    'ECF/Encabezado/IdDoc/TablaFormasPago/FormaDePago':
      'FormaPago! MontoPago!',
    'ECF/Encabezado/Emisor':
      'RNCEmisor! RazonSocialEmisor! NombreComercial Sucursal DireccionEmisor! Municipio Provincia ' +
      'TablaTelefonoEmisor CorreoEmisor WebSite ActividadEconomica CodigoVendedor NumeroFacturaInterna ' +
      'NumeroPedidoInterno ZonaVenta RutaVenta InformacionAdicionalEmisor FechaEmision!',
    'ECF/Encabezado/Emisor/TablaTelefonoEmisor':
      'TelefonoEmisor!*',
    'ECF/Encabezado/Comprador':
      'RNCComprador IdentificadorExtranjero RazonSocialComprador ContactoComprador CorreoComprador ' +
      'DireccionComprador MunicipioComprador ProvinciaComprador FechaEntrega ContactoEntrega ' +
      'DireccionEntrega TelefonoAdicional FechaOrdenCompra NumeroOrdenCompra CodigoInternoComprador ' +
      'ResponsablePago InformacionAdicionalComprador',
    'ECF/Encabezado/Totales':
      'MontoGravadoTotal MontoGravadoI1 MontoGravadoI2 MontoGravadoI3 MontoExento ITBIS1 ITBIS2 ITBIS3 ' +
      'TotalITBIS TotalITBIS1 TotalITBIS2 TotalITBIS3 MontoImpuestoAdicional ImpuestosAdicionales ' +
      'MontoTotal! MontoNoFacturable MontoPeriodo SaldoAnterior MontoAvancePago ValorPagar',
    'ECF/DetallesItems':
      'Item!*',
    'ECF/DetallesItems/Item':
      'NumeroLinea! TablaCodigosItem IndicadorFacturacion! NombreItem! IndicadorBienoServicio! ' +
      'DescripcionItem CantidadItem! UnidadMedida CantidadReferencia UnidadReferencia TablaSubcantidad ' +
      'GradosAlcohol PrecioUnitarioReferencia FechaElaboracion FechaVencimientoItem Mineria ' +
      'PrecioUnitarioItem! DescuentoMonto TablaSubDescuento RecargoMonto TablaSubRecargo ' +
      'TablaImpuestoAdicional OtraMonedaDetalle MontoItem!',
    'ECF/DetallesItems/Item/TablaCodigosItem':
      'CodigosItem!*',
    'ECF/DetallesItems/Item/TablaCodigosItem/CodigosItem':
      'TipoCodigo! CodigoItem!',
    'ECF/DetallesItems/Item/TablaSubDescuento':
      'SubDescuento!*',
    'ECF/DetallesItems/Item/TablaSubDescuento/SubDescuento':
      'TipoSubDescuento! SubDescuentoPorcentaje MontoSubDescuento',
    'ECF/DetallesItems/Item/OtraMonedaDetalle':
      'PrecioOtraMoneda DescuentoOtraMoneda RecargoOtraMoneda MontoItemOtraMoneda',
  },
  'e-CF 31 v.1.0.xsd': {
    ECF:
      'Encabezado! DetallesItems! Subtotales DescuentosORecargos Paginacion InformacionReferencia ' +
      'FechaHoraFirma!',
    'ECF/Encabezado':
      'Version! IdDoc! Emisor! Comprador! InformacionesAdicionales Transporte Totales! OtraMoneda',
    'ECF/Encabezado/IdDoc':
      'TipoeCF! eNCF! FechaVencimientoSecuencia! IndicadorEnvioDiferido IndicadorMontoGravado ' +
      'IndicadorServicioTodoIncluido TipoIngresos! TipoPago! FechaLimitePago TerminoPago TablaFormasPago ' +
      'TipoCuentaPago NumeroCuentaPago BancoPago FechaDesde FechaHasta TotalPaginas',
    'ECF/Encabezado/IdDoc/TablaFormasPago':
      'FormaDePago!*',
    'ECF/Encabezado/IdDoc/TablaFormasPago/FormaDePago':
      'FormaPago! MontoPago!',
    'ECF/Encabezado/Emisor':
      'RNCEmisor! RazonSocialEmisor! NombreComercial Sucursal DireccionEmisor! Municipio Provincia ' +
      'TablaTelefonoEmisor CorreoEmisor WebSite ActividadEconomica CodigoVendedor NumeroFacturaInterna ' +
      'NumeroPedidoInterno ZonaVenta RutaVenta InformacionAdicionalEmisor FechaEmision!',
    'ECF/Encabezado/Emisor/TablaTelefonoEmisor':
      'TelefonoEmisor!*',
    'ECF/Encabezado/Comprador':
      'RNCComprador! RazonSocialComprador! ContactoComprador CorreoComprador DireccionComprador ' +
      'MunicipioComprador ProvinciaComprador FechaEntrega ContactoEntrega DireccionEntrega ' +
      'TelefonoAdicional FechaOrdenCompra NumeroOrdenCompra CodigoInternoComprador ResponsablePago ' +
      'InformacionAdicionalComprador',
    'ECF/Encabezado/Totales':
      'MontoGravadoTotal MontoGravadoI1 MontoGravadoI2 MontoGravadoI3 MontoExento ITBIS1 ITBIS2 ITBIS3 ' +
      'TotalITBIS TotalITBIS1 TotalITBIS2 TotalITBIS3 MontoImpuestoAdicional ImpuestosAdicionales ' +
      'MontoTotal! MontoNoFacturable MontoPeriodo SaldoAnterior MontoAvancePago ValorPagar ' +
      'TotalITBISRetenido TotalISRRetencion TotalITBISPercepcion TotalISRPercepcion',
    'ECF/DetallesItems':
      'Item!*',
    'ECF/DetallesItems/Item':
      'NumeroLinea! TablaCodigosItem IndicadorFacturacion! Retencion NombreItem! IndicadorBienoServicio! ' +
      'DescripcionItem CantidadItem! UnidadMedida CantidadReferencia UnidadReferencia TablaSubcantidad ' +
      'GradosAlcohol PrecioUnitarioReferencia FechaElaboracion FechaVencimientoItem PrecioUnitarioItem! ' +
      'DescuentoMonto TablaSubDescuento RecargoMonto TablaSubRecargo TablaImpuestoAdicional ' +
      'OtraMonedaDetalle MontoItem!',
    'ECF/DetallesItems/Item/TablaCodigosItem':
      'CodigosItem!*',
    'ECF/DetallesItems/Item/TablaCodigosItem/CodigosItem':
      'TipoCodigo! CodigoItem!',
    'ECF/DetallesItems/Item/TablaSubDescuento':
      'SubDescuento!*',
    'ECF/DetallesItems/Item/TablaSubDescuento/SubDescuento':
      'TipoSubDescuento! SubDescuentoPorcentaje MontoSubDescuento',
    'ECF/DetallesItems/Item/OtraMonedaDetalle':
      'PrecioOtraMoneda DescuentoOtraMoneda RecargoOtraMoneda MontoItemOtraMoneda',
  },
};

const child = (written: string): SchemaChild => ({
  name: written.replace(/[!*]/g, ''),
  required: written.includes('!'),
  repeats: written.includes('*'),
});

export const ECF_LAYOUTS = Object.fromEntries(
  Object.entries(PARTS).map(([schema, parts]) => [schema, Object.entries(parts).map(([path, children]) => [path, children.split(' ').map(child)])]),
) as EcfOfflineProfile['layouts'];
