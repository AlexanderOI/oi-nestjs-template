import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { NormalizeEmail } from '#/modules/auth/dto/sign-in.dto';

export class ChangeEmailDto {
  @NormalizeEmail()
  @IsEmail()
  newEmail: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  currentPassword: string;
}
