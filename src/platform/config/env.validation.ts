import 'reflect-metadata';
import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPositive,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  MinLength,
  ValidateIf,
  validateSync,
  ValidateBy,
} from 'class-validator';

const withS3 = (env: EnvironmentVariables) => env.STORAGE_DRIVER === 's3';

const DEFAULT_SAME_SITE = 'lax';

const emptyAsUnset = ({ value }: { value: unknown }) =>
  value === '' ? undefined : value;

export class EnvironmentVariables {
  @IsIn(['development', 'production', 'test'])
  NODE_ENV: 'development' | 'production' | 'test' = 'development';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3000;

  @Matches(/^postgres(ql)?:\/\/.+/, {
    message: 'DATABASE_URL must be a postgres:// connection string',
  })
  DATABASE_URL: string;

  @IsString()
  @MinLength(32, {
    message:
      "JWT_SECRET must be at least 32 characters (generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\")",
  })
  JWT_SECRET: string;

  @Type(() => Number)
  @IsInt()
  @IsPositive()
  THROTTLE_LIMIT: number = 100;

  @IsOptional()
  @IsString()
  TRUST_PROXY?: string;

  // Empty disables CORS. A browser's Origin header is exactly
  // scheme://host[:port]: an entry with a path or a trailing slash never matches.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean)
      : value,
  )
  @Matches(/^https?:\/\/[^/?#\s:]+(:\d{1,5})?$/, {
    each: true,
    message:
      'CORS_ORIGINS entries must be bare origins like https://app.example.com or http://localhost:5173 (http or https, no path, no trailing slash)',
  })
  CORS_ORIGINS: string[] = [];

  @IsUrl({ require_tld: false, require_protocol: true })
  APP_URL: string;

  @IsString()
  @MinLength(3)
  MAIL_FROM: string = 'no-reply@example.com';

  @IsOptional()
  @Matches(/^smtps?:\/\/.+/, {
    message: 'SMTP_URL must be an smtp:// or smtps:// URL',
  })
  SMTP_URL?: string;

  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  REQUIRE_EMAIL_VERIFICATION: boolean = false;

  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  SIGNUP_ENABLED: boolean = true;

  // Companies a user may create, the personal one from sign-up included; the
  // platform admin has no limit.
  @Type(() => Number)
  @IsInt()
  @Min(0)
  MAX_COMPANIES_PER_USER: number = 10;

  @Matches(/^rediss?:\/\/.+/, {
    message: 'REDIS_URL must be a redis:// or rediss:// URL',
  })
  REDIS_URL: string = 'redis://localhost:6379';

  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  QUEUE_WORKERS: boolean = true;

  // On SIGTERM only: /health and /ready answer 503 while the server keeps serving
  // this long (0 closes at once). In production, above the load balancer's
  // health-check interval (e.g. 15000).
  @Type(() => Number)
  @IsInt()
  @Min(0)
  SHUTDOWN_DELAY_MS: number = 0;

  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  SWAGGER_ENABLED: boolean = false;

  // The refresh_token cookie. strict also drops it on links from other sites;
  // none (front and API on different sites) needs Secure, or browsers drop it.
  @Transform(({ value }: { value: unknown }) =>
    value === '' ? DEFAULT_SAME_SITE : value,
  )
  @IsIn(['lax', 'strict', 'none'])
  @ValidateBy({
    name: 'sameSiteNoneNeedsSecure',
    validator: {
      validate: (value: unknown, args) =>
        value !== 'none' ||
        (args?.object as EnvironmentVariables | undefined)
          ?.REFRESH_COOKIE_SECURE === true,
      defaultMessage: () =>
        'REFRESH_COOKIE_SAME_SITE=none needs REFRESH_COOKIE_SECURE=true (browsers drop a SameSite=None cookie without Secure)',
    },
  })
  REFRESH_COOKIE_SAME_SITE: 'lax' | 'strict' | 'none' = DEFAULT_SAME_SITE;

  // Unset: only the API host gets the cookie. `.example.com` shares it with
  // app.example.com, so Next.js SSR can forward it.
  @Transform(emptyAsUnset)
  @IsOptional()
  @Matches(/^\.?[a-z0-9-]+(\.[a-z0-9-]+)*$/i, {
    message:
      'REFRESH_COOKIE_DOMAIN must be a bare domain like .example.com (no scheme, port or path)',
  })
  REFRESH_COOKIE_DOMAIN?: string;

  // Unset: true only with NODE_ENV=production (validateEnv fills it in).
  @Transform(({ value }: { value: unknown }) =>
    value === 'true'
      ? true
      : value === 'false'
        ? false
        : emptyAsUnset({ value }),
  )
  @IsBoolean()
  REFRESH_COOKIE_SECURE: boolean;

  // local: two folders under STORAGE_ROOT, served by the app (development and
  // tests). s3: two buckets of an S3-compatible store (Cloudflare R2 in
  // production), which need every S3_* and AWS_* variable below. Production
  // refuses local: the container's files are lost on every deploy.
  @IsIn(['local', 's3'])
  @ValidateBy({
    name: 'productionNeedsS3',
    validator: {
      validate: (value: unknown, args) =>
        value !== 'local' ||
        (args?.object as EnvironmentVariables | undefined)?.NODE_ENV !==
          'production',
      defaultMessage: () =>
        'NODE_ENV=production needs STORAGE_DRIVER=s3 (local files are lost on every deploy)',
    },
  })
  STORAGE_DRIVER: 'local' | 's3' = 'local';

  @IsString()
  @IsNotEmpty()
  STORAGE_ROOT: string = './storage';

  // Signs the private disk's URLs with the local driver, which needs it.
  @IsOptional()
  @IsString()
  @MinLength(32, {
    message:
      "STORAGE_SIGNING_KEY must be at least 32 characters (generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\")",
  })
  STORAGE_SIGNING_KEY?: string;

  @ValidateIf(withS3)
  @IsUrl({ require_tld: false, require_protocol: true })
  S3_ENDPOINT?: string;

  @ValidateIf(withS3)
  @IsString()
  @IsNotEmpty()
  S3_REGION: string = 'auto';

  @ValidateIf(withS3)
  @IsString()
  @IsNotEmpty()
  S3_PUBLIC_BUCKET?: string;

  @ValidateIf(withS3)
  @IsString()
  @IsNotEmpty()
  S3_PRIVATE_BUCKET?: string;

  @ValidateIf(withS3)
  @IsUrl({ require_tld: false, require_protocol: true })
  S3_PUBLIC_URL?: string;

  @ValidateIf(withS3)
  @IsString()
  @IsNotEmpty()
  AWS_ACCESS_KEY_ID?: string;

  @ValidateIf(withS3)
  @IsString()
  @IsNotEmpty()
  AWS_SECRET_ACCESS_KEY?: string;
}

export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const env = plainToInstance(EnvironmentVariables, config);
  env.REFRESH_COOKIE_SECURE ??= env.NODE_ENV === 'production';

  const errors = validateSync(env, { skipMissingProperties: false });

  if (errors.length > 0) {
    const problems = errors.flatMap((error) =>
      Object.values(error.constraints ?? {}),
    );

    throw new Error(
      `Invalid environment variables:\n- ${problems.join('\n- ')}`,
    );
  }

  return env;
}
