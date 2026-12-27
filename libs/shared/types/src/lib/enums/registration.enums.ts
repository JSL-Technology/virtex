/**
 * What a company does, as it answers when it signs up. The one list: the signup form, the company
 * profile and the server's validation each had their own, in two letter cases, so a company that
 * answered «technology» read the raw code in its own profile (V-14).
 */
export enum Industry {
  TECHNOLOGY = 'technology',
  RETAIL = 'retail',
  MANUFACTURING = 'manufacturing',
  SERVICES = 'services',
  HEALTHCARE = 'healthcare',
  FINANCE = 'finance',
  CONSTRUCTION = 'construction',
  OTHER = 'other',
}

export enum CompanySize {
  SIZE_1_10 = '1-10',
  SIZE_11_50 = '11-50',
  SIZE_51_200 = '51-200',
  SIZE_201_PLUS = '201+',
}
