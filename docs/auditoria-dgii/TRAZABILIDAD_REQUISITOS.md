# Trazabilidad: requisito → código → brecha → prueba → evidencia

| Requisito | Componente | Brecha | Prueba | Evidencia actual |
| --- | --- | --- | --- | --- |
| ECF-001, 002, 004, 008, 009, 016 | `ecf-xml-builder.service.ts` | BR-011 | TEST-007 (bloqueada), TEST-024 | `PRUEBAS/ecf-probe-output.txt` |
| ECF-010 | (no existe) | BR-001 | TEST-007 | `find -iname '*.xsd'` vacío |
| ECF-011 | `dgii.adapter.ts#buildContext` | BR-005 | Por escribir (factura en USD) | E2: `invoice.entity.ts` («transaction currency») |
| ECF-012 | `dgii.adapter.ts#reference`, validador | BR-011 (6) | TEST-024 (E34) | `ecf-probe-output.txt` |
| ECF-017, 019 | `ecf-signer.service.ts` | BR-023 | TEST-008 | `xml-signature.spec.ts`, `verify_ecf.log` |
| ECF-018, 020, 036 | `fiscal-submission.service.ts#process` | BR-006, BR-022 | Por escribir (reintento) | E2 |
| ECF-021…025 | `dgii-auth.service.ts`, `dgii-transport.service.ts` | BR-010, BR-013 | TEST-013…016 (bloqueadas), TEST-030 | `jest-einvoicing.log` (dobles de prueba) |
| ECF-026 | `fiscal-range.service.ts` | — | TEST-022 | `jest-int.log` |
| ECF-028 | `dgii-estado.ts`, outbox | — | TEST-004 | `jest-int.log` |
| ECF-030 | `dgii-config.service.ts` | BR-017 | `dgii-config.service.spec.ts` | `jest-einvoicing.log` |
| ECF-032, 033 | `dgii-transport.service.ts` | BR-002 | TEST-017 | E2 |
| ECF-034 | `dgii-event-xml.builder.ts`, `dgii-document-events.service.ts` | BR-016 | `dgii-event-xml.spec.ts` | `jest-einvoicing.log` |
| ECF-035 | `dgii-event-xml.builder.ts#buildSequenceVoid` | BR-012 | `…void-range.integration.spec.ts` | `jest-int.log` |
| ECF-040…045 | (no existe), `bill-capture.service.ts` | BR-003, 004, 015, 027 | TEST-018, TEST-019 | E2 |
| ECF-050…052 | `invoice-renderer.service.ts` | BR-019, BR-014 | TEST-025 | E2 |
| ECF-060 | FK `ON DELETE CASCADE` | BR-007 | Por escribir (borrado) | E3: consulta a `pg_constraint` |
| SAAS-001…004 | Migraciones RLS, `virtex_assert_same_tenant` | — | TEST-009, 010, 011 | `verify_rls*.log` |
| CERT-001…006 | `certificate-vault.service.ts`, `certificate-trust.ts` | BR-018, BR-021 | `certificate-vault.spec.ts` | `jest-einvoicing.log` |
| SEC-* | `auth/`, puertas `verify:*` | BR-021, BR-026 | TEST-020 | `verify_security.log` |
| PSFE-*, EMI-* | (administrativo) | BR-008, BR-009 | — | Ninguna |
