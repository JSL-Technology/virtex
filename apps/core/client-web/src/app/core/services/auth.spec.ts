
import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { AuthService } from './auth';
import { API_URL } from '../tokens/api-url.token';
import { NotificationService } from './notification';
import { WebSocketService } from './websocket.service';
import { ErrorHandlerService } from './error-handler.service';
import { Subject } from 'rxjs';
import { startRegistration } from '@simplewebauthn/browser';

// The WebAuthn ceremony needs a real authenticator; stub it so registerPasskey can be unit-tested.
jest.mock('@simplewebauthn/browser', () => ({
  startRegistration: jest.fn(),
  startAuthentication: jest.fn(),
}));

describe('AuthService', () => {
  let service: AuthService;
  let httpMock: HttpTestingController;

  const mockRouter = {
    navigate: jest.fn(),
    navigateByUrl: jest.fn().mockResolvedValue(true),
  };

  const mockNotificationService = {
    showSuccess: jest.fn(),
    showError: jest.fn(),
  };

  const mockWebSocketService = {
    connectionReady$: new Subject(),
    connect: jest.fn(),
    emit: jest.fn(),
    listen: jest.fn().mockReturnValue(new Subject()),
    disconnect: jest.fn(),
  };

  const mockErrorHandlerService = {
    handleError: jest.fn().mockImplementation((op, err) => { throw err; }),
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        AuthService,
        { provide: API_URL, useValue: 'http://test-api/v1' },
        { provide: Router, useValue: mockRouter },
        { provide: NotificationService, useValue: mockNotificationService },
        { provide: WebSocketService, useValue: mockWebSocketService },
        { provide: ErrorHandlerService, useValue: mockErrorHandlerService },
      ],
    });
    service = TestBed.inject(AuthService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should have correct API URL', () => {
    // Access private property if needed for testing, or test side effects
    // Since apiUrl is private, we can verify calls to it
    service.login({ email: 'test@test.com', password: '123', recaptchaToken: 'token' }).subscribe();
    const req = httpMock.expectOne('http://test-api/v1/auth/login');
    expect(req.request.method).toBe('POST');
  });

  // The verify endpoint's DTO is `{ credential }` and the global ValidationPipe runs
  // `forbidNonWhitelisted`; a flat payload was rejected 400. The ceremony result MUST be wrapped.
  it('registerPasskey posts the ceremony result wrapped as { credential }', async () => {
    const options = { challenge: 'abc' };
    const credential = { id: 'cred-id', rawId: 'cred-id', response: {}, type: 'public-key' };
    (startRegistration as jest.Mock).mockResolvedValue(credential);

    const done = service.registerPasskey();

    const optionsReq = httpMock.expectOne('http://test-api/v1/auth/webauthn/register/options');
    expect(optionsReq.request.method).toBe('GET');
    optionsReq.flush(options);

    // Let `firstValueFrom(options)` and the mocked `startRegistration` settle before verify fires.
    await new Promise((r) => setTimeout(r));

    const verifyReq = httpMock.expectOne('http://test-api/v1/auth/webauthn/register/verify');
    expect(verifyReq.request.method).toBe('POST');
    expect(verifyReq.request.body).toEqual({ credential });
    verifyReq.flush({ verified: true });

    await done;
  });

  it('a device that already holds a passkey of the account is told apart from a failure', async () => {
    const notifications = TestBed.inject(NotificationService);
    const said = jest.spyOn(notifications, 'showError');
    (startRegistration as jest.Mock).mockRejectedValue(Object.assign(new Error('registered'), { name: 'InvalidStateError' }));

    const done = service.registerPasskey();
    httpMock.expectOne('http://test-api/v1/auth/webauthn/register/options').flush({ challenge: 'abc' });

    await expect(done).rejects.toThrow('registered');
    expect(said).toHaveBeenCalledWith('core.services.passkey_already_on_device');
  });
});
