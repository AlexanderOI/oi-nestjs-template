import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Matches } from 'class-validator';
import { USERNAME_PATTERN } from '#/modules/user/utils/username';

export const Username = ({ required }: { required: boolean }) =>
  applyDecorators(
    ApiProperty({ required, pattern: USERNAME_PATTERN.source }),
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim().toLowerCase() : value,
    ),
    IsString(),
    Matches(USERNAME_PATTERN, {
      message: 'username must be 3-30 characters: letters, numbers or _',
    }),
  );
