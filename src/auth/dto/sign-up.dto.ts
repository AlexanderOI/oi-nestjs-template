import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SignInDto } from '#/auth/dto/sign-in.dto';

export class SignUpDto extends SignInDto {
  // Lowercased so "Ana" and "ana" are the same account; no "@", so a
  // username can never be mistaken for an email.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @Matches(/^[a-z0-9_]{3,30}$/, {
    message: 'username must be 3-30 characters: letters, numbers or _',
  })
  username: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @MinLength(8)
  declare password: string;
}
