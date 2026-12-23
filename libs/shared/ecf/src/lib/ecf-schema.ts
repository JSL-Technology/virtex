/** The e-CF types the DGII publishes a schema for. */
export const ECF_TYPES = ['31', '32', '33', '34', '41', '43', '44', '45', '46', '47'] as const;
export type EcfType = (typeof ECF_TYPES)[number];

export function isEcfType(value: string): value is EcfType {
  return (ECF_TYPES as readonly string[]).includes(value);
}

/** The published XSDs a comprobante is laid out by: one per type, and the consumo summary's. */
export type EcfSchemaName = `e-CF ${EcfType} v.1.0.xsd` | 'RFCE 32 v.1.0.xsd';

export function ecfSchemaName(tipo: EcfType): `e-CF ${EcfType} v.1.0.xsd` {
  return `e-CF ${tipo} v.1.0.xsd`;
}

/** One child the schema allows under an element, in the order the sequence lists it. */
export interface SchemaChild {
  name: string;
  required: boolean;
  repeats: boolean;
}

/** Path (`ECF/Encabezado/IdDoc`) → the children the schema allows there, in sequence order. */
export type SchemaLayout = ReadonlyMap<string, readonly SchemaChild[]>;
