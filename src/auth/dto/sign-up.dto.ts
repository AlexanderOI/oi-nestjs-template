import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { SignInDto } from '#/auth/dto/sign-in.dto';

export class SignUpDto extends SignInDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  username: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @MinLength(8)
  declare password: string;
}