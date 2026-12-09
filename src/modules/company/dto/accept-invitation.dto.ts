import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { TokenDto } from '#/modules/auth/dto/token.dto';

export class AcceptInvitationDto extends TokenDto {
  @ApiProperty({
    required: false,
    description:
      'Required when the email has no account yet (8-128 characters); ignored otherwise',
  })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password?: string;

  @ApiProperty({
    required: false,
    pattern: '^[a-z0-9_]{3,30}$',
    description:
      'For a new account; derived from the email when absent (with a _2, _3… suffix when taken)',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9_]{3,30}$/, {
    message: 'username must be 3-30 characters: letters, numbers or _',
  })
  username?: string;
}
