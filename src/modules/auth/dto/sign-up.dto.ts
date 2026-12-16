import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { SignInDto } from '#/modules/auth/dto/sign-in.dto';
import { Username } from '#/modules/user/decorators/username.decorator';

export class SignUpDto extends SignInDto {
  @Username({ required: true })
  username: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @MinLength(8)
  declare password: string;
}
