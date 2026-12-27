import { IsGivenPassword, IsNewPassword } from '../../common/validators/passwords.validator';

export class ChangePasswordDto {
  @IsGivenPassword()
  currentPassword: string;

  @IsNewPassword()
  newPassword: string;
}
