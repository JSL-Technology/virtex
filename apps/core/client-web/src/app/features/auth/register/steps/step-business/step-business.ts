import { Component, Input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormGroup } from '@angular/forms';
import { CompanySize, Industry } from '@virtex/shared/types';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { AuthInputComponent } from '../../../components/auth-input/auth-input.component';
import { LucideAngularModule, Building, Briefcase, Users, Globe, Camera } from 'lucide-angular';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';

@Component({
  selector: 'app-step-business',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslateModule,
    AuthInputComponent,
    LucideAngularModule,
    ...VX_FORM_A11Y,
  ],
  templateUrl: './step-business.html',
  styleUrls: ['./step-business.scss']
})
export class StepBusiness {
  @Input() group!: FormGroup;

  readonly BuildingIcon = Building;
  readonly BriefcaseIcon = Briefcase;
  readonly UsersIcon = Users;
  readonly GlobeIcon = Globe;

  protected readonly industries = Object.values(Industry);
  protected readonly companySizes = Object.values(CompanySize);


  getErrorMessage(controlName: string): string {
    const control = this.group.get(controlName);
    if (control?.touched && control?.errors) {
      if (control.errors['required']) return 'register.errors.required';
    }
    return '';
  }
}
