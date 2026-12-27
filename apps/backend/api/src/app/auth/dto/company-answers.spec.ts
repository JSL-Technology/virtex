import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { UpdateOrganizationDto } from '../../organizations/dto/update-organization.dto';
import { RegisterUserDto } from './register-user.dto';

const faults = (dto: object, field: string) => validateSync(dto).filter((error) => error.property === field).length;

/** What a company answers about itself comes from one list, whoever asks (V-14). */
describe('company answers', () => {
  it.each([RegisterUserDto, UpdateOrganizationDto])('%p stores the industry by its code, whatever its case', (type) => {
    const dto = plainToInstance(type as typeof UpdateOrganizationDto, { industry: 'RETAIL' });
    expect(dto.industry).toBe('retail');
    expect(faults(dto, 'industry')).toBe(0);
  });

  it.each([RegisterUserDto, UpdateOrganizationDto])('%p refuses an industry nobody offers', (type) => {
    expect(faults(plainToInstance(type as typeof UpdateOrganizationDto, { industry: 'QA-otra cosa' }), 'industry')).toBe(1);
  });

  it('lets a company take its answer back', () => {
    expect(faults(plainToInstance(UpdateOrganizationDto, { industry: null }), 'industry')).toBe(0);
  });

  it('knows every size signup offers', () => {
    for (const companySize of ['1-10', '11-50', '51-200', '201+']) {
      expect(faults(plainToInstance(RegisterUserDto, { companySize }), 'companySize')).toBe(0);
    }
  });
});
