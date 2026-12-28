# Registro de búsquedas web de la plataforma documental (28-12-2026)

**Fecha:** 2026-12-28. Son las búsquedas que respaldan la [plataforma documental](plataforma-documental/README.md),
[ADR-0048](../arquitectura/adr/0048-plataforma-documental.md) y dos hallazgos de la
[auditoría de conceptos sin dueño](../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/README.md).

## Cómo leer este registro

- Están las 14 búsquedas en el orden en que se hicieron, con la consulta exacta, el resumen y los 233 enlaces que devolvió el buscador.
- **El resumen es automático**, lo escribe la herramienta de búsqueda y se copia como vino, casi siempre en inglés. A veces dice que no encontró lo que se buscaba: también se guarda.
- **Un resumen no es una fuente.** Las páginas que conviene tener de primera mano están en las [fuentes por descargar, sección 9](fuentes-por-descargar.md#9-plataforma-documental).
- Ninguna consulta lleva datos del proyecto ni de personas.

## Índice

| # | Hora (UTC) | Consulta | Enlaces | Dónde se usa |
|---:|---|---|---:|---|
| [1](#búsqueda-1) | 12:13:21 | Dynamics 365 Finance Business document management templates versions electronic reporting configurable business documents Microsoft Learn | 18 | [análisis](plataforma-documental/03-analisis-inicial.md), secciones 1 y 3 |
| [2](#búsqueda-2) | 12:13:22 | SAP S/4HANA output management output parameter determination BRFplus rules recipient channel form template | 19 | [análisis](plataforma-documental/03-analisis-inicial.md), sección 3; [cambios](plataforma-documental/02-cambios-y-justificacion.md), C8 |
| [3](#búsqueda-3) | 12:13:22 | Nunjucks documentation "does not sandbox execution" user-defined templates not safe Handlebars prototype access security | 16 | [cambios](plataforma-documental/02-cambios-y-justificacion.md), C3 |
| [4](#búsqueda-4) | 12:13:23 | OWASP File Upload Cheat Sheet antivirus sandbox CDR store outside webroot validate file signature | 15 | Contraste: la hoja de OWASP que se cita es la copia descargada el 21-12-2026 |
| [5](#búsqueda-5) | 12:13:24 | Amazon S3 Object Lock retention mode compliance governance legal hold WORM bucket versioning required documentation | 17 | [cambios](plataforma-documental/02-cambios-y-justificacion.md), A7 |
| [6](#búsqueda-6) | 12:13:24 | docxtemplater pricing open source core paid modules html image license commercial | 15 | [cambios](plataforma-documental/02-cambios-y-justificacion.md), C15 |
| [7](#búsqueda-7) | 12:13:25 | puppeteer troubleshooting setting up chrome linux sandbox "--no-sandbox" strongly discouraged untrusted content | 18 | [auditoría de conceptos sin dueño](../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md), SD-13 |
| [8](#búsqueda-8) | 12:13:26 | DGII República Dominicana conservación comprobantes fiscales diez años Ley 32-23 facturación electrónica representación impresa conservar | 20 | [cambios](plataforma-documental/02-cambios-y-justificacion.md), A7 [PC] |
| [9](#búsqueda-9) | 12:13:37 | Handlebars runtime options allowProtoPropertiesByDefault allowedProtoMethods knownHelpersOnly security prototype access documentation | 16 | [cambios](plataforma-documental/02-cambios-y-justificacion.md), C3 |
| [10](#búsqueda-10) | 12:13:38 | Odoo 19 documentation document layout report designs Studio PDF reports customize company-specific quotation template send by email PDF | 11 | [análisis](plataforma-documental/03-analisis-inicial.md), sección 3 |
| [11](#búsqueda-11) | 12:13:39 | NetSuite supplier bank details electronic bank payments vendor entity bank payment file; Dynamics 365 vendor bank account payment file approval of vendor bank account changes | 18 | [auditoría de conceptos sin dueño](../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md), SD-02 |
| [12](#búsqueda-12) | 12:38:47 | AWS Fargate Chromium sandbox user namespaces "--no-sandbox" SYS_ADMIN capability not supported linuxParameters capabilities add SYS_PTRACE only | 16 | [cambios](plataforma-documental/02-cambios-y-justificacion.md), C4; [ADR-0048](../arquitectura/adr/0048-plataforma-documental.md) |
| [13](#búsqueda-13) | 12:38:48 | Puppeteer page.pdf tagged PDF accessible PDF/A not supported Chromium headless print to PDF/A conversion Ghostscript veraPDF | 18 | [cambios](plataforma-documental/02-cambios-y-justificacion.md), A8 |
| [14](#búsqueda-14) | 12:38:49 | Microsoft Dynamics 365 Business Central report layouts versions extension layout custom layout Word Excel RDLC layout status draft approved assign default layout per company | 16 | [análisis](plataforma-documental/03-analisis-inicial.md), sección 3 |

## Búsqueda 1

**Hora (UTC):** 12:13:21 · **Consulta:** `Dynamics 365 Finance Business document management templates versions electronic reporting configurable business documents Microsoft Learn`

**Resumen automático**

> The search turned up Microsoft Learn material on business document management and electronic reporting (ER), but no page dedicated specifically to template versioning.
>
> - **What it is:** Business document management is built on the ER framework and lets business users edit document templates with Microsoft 365 or a Microsoft Office desktop app (Business document management is built on top of the ER framework and enables business users to edit business document templates by using Microsoft 365 service or appropriate Microsoft Office desktop application.). It works without SSRS report development (Business document management allows users to create and modify output documents, without relying on SQL Server Reporting Services (SSRS) report development.).
> - **Setup:** Templates come from imported ER configurations, either from your own instance or from Microsoft's published configurations in Lifecycle Services (You must import, into your current instance of Dynamics 365 Finance, the ER configurations that contain the business document templates that can be edited by using Business document management. Alternatively, you can import the officially published ER format configurations from Microsoft Dynamics Lifecycle Services.). The Microsoft 365 editing route requires a Microsoft 365 Office for the web subscription and is supported in cloud deployments (To use Business document management for editing templates in Excel or Word formats by using Microsoft 365 applications, you must have Microsoft 365 Office for the web subscription. This is supported in cloud deployment.).
> - **Versioning:** The ER overview states that versioning of ER configurations is supported. It also says the Microsoft Dynamics Lifecycle Services (LCS) Assets library can be used as a repository for ER configurations, for version exchange. Microsoft-released format configurations are marked as owned by the Microsoft configuration provider (Format configurations that are released for electronic documents as part of the finance and operations solution are marked as owned by the Microsoft configuration provider.).
> - **Scope:** Microsoft's release-specific pages list which business documents are covered. For example, one release added support for customer invoices and sales quotations across Accounts Receivable (This feature enables selecting ER destinations for the next set of supported out-of-the-box configurable business documents, covering all of Accounts Receivable.).
>
> Caveats: several of these pages are dated or archived. One release-plan page says This content is archived and is not being updated. For the latest documentation, go to What's new or changed in Dynamics 365 Finance. Check the current Business document management overview on Learn before relying on the details above, especially for version handling.

**Enlaces**

- [Business document management overview](https://learn.microsoft.com/hr-hr/dynamics365/fin-ops-core/dev-itpro/analytics/er-business-document-management)
- [Configure electronic reporting in Dynamics 365 Finance](https://learn.microsoft.com/en-gb/training/modules/configure-electronic-reporting-finance-operations)
- [general electronic reporting](https://learn.microsoft.com/en-au/dynamics365/fin-ops-core/dev-itpro/analytics/general-electronic-reporting)
- [Business document management overview](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/analytics/er-business-document-management)
- [Configure electronic reporting in Dynamics 365 Finance](https://learn.microsoft.com/en-us/training/modules/configure-electronic-reporting-finance-operations/)
- [er business document management](https://learn.microsoft.com/en-au/dynamics365/fin-ops-core/dev-itpro/analytics/er-business-document-management)
- [Electronic reporting (ER) overview](https://learn.microsoft.com/en-us/dynamics365/dev-itpro/analytics/general-electronic-reporting)
- [general electronic reporting](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/analytics/general-electronic-reporting)
- [dynamics 365 f and o apps configurable business document](https://learn.microsoft.com/en-us/shows/dynamics-365-fasttrack-architecture-insights/dynamics-365-f-and-o-apps-configurable-business-document)
- [electronic reporting configuration](https://learn.microsoft.com/fr-ca/dynamics365/fin-ops-core/dev-itpro/analytics/electronic-reporting-configuration)
- [Implement Business document management](https://docs.microsoft.com/learn/modules/build-reports-finance-operations/implement-business-document-management)
- [Configurable business documents – specific destinations via printer management settings in the reports (phase 1)](https://learn.microsoft.com/en-us/dynamics365-release-plan/2021wave2/finance-operations/dynamics365-finance/configurable-business-documents-specific-destinations-via-printer-management-settings-reports-phase-1)
- [Create Electronic reporting (ER) configurations](https://learn.microsoft.com/hu-hu/dynamics365/fin-ops-core/dev-itpro/analytics/electronic-reporting-configuration)
- [Configure reports](https://docs.microsoft.com/learn/modules/configure-your-ui-dynamics-365-finance-operations-apps/configure-reports)
- [1 introduction](https://learn.microsoft.com/nl-nl/training/modules/configure-electronic-reporting-finance-operations/1-introduction)
- [Enable the electronic reporting format destinations dialog box](https://learn.microsoft.com/en-us/dynamics365/release-plan/2023wave2/finance-supply-chain/dynamics365-finance/enable-electronic-reporting-format-destinations-dialog-box-configurable-business-documents-accounts-receivable)
- [er quick start3 customize report](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/analytics/er-quick-start3-customize-report)
- [Configure electronic reporting](https://docs.microsoft.com/en-us/learn/modules/configure-electronic-reporting-finance-operations/2-configure)

## Búsqueda 2

**Hora (UTC):** 12:13:22 · **Consulta:** `SAP S/4HANA output management output parameter determination BRFplus rules recipient channel form template`

**Resumen automático**

> The search turned up mostly SAP Knowledge Base articles and community blogs. They cover how output parameter determination (OPD) is configured with BRFplus, but I found no single overview of the full recipient, channel, and form template setup.
>
> - **Core mechanism:** BRFplus decision tables hold the rules that set output parameters for business objects, and one such parameter is the output channel. The maintenance of the output parameters in the different decision tables is done in the Output Parameter Determination application through so-called determination steps. One of those steps is the receiver step, and the result columns for channel and form template are set within the decision tables.
> - **Rule order:** System will always determine the first matching rule and then stop (from top to bottom). This matters when you need several form templates for one document, which SAP addresses in KBA 3573736 by adding multiple rules under the receiver step.
> - **Starting content:** SAP Note 2248229 supplies the BRFplus XML decision tables that you import through the BRFplus workbench. In SAP Note 2248229 'SAP S/4HANA output management - BRFplus files for output parameter determination' there is no BRF+ XML file for quality notification nor inspection lot. So those object types need separate handling.
> - **Transport caveat:** KBA 2739226 reports that transporting OPD BRFplus applications by customizing request across clients can fail. The article's keywords point to the DT_CHANNEL and DEC_TAB_FORM_TEMPLATE tables, which are involved in those transports.
> - **Conceptual caveat:** A SAP community blog argues that BRFplus is only an optional configuration layer and not part of output processing itself, so output-processing questions may need to go to output management specialists rather than BRFplus experts.
>
> Sources are all SAP-hosted or SAP-community pages, and they are dated across several years, so check the note and KBA versions against your release before relying on specific table or step names.

**Enlaces**

- [Determining Output Parameters](https://learning.sap.com/courses/customizing-output-control-in-sap-s-4hana-sales/determining-output-parameters)
- [output management via brf](https://blogs.sap.com/2016/04/01/output-management-via-brf)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3535356)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3767699)
- [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/2843546)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3301905)
- [google.com](https://docs.google.com/presentation/d/1Hij6FW789ikYxpZOTlpWUoX_3E-uQbEiyavReYZE3LM/export?format=pdf)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3125456)
- [SAP Knowledge Base Article - Public](https://userapps.support.sap.com/sap/support/knowledge/en/2941522)
- [output management in sap s 4hana](https://blogs.sap.com/2021/04/26/output-management-in-sap-s-4hana)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3155582)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/2739226)
- [SAP Knowledge Base Article - Public](https://userapps.support.sap.com/sap/support/knowledge/en/3573736)
- [advantages of new output management capabilities in sap s 4hana](https://blogs.sap.com/2023/05/16/advantages-of-new-output-management-capabilities-in-sap-s-4hana/)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3135878)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3481494)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3225080)
- [Dear SAP Friends,](https://answers.sap.com:443/t5/enterprise-resource-planning-blogs-by-members/brf-output-management/ba-p/13425910)
- [Enterprise Resource Planning Blog Posts by SAP](https://community.sap.com/t5/enterprise-resource-planning-blog-posts-by-sap/troubleshooting-the-new-output-management-in-inventory-management/ba-p/13579200)

## Búsqueda 3

**Hora (UTC):** 12:13:22 · **Consulta:** `Nunjucks documentation "does not sandbox execution" user-defined templates not safe Handlebars prototype access security`

**Resumen automático**

> The Nunjucks documentation is clear on this point. Its templating page has a "User-Defined Templates Warning" stating that nunjucks does not sandbox execution so it is not safe to run user-defined templates or inject user-defined content into template definitions. The API page repeats the warning for renderString, which renders a raw string instead of loading a template, and says the same warning about not allowing users to define their own templates applies. The getting-started page adds that on the server this can expose attack vectors for accessing sensitive data and remote code execution.
>
> A secondary source, a Kinda Technical lesson, notes that Nunjucks compiles templates to JavaScript and runs them in your process. OWASP's SSTI prevention guidance recommends that untrusted data should not choose a template name, path, or include target; instead, map the user's choice to a fixed list of template names on the server.
>
> The search did not return anything on Handlebars or prototype access, so I can't confirm the Handlebars part of your query. A follow-up search on Handlebars prototype access restrictions would be needed for that.

**Enlaces**

- [getting started](https://mozilla.github.io/nunjucks/getting-started)
- [mozilla.github.io](https://mozilla.github.io/nunjucks/templating)
- [getting started](https://mozilla.github.io/nunjucks/getting-started.html)
- [mozilla.github.io](https://mozilla.github.io/nunjucks/api)
- [mozilla.github.io](https://mozilla.github.io/nunjucks/templating.html)
- [mozilla.github.io](https://mozilla.github.io/nunjucks/api.html)
- [raw.githubusercontent.com](https://raw.githubusercontent.com/Rugvip/nunjitsu/HEAD/docs/security.md)
- [server side template injection](https://kindatechnical.com/web-application-security/server-side-template-injection.html)
- [server side template injection](https://kindatechnical.com/web-application-security/server-side-template-injection)
- [Server Side Template Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Template_Injection_Prevention_Cheat_Sheet.html)
- [Server Side Template Injection (SSTI)](https://www.sourcery.ai/security/categories/ssti)
- [docs.nvidia.com](https://docs.nvidia.com/nemo/datadesigner/concepts/security)
- [docs.nvidia.com](https://docs.nvidia.com/nemo/datadesigner/v0.6.1/concepts/security)
- [Nunjucks Documentation](https://docsearch.algolia.com/mcp/docs/repo/mozilla/nunjucks)
- [docs.nvidia.com](https://docs.nvidia.com/nemo/datadesigner/v0.9.3/concepts/security.md)
- [Getting Started](https://eta.js.org/docs/4.x.x/intro/security)

## Búsqueda 4

**Hora (UTC):** 12:13:23 · **Consulta:** `OWASP File Upload Cheat Sheet antivirus sandbox CDR store outside webroot validate file signature`

**Resumen automático**

> The search turned up the OWASP cheat sheet itself plus several secondary sources. The most useful OWASP-specific material is on filename handling and sandboxing. The results say less directly about antivirus, CDR, and storage location.
>
> - **Filenames and paths:** The cheat sheet says to reject filenames containing a colon, since that can smuggle an extension past validation. It also says to restrict leading and sequential periods, and that character rules alone don't stop traversal, so the final resolved path should be checked too (reject any filename containing a colon (:)).
> - **Libraries and sandboxing:** Its guidance is to use an up-to-date library with restricted formats, resource limits, and sandboxing. It also points to a separate cheat sheet for hardening converters like ImageMagick (Use an up-to-date library with restricted formats, resource limits, and sandboxing.).
> - **Signature checks:** A secondary guide quotes OWASP as warning that magic-byte checks should not be used on their own because bypassing them is common. Polyglot files exploit exactly this gap (check the file signature matches the claimed type, but OWASP warns this "should not be used on its own, as bypassing it is pretty common and easy").
> - **Stored names:** The same guide says OWASP calls a random UUID or GUID filename essential, and that the original name should be kept only as display metadata (OWASP calls a random UUID or GUID filename "essential". Keep the original name only as display metadata, encoded on output.).
> - **CDR and malware scanning:** OPSWAT, a vendor, says OWASP added a principle to run uploaded files through a CDR solution (OWASP added a new principle to run uploaded files through a CDR solution.). I could not confirm that wording on the OWASP page in these results, so treat it as unverified. The vendor pages also list missing malware scanning or CDR as a blind spot, but that is marketing rather than OWASP text.
> - **Storage and webroot:** I did not find OWASP text in these results on storing files outside the webroot. A vendor summary says OWASP guidance calls for isolating uploads from the webroot (inspect and sanitize files before storage, and isolate uploads from the webroot.), but I'd check the cheat sheet directly before relying on that.
>
> The OWASP cheat sheet URL is the primary source to verify against. The OPSWAT material is vendor-authored, and the knowledgelib page is a third-party aggregator, so I would not cite either as authoritative.

**Enlaces**

- [cheatsheetseries.owasp.org](https://cheatsheetseries.owasp.org/cheatsheets/File%5FUpload%5FCheat%5FSheet.html)
- [File Upload Cheat Sheet¶](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [Learn More about Benny Czarny's Book Cybersecurity Upside Down](https://www.opswat.com/compliance/owasp-file-upload-cheat-sheet)
- [owasp file upload cheat sheet](https://www.opswat.com/solutions/file-security/compliance/owasp-file-upload-cheat-sheet)
- [Unrestricted File Upload](https://owasp.org/index.php/Unrestricted_File_Upload)
- [Unrestricted File Upload](https://owasp.org/www-community/vulnerabilities/Unrestricted_File_Upload)
- [opswat mastering file upload security with owasp ebook](https://static.opswat.com/uploads/files/opswat-mastering-file-upload-security-with-owasp-ebook.pdf)
- [Unrestricted File Upload](https://wiki.owasp.org/index.php/Unrestricted_File_Upload)
- [WSTG - v4.2](https://owasp.org/www-project-web-security-testing-guide/v42/4-Web_Application_Security_Testing/10-Business_Logic_Testing/09-Test_Upload_of_Malicious_Files)
- [WSTG - Stable](https://owasp.org/www-project-web-security-testing-guide/stable/4-Web_Application_Security_Testing/10-Business_Logic_Testing/09-Test_Upload_of_Malicious_Files)
- [Join our Newsletter — 33% off our NHI Course](https://nhimg.org/file-upload-security-guide)
- [Arbitrary File Upload](https://amandaguglieri.github.io/hackinglife/webexploitation/arbitrary-file-upload)
- [knowledgelib.io](https://knowledgelib.io/software/security/file-upload-security/2026.md)
- [file upload](https://vladtoie.gitbook.io/secure-coding/server-side/file-upload)
- [WSTG - Latest](https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/10-Business_Logic_Testing/08-Test_Upload_of_Unexpected_File_Types)

## Búsqueda 5

**Hora (UTC):** 12:13:24 · **Consulta:** `Amazon S3 Object Lock retention mode compliance governance legal hold WORM bucket versioning required documentation`

**Resumen automático**

> Here's what the search turned up on S3 Object Lock, based on AWS documentation and blog posts.
>
> **Versioning is a prerequisite.** Object Lock only works on buckets with versioning turned on. Enabling Object Lock through the API or CLI turns versioning on automatically, and once Object Lock is enabled on a bucket, it can't be disabled or versioning suspended. Locks apply to specific object versions, not to the key as a whole, so new versions can still be written to the same path. Delete markers are not WORM-protected.
>
> **Retention modes.** Governance mode lets users with special permissions override the lock, and AWS suggests it for testing retention settings before moving to compliance mode. Compliance mode cannot be overridden by any user, including the root user of the account. Per an AWS blog, the only way to remove a compliance-mode object before its retention date is to delete the entire AWS account.
>
> **Legal holds.** A legal hold works independently of retention periods and has no expiration date. It stays in place until it's explicitly removed by a user with the s3:PutObjectLegalHold permission. Removing a hold while a retention period is still running leaves the object protected until that period ends.
>
> **Compliance evidence.** AWS says Cohasset Associates assessed S3 Object Lock for environments subject to SEC 17a-4, CFTC, and FINRA rules. That assessment is the main documentation to point to for regulatory use.
>
> **Caveat:** the search returned no detailed compliance checklist or step-by-step "required documentation" for a WORM setup. For that, the Cohasset compliance assessment PDF and the S3 Object Lock user guide are the places to look.

**Enlaces**

- [object lock](https://aws.amazon.com/fr/s3/features/object-lock/)
- [object lock](https://aws.amazon.com/jp/s3/features/object-lock/)
- [object lock](https://aws.amazon.com/s3/features/object-lock)
- [object lock](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.md)
- [View a markdown version of this page](https://docs.aws.amazon.com/AmazonS3/latest/userguide//object-lock.html)
- [View a markdown version of this page](https://docs.aws.amazon.com/console/s3/object-lock)
- [View a markdown version of this page](https://docs.aws.amazon.com/AmazonS3/latest/dev/object-lock.html)
- [AWS Storage Blog](https://aws.amazon.com/pt/blogs/storage/protecting-data-with-amazon-s3-object-lock/)
- [AWS Storage Blog](https://aws.amazon.com/ru/blogs/storage/protecting-data-with-amazon-s3-object-lock/)
- [Locking objects with Object Lock - Amazon Simple Storage Service](https://docs.aws.amazon.com/AmazonS3/latest/dev/object-lock-overview.html)
- [AWS Storage Blog](https://aws.amazon.com/blogs/storage/applying-amazon-s3-object-lock-at-scale-for-petabytes-of-existing-data)
- [View a markdown version of this page](https://docs.aws.amazon.com/AmazonS3/latest/dev/object-lock-managing.html)
- [Object Lock considerations - Amazon Simple Storage Service](https://docs.aws.amazon.com/en_br/AmazonS3/latest/userguide/object-lock-managing.html)
- [Amazon S3 Security and Access Management](https://aws.amazon.com/s3/security/?loc=5&nc=sn)
- [Configuring S3 Object Lock - Amazon Simple Storage Service](https://docs.aws.amazon.com//AmazonS3/latest/dev/object-lock-console.html)
- [View a markdown version of this page](https://docs.amazonaws.cn/en_us/AmazonS3/latest/userguide/object-lock-overview.html)
- [View a markdown version of this page](https://docs.aws.amazon.com/he_il/AmazonS3/latest/userguide/object-lock-configure.html)

## Búsqueda 6

**Hora (UTC):** 12:13:24 · **Consulta:** `docxtemplater pricing open source core paid modules html image license commercial`

**Resumen automático**

> Docxtemplater uses an open-source core with paid add-on modules, and the HTML and image features are both paid.
>
> - **Core:** The open-source version handles DOCX and PPTX generation. The open-source core supports only DOCX and PPTX; for XLSX support, you need the XLSX Module. The package is listed under the MIT license on Yarn's registry page (docxtemplater ... MIT).
> - **HTML and images:** The Capterra listing says the paid version adds XLSX support and additional features like HTML formatting, images, charts, and sub-templates. The README lists an Image module and an Html module as separate modules.
> - **Pricing:** Pricing differs across sources. The vendor pricing page lists base modules at 500€ per year, with the PRO plan at 1250€ per year. The vendor's Premium page lists 9000€ / year for access to all 18 modules. Its homepage says there are 19 paid modules, so the module count is inconsistent. Capterra lists an Enterprise tier at €3,000 per year.
> - **Licensing:** Standard licenses do not allow redistribution of the software. For that, the vendor sells a separate Appliance plan. The FAQ also says the license model is suitable for Software as a Service businesses.
> - **Support:** Open-source users receive active support on the GitHub issue tracker. Paid tiers offer email support with response times from 48 hours down to 12 hours, depending on the plan.
>
> Caveat: the vendor pricing pages were served as cached, offline copies, so the figures may be out of date. Confirm current prices with the vendor before relying on them.

**Enlaces**

- [www.docxtemplater.com](https://www.docxtemplater.com/faq)
- [# docxtemplater Software Pricing, Alternatives & More 2026 · Capterra](https://www.capterra.com/p/10026790/docxtemplater/alternatives/)
- [You are currently offline, serving cached version](https://docxtemplater.com/pricing)
- [www.capterra.com](https://www.capterra.com/p/10026790/docxtemplater/)
- [github.com](https://github.com/open-xml-templating/docxtemplater)
- [www.capterra.co.uk](https://www.capterra.co.uk/software/1073367/docxtemplater)
- [www.capterra.ca](https://www.capterra.ca/software/1073367/docxtemplater)
- [npmjs.com](https://NPMJS.com/package/docxtemplater)
- [www.capterra.ie](https://www.capterra.ie/software/1073367/docxtemplater)
- [Updates about our Pricing](https://docxtemplater.com/articles/new-pricing-plans)
- [You are currently offline, serving cached version](https://docxtemplater.com/)
- [# docxtemplater](https://unpkg.com/docxtemplater@3.69.0/README.md)
- [classic.yarnpkg.com](https://classic.yarnpkg.com/en/package/docxtemplater)
- [# docxtemplater](https://cdn.jsdelivr.net/npm/docxtemplater@3.56.0/README.md)
- [You are currently offline, serving cached version](https://docxtemplater.com/shop/premium)

## Búsqueda 7

**Hora (UTC):** 12:13:25 · **Consulta:** `puppeteer troubleshooting setting up chrome linux sandbox "--no-sandbox" strongly discouraged untrusted content`

**Resumen automático**

> The search turned up consistent guidance: fix the sandbox setup first, and treat `--no-sandbox` as a last resort. The official docs have changed across versions, so the paths below vary.
>
> - **Why the sandbox matters:** Puppeteer's guide says Chrome uses multiple layers of sandboxing to protect the host from untrusted web content.
> - **Official fix (current docs):** The setuid sandbox binary ships next to the Chrome Puppeteer downloads. The docs have you set its owner to root, set mode 4755, and copy it to a shared location, then point `CHROME_DEVEL_SANDBOX` at it (the setuid sandbox comes as a standalone executable). Older docs used a `node_modules/puppeteer/.local-chromium` path, so check which version you have.
> - **Last resort:** The official docs say that if you absolutely trust the content you open in Chrome, you can launch Chrome with the --no-sandbox argument. A third-party summary of the same docs notes that Puppeteer strongly discourages running this way.
> - **Containers:** Puppeteer's Docker guidance uses `--cap-add=SYS_ADMIN` in examples. A third-party guide notes that Docker does not automatically solve the host's sandbox requirements.
> - **Diagnosing "No usable sandbox!":** Third-party guides suggest checking host policy first. One says for No usable sandbox!, investigate the host security policy before changing launch flags. Kernel updates and AppArmor or user-namespace restrictions are common causes.
>
> Caveats: the most useful specifics come from older GitHub snapshots and third-party blogs, not the current official page. Check the current Puppeteer troubleshooting docs before applying the paths or flags above.

**Enlaces**

- [github.com](https://github.com/puppeteer/puppeteer/blob/v1.12.1/docs/troubleshooting.md)
- [Troubleshoot Puppeteer](https://developer.chrome.com/docs/puppeteer/troubleshooting)
- [github.com](https://github.com/puppeteer/puppeteer/blob/main/docs/troubleshooting.md)
- [deno.land](https://deno.land/x/puppeteer_plus@0.12.0/vendor/puppeteer/docs/troubleshooting.md?source=)
- [pptr.dev](https://pptr.dev/troubleshooting)
- [# Troubleshooting](https://cdn.jsdelivr.net/npm/@telligro/puppeteer@0.13.0-FrameFixPatch/docs/troubleshooting.md)
- [github.com](https://github.com/Googlechrome/puppeteer/issues/290)
- [github.com](https://github.com/GoogleChrome/puppeteer/issues/1837)
- [community.atlassian.com](https://community.atlassian.com/forums/Bitbucket-questions/Can-t-run-Puppeteer-within-Pipelines/qaq-p/2754354)
- [- Chrome headless doesn't launch on Windows](https://github-redirect.dependabot.com/puppeteer/puppeteer/blob/2331584467cfff8cf6f030342659f9c63348d4ee/docs/troubleshooting.md)
- [Free tools Windows power users keep installed](https://www.itechguides.com/?p=869580)
- [www.itechguides.com](https://www.itechguides.com/?p=869452)
- [puppeteer sandbox error unable to launch browser mode in sandbox mode 3j7m](https://dev.to/frugalisminds_58/puppeteer-sandbox-error-unable-to-launch-browser-mode-in-sandbox-mode-3j7m)
- [(Solved) Error while using puppeteer](https://support.glitch.com/t/solved-error-while-using-puppeteer/6240)
- [puppeteer puppeteer no usable sandbox error when using   no sandbox](https://lightrun.com/answers/puppeteer-puppeteer-no-usable-sandbox-error-when-using---no-sandbox)
- [how to debug puppeteer common issues and fixes](https://www.positioniseverything.net/how-to-debug-puppeteer-common-issues-and-fixes/)
- [puppeteer puppeteer puppeter cannot start on centos 7](https://lightrun.com/answers/puppeteer-puppeteer-puppeter-cannot-start-on-centos-7)
- [Version: 1.1.0](https://playwright.bootcss.com/docs/1.1.0/troubleshooting)

## Búsqueda 8

**Hora (UTC):** 12:13:26 · **Consulta:** `DGII República Dominicana conservación comprobantes fiscales diez años Ley 32-23 facturación electrónica representación impresa conservar`

**Resumen automático**

> Los resultados confirman que la conservación de comprobantes por diez años es una obligación vigente, y que la factura electrónica no la elimina.
>
> - **Plazo de diez años:** Una consulta técnica de la DGII señala que la conservación de documentos de todo tipo de ingresos, gastos, registros de transacciones, entre otros, debe ser por un periodo no menor de 10 años contados a partir de la fecha de realización de la operación. Otra consulta de la DGII cita el artículo 07 del Código Tributario, que establece la conservación de la documentación por un periodo de 10 años. Una tercera consulta lo ubica en el literal h) del artículo 50 del Código Tributario, siempre que los documentos cumplan los requisitos exigidos (en virtud de lo establecido en el literal h) del artículo 50 del Código Tributario).
>
> - **Conservación electrónica:** La DGII indica que, conforme a los artículos 03 y 05 de la Ley 32-23 y la Norma General 01-2020, los documentos electrónicos tienen validez, eficacia y fuerza probatoria. La consulta sobre si la conservación puede ser totalmente electrónica o digital aparece en la fuente, pero el texto extraído no muestra la respuesta final de la DGII.
>
> - **Responsabilidad con la factura electrónica:** Según el artículo 13 de la Ley 32-23, la modalidad electrónica no exime del deber de conservar los e-CF emitidos y recibidos para sustentar créditos fiscales y gastos. Esto aplica también a los comprobantes recibidos de proveedores.
>
> - **Facturador gratuito:** Un artículo de Siempre Al Día afirma que el facturador gratuito de la DGII resguarda la información por dos años, motivo por el cual sería responsabilidad del contribuyente conservarla por diez años. Es una fuente secundaria y no pude verificar ese dato en un documento oficial de la DGII.
>
> - **Representación impresa:** Los resultados no traen información específica sobre si la representación impresa debe conservarse junto con el XML. Un artículo de Siempre Al Día sugiere que guardar únicamente el PDF puede ser insuficiente para el control fiscal, pero es una opinión de una fuente secundaria. Para este punto conviene revisar la Norma General 01-2020 o la consulta técnica de la DGII completa.

**Enlaces**

- [Consulta 18 Conservación de documentos](https://dgii.gov.do/legislacion/consultas/Consultas%20Tecnicas%202023/Diciembre/Consulta%2018-Conservaci%C3%B3n%20de%20documentos.pdf)
- [Consulta 3 Facturación Electrónica](https://dgii.gov.do/legislacion/consultas/Consultas%20Tecnicas%202025/Septiembre/Consulta%203-Facturaci%C3%B3n%20Electr%C3%B3nica.pdf)
- [Guía No. 6 Facturación Electrónica](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/GuiasContribuyente/Comprobantes%20Fiscales%20y%20Facturacin/Gu%C3%ADa%20No.%206%20Facturaci%C3%B3n%20Electr%C3%B3nica.pdf)
- [Preguntas%20Frecuentes%20e CF%20Generales](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Preguntas%20frecuentes/Generales/Preguntas%20Frecuentes%20e-CF%20Generales.pdf)
- [Preguntas Frecuentes e CF Generales](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Preguntas%20frecuentes/Generales/Preguntas%20Frecuentes%20e-CF%20Generales%20.pdf)
- [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/facturacion/Documents/Facturaci%C3%B3n%20Electr%C3%B3nica/FacturacionElectronicaRD.pdf)
- [DGII celebra conferencia de Facturación Electrónica con la participación de 150 instituciones públicas](https://dgii.gov.do/noticias/Paginas/DGII-celebra-conferencia-Facturacion-Electronica-con-participacion-150-instituciones-publicas.aspx)
- [www.dgii.gov.do](https://www.dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2025/05-25.pdf)
- [www.dgii.gov.do](https://www.dgii.gov.do/publicacionesOficiales/avisosInformativos/Documents/2023/16-23.pdf)
- [Esto debes saber sobre la conservación de documentos para efectos fiscales](https://siemprealdia.co/republica-dominicana/impuestos/conservacion-de-documentos-para-efectos-fiscales/)
- [Memoria Institucional 2025](https://dgii.gov.do/transparencia/planEstrategico/memoriasInstitucionales/Documents/Memoria%20Institucional%202025.pdf)
- [DGII logra la recepción de más de 2,000 millones de Comprobantes Fiscales Electrónicos](https://dgii.gov.do/noticias/Paginas/DGII-logra-recepcion-mas-2000-millones-Comprobantes-Fiscales-Electronicos.aspx)
- [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/facturacion/Documents/Facturaci%C3%B3n%20Electr%C3%B3nica/6%20Guia%20Facturacion%20Electronica.pdf)
- [Memoria Institucional 2024 DGII](https://dgii.gov.do/transparencia/planEstrategico/memoriasInstitucionales/Documents/Memoria%20Institucional%202024_DGII.pdf)
- [Consulta 9 Conservación archivos físicos y virtuales](https://dgii.gov.do/legislacion/consultas/Consultas%20Tecnicas%202023/Julio/Consulta%209-Conservaci%C3%B3n%20archivos%20f%C3%ADsicos%20y%20virtuales.pdf)
- [Proceso de Certificacion para ser Emisor Electronico](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Documentacin%20sobre%20eCF/Documentaciones%20Proceso%20de%20Certificaci%C3%B3n%20FE/Proceso%20de%20Certificacion%20para%20ser%20Emisor%20Electronico.pdf)
- [DOM Guia de facturacion electronica e CF y Ley 32 23 DGII para empresas en RD](https://blog.alegra.com/republica-dominicana/wp-content/uploads/sites/12/2026/04/DOM_Guia-de-facturacion-electronica-e-CF-y-Ley-32-23-DGII-para-empresas-en-RD.pdf)
- [DGII logra la recepción de más de 2,000 millones de Comprobantes Fiscales Electrónicos](https://presidencia.gob.do/noticias/dgii-logra-la-recepcion-de-mas-de-2000-millones-de-comprobantes-fiscales-electronicos)
- [XML del e-CF: ¿Por qué debes conservarlo y no guardar solo el PDF?](https://siemprealdia.co/republica-dominicana/impuestos/xml-del-e-cf/)
- [Luis Valdez Veras: Facturación Electrónica es una verdadera transformación en nuestra manera de hacer negocios](https://dgii.gov.do/noticias/Paginas/Facturacion-Electronica-verdadera-transformacion-nuestra-manera-hacer-negocios.aspx)

## Búsqueda 9

**Hora (UTC):** 12:13:37 · **Consulta:** `Handlebars runtime options allowProtoPropertiesByDefault allowedProtoMethods knownHelpersOnly security prototype access documentation`

**Resumen automático**

> The search turned up the official runtime-options docs and the Handlebars source, but nothing on `knownHelpersOnly` beyond its type definition.
>
> **Prototype access controls (runtime options):**
> - Since 4.6.0, Handlebars blocks access to prototype properties and methods of the context object by default, and the docs give security issues as the reason. From version 4.6.0 on, Handlebars forbids accessing prototype properties and methods of the context object by default. The reason are various security issues that arise from this possibility.
> - `allowedProtoMethods` is a per-name map for methods. Names left undefined fall back to the default set by `allowProtoMethodsByDefault`. (a string-to-boolean map of property-names that are allowed if they are methods of the parent object. Undefined values revert to the value defined in allowProtoMethodsByDefault.)
> - `allowProtoPropertiesByDefault` was added in 4.7.0 and defaults to false. It controls whether non-method prototype properties resolve. (a boolean (default: false) that defines whether non-method properties that are defined on the prototype of an object should be resolvable or not, by default.)
> - `allowedProtoProperties` is the per-name map for non-method properties. (a string-to-boolean map of property-names that are allowed if they are properties but not methods of the parent object.)
> - Some members are blocked even when the defaults are true. The docs list `constructor`, `__defineGetter__`, `__defineSetter__`, `__lookupGetter__` and `__lookupSetter__`, and these need an explicit `allowedProtoMethods` entry. (The original commit message also named `__proto__`.)
> - The docs' own example enables `trim` on a string property via `allowedProtoMethods`. Some users have reported that this example did not work as documented (GitHub issue 1748).
>
> **knownHelpersOnly:** This is a compile-time option, not a runtime option. The TypeScript typings list it under `CompileOptions` alongside `knownHelpers`. I did not find its behavior described in the runtime-options page.
>
> **Other notes:**
> - The `@handlebars/allow-prototype-access` package reverts to 4.5.3 behavior for cases where runtime options can't be passed, such as express-handlebars. express-handlebars does not allow you to specify runtime-options to pass to the template function.
> - Sources: handlebarsjs.com runtime-options page, the handlebars.js `types/index.d.ts`, the 4.7.0 release notes, and GitHub issues #1633 and #1635.

**Enlaces**

- [runtime options](https://handlebarsjs.com/api-reference/runtime-options.html)
- [runtime options](https://handlebarsjs.com/api-reference/runtime-options)
- [redirect.github.com](https://redirect.github.com/wycats/handlebars.js/issues/1633)
- [redirect.github.com](https://redirect.github.com/handlebars-lang/handlebars.js/blob/9f0281020f1ecea0fe42d5c513a73ab6a5b889a0/types/index.d.ts)
- [redirect.github.com](https://redirect.github.com/handlebars-lang/handlebars.js/blob/b6d3de7123eebba603e321f04afdbae608e8fea8/spec/security.js)
- [snyk.io](https://snyk.io/redirect/github/handlebars-lang/handlebars.js/compare/7ef86173abb446cf564ad6dc2646a4c361e2ab9f...7adc19ab40917389fc1372d19677f1d024ec42b1)
- [allow prototype access](https://npmjs.com/package/@handlebars/allow-prototype-access)
- [GHSA 7rx3 28cr v5wh](https://scout.docker.com/vulnerabilities/id/GHSA-7rx3-28cr-v5wh)
- [allow prototype access](https://github.com/handlebars-lang/allow-prototype-access)
- [feat: default options for controlling proto access #1635](https://github-redirect.dependabot.com/wycats/handlebars.js/issues/1635)
- [Release Notes](https://apache.googlesource.com/nifi-fds/+/gh-pages/node_modules/handlebars/release-notes.md)
- [proto access](https://github-redirect.dependabot.com/handlebars-lang/handlebars.js/blob/f6d29ebb03ed323075507f66eb02b5a3a2db867b/lib/handlebars/internal/proto-access.js)
- [release notes](https://apache.googlesource.com/nifi-fds/+show/gh-pages/node_modules/handlebars/release-notes.md)
- [redirect.github.com](https://redirect.github.com/handlebars-lang/handlebars.js/issues/1748)
- [allow prototype access](https://socket.dev/npm/package/@handlebars/allow-prototype-access)
- [# Release Notes](https://cdn.jsdelivr.net/npm/handlebars@4.7.9/release-notes.md)

## Búsqueda 10

**Hora (UTC):** 12:13:38 · **Consulta:** `Odoo 19 documentation document layout report designs Studio PDF reports customize company-specific quotation template send by email PDF`

**Resumen automático**

> The Odoo 19 documentation covers PDF report design through Studio and the company layout settings, but these results don't explain how to set up a company-specific quotation template or send it by email as a PDF.
>
> - **Layout settings:** Document layout is managed outside Studio. You reach it through Settings, then Configure Document Layout in the Companies section. These settings are per company but apply to all reports The default layout of reports is managed outside Studio. Go to Settings, then, in the Companies section of the main page, click Configure Document Layout. Layout settings are company-specific but apply to all reports.
> - **Paper size:** The default format can be A4 or US Letter, and a report can override it individually This defines the default paper size of reports. You can select A4 (21 cm x 29.7 cm) and US Letter (21.59 cm x 27.54 cm). This can also be defined for individual reports in the Paper format field in Studio.
> - **Editing quotations:** Open the Studio report editor from the model's record and duplicate the standard report before changing it. The docs stress that editing the header and footer of a report impacts all standard and custom reports.
> - **Layouts:** Newer docs list more layout choices. The 19.4 page says Seven layouts are available, while the 19.0 page names layouts such as Light, Striped, Bubble, Wave, Folder, Boxed and Bold.
> - **Third-party options:** Apps like Hex Report Studio and PDF Reports Designer offer extra styling, but they're paid, and the Hex listing warns about invoices: once Odoo generates a PDF for a posted invoice, it locks that file forever. It will NEVER automatically update to show your new template changes.
>
> For the quotation-email part, I'd check the Sales app documentation on quotations and the mail template settings. I stopped after one search, so that part is unverified here.

**Enlaces**

- [PDF reports](https://www.odoo.com/documentation/19.0/applications/studio/pdf_reports.html)
- [hex report studio](https://apps.odoo.com/apps/modules/19.0/hex_report_studio)
- [kits all in one custom layout](https://apps.odoo.com/apps/modules/19.0/kits_all_in_one_custom_layout)
- [pdf reports](https://www.odoo.com/documentation/19.0/sv/applications/studio/pdf_reports.html)
- [PDF reports](https://www.odoo.com/documentation/saas-19.1/applications/studio/pdf_reports.html)
- [PDF reports](https://odoo.com/documentation/18.0/applications/studio/pdf_reports.html)
- [PDF reports](https://www.odoo.com/documentation/saas-19.3/applications/studio/pdf_reports.html)
- [PDF reports](https://www.odoo.com/documentation/saas-16.2/applications/productivity/studio/pdf_reports.html)
- [PDF reports](https://www.odoo.com/documentation/saas-19.4/applications/studio/pdf_reports.html)
- [PDF reports](https://www.odoo.com/documentation/saas-19.2/applications/studio/pdf_reports.html)
- [pdf reports designer](https://apps.odoo.com/apps/modules/19.0/pdf_reports_designer)

## Búsqueda 11

**Hora (UTC):** 12:13:39 · **Consulta:** `NetSuite supplier bank details electronic bank payments vendor entity bank payment file; Dynamics 365 vendor bank account payment file approval of vendor bank account changes`

**Resumen automático**

> I ran one search, covering only the NetSuite half of your request. Nothing came back on Dynamics 365.
>
> **NetSuite results (Oracle help docs):**
> - **Setup prerequisites:** Electronic Bank Payments requires an active license, and the NetSuite SuiteApps License Client must be installed first. You must have an active Electronic Bank Payments license. Install the NetSuite SuiteApps License Client SuiteApp (Bundle ID 116144).
> - **Vendor bank records:** Vendor bank accounts are entered per vendor, and the EFT Bill Payment box on the vendor's Bank Payment Details tab must be checked first. Set up the bank account records of each vendor to whom you will send electronic bank payments. You can set up multiple bank accounts for each vendor.
> - **Bulk import:** Entity bank details can be loaded by CSV through the Import Assistant, and the docs say NetSuite does not recommend you to create company bank records by using SuiteScript APIs or CSV Imports. That warning applies to company bank records, not vendor records.
> - **Payment file formats:** Each vendor bank record selects an EFT template. Domestic and cross-border templates need an advanced license. If you use the free version of Electronic Bank Payments, only domestic templates are available and you cannot edit the template, but you can edit the PFA output file.
> - **Approval of bank changes:** This is covered by vendor approval routing under Payment Automation. A vendor approval is required to modify the following fields related to payment automation processing: Vendor Bank Details, Billing Address. While a change is pending, you can't submit payments for processing or edit the vendor record. The approver must be a different user with access to the vendor record.
>
> **Not covered:** I found no results on Dynamics 365 vendor bank accounts, payment file generation, or bank change approval workflows. A follow-up search on Dynamics 365 Finance vendor bank account approval would be needed to cover that half.

**Enlaces**

- [section N1660722](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1660722.html)
- [Setting Up Bank Records](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1590309.html)
- [Setting Up Electronic Bank Payments](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_3831186542.html)
- [Importing Electronic Bank Payments Data](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_3739634016.html)
- [Setting Up Bank Records of Vendors in Singapore](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1646764.html)
- [Setting Up Bank Records of Vendors in Japan](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1628436.html)
- [Setting Up Bank Records of Vendors in Canada](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1610148.html)
- [Setting Up Electronic Bank Payments](https://docs.cloud.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_3831186542.html)
- [Setting Up Bank Records of Vendors in Czechia](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_3983348285.html)
- [Setting Up Bank Records of Vendors in New Zealand](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1641714.html)
- [Setting Up Bank Records of Vendors in Ireland](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1621994.html)
- [Setting Up Bank Records of Vendors in the United Kingdom](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1657779.html)
- [Setting Up Bank Records of Vendors in Germany](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1616705.html)
- [Setting Up Bank Records of Vendors in the Netherlands](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1638884.html)
- [Setting Up Bank Records of Vendors in Australia](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1596975.html)
- [section 1006112830](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1006112830.html)
- [section N1659433](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1659433.html)
- [community.oracle.com](https://community.oracle.com/netsuite/english/discussion/comment/16898892)

## Búsqueda 12

**Hora (UTC):** 12:38:47 · **Consulta:** `AWS Fargate Chromium sandbox user namespaces "--no-sandbox" SYS_ADMIN capability not supported linuxParameters capabilities add SYS_PTRACE only`

**Resumen automático**

> I ran one search. It didn't turn up a Fargate-specific Chromium thread, but the results cover the constraints behind your question.
>
> - **Fargate capability limit:** AWS says tasks launched on AWS Fargate only support adding the SYS_PTRACE kernel capability. So SYS_ADMIN can't be added there, and adding SYS_PTRACE doesn't help the sandbox.
> - **Why Chromium's sandbox needs more:** One Elastic doc notes that the Linux sandbox depends on user namespaces, which were introduced with the 3.8 Linux kernel. However, many distributions don't have user namespaces enabled by default, or they require the CAP_SYS_ADMIN capability.
> - **Docker parallel:** A Burp Suite forum thread reports that both SYS_ADMIN and SYS_CHROOT (enabled by default) are required to start the sandbox. Running with the sandbox disabled, by contrast, lets you drop capabilities much further.
> - **Containers already running Chromium:** Elastic also notes that when running Kibana in a Docker container, all container processes are run within a usernamespace with seccomp-bpf and AppArmor profiles that prevent the Chromium sandbox from being used.
>
> **Takeaway:** On Fargate you can't add SYS_ADMIN, so Chromium's namespace sandbox generally won't start there. Running with `--no-sandbox` is the usual workaround, and the forum thread frames it as a trade-off: is --no-sandbox in a constrained container better or worse than using Chromium's sandbox inside a less secure container. I didn't find an official AWS statement on Fargate and Chromium sandboxes specifically, so verify against current Fargate behavior before relying on this.

**Enlaces**

- [Support the unprivileged namespace sandbox](https://bugs.launchpad.net/bugs/1447345)
- [Sandboxing ChromeOS system services](https://www.chromium.org/chromium-os/developer-library/guides/development/sandboxing/)
- [API KernelCapabilities](https://docs.aws.amazon.com/it_it/AmazonECS/latest/APIReference/API_KernelCapabilities.md)
- [API KernelCapabilities](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_KernelCapabilities.md)
- [Sandboxing ChromeOS system services](https://new.chromium.org/chromium-os/developer-library/guides/development/sandboxing)
- [KernelCapabilities - Amazon Elastic Container Service](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_KernelCapabilities.html)
- [AWS::ECS::TaskDefinition KernelCapabilities - AWS CloudFormation](https://docs.aws.amazon.com/ja_jp/AWSCloudFormation/latest/UserGuide/aws-properties-ecs-taskdefinition-kernelcapabilities.html)
- [docs.aws.amazon.com](https://docs.aws.amazon.com/goto/WebAPI/ecs-2014-11-13/KernelCapabilities)
- [github.com](https://github.com/aws/containers-roadmap/issues/409)
- [View a markdown version of this page](https://docs.amazonaws.cn/en_us/AmazonECS/latest/APIReference/API_KernelCapabilities.html)
- [embedded browser fails to start from docker container 029f4fa6](https://forum.portswigger.net/thread/embedded-browser-fails-to-start-from-docker-container-029f4fa6)
- [Xenial Kernel Does Not Appear to Have Sandbox Capabilities](https://travis-ci.community/t/xenial-kernel-does-not-appear-to-have-sandbox-capabilities/5370/2)
- [archives.gentoo.org](https://archives.gentoo.org/gentoo-commits/message/f04fa4f5b2a33a539b378bc0de38a02d)
- [Chromium sandbox](https://www.elastic.co/pt/guide/en/kibana/7.9/reporting-chromium-sandbox.html)
- [The Linux Sandbox](https://chromium.googlesource.com/chromium/src/+/18f6ef4399575041925018b99be3e69192eceac9/sandbox/linux/README.md)
- [chromium.googlesource.com](https://chromium.googlesource.com/chromium/src.git/+show/fafff21/sandbox/linux/README.md)

## Búsqueda 13

**Hora (UTC):** 12:38:48 · **Consulta:** `Puppeteer page.pdf tagged PDF accessible PDF/A not supported Chromium headless print to PDF/A conversion Ghostscript veraPDF`

**Resumen automático**

> The search found no evidence that Puppeteer's `page.pdf()` can produce PDF/A directly, but it does support tagged PDF output.
>
> - **No PDF/A mode:** One guide says Puppeteer's `page.pdf()` asks Chromium for a conventional PDF, and that its documented options include no PDF/A switch (Puppeteer does not generate PDF/A directly. Its page.pdf() method asks Chromium to produce a conventional PDF from print rendering.). Another source reaches the same conclusion from the API docs (The API returns PDF bytes and does not document PDF/A conformance selection.).
> - **Tagging is available:** The `tagged` option is documented as experimental option to generate a tagged (accessible) PDF and documents its default as true. Tagging helps accessibility but does not establish PDF/A conformance.
> - **Validation:** One source notes that veraPDF or Adobe Acrobat. appears as a validation option, though the fragment is truncated and doesn't describe the workflow.
> - **Ghostscript:** My search turned up nothing on Ghostscript, so I can't confirm how it fits into a PDF/A conversion step.
>
> Source quality is mixed. Most of the Puppeteer-specific claims come from third-party tutorial sites, not official Puppeteer documentation, so check the current Puppeteer PDF options page and veraPDF's documentation before relying on this.

**Enlaces**

- [www.itechguides.com](https://www.itechguides.com/?p=869545)
- [The Tool Desk](https://www.itechguides.com/?p=869683)
- [www.itechguides.com](https://www.itechguides.com/?p=868647)
- [Browser Infrastructure for AI Agents with Browser Cloud](https://www.testmuai.com/blog/playwright-pdf/)
- [chromium.googlesource.com](https://chromium.googlesource.com/devtools/devtools-frontend/+/main/node_modules/puppeteer-core/src/common/PDFOptions.ts)
- [Making PDFs Output by Web Systems Accessible - Problems with PDF Generation by Chromium and Proposed Solutions](https://dev.classmethod.jp/en/articles/accessible-pdf-generation/)
- [www.itechguides.com](https://www.itechguides.com/?p=869552)
- [1 · # Puppeteer](https://unpkg.com/browse/puppeteer-core@10.4.0/README.md)
- [ネットにコンテンツを一般公開する組織は、多くの場合、ポリシー上の理由により、または米国の](https://developers-jp.googleblog.com/2020/08/chrome-pdf.html)
- [github.com](https://gist.github.com/OrKoN/0c198de4089e8668a48746b223a37d8d)
- [chrome plated pdfs exploring google chromes new pdf capabilities](https://www.pdfa.org/chrome-plated-pdfs-exploring-google-chromes-new-pdf-capabilities/)
- [how to debug headless chrome pdf printing problems](https://www.positioniseverything.net/how-to-debug-headless-chrome-pdf-printing-problems/)
- [Tagged PDF output](https://itextpdf.com/es/node/14686)
- [PDF Association logo](https://pdfa.org/industry-drives-tagged-pdf-forward/)
- [www.itechguides.com](https://www.itechguides.com/?p=866110)
- [www.techbloat.com](https://www.techbloat.com/?p=1966531)
- [test pdf](https://sources.debian.org/data/main/p/python-playwright/1.55.0+ds-2/tests/async/test_pdf.py)
- [how to save a pdf file in puppeteer headless mode](https://umatechnology.org/how-to-save-a-pdf-file-in-puppeteer-headless-mode/)

## Búsqueda 14

**Hora (UTC):** 12:38:49 · **Consulta:** `Microsoft Dynamics 365 Business Central report layouts versions extension layout custom layout Word Excel RDLC layout status draft approved assign default layout per company`

**Resumen automático**

> Here's what the search turned up. It covers layout types, extension layouts, and developer defaults. It did not find anything on assigning a default layout per company.
>
> - **Layout types:** You can choose either Word, Excel, or RDLC. Microsoft's guidance is that Word and RDLC layouts are good choices for printable reports. Excel layouts are better for data-heavy output, while aggregations and complex calculations work best with RDLC or Word layouts.
> - **Extension layouts:** These are part of an extension installed in a Business Central environment, typically standard layouts provided by Microsoft, for example, in the base application. You can't modify extension layouts from the Business Central client.
> - **Custom layouts:** A built-in layout can't be modified, but users can create custom layouts, and a report can have multiple custom layouts. Microsoft notes that custom report layouts is an obsolete feature being phased out, in favor of user-defined layouts.
> - **Layout status (draft/approved):** None of the results mention a draft or approved status for layouts.
> - **Default layout:** Users can change which layout a report uses from the client. When the default type is set, that layout type is used by default to view, save, and print a report. Users can change a report to use another layout from the Business Central client. In AL development, from Business Central release wave 1, you specify the default layout by name rather than by type.
> - **Per-company assignment:** Not covered in these results. The search returned developer-level properties, not a per-company setting, so I can't confirm whether one exists.

**Enlaces**

- [ui get started layouts](https://learn.microsoft.com/lt-lt/dynamics365/business-central/ui-get-started-layouts)
- [ui get started layouts](https://learn.microsoft.com/en-us/dynamics365/business-central/ui-get-started-layouts)
- [Get started creating report layouts](https://learn.microsoft.com/en-my/dynamics365/business-central/ui-get-started-layouts)
- [Report layouts](https://learn.microsoft.com/en-us/training/modules/introduction-report-components/7-report-layouts)
- [Report and Document Layouts Overview](https://learn.microsoft.com/zh-tw/dynamics365/business-central/ui-manage-report-layouts)
- [ui manage report layouts](https://learn.microsoft.com/en-ca/dynamics365/business-central/ui-manage-report-layouts)
- [ui manage report layouts](https://learn.microsoft.com/en-us/dynamics365/business-central/ui-manage-report-layouts)
- [DefaultLayout Property](https://docs.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/properties/devenv-defaultlayout-property)
- [1 introduction](https://learn.microsoft.com/en-us/training/modules/add-layout-report/1-introduction)
- [DefaultLayout Property](https://learn.microsoft.com/en-nz/dynamics365/business-central/dev-itpro/developer/properties/devenv-defaultlayout-property)
- [ui manage report layouts](https://learn.microsoft.com/th-th/dynamics365/business-central/ui-manage-report-layouts)
- [ui how create custom report layout](https://learn.microsoft.com/en-gb/dynamics365/business-central/ui-how-create-custom-report-layout)
- [ui manage report layouts](https://learn.microsoft.com/el-gr/dynamics365/business-central/ui-manage-report-layouts)
- [8 check](https://learn.microsoft.com/en-au/training/modules/change-documents-dynamics-365-business-central/8-check)
- [devenv defaultlayout property](https://learn.microsoft.com/bg-bg/dynamics365/business-central/dev-itpro/developer/properties/devenv-defaultlayout-property)
- [devenv report layout declaration](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-report-layout-declaration)
