import { IsString, MaxLength, MinLength } from 'class-validator';
import { TokenDto } from '#/modules/auth/dto/token.dto';

export class ResetPasswordDto extends TokenDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password: string;
}
