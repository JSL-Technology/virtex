import type { CreateAccountDto } from '../dto/create-account.dto';

/**
 * One account of a country's opening chart, as `buildCountryCoaTemplate` writes it: the account
 * form's fields, its children, and where its inflation restatement goes.
 *
 * Declared beside the builder that produces it and the provisioning step that creates it (ARQ-01).
 * It lived in localization's `coa-template.entity.ts`, which made Configuration import the chart
 * of accounts' DTO for a type.
 */
export interface AccountTemplateDto extends Omit<CreateAccountDto, 'parentId' | 'inflationAdjustmentAccountId'> {
  children?: AccountTemplateDto[];
  /**
   * The code of the account this one's inflation restatement is posted to (capital → «Ajuste de
   * capital»): a code, because no account has an id when the template is written. The template
   * lists the target first, so it exists when this one is created and names it.
   */
  restatementAccountCode?: string;
}
