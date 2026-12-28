# Registro de búsquedas web de la auditoría

**Fechas:** 21 y 22-12-2026. Son las 17 búsquedas que respaldan la [auditoría visual](../09-auditoria-visual.md) y la del
[módulo de Contabilidad](../08-modulo-contabilidad.md).

## Cómo leer este registro

- Están en el orden en que se hicieron, con la hora (UTC), la consulta exacta, el resumen y los 265 enlaces que devolvió
  el buscador. Ninguna terminó con error.
- **El resumen es automático y se copia tal como vino**, casi siempre en inglés. Un resumen no es una fuente: cuando el
  informe usa un dato que solo sale de aquí, lo dice.
- **No se abrieron todos los enlaces.** La mayoría de esos sitios no está en la lista de red permitida de la sesión. Las
  fuentes que sí se leyeron enteras están en [`fuentes/`](fuentes/).

## Índice

| # | Fecha y hora (UTC) | Consulta | Enlaces | Dónde se usa |
|---:|---|---|---:|---|
| [1](#búsqueda-1) | 2026-12-21 12:02:22 | NetSuite Advanced PDF/HTML Templates Customization Forms Transaction Form PDF Layouts help center | 19 | [09](../09-auditoria-visual.md), V-01 (NetSuite separa las plantillas PDF/HTML) |
| [2](#búsqueda-2) | 2026-12-21 12:02:22 | Zoho Books templates customize invoice template settings help | 13 | [09](../09-auditoria-visual.md), V-01 (plantillas de Zoho Books) |
| [3](#búsqueda-3) | 2026-12-21 12:02:23 | Xero invoice branding themes settings help article | 19 | [09](../09-auditoria-visual.md), V-01 (temas de marca de Xero, según terceros) |
| [4](#búsqueda-4) | 2026-12-21 12:02:23 | QuickBooks Online custom form styles customize invoices sales forms help article | 17 | [09](../09-auditoria-visual.md), V-01 (estilos de formulario de QuickBooks) |
| [5](#búsqueda-5) | 2026-12-21 12:02:37 | central.xero.com branding themes invoice settings | 15 | [09](../09-auditoria-visual.md), V-01 (temas de marca de Xero, según terceros) |
| [6](#búsqueda-6) | 2026-12-21 12:02:38 | Zoho Books Documents module upload files inbox help | 18 | [09](../09-auditoria-visual.md), V-01 (el módulo Documents de Zoho Books) |
| [7](#búsqueda-7) | 2026-12-21 12:02:38 | NetSuite File Cabinet overview documents files folders help | 18 | [09](../09-auditoria-visual.md), V-01 (File Cabinet de NetSuite) |
| [8](#búsqueda-8) | 2026-12-21 12:02:39 | Nielsen Norman Group hide or disable menu items permissions users cannot use | 19 | [09](../09-auditoria-visual.md), V-06 (ocultar o desactivar). El informe cita la guía de Carbon, que está guardada |
| [9](#búsqueda-9) | 2026-12-21 12:02:53 | nngroup 10 usability heuristics for user interface design consistency and standards | 10 | [09](../09-auditoria-visual.md), V-09, V-22, V-31 y V-33 (las diez heurísticas) |
| [10](#búsqueda-10) | 2026-12-21 12:02:54 | SAP S/4HANA Fiori app "Maintain Form Templates" output management form templates logo | 20 | [09](../09-auditoria-visual.md), V-01 (plantillas de formularios de SAP) |
| [11](#búsqueda-11) | 2026-12-22 02:37:08 | NetSuite Period Close Checklist lock transactions tasks must be completed before closing accounting period help documentation | 17 | [09](../09-auditoria-visual.md), V-28, y [08](../08-modulo-contabilidad.md), C-11 (lista de cierre de NetSuite) |
| [12](#búsqueda-12) | 2026-12-22 09:52:04 | IAS 7 Statement of Cash Flows paragraph 16 investing activities "cash payments to acquire property, plant and equipment" paragraph 17 financing activities "proceeds from issuing debentures, loans" text of the standard | 16 | [08](../08-modulo-contabilidad.md), C-17 (NIC 7) |
| [13](#búsqueda-13) | 2026-12-22 09:52:05 | IFRS 18 Presentation and Disclosure in Financial Statements effective date 1 January 2027 operating investing financing categories statement of profit or loss replaces IAS 1 | 16 | [08](../08-modulo-contabilidad.md), C-33 y plan por fases (NIIF 18) |
| [14](#búsqueda-14) | 2026-12-22 09:52:06 | segregation of duties journal entries accounting preparer approver "management override" ISA 240 journal entries testing manual entries post-closing | 10 | [08](../08-modulo-contabilidad.md), C-01 y C-02 (ISA 240 y segregación de funciones) |
| [15](#búsqueda-15) | 2026-12-22 09:52:07 | Código Tributario Dominicano Ley 11-92 artículo 300 fecha de cierre ejercicio fiscal 31 de diciembre 31 de marzo 30 de junio 30 de septiembre DGII personas jurídicas | 18 | [08](../08-modulo-contabilidad.md), C-35. Después se comprobó en el [texto de la ley que está en el repositorio](../../../fiscal/do-republica-dominicana/09-normativa-complementaria/Ley11-92_codigo-tributario.pdf), página 82 |
| [16](#búsqueda-16) | 2026-12-22 11:13:48 | IAS 1 Presentation of Financial Statements paragraph 38 comparative information in respect of the preceding period ifrs.org | 10 | [08](../08-modulo-contabilidad.md), C-33 (NIC 1, párrafo 38: información comparativa) |
| [17](#búsqueda-17) | 2026-12-22 11:13:49 | IFRS 18 Presentation and Disclosure in Financial Statements issued standard page ifrs.org effective 1 January 2027 | 10 | [08](../08-modulo-contabilidad.md), C-33 y plan por fases (vigencia de la NIIF 18) |

---

## Búsqueda 1

**Consulta:** `NetSuite Advanced PDF/HTML Templates Customization Forms Transaction Form PDF Layouts help center`

**Resumen automático del buscador** (copia literal):

> Oracle's NetSuite help center covers this in several connected pages. The main points:
>
> - **Advanced templates are the newer option.** Advanced PDF/HTML Templates let administrators and users with the Advanced PDF/HTML Templates permission create and control the printed and emailed versions of NetSuite transactions with more flexibility than basic layouts.
> - **Basic layouts are being phased out.** The customization page for PDF layouts says basic layouts will be deprecated in a future release and recommends advanced templates because new features are added exclusively to advanced printing.
> - **Where to find them.** Once the feature is enabled, you go to Customization > Forms > Advanced PDF/HTML Templates to view, edit, or create templates.
> - **Linking to forms.** For a custom form, you pick a printing type on the form's edit page under Customization > Forms > Transaction Forms. Choosing "Advanced" associates advanced templates with the custom form. Choosing Advanced also automatically selects the preferred advanced template for that form.
> - **Basic-layout limits.** PDF layouts are available only when you print your forms in PDF, and layout customization lets you use up to 100 custom elements, whereas the Advanced PDF/HTML Templates feature permits more customization capabilities.
> - **Editing.** The template editor supports both WYSIWYG and source code modes. Source code editing uses FreeMarker expressions, which are documented separately.
> - **Bundled templates.** The Advanced Localization Features SuiteApp installs advanced PDF/HTML templates for invoices, credit memos, and sales orders to your NetSuite account.
>
> Some relevant pages: "Advanced PDF/HTML Templates," "Setting Custom Forms to Use Advanced Templates," "Reviewing Available Advanced Templates," and "Customizing Transaction Form PDF Layouts." All are on docs.oracle.com under the NetSuite online help. The search didn't return the exact step-by-step template editing procedure, so check the "Advanced Templates Customization in the Template Editor" page directly if you need it.

**Enlaces:**

- [Advanced PDF/HTML Templates](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/bridgehead_N2853189.html)
- [Advanced PDF/HTML Templates](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_4453550706.html)
- [Form Templates](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/article_163605126400.html)
- [Customizing Transaction Form PDF Layouts](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N2869660.html)
- [Advanced PDF/HTML layouts](https://www.oreilly.com/library/view/netsuite-erp-for/9781788628877/c8850131-4558-4f18-b7c6-459955b530fa.xhtml)
- [Advanced Templates](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1542227029.html)
- [community.oracle.com](https://community.oracle.com/netsuite/english/discussion/4487136/new-to-netsuite-advanced-pdf-html-templates/p1)
- [Reviewing Available Advanced Templates](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N2863143.html)
- [Viewing an Advanced Template in the Template Editor](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/subsect_163731932934.html)
- [Setting Custom Forms to Use Advanced Templates](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N2863334.html)
- [Transaction Form HTML Layouts](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N2873464.html)
- [Basic Printing Layouts](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_4453552264.html)
- [Setting Up the Advanced Localization Features Templates](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/article_160691067358.html)
- [Advanced HTML/PDF Templates as XML Definitions](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1513191111.html)
- [new to netsuite advanced pdf html template maximizing source code](https://community.oracle.com/Netsuite/english/discussion/4499453/new-to-netsuite-advanced-pdf-html-template-maximizing-source-code)
- [FAQs for Advanced Printing](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_159984373188.html)
- [Source Code Editing to Customize Advanced Templates](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_4454208098.html)
- [new to netsuite customizing basic layouts](https://community.oracle.com/netsuite/english/discussion/4488911/new-to-netsuite-customizing-basic-layouts)
- [Advanced PDF/HTML Printing Preferences](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/subsect_163594345448.html)

---

## Búsqueda 2

**Consulta:** `Zoho Books templates customize invoice template settings help`

**Resumen automático del buscador** (copia literal):

> Zoho Books has a built-in PDF template editor for invoices, and you can also build templates from scratch with HTML and CSS.
>
> **Steps:** Go to Settings, choose PDF Templates under Customization, select the module in the Templates pane, then click + New or hover over an existing template and click Edit. Make the necessary changes and click Save.
>
> **What you can change:**
> - **General tab:** Template name, paper size (A4 or Letter), and orientation are available. Orientation: select either Portrait or Landscape. You can also set the font, label and font colours, font size, and a background image. A background image can be added to fill the footer section of the template.
> - **Header and Footer tabs:** You can customize the header and footer content with placeholders, tables, and font options. You can also provide separate header content for the other pages.
> - **Transaction Details:** To change the invoice PDF title, go to Transaction Details, choose Document Details, and enter the title. Navigate to the Transaction Details section in the left pane. Choose Document Details from the dropdown. Enter your preferred document title in the field below.
> - **Table and Total tabs:** You can adjust table header, item row, and description styling, and change total section labels and layout.
>
> Sources differ slightly on menu wording and tab names, since Zoho's help pages vary by region and version. If a step doesn't match your screen, check the PDF Templates page in your regional help docs.

**Enlaces:**

- [Zoho Books logo Help Docs](https://zoho.com/books/help/settings/templates.html)
- [PDF Templates](https://www.zoho.com/en-fr/books/help/settings/templates.html)
- [PDF Templates](https://www.zoho.com/in/books/help/settings/pdf-templates/edit-templates.html)
- [PDF Templates](https://www.zoho.com/en-ng/books/help/settings/templates.html)
- [Zoho books logo Help Docs](https://www.zoho.com/in/books/help/settings/templates.html)
- [PDF Templates](https://www.zoho.com/ae/books/help/settings/templates.html)
- [To customize your invoice templates in Zoho Books:](https://www.zoho.com/books/kb/invoices/inv-customize.html)
- [PDF Templates](https://www.zoho.com/en-de/books/help/settings/templates.html)
- [PDF Templates](https://www.zoho.com/om/books/help/settings/pdf-templates/edit-templates.html)
- [www.zoho.com](https://www.zoho.com/us/books/help/settings/templates.md)
- [inv customize](https://www.zoho.com/qa/books/kb/invoices/inv-customize.md)
- [www.zoho.com](https://www.zoho.com/bh/books/help/settings/templates.md)
- [edit templates](https://www.zoho.com/om/books/help/settings/pdf-templates/edit-templates.md)

---

## Búsqueda 3

**Consulta:** `Xero invoice branding themes settings help article`

**Resumen automático del buscador** (copia literal):

> The search didn't return Xero's own help article on branding theme settings. It returned third-party help pages and Xero community forum posts, so treat the details below as secondhand.
>
> - **Where to find them:** Several guides say the path is Settings, then Invoice Settings. One Ignition article says that's where you see all your current themes and can create new ones. To do this, log into your Xero account and then head to Settings → Invoice Settings.
> - **Creating and editing:** An older guide describes clicking New Branding Theme, naming it, and adjusting options to change the invoice's look or show extra fields. Adjust the options as needed to customise your invoice's appearance or to show additional fields.
> - **Recent change:** Ignition says Xero is rolling out a new branding theme experience from July 2026, and payment services are now managed centrally under online payment settings instead of inside each theme. If your Xero account has been updated to Xero's new branding theme experience, payment services are no longer managed from within the branding theme itself. Instead, they're managed centrally in Xero's online payment settings.
> - **Limitations users report:** Community posts say the newer settings removed the ability to edit the document title, so templates show "Tax Invoice" rather than a custom label. Page size options have also been limited to A4 and US Letter.
> - **Assigning themes:** Xero's default theme comes from the top of the list in Invoice Settings, per a Xero support response quoted in a community post. A contact-level default is also available, but users report it doesn't always apply.
>
> For authoritative, current steps, check Xero's central help site directly, since the layout and features appear to be changing.

**Enlaces:**

- [How do the branding themes work with the Xero Invoice Payment integration?](https://help.airwallex.com/hc/en-gb/articles/6694428716815-How-do-the-branding-themes-work-with-the-Xero-Invoice-Payment-integration)
- [11683497 choose a branding theme in xero for rechargly](https://intercom.help/rechargly/en/articles/11683497-choose-a-branding-theme-in-xero-for-rechargly)
- [Invoice Branding - Contact defaults to apply when invoice pushed from XPM to Xero](https://productideas.xero.com/forums/967127-practice-tools/suggestions/46339000-invoice-branding-contact-defaults-to-apply-when)
- [Invoice Branding - Contact defaults to apply when invoice pushed from XPM to Xero](https://productideas.xero.com/forums/940636-for-accountants-bookkeepers/suggestions/46339000-invoice-branding-contact-defaults-to-apply-when)
- [New Invoicing - Show Branding theme on an approved invoice](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/47699393-new-invoicing-show-branding-theme-on-an-approved)
- [Invoice Templates - Standard Invoice Branding Theme to look more like Online Invoice](https://productideas.xero.com/forums/939198-for-small-businesses/suggestions/44960491-invoice-templates-standard-invoice-branding-them)
- [Invoice Templates - Standard Invoice Branding Theme to look more like Online Invoice](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/44960491-invoice-templates-standard-invoice-branding-them?category_id=524030)
- [11683497 choose a branding theme in rechargly](https://intercom.help/rechargly/en/articles/11683497-choose-a-branding-theme-in-rechargly)
- [Branding - Set defaults for different types of transactions](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/46260226-branding-set-defaults-for-different-types-of-tra?category_id=524030)
- [7028638 creating and linking your xero invoice branding theme to ignition](https://support.ignitionapp.com/en/articles/7028638-creating-and-linking-your-xero-invoice-branding-theme-to-ignition)
- [51621485 please change what you have done to the branding t](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/51621485-please-change-what-you-have-done-to-the-branding-t?page=2)
- [2. • Using invoice templates in Xero](https://www.slideshare.net/SimonAllsop3/how-to-create-invoice-in-xero)
- [2. Using invoice templates in Xero](https://www.slideshare.net/slideshow/how-to-create-invoice-in-xeropptx/251468511)
- [Using Branding Themes in Xero](https://ucollect.helpscoutdocs.com/article/37-using-branding-themes-in-xero)
- [Download and apply branding themes](https://help.omni.cin7.com/hc/en-us/articles/9128524707471-Download-and-apply-branding-themes)
- [Branding Themes - Allow custom Invoice titles like "Donation Request"](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/51541610-branding-themes-allow-custom-invoice-titles-like)
- [Sales Overview - Add a Branding Theme column](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/50660771-sales-overview-add-a-branding-theme-column)
- [6686032362 mike craddock](https://productideas.xero.com/users/6686032362-mike-craddock)
- [Bills - Allow Bills to have Branding themes option](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/51747987-bills-allow-bills-to-have-branding-themes-option)

---

## Búsqueda 4

**Consulta:** `QuickBooks Online custom form styles customize invoices sales forms help article`

**Resumen automático del buscador** (copia literal):

> Here's a summary of the search results on customizing QuickBooks Online sales forms through Custom Form Styles.
>
> - **Where to start:** Intuit's help content generally begins at Settings, then Custom form styles. From there you can edit the standard template or create a new one (Settings, then Custom form styles, then New style). The standard template is the one you can edit directly.
> - **Editing a template:** You can change the layout and the fields shown. Sections such as the table, footer, and logo can each be adjusted (The Custom Form Styles module lets you edit the layout, design, and data fields on your invoices.). Footer options include the discount display and the subject line, greeting, and message body of emails.
> - **Make it the default:** Intuit's help notes that QuickBooks uses the first custom template you create as your default for invoices, sales receipts, and estimates. To change it, you can select Make default from the Action column (Select the ▼ in the Action column, then select Make default.).
> - **Using your own design:** You can import a custom design as a .docx file and map its fields to QuickBooks fields. Intuit's import guide describes this process, and it's a separate flow from editing the built-in template. Note that custom form styles support single page, so long invoices can still run to multiple pages.
> - **Limits:** Your templates can't contain different company info. Also, you can only set the standard template as default, and you can't edit the modernized template.
> - **Plan availability:** Support articles differ by plan. Some sources say that custom fields are not available for Simple Start users.
>
> Sources differ on exact menu labels and steps across regions and product versions, so check the help article for your country and plan if a step doesn't match your screen.

**Enlaces:**

- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-ca/help-article/customise-forms/import-custom-form-styles-invoices-estimates/L6nK72xFp_CA_en_CA)
- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-sg/help-article/customise-forms/import-custom-form-styles-invoices-estimates/L6nK72xFp_SG_en_SG)
- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/ca/tutorials/create-custom-styles/)
- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-us/help-articles/import-custom-form-styles-for-invoices-or-estimates/00/262211)
- [quickbooks.intuit.com](https://quickbooks.intuit.com/community/Help-Articles/How-to-customize-invoices-estimates-and-sales-receipts/m-p/291044)
- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-sg/manage-customers-and-income/import-custom-form-styles-for-invoices-or-estimates/01/381761)
- [quickbooks.intuit.com](https://quickbooks.intuit.com/community/Getting-Started-with-QuickBooks/How-to-Customize-Invoices-in-QuickBooks-Online/ta-p/170845)
- [quickbooks.intuit.com](https://quickbooks.intuit.com/community/Getting-started-with-QuickBooks/How-to-Customize-Invoices-in-QuickBooks-Online/ta-p/170845)
- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-au/help-article/sales-receipt-formats/customise-invoices-quickbooks-online/L3n8Z8WVH_AU_en_AU)
- [QuickBooks HelpQuickBooksHelpIntuit](https://community.intuit.com/oicms/L6nK72xFp_CA_en_CA)
- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-ca/customise-forms/customize-invoices-estimates-and-sales-receipts-in-quickbooks/00/291044)
- [quickbooks.intuit.com](https://quickbooks.intuit.com/learn-support/en-sg/customise-forms/import-custom-form-styles-for-invoices-or-estimates/00/381761)
- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-global/help-article/customise-forms/customise-invoices-estimates-sales-receipts-online/L57kKA6b6_ROW_en?uid=l8650los)
- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-us/help-article/customize-forms/customize-invoices-estimates-sales-receipts-online/L57kKA6b6_US_en_US)
- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-za/more-help-articles/import-custom-form-styles-for-invoices-or-estimates/01/383119)
- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-us/customize-forms/customize-your-invoice-emails/00/185814)
- [QuickBooks HelpQuickBooksHelpIntuit](https://quickbooks.intuit.com/learn-support/en-ie/customise-forms/import-custom-form-styles-for-invoices-or-estimates/01/733583)

---

## Búsqueda 5

**Consulta:** `central.xero.com branding themes invoice settings`

**Resumen automático del buscador** (copia literal):

> The search returned no official Xero documentation on branding theme settings. The results are mostly user feedback from Xero's ideas forum, plus a few third-party guides.
>
> - **Where to find them:** Branding themes are managed under Settings, then Invoice Settings. Branding Themes are set in the Settings, Invoice Settings section.
> - **Default theme:** Xero Support has said that invoices synced from XPM use the theme at the top of the Invoice Settings list. "When invoices sync across from XPM to Xero, they use the theme that is at the top of your list in your Invoice Settings screen in Xero"
> - **Per-document defaults:** Users want a theme set by document type. One user noted that contact sales defaults let you choose a branding theme, but purchase defaults don't offer that option. Geoff Schmidt commented that the Contacts Suppliers default settings include a branding theme dropdown under sales defaults, but this option is not available for purchase defaults.
> - **New template editor:** Xero's template editor is now available in all regions, so you can customise invoices in Xero without Word uploads. Users say it still offers limited customisation, and one reports that the ability to edit the document title has been removed. Another notes that you cannot change back to the old invoice settings once the new settings have been applied.
> - **Payment services:** A third-party guide says you can choose which branding themes you want to use Airwallex as the default payment service for, and that setting is shown under Settings, then Payment services.
>
> These points come from forum posts and third-party sites, so Xero's current behaviour should be checked against its official help articles before relying on them.

**Enlaces:**

- [Branding - Set defaults for different types of transactions](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/46260226-branding-set-defaults-for-different-types-of-tra?category_id=524030)
- [Invoice Branding - Contact defaults to apply when invoice pushed from XPM to Xero](https://productideas.xero.com/forums/940636-for-accountants-bookkeepers/suggestions/46339000-invoice-branding-contact-defaults-to-apply-when)
- [Invoice Branding - Contact defaults to apply when invoice pushed from XPM to Xero](https://productideas.xero.com/forums/967127-practice-tools/suggestions/46339000-invoice-branding-contact-defaults-to-apply-when)
- [How do the branding themes work with the Xero Invoice Payment integration?](https://help.airwallex.com/hc/en-gb/articles/6694428716815-How-do-the-branding-themes-work-with-the-Xero-Invoice-Payment-integration)
- [46330150 rules for draft invoices](https://productideas.xero.com/forums/940636-for-accountants-bookkeepers/suggestions/46330150-rules-for-draft-invoices?category_id=418570)
- [Invoice Branding - More Customisation and font options](https://productideas.xero.com/forums/967115/suggestions/46226353)
- [Invoice Templates - Standard Invoice Branding Theme to look more like Online Invoice](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/44960491-invoice-templates-standard-invoice-branding-them?category_id=524030)
- [Branding Themes - Allow custom Invoice titles like "Donation Request"](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/51541610-branding-themes-allow-custom-invoice-titles-like)
- [46483648 sales invoice list option to add an excluding](https://productideas.xero.com/forums/939198-for-small-businesses/suggestions/46483648-sales-invoice-list-option-to-add-an-excluding?category_id=418549)
- [New Invoicing - Show Branding theme on an approved invoice](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/47699393-new-invoicing-show-branding-theme-on-an-approved)
- [51621485 please change what you have done to the branding t](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/51621485-please-change-what-you-have-done-to-the-branding-t?page=2)
- [Using Branding Themes in Xero](https://ucollect.helpscoutdocs.com/article/37-using-branding-themes-in-xero)
- [Setting up invoices (and other forms)](https://packt-plus-non-live.prod.packtpub.com/en-ie/product/efficient-accounting-with-xero-9781801812207/chapter/chapter-7-invoicing-and-the-sales-process-9/section/setting-up-invoices-and-other-forms-ch09lvl1sec41)
- [Invoice Branding - More Customisation and font options](https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/46226353-invoice-branding-more-customisation-and-font-opt)
- [setting up invoices and other forms ch09lvl1sec41](https://packt-plus-non-live.prod.packtpub.com/en-co/product/efficient-accounting-with-xero-9781801812207/chapter/chapter-7-invoicing-and-the-sales-process-9/section/setting-up-invoices-and-other-forms-ch09lvl1sec41)

---

## Búsqueda 6

**Consulta:** `Zoho Books Documents module upload files inbox help`

**Resumen automático del buscador** (copia literal):

> Zoho Books' help docs describe the Documents module as a place to store receipts and other files and attach them to transactions. Here is how uploading and the Inbox work, based on the results:
>
> - **Upload methods:** You can add files from your computer, including by dragging and dropping several at once, or pull them from cloud apps such as Google Drive, Dropbox, or OneDrive. Upload or drag and drop single or multiple files from your computer. The Zoho Inventory version of the same help page describes a Upload File button in the top-right corner. Clicking the Upload File button in the top right corner or by dragging and dropping single or multiple files from your computer.
> - **Email intake:** Each organization gets a unique address, so files sent there land in the Inbox. Once you've configured the unique email address for your organization, you or your contacts can email files to the address and it will land into your Inbox.
> - **Inbox behavior:** The Inbox is the main folder in Documents. Items there are not yet attached to a transaction. When a document is added to a new transaction or matched with an existing transaction in Zoho Books (expense or bills) or moved into a folder – the document will then be automatically cleared from the Inbox.
> - **Autoscan:** Uploaded or emailed files are scanned automatically to extract data. The autoscan feature is available by default to all Zoho Books users across all the plans. Once the free scans are used up, you will have to purchase an add-on (50 autoscans per month) to continue autoscanning documents.
> - **Mobile:** In the iOS app, you go to More, then Documents, then Inbox, and tap "+" to upload. If auto-scan is enabled, the document will be processed automatically.
>
> Caveat: the search returned mostly help-page snippets and community posts from different regional sites, with some pricing and navigation details varying by page. I didn't find a current page on upload file size limits or supported formats, so check the official Zoho Books help center if you need those.

**Enlaces:**

- [Zoho books logo Help Docs](https://www.zoho.com/en-de/books/help/documents/documents.html)
- [Zoho books logo Help Docs](https://www.zoho.com/en-ng/books/help/documents/documents.html)
- [Zoho books logo Help Docs](https://www.zoho.com/en-fr/books/help/documents/documents.html)
- [Zoho books logo Help Docs](https://www.zoho.com/books/help/documents/documents.html)
- [Zoho Books logo Help Docs](https://zoho.com/uk/books/help/documents/documents.html)
- [www.zoho.com](https://www.zoho.com/inventory/help/documents/documents.md)
- [finally a document hub receipt auto scanning and accounts payable automation all in one](https://help.zoho.com/portal/en/community/topic/finally-a-document-hub-receipt-auto-scanning-and-accounts-payable-automation-all-in-one?page=1)
- [Accounting on the Go Series-51: Effortless Transactions: Create and Manage Directly from Uploaded Documents](https://help.zoho.com/portal/ja/community/topic/accounting-on-the-go-series-51-effortless-transactions-create-and-manage-directly-from-uploaded-documents?page=13)
- [Accounting on the Go Series-51: Effortless Transactions: Create and Manage Directly from Uploaded Documents](https://help.zoho.com/portal/ja/community/topic/accounting-on-the-go-series-51-effortless-transactions-create-and-manage-directly-from-uploaded-documents?page=2)
- [Accounting on the Go Series-51: Effortless Transactions: Create and Manage Directly from Uploaded Documents](https://help.zoho.com/portal/ja/community/topic/accounting-on-the-go-series-51-effortless-transactions-create-and-manage-directly-from-uploaded-documents?page=21)
- [finally a document hub receipt auto scanning and accounts payable automation all in one](https://help.zoho.com/portal/es/community/topic/finally-a-document-hub-receipt-auto-scanning-and-accounts-payable-automation-all-in-one?page=18)
- [Accounting on the Go Series-51: Effortless Transactions: Create and Manage Directly from Uploaded Documents](https://help.zoho.com/portal/ja/community/topic/accounting-on-the-go-series-51-effortless-transactions-create-and-manage-directly-from-uploaded-documents?page=5)
- [Hello everyone,](https://help.zoho.com/portal/hi/community/topic/accounting-on-the-go-series-51-effortless-transactions-create-and-manage-directly-from-uploaded-documents?page=2)
- [Accounting on the Go Series-51: Effortless Transactions: Create and Manage Directly from Uploaded Documents](https://help.zoho.com/portal/ja/community/topic/accounting-on-the-go-series-51-effortless-transactions-create-and-manage-directly-from-uploaded-documents?page=16)
- [Accounting on the Go Series-51: Effortless Transactions: Create and Manage Directly from Uploaded Documents](https://help.zoho.com/portal/ja/community/topic/accounting-on-the-go-series-51-effortless-transactions-create-and-manage-directly-from-uploaded-documents?page=6)
- [Accounting on the Go Series-51: Effortless Transactions: Create and Manage Directly from Uploaded Documents](https://help.zoho.com/portal/ja/community/topic/accounting-on-the-go-series-51-effortless-transactions-create-and-manage-directly-from-uploaded-documents?page=4)
- [Accounting on the Go Series-51: Effortless Transactions: Create and Manage Directly from Uploaded Documents](https://help.zoho.com/portal/en/community/topic/accounting-on-the-go-series-51-effortless-transactions-create-and-manage-directly-from-uploaded-documents?page=7)
- [Accounting on the Go Series-51: Effortless Transactions: Create and Manage Directly from Uploaded Documents](https://help.zoho.com/portal/de/community/topic/accounting-on-the-go-series-51-effortless-transactions-create-and-manage-directly-from-uploaded-documents?page=10)

---

## Búsqueda 7

**Consulta:** `NetSuite File Cabinet overview documents files folders help`

**Resumen automático del buscador** (copia literal):

> Oracle's NetSuite help documentation is the main source here, and it covers the File Cabinet from several angles.
>
> **Overview:** You can use the NetSuite File Cabinet to store and organize your business documents in much the same way as you store any files on your computer. The feature has to be enabled first, and only users with the Administrator role and users with the Documents and Files permission can use the File Cabinet. Files can also be attached to records in NetSuite, such as customer records, transactions, and issues.
>
> **Access:** The File Cabinet is reached via Documents > Files > File Cabinet.
>
> **Folders:** You can use folders to organize the files in your File Cabinet. Permissions applied to File Cabinet folders determine who can see files stored there. Some folders are created automatically. You can identify the folders that are created by NetSuite because the Internal ID is a negative number. Also, you shouldn't permanently store large numbers of work files in SuiteBundles, SuiteScript, and other system folders. Instead, create dedicated folders for them.
>
> **Uploading and managing files:** NetSuite accepts all file formats in the File Cabinet. You can upload from the Documents tab by selecting a folder. Only users with the Administrator role and users with the full Documents and Files permission can delete File Cabinet files.
>
> **Restricting access:** You can't restrict individual files, but you can restrict access to the enclosing folder. Folder edits are made through the Edit option on the folder.
>
> **Caveat:** The Oracle pages are the authoritative references. The Folio3 article and the Oracle Community threads are third-party or user-generated and less reliable. Also, several of the Oracle help pages in the results are stubs or navigation lists without full text, so you may want to open the linked pages directly for step-by-step detail.

**Enlaces:**

- [File Cabinet Overview](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_N541319.html)
- [File Cabinet Overview](https://docs.cloud.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_N541319.html)
- [File Cabinet Page Overview](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_163308205654.html)
- [Searching for and Viewing Files in the File Cabinet](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_4799226178.html)
- [The Documents Page](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N134125.html)
- [File Cabinet Folders](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_4811464978.html)
- [Creating File Cabinet Folders](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N541665.html)
- [System Folders in the File Cabinet](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/article_0429022434.html)
- [Working with Files](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_4811461596.html)
- [Viewing Documents](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/article_161918284624.html)
- [Uploading Files to the File Cabinet](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N542268.html)
- [Creating Folders in the NetSuite File Cabinet](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1590174.html)
- [Permissions and File Cabinet Files](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_4799276714.html)
- [14 minutes Read](https://netsuite.folio3.com/?p=21300)
- [file cabinet amp docs](https://community.oracle.com/netsuite/english/discussion/4226674/file-cabinet-amp-docs)
- [Deleting Files from the File Cabinet](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N544279.html)
- [Restricting Access to File Cabinet Folders](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N542073.html)
- [file cabinet](https://community.oracle.com/Netsuite/english/discussion/4238510/file-cabinet)

---

## Búsqueda 8

**Consulta:** `Nielsen Norman Group hide or disable menu items permissions users cannot use`

**Resumen automático del buscador** (copia literal):

> I didn't find a Nielsen Norman Group article on this exact topic. The closest results are a Jakob Nielsen piece (his personal UX site, not an NN/g article) and several secondary sources on hiding versus disabling.
>
> - **Nielsen's piece:** Jakob Nielsen's article on inactive GUI controls covers when a control is unavailable because of system state or missing prerequisites. In its reader poll, 8% preferred to completely hide inactive controls under the principle that you shouldn't clutter up the UI with things people can't use. Most respondents preferred a visibly disabled state instead.
> - **Smashing Magazine:** Its guidance is to disable if you want the user to know a feature exists but is unavailable. It recommends hiding when the value shown is currently irrelevant and can't be used. It also warns against hiding buttons or key filters by default, since users expect them to persist.
> - **Permissions case:** One practitioner guide says hiding is appropriate due to permissions, access controls, safety, and security. The same source adds that disabled items should come with an explanation of why they are unavailable and how to re-enable them.
>
> Overall, the sources split: hide items a user can never use for permission reasons, and disable items that users might need to discover or understand, with an explanation. For an authoritative NN/g answer, a direct search on nngroup.com would be needed.

**Enlaces:**

- [New to Telerik UI for ASP.NET AJAX? Download free 30-day trial](https://www.telerik.com/support/kb/silverlight/details/hide-menu-items-when-the-user-must-not-see-them)
- [Web Client - disable menu options in the web client when users lack the requisite perms](https://bugs.launchpad.net/evergreen/+bug/1748030)
- [Hidden vs. Disabled In UX](https://smashingmagazine.com/2024/05/hidden-vs-disabled-ux)
- [fr.linkedin.com](https://fr.linkedin.com/in/alexandrebroudin)
- [Hide or disable inaccessible navigation items in Admin portal for delegated admin roles](https://jira.atlassian.com/browse/ACCESS-2803)
- [drupal.org](https://www.drupal.org/node/15391)
- [New to Telerik UI for ASP.NET AJAXStart a free 30-day trial](https://www.telerik.com/products/aspnet-ajax/documentation/knowledge-base/common-hide-menu-items-when-the-user-must-not-see-them)
- [Hidden vs. Disabled In UX](https://coding.smashingmagazine.com/2024/05/hidden-vs-disabled-ux)
- [top of page](https://www.uxtigers.com/post/inactive-buttons)
- [# Hide/show left navigation sections and sub-sections per user](https://community.hubspot.com/t/hide-show-left-navigation-sections-and-sub-sections-per-user/144911/1.md)
- [drupal.org](https://www.drupal.org/node/2434655)
- [Uploaded image for project: 'OpenShift Request For Enhancement'](https://issues.redhat.com/browse/RFE-5942)
- [Forum Discussion](https://techcommunity.microsoft.com/discussions/sharepoint_general/hiding-links-for-users-without-access/1418302)
- [Closed (fixed)](https://www.drupal.org/node/232222)
- [Hide UI Elements for Users that Lack Permission](https://idealab.foundant.com/forums/597718-communitysuite-idea-lab/suggestions/50991196-hide-ui-elements-for-users-that-lack-permission)
- [# User menu privileges](https://forum.inductiveautomation.com/t/user-menu-privileges/100098.md)
- [hide features users dont have permissions for](https://community-forums.domo.com/main/discussion/70135/hide-features-users-dont-have-permissions-for)
- [user roles m item perm](https://docs.trendmicro.com/all/ent/officescan/v10.6/en-us/osce_10.6_sp2_olh/user_roles_m_item_perm.html)
- [Permissions determine the level of access to each menu](https://docs.trendmicro.com/all/ent/officescan/v10.6/en-us/osce_10.6_sp1_olh/user_roles_m_item_perm.html)

---

## Búsqueda 9

**Consulta:** `nngroup 10 usability heuristics for user interface design consistency and standards`

**Resumen automático del buscador** (copia literal):

> The NN/G heuristic is "Consistency and Standards," and the results describe it in three main ways:
>
> - **Core idea:** Stick to UI conventions and follow existing standards, so that users know what to expect and how to operate the interface.
> - **Rule of thumb:** NN/G describes the ten items as broad rules of thumb and not specific usability guidelines.
> - **Example:** Hotel check-in counters are usually at the front of hotels, and NN/G notes that this placement meets customers' expectations.
> - **Why it matters:** One NN/G page says that failing to maintain consistency may increase the users' cognitive load by forcing them to learn something new.
>
> A Shopify design article splits consistency into two types. In-app consistency refers to the consistency of individual design decisions in your app, such as keeping call-to-action buttons visually the same across pages. Platform consistency refers to the consistency of a platform's standards.
>
> The sources also differ on dates. Shopify says Nielsen coined the heuristics back in 1994, while NN/G says he developed them with Rolf Molich in 1990. The NN/G figure is the more direct source.

**Enlaces:**

- [www.nngroup.com](https://www.nngroup.com/articles/ten-usability-heuristics/.)
- [ten usability heuristics](https://nngroup.com/articles/ten-usability-heuristics/?platform=hootsuite)
- [ten usability](https://www.nngroup.com/articles/ten-usability)
- [ten usabilityheuristics](https://www.nngroup.com/articles/ten-usabilityheuristics/)
- [ten Usability heuristics](https://www.nngroup.com/articles/ten-Usability-heuristics/)
- [ten usability Heuristics](https://nngroup.com/articles/ten-usability-Heuristics/)
- [www.nngroup.com](https://www.nngroup.com/papers/heuristic/heuristic%5Flist.html)
- [Usability Heuristic 4: Consistency and Standards](https://www.nngroup.com/videos/usability-heuristic-consistency-standards/)
- [Heuristic Summary1 compressed](https://qnetconfluence.cms.gov/download/attachments/265437450/Heuristic_Summary1-compressed.pdf?api=v2)
- [usability heuristics](https://www.shopify.com/au/partners/blog/usability-heuristics)

---

## Búsqueda 10

**Consulta:** `SAP S/4HANA Fiori app "Maintain Form Templates" output management form templates logo`

**Resumen automático del buscador** (copia literal):

> The search turned up several SAP sources on how logos fit into the Maintain Form Templates workflow in S/4HANA Output Management.
>
> - **Where the app lives:** Community posts place the Maintain Form Templates tile in the Output Management Fiori group. One notes that standard templates and any custom templates are kept in this app, with custom ones under a separate tab (standard predelivered templates available using Fiori app "Maintain Form Template"; custom template you create will be maintained in this app only).
> - **Logos are handled separately:** Logos are not edited inside Maintain Form Templates. A separate Manage Logos app stores them, and SAP's learning content describes it as the place to upload, edit, or delete company logos for your master form templates. Another source says it also shows how many and which master forms use a specific logo.
> - **Master forms place the logo:** The master form controls where the logo appears. One course describes master forms as defining the general page layout (size, orientation, logo placement) with dynamic placeholders for logos, addresses, and footers.
> - **Recommended workflow:** SAP guidance is to copy the standard template before changing it (Always copy the standard version before editing.). A KBA says custom master forms should start from a predelivered SOMU_FORM_MASTER template.
> - **Troubleshooting:** Results include a KBA on logos not appearing, and a community question where a logo and hard-coded text did not print on an invoice. Another KBA covers the Maintain Form Templates app missing in S/4HANA Cloud, which is linked to a specific business catalog and role.
> - **Limitation:** A KBA says the Public Edition's standard setup does not support multiple logos chosen dynamically by configuration. The suggested workaround is separate form templates selected through Output Parameter Determination.
>
> Most sources cover S/4HANA Cloud Public Edition, so the exact steps may differ on other S/4HANA deployments. The results are a mix of official SAP KBAs, learning content, and community blogs from 2017 to 2020, so check current SAP Help documentation before relying on specific steps.

**Enlaces:**

- [S/4HANA Cloud Output Management – Customize Master Form](https://blogs.sap.com/?p=224)
- [Introducing SAP S/4HANA Cloud Public Edition](https://learning.sap.com/courses/implementing-sap-s-4hana-cloud-public-edition/using-key-user-in-app-extensibility-to-customize-output-management-templates_bcf64855-3eca-4224-8054-c357d639a635)
- [Customizing Applications with Extensibility](https://learning.sap.com/courses/exploring-core-sap-cloud-implementation-tasks/using-key-user-in-app-extensibility-to-customize-output-management-templates_f413e4bb-d5b0-417b-af7d-dd767ae8ed5a)
- [SAP Knowledge Base Article - Public](https://userapps.support.sap.com/sap/support/knowledge/en/3102179)
- [Please find list of related blogs](https://blogs.sap.com/2017/11/21/output-management-customize-master-form-for-logo-address-tel-fax-email/)
- [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3258342)
- [Enterprise Resource Planning Blogs by Members](https://blogs.sap.com/2020/06/14/sap-s-4hana-cloud-output-management-form-developments-common-challenges-and-quick-hacks/)
- [Enterprise Resource Planning Blog Posts by SAP](https://community.sap.com/t5/enterprise-resource-planning-blog-posts-by-sap/output-management-customize-master-form-for-logo-and-address-tel-fax-email/ba-p/13338243)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3403279)
- [Using Key-User In-App Extensibility to Customize Output Management Templates](https://learning.sap.com/courses/implementing-sap-s-4hana-cloud-public-edition/using-key-user-in-app-extensibility-to-customize-output-management-templates)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3723921)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3560634)
- [blogs.sap.com](https://blogs.sap.com/?p=1908595)
- [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/2913622)
- [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3652716)
- [SAP Knowledge Base Article - Public](https://userapps.support.sap.com/sap/support/knowledge/en/3702608)
- [Please find list of related blogs](https://blogs.sap.com/2017/11/24/output-management-customize-content-form-for-outgoing-check/)
- [on 11-29-2017 3:31 PM](https://answers.sap.com/questions/374846/adobe-form-fragment-master-template-not-working.html)
- [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3485035)
- [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3625624)

---

## Búsqueda 11

**Consulta:** `NetSuite Period Close Checklist lock transactions tasks must be completed before closing accounting period help documentation`

**Resumen automático del buscador** (copia literal):

> NetSuite's official help confirms that the Period Close Checklist works in a set order, with locking tasks first.
>
> - **Locking comes first:** To close a period, you must first lock out transactions that post to A/P, A/R, and Payroll if applicable, and then review accounts and perform any necessary adjustments. These locking tasks are the first steps in a Period Close Checklist of tasks available in the NetSuite user interface. After these tasks are completed, the period can be closed.
> - **Prior periods gate later tasks:** If previous periods are still open, you can complete tasks to lock transactions for a period. You can't, however, complete any other checklist tasks including closing the period until all previous periods have been closed.
> - **Closing step:** At the end of the checklist, go to the task Close and mark it as complete.
> - **Lock scope:** Click the Go To Task icon for Lock All. In OneWorld, you can lock or unlock accounting periods at the subsidiary level.
> - **Shortcut:** You don't want to go through each task on the period close checklist to close accounting periods. With Quick Close, you can close each period with a single click.
>
> Third-party guides (docsie.io, Coefficient) describe the same lock tasks and add inventory-related steps such as resolving date/period mismatches and reviewing negative inventory. Coefficient also says tasks must be done in a specific order, which matches Oracle's sequencing rule. These are secondary sources, so Oracle's help pages are the authoritative reference.

**Enlaces:**

- [Using the Period Close Checklist](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1455781.html)
- [Accounting Period Close](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1452509.html)
- [Locking and Unlocking Accounting Periods](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1451780.html)
- [Unlocking Period Transactions](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1457300.html)
- [Manage Accounting Periods Page](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1445839.html)
- [Locking Accounting Periods in NetSuite OneWorld](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1452163.html)
- [Closing Tasks and Their Dependencies](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_4317009345.html)
- [Inventory Tasks on the Period Close Checklist](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1456591.html)
- [Accounting Period Management](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/chapter_N1445226.html)
- [www.docsie.io](https://www.docsie.io/assets/tutorials/netsuite/close-a-period/guide.pdf)
- [close a period](https://www.docsie.io/tutorials/netsuite/close-a-period/)
- [How to Close a Month-End in NetSuite](https://coefficient.io/month-end-close/close-month-end-in-netsuite)
- [Rules for Future Accounting Periods](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1451349.html)
- [netsuite admin tip track lock tasks and closed dates of accounting periods via saved search](https://community.oracle.com/Netsuite/english/discussion/4498717/netsuite-admin-tip-track-lock-tasks-and-closed-dates-of-accounting-periods-via-saved-search)
- [best practices closing accounting periods](https://community.oracle.com/netsuite/english/discussion/4469094/best-practices-closing-accounting-periods)
- [netsuite year end close survival kit guide checklist](https://www.forvismazars.us/forsights/2026/12/netsuite-year-end-close-survival-kit-guide-checklist)
- [community.oracle.com](https://community.oracle.com/Netsuite/english/discussion/comment/15665137)

---

## Búsqueda 12

**Consulta:** `IAS 7 Statement of Cash Flows paragraph 16 investing activities "cash payments to acquire property, plant and equipment" paragraph 17 financing activities "proceeds from issuing debentures, loans" text of the standard`

**Resumen automático del buscador** (copia literal):

> The search didn't return the full text of paragraphs 16 and 17, so I can't confirm the exact example wording you quoted. The snippets I found do cover the purpose of each paragraph and a 2009 amendment to paragraph 16.
>
> - **Paragraph 16 (investing):** Its opening sentence states that the separate disclosure of cash flows arising from investing activities is important because the cash flows (the rest of the sentence was cut off in the results).
> - **Paragraph 17 (financing):** The paragraph begins by explaining that separate disclosure of financing cash flows is useful for predicting claims on future cash flows, per "The separate disclosure of cash flows arising from financing activities is important because it is useful in predicting claims on future cash flows by".
> - **2009 amendment to paragraph 16:** The IASB amended paragraph 16 in the Improvements to IFRSs issued in April 2009 to clarify that only an expenditure that results in a recognised asset can be classified as a cash flow from investing activities. This addressed a possible misreading of paragraphs 14 and 16 that had been noted in the Basis for Conclusions.
>
> For the verbatim bullet lists of examples, the official IFRS Foundation text is the authoritative source. The IFRS.org page for IAS 7 is at https://www.ifrs.org/issued-standards/list-of-standards/ias-7-statement-of-cash-flows.html, and the full standard is in the 2026 HTML edition at https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2026/issued/ias7.html. I'd recommend checking the examples there, since the snippets I retrieved don't include them.

**Enlaces:**

- [ias 7 statement of cash flows](https://moodle2.units.it/pluginfile.php/435491/mod_resource/content/1/ias-7-statement-of-cash-flows.pdf)
- [www.xrb.govt.nz](https://www.xrb.govt.nz/dmsdocument/2806/)
- [www.xrb.govt.nz](https://www.xrb.govt.nz/dmsdocument/6030/)
- [xrb.govt.nz](https://xrb.govt.nz/dmsdocument/5046)
- [www.ifrs.org](https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2026/issued/ias7.html)
- [www.xrb.govt.nz](https://www.xrb.govt.nz/dmsdocument/998)
- [moodle2.units.it](https://moodle2.units.it/pluginfile.php/495939/mod_resource/content/1/IAS%207.pdf)
- [Professional Documents](https://www.scribd.com/document/469319298/IAS7)
- [ias7 en](https://ktkt.uel.edu.vn/Resources/Docs/SubDomain/ktkt/VanBan/IAS/ias7_en.pdf)
- [IAS7 BC 1 22](https://aasb.gov.au/admin/file/content105/c9/IAS7_BC_1-22.pdf)
- [Professional Documents](https://www.scribd.com/document/545290246/IAS7)
- [ias 7 statement of cash flows](https://www.ifrs.org/issued-standards/list-of-standards/ias-7-statement-of-cash-flows.html)
- [Illustrative Examples](https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2026/issued/ias7-ie.html)
- [Illustrative Examples](https://ifrs.org/content/dam/ifrs/publications/html-standards/english/2022/issued/ias7-ie.html)
- [A11 IPSAS 02 1](https://www.ifac.org/system/files/publications/files/A11-IPSAS-02_1.pdf)
- [Illustrative Examples](https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2021/issued/ias7-ie.html)

---

## Búsqueda 13

**Consulta:** `IFRS 18 Presentation and Disclosure in Financial Statements effective date 1 January 2027 operating investing financing categories statement of profit or loss replaces IAS 1`

**Resumen automático del buscador** (copia literal):

> IFRS 18 is effective for annual reporting periods beginning on or after 1 January 2027, with earlier application permitted. It replaces IAS 1, and retrospective application is required, so the 2026 comparatives get restated for calendar-year entities.
>
> On the categories, the sources agree on the core structure. Income and expenses must be sorted into operating, investing, financing, income taxes, and discontinued operations. Operating, investing and financing are the three new defined categories, and all companies must present a defined operating profit subtotal. The operating category is the default: anything not falling under investing, financing, income taxes, or discontinued operations goes into operating.
>
> Two points matter in practice:
> - **Entities whose main business is investing or lending.** Companies whose main activity involves investing in assets, such as insurers and investment property companies, or providing financing to customers, such as banks, classify additional income and expenses in the operating category.
> - **Mismatch with cash flows.** The operating, investing and financing categories are not aligned with those used in the cash flow statement under IAS 7.
>
> The sources also flag that the date depends on local adoption. ESMA notes that the effective date is 1 January 2027 with earlier application permitted, while the effective date in each jurisdiction depends on local regulatory requirements. For the UK, IFRS 18 had not yet been endorsed, though endorsement was considered highly likely before the effective date.

**Enlaces:**

- [ifrs 18 new era transparency comparability](https://www.deloitte.com/lu/en/services/audit-assurance/research/ifrs-18-new-era-transparency-comparability.html)
- [ESMA32 193237008 9180 Public Statement IFRS 18](https://www.esma.europa.eu/sites/default/files/2026-02/ESMA32-193237008-9180_Public_Statement_IFRS_18.pdf)
- [IFRS 18 Series – Part 1: Classification of income and expenses](https://www.bdo.co.uk/en-gb/insights/audit-and-assurance/ifrs-us-gaap-and-international-gaap/ifrs-18-series-%E2%80%93-part-1-classification-of-income-and-expenses)
- [ifrs 18 getting ahead of the curve](https://www.deloitte.com/middle-east/en/our-thinking/mepov-magazine/the-ai-advantage-shaping-what-comes-next/ifrs-18-getting-ahead-of-the-curve.html)
- [ifrs 18 changes financial performance reporting](https://www.ey.com/en_pk/insights/ifrs/ifrs-18-changes-financial-performance-reporting)
- [new ifrs accounting standard will aid investor analysis of companies financial performance](https://www.ifrs.org/news-and-events/news/2024/04/new-ifrs-accounting-standard-will-aid-investor-analysis-of-companies-financial-performance.html)
- [IFRS 18 is here - Your primary financial statements will look different from 2027](https://www.bdo.com.au/en-au/blogs/corporate-reporting/your-primary-financial-statements-may-look-different-in-future)
- [IFRS 18 is here: Redefining financial performance reporting](https://www.pwc.com/mt/en/publications/other/ifrs18-is-here.html)
- [ifrs 18 presentation and disclosure in the financial statements](https://kpmg.com/fi/en/insights/financial-reporting/ifrs-18-presentation-and-disclosure-in-the-financial-statements.html)
- [IFRS 18 Presentation and Disclosure in Financial Statements](https://www.bdo.co.uk/en-gb/insights/audit-and-assurance/ifrs-us-gaap-and-international-gaap/ifrs-18-presentation-and-disclosure-in-financial-statements)
- [how companies communicate financial performance](https://kpmg.com/us/en/articles/2024/how-companies-communicate-financial-performance.html)
- [roadmap to enhanced financial statements](https://www.ey.com/en_za/services/ifrs/roadmap-to-enhanced-financial-statements)
- [ifrs 18 and xbrl](https://www.xbrl.org/ifrs-18-and-xbrl/)
- [isg first impressions presentation and disclosure ifrs 18](https://assets.kpmg.com/content/dam/kpmg/xx/pdf/2024/06/isg-first-impressions-presentation-and-disclosure-ifrs-18.pdf)
- [ifrs 18](https://www.bdo.com.au/en-au/services/advisory/ifrs-corporate-reporting/ifrs-18)
- [Business team revewing financial documents](https://www.mnp.ca/en/insights/directory/what-public-companies-need-to-know-about-ifrs-18)

---

## Búsqueda 14

**Consulta:** `segregation of duties journal entries accounting preparer approver "management override" ISA 240 journal entries testing manual entries post-closing`

**Resumen automático del buscador** (copia literal):

> Here's a summary of what the search turned up. The sources are mostly audit-firm guidance and commentary, not the standard text itself.
>
> **ISA 240 journal entry testing**
> - ICAEW notes that journal entries are among the most vulnerable areas for management override, which is why ISA 240 mandates specific procedures for them. Journals are possibly the most vulnerable area for management override of controls. This is why the fraud standard ISA 240 mandates procedures in this area.
> - Required procedures include inquiries of people involved in processing journals, selecting period-end entries, and considering testing throughout the period. ICAEW adds that ISA (UK) 240 goes further by including post-closing entries.
> - Override risk is always treated as a significant risk. The risk of management override of controls is considered to be a fraud risk and is therefore always a "significant" risk as defined in ISA 315 (Revised).
> - ICAEW lists indicators of inappropriate entries, including entries made by individuals who typically do not make journal entries and entries recorded at the end of the period or as post-closing entries that have little or no explanation or description.
>
> **Segregation of duties over journals**
> - Sikich defines the core SoD idea as splitting critical activities so that no single individual can initiate, approve, record, and reconcile the same transaction end‑to‑end.
> - A Zluri article addresses the preparer/approver conflict. It argues that a user who can both create and post entries without an independent approver recorded first has a conflict, and it treats a system that requires independent approval before posting as a preventive control. It also suggests that a CFO-level conflict like this would be at least a control deficiency, with board review as a possible compensating control.
> - Where SoD isn't feasible, Sikich recommends compensating controls such as increased management review, rotation of duties, and ITGCs over user access and logging.
> - ICAEW notes that for less complex entities there may be no SoD controls, so a more substantive approach may be needed. Where board oversight exists, a control may still be testable.
>
> **Caveats**
> - A LinkedIn post claims that a revised ISA 240 applies to periods starting on or after 15 December 2026 and that auditors must test journals regardless of override risk. I could not verify this against the IAASB text, so check the standard directly before relying on it.
> - The ICAEW and CPA Canada pages I found are mostly implementation guides, and the CPA Canada result is a tool description with no detailed steps. For the exact paragraph requirements, check the IAASB's ISA 240 text.

**Enlaces:**

- [journal entry testing management override fraud](https://cpacanada.ca/business-and-accounting-resources/audit-and-assurance/canadian-auditing-standards-cas/publications/journal-entry-testing-management-override-fraud)
- [efficient journals testing](https://www.icaew.com/technical/audit-and-assurance/audit/risk-assessment-internal-control-and-response/efficient-journals-testing)
- [efficient journals testing](https://www.icaew.com/technical/audit-and-assurance/faculty/audit-and-beyond/audit-and-beyond-archive/audit-and-beyond-2022/audit-and-beyond-september-2022/efficient-journals-testing)
- [ae.linkedin.com](https://ae.linkedin.com/in/omar8896)
- [management override](https://www.icaew.com/technical/audit-and-assurance/faculty-resources/implementing--isas-international/management-override)
- [Compliance & Audit](https://www.zluri.com/eye-on-identity/segregation-of-duties-journal-entries-audit)
- [management override](https://www.icaew.com/technical/audit-and-assurance/faculty-resources/implementing-isas/management-override)
- [journal entry testing management override fraud](https://cms-prod.cpacanada.ca/business-and-accounting-resources/audit-and-assurance/canadian-auditing-standards-cas/publications/journal-entry-testing-management-override-fraud)
- [www.sikich.com](https://www.sikich.com/?p=35992)
- [why segregation of duties is a key internal control and how to implement it](https://www.sikich.com/insight/why-segregation-of-duties-is-a-key-internal-control-and-how-to-implement-it/)

---

## Búsqueda 15

**Consulta:** `Código Tributario Dominicano Ley 11-92 artículo 300 fecha de cierre ejercicio fiscal 31 de diciembre 31 de marzo 30 de junio 30 de septiembre DGII personas jurídicas`

**Resumen automático del buscador** (copia literal):

> No search result reproduces Article 300 of Ley 11-92 or lists its permitted closing dates (31 de diciembre, 31 de marzo, 30 de junio, 30 de septiembre), so that part remains unverified.
>
> - **Closing dates in the DGII guide:** A DGII guide on income tax for legal persons has a section titled "¿Cuáles fechas de cierre contempla el Código Tributario?", but the retrieved text does not list the dates. It cites Ley 11-92 as its legal basis.
> - **Filing deadline:** A tax guide says declarations must be filed with the DGII within 120 days after the closing date, and for companies whose fiscal year matches the calendar year, the deadline is April 30.
> - **Conflicting secondary source:** A Dominican tax-calendar site gives the same 120-day rule for companies closing on December 31. It also says that the deadline for sole-owner businesses is March 31, not April 30, according to the Dominican Tax Code. This is a secondary claim that I could not check against the Code text.
> - **Other articles:** DGII catalog entries cite Articles 302 and 303, but for other procedures (valuation methods and a certificate), not for fiscal-year closing.
>
> The best next step is to open the DGII's official Código Tributario PDF (the Title II/III portion that covers income tax, at dgii.gov.do/legislacion/codigoTributario) and read Article 300 directly. Any reform modifying it should be checked against the DGII's list of laws that amend the Code.

**Enlaces:**

- [Proyecto de Ley que modifica el Titulo I del Codigo Tributario](https://dgii.gov.do/publicacionesOficiales/Otras%20Publicaciones/2022/Proyecto_de_Ley_que_modifica_el_Titulo_I_del_Codigo_Tributario.pdf)
- [1 Guia 10 Impuesto Sobre la Renta Personas Jurídicas](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/isr/ISR%20Persona%20Jurdica/1-Guia%2010-Impuesto%20Sobre%20la%20Renta%20Personas%20Jur%C3%ADdicas.pdf)
- [dgii.gov.do](https://dgii.gov.do/servicios/Catlogos%20completos/OtrasSolicitudes.pdf)
- [dgii.gov.do](https://dgii.gov.do/legislacion/codigoTributario/Cdigo%20Tributario/Titulo1.pdf)
- [www.wipo.int](https://www.wipo.int/wipolex/es/legislation/details/11039)
- [ley n 11 92 840917260](https://do.vlex.com/vid/ley-n-11-92-840917260)
- [www.dgii.gov.do](https://www.dgii.gov.do/legislacion/leyesTributarias/Documents/Codigo%20Tributario%20y%20Leyes%20que%20lo%20modifican%20y%20complementan/253-12.pdf)
- [ley227 06](https://dgii.gov.do/sobreNosotros/leyesOrganicas/Documents/ley227-06.pdf)
- [Borrador NG reduccion litigiosidad tributaria](https://www.dgii.gov.do/publicacionesOficiales/foroContribuyentes/Documents/Borrador-NG-reduccion-litigiosidad-tributaria.pdf)
- [codigo tributario](https://docs.bvsalud.org/leisref/2018/03/327/codigo-tributario.pdf)
- [11 92 codigo tributario de rd reu](https://www.aduanas.gob.do/media/c1fkgp0o/11-92_codigo_tributario_de_rd-reu.pdf)
- [norma05 09](https://dgii.gov.do/legislacion/normasGenerales/Documents/Otras%20Normas%20de%20Inter%C3%A9s/norma05-09.pdf)
- [docs.google.com](https://docs.google.com/document/d/1m8EkDr-5L6RIaSIys8a-Rr8dYjPnROMuU2_xQlf-RPA/export?format=pdf)
- [2 RevistaSistemaTributarioDominicano](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/registrados/otros/Documents/2-RevistaSistemaTributarioDominicano.pdf)
- [memoriahistorica.senadord.gob.do](https://memoriahistorica.senadord.gob.do/bitstreams/263b7858-7271-4bfd-9086-185a2f9fc273/download)
- [derecho fiscal](https://drlawyer.com/espanol/derecho-fiscal/)
- [www.hacienda.gob.do](https://www.hacienda.gob.do/?p=4897)
- [Declaración jurada anual del ISR: Cumple a tiempo con su presentación antes del 30 de abril ante la DGII](https://siemprealdia.co/republica-dominicana/impuestos/vencimiento-para-la-presentacion-de-la-declaracion-jurada-anual-del-isr/)

---

## Búsqueda 16

**Consulta:** `IAS 1 Presentation of Financial Statements paragraph 38 comparative information in respect of the preceding period ifrs.org`

**Resumen automático del buscador** (copia literal):

> The official IFRS Foundation page for IAS 1 (2024 issue) has paragraph 38, which requires an entity to provide prior-period comparatives for all amounts in the current period's financial statements, unless another IFRS permits or requires otherwise 38 · Except when IFRSs permit or require otherwise, [Refer:IFRS 1 paragraph 21] an entity shall present comparative information in respect of the preceding period for all amounts reported in the current period's financial statements.
>
> Related points from the same standard:
>
> - **Narrative information:** Comparatives also extend to narrative and descriptive disclosures where they help explain the current period, per An entity shall include comparative information for narrative and descriptive information if it is relevant to understanding the current period's financial statements.
> - **Minimum set:** Paragraph 38A sets the floor of two of each primary statement and related notes, as listed on the same page.
> - **Additional periods:** Paragraph 38C allows extra comparatives, and paragraph 38D gives the example of a third statement of profit or loss, with no obligation to add a third balance sheet or cash flow statement.
>
> The search also turned up older wording. The 2007 version referred to the "previous period," and the 2024 text uses "preceding period," which is the current term. I did not find a source discussing the 2024 changes to the standard's structure, so I can't confirm any further differences from that.

**Enlaces:**

- [International Accounting Standard 1Presentation of Financial Statements](https://www.ifrs.org/content/dam/ifrs/publications/html-standards/english/2024/issued/ias1.html)
- [The IFRS Interpre IASB premises │ STAF IFRS Int Project Paper topic CONTACT(](https://www.ifrs.org/content/dam/ifrs/meetings/2012/january/interpretations-committee/100112ap10c-aip-ias-1-comparative-information.pdf)
- [IFRIC Meeting Agenda reference 6D Staff Paper Date March 2010 Project](https://www.ifrs.org/content/dam/ifrs/meetings/2010/march/ifric/1003ap6dobsifricias1comparativeinformation.pdf)
- [Ifrs](https://www.ifrs.org/content/dam/ifrs/meetings/2022/november/issb/ap3b-comparative-information-and-updated-estimates.pdf)
- [IAS 1 Presentation of Financial Statements](https://www.ifrs.org/content/dam/ifrs/publications/pdf-standards/english/2024/issued/part-a/ias-1-presentation-of-financial-statements.pdf?bypass=on)
- [Exposure Draft: General Presentation and Disclosures (comment period revised April 2020)](https://www.ifrs.org/content/dam/ifrs/project/primary-financial-statements/exposure-draft/ed-general-presentation-disclosures.pdf)
- [IFRS Interpretations Committee Meeting Agenda reference 9 Staff Paper Date](https://www.ifrs.org/content/dam/ifrs/meetings/2010/september/ifric/1009obs9.pdf)
- [Ifrs](https://www.ifrs.org/content/dam/ifrs/meetings/2022/june/iasb/ap12d-nc-liabilities-with-covenants-transition-and-deferral.pdf)
- [Ifrs](https://www.ifrs.org/content/dam/ifrs/meetings/2016/december/iasb/disclosure-initiative/ap11b-materiality-prior-period-information.pdf)
- [Page 1 of 16 Staff paper Agenda reference: 2](https://www.ifrs.org/content/dam/ifrs/meetings/2024/march/tig/ap2-revision-of-preceding-period-estimated-amounts.pdf)

---

## Búsqueda 17

**Consulta:** `IFRS 18 Presentation and Disclosure in Financial Statements issued standard page ifrs.org effective 1 January 2027`

**Resumen automático del buscador** (copia literal):

> The IFRS Foundation's own pages confirm the standard and its effective date.
>
> - **Effective date:** The official IFRS 18 page says the standard applies to annual reporting periods beginning on or after 1 January 2027, with earlier application permitted.
> - **Issuance and replacement:** The IASB issued it in April 2024, and it replaces IAS 1 Presentation of Financial Statements.
> - **Main changes:** It adds two new defined subtotals in the statement of profit or loss: operating profit and profit before financing and income taxes. It also covers management-defined performance measures and new principles for aggregation and disaggregation of items.
> - **Transition:** Per a November 2026 IASB update, beginning with interim results (eg Q1-27, 1H-27) companies will begin presenting P&L information under IFRS 18. A 2024 IASB workshop deck adds that it is applied retrospectively and in interim financial statements.
>
> The sources agree on the 1 January 2027 date. Some third-party or older IASB materials use "effective from" wording rather than "annual periods beginning on or after," but the official IFRS.org standard page uses the annual-period wording. The search returned no conflicting dates.

**Enlaces:**

- [IFRS - IFRS 18 Presentation and Disclosure in Financial Statements](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-18-presentation-and-disclosure-in-financial-statements/)
- [IFRS 18 Presentation and Disclosure in Financial Statements April 2024 Project](https://www.ifrs.org/content/dam/ifrs/project/primary-financial-statements/ifrs-standard/projectsummary-ifrs18-april2024.pdf)
- [IFRS - Primary Financial Statements](https://www.ifrs.org/projects/completed-projects/2024/primary-financial-statements/)
- [w](https://www.ifrs.org/content/dam/ifrs/meetings/2025/november/eeg/ap2-ifrs-18-saica.pdf)
- [IFRS 18 Presentation and Disclosure in Financial Statements](https://www.ifrs.org/content/dam/ifrs/project/ifrs-accounting-taxonomy-update-primary-financial-statements/iasb-ptu-2024-1-ifrs18.pdf)
- [IASB Update November 2026 CMAC Meeting](https://www.ifrs.org/content/dam/ifrs/meetings/2026/november/cmac/ap1-iasb-update.pdf)
- [IFRS 18 Presentation and Disclosure in Financial Statements](https://www.ifrs.org/content/dam/ifrs/events-and-conferences/2024/september/wss/plenary-3-ifrs-18.pdf)
- [Ifrs](https://www.ifrs.org/content/dam/ifrs/resources-for/academics/events/eaa-iasb-education-workshop-ifrs-18.pdf)
- [Ifrs](https://www.ifrs.org/content/dam/ifrs/meetings/2024/july/iasb/ap9f-effective-date.pdf)
- [Staff paper Agenda reference: 8 Islamic Finance Consultative Group meeting Date](https://www.ifrs.org/content/dam/ifrs/meetings/2024/may/ifcg/ap8-iasb-update-ifrs18-presentation-disclosure-financial-statements.pdf)
