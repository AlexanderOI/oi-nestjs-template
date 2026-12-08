// From @nestjs/swagger, not mapped-types, so the document lists `email`.
import { PickType } from '@nestjs/swagger';
import { SignInDto } from '#/modules/auth/dto/sign-in.dto';

export class ForgotPasswordDto extends PickType(SignInDto, ['email']) {}
