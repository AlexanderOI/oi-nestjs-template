import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from '#/modules/auth/auth.service';

const MISSING_REFRESH_TOKEN = {
  statusCode: 401,
  error: 'Unauthorized',
  message: 'No refresh token: send the refresh_token cookie or refreshToken',
  code: 'missing_refresh_token',
};

describe('AuthService without a refresh token', () => {
  let tokenService: {
    refresh: ReturnType<typeof vi.fn>;
    revoke: ReturnType<typeof vi.fn>;
  };
  let service: AuthService;

  beforeEach(() => {
    tokenService = { refresh: vi.fn(), revoke: vi.fn() };
    service = new AuthService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      tokenService as never,
      {} as never,
      {} as never,
      { get: () => 'http://app.test' } as never,
      {} as never,
      {} as never,
      {} as never,
      { register: vi.fn() } as never,
      { record: vi.fn() } as never,
    );
  });

  it.each([undefined, ''])(
    'refresh(%j) throws 401 missing_refresh_token and never calls the token service',
    (token) => {
      const call = () => service.refresh(token);

      expect(call).toThrow(UnauthorizedException);
      expect(catchResponse(call)).toEqual(MISSING_REFRESH_TOKEN);
      expect(tokenService.refresh).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, ''])(
    'signOut(%j) rejects with 401 missing_refresh_token and revokes nothing',
    async (token) => {
      const error = await service
        .signOut(token)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(UnauthorizedException);
      expect((error as UnauthorizedException).getResponse()).toEqual(
        MISSING_REFRESH_TOKEN,
      );
      expect(tokenService.revoke).not.toHaveBeenCalled();
    },
  );

  it('passes a present token to the token service', async () => {
    tokenService.refresh.mockReturnValue('pair');

    expect(service.refresh('token')).toBe('pair');
    await service.signOut('token');

    expect(tokenService.refresh).toHaveBeenCalledWith('token');
    expect(tokenService.revoke).toHaveBeenCalledWith('token');
  });
});

function catchResponse(call: () => unknown) {
  try {
    call();
  } catch (error) {
    return (error as UnauthorizedException).getResponse();
  }
  return undefined;
}
