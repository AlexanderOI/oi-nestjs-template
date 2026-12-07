import 'reflect-metadata'; // class-transformer's decorators need it
import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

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

  /** Browser origins allowed to call the API, comma separated. Empty: no CORS. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean)
      : value,
  )
  // A browser's Origin header is exactly scheme://host[:port]: an entry with a
  // path or a trailing slash would never match it.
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

  /** Redis for the BullMQ queues. */
  @Matches(/^rediss?:\/\/.+/, {
    message: 'REDIS_URL must be a redis:// or rediss:// URL',
  })
  REDIS_URL: string = 'redis://localhost:6379';

  /**
   * Run the queue workers in this process. false: an API-only instance that
   * only adds jobs; run the same image with true to process them.
   */
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  QUEUE_WORKERS: boolean = true;

  /**
   * Milliseconds to wait after SIGTERM before closing the HTTP server, while
   * /health and /ready answer 503. In production set it above the load
   * balancer's health-check interval (e.g. 15000). 0: close at once.
   */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  SHUTDOWN_DELAY_MS: number = 0;

  /** Serve the OpenAPI docs (/docs) in production too. Always on elsewhere. */
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  SWAGGER_ENABLED: boolean = false;
}

export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const env = plainToInstance(EnvironmentVariables, config);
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
