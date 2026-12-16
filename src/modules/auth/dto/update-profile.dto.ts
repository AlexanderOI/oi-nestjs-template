import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';
import { Username } from '#/modules/user/decorators/username.decorator';

const isPresent = (_dto: object, value: unknown) => value !== undefined;

export class UpdateProfileDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf(isPresent)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ValidateIf(isPresent)
  @Username({ required: false })
  username?: string;
}
