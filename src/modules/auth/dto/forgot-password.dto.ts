import { PickType } from '@nestjs/mapped-types';
import { SignInDto } from '#/modules/auth/dto/sign-in.dto';

export class ForgotPasswordDto extends PickType(SignInDto, ['email']) {}
