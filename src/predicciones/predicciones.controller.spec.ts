import {
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PrediccionesController } from './predicciones.controller';
import { PrediccionesService } from './predicciones.service';

/*
 * El cliente generado de Prisma usa imports ESM (.js) que Jest
 * no resuelve; el servicio real no se usa en estas pruebas.
 */
jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class {},
}));

describe('GET /predicciones/resumen (seguridad y validación)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const calcularResumen = jest.fn().mockResolvedValue({ ok: true });

  const token = (rol: string) =>
    jwt.sign({ sub: 1, correo: 'x@gamarra.com', rol });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        JwtModule.register({
          secret: 'clave-de-prueba',
        }),
      ],
      controllers: [PrediccionesController],
      providers: [
        JwtAuthGuard,
        RolesGuard,
        {
          provide: PrediccionesService,
          useValue: { calcularResumen },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    // Igual que main.ts.
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    jwt = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    calcularResumen.mockClear();
  });

  it('visitante sin token → 401', async () => {
    await request(app.getHttpServer())
      .get('/predicciones/resumen')
      .expect(401);

    expect(calcularResumen).not.toHaveBeenCalled();
  });

  it('token inválido → 401', async () => {
    await request(app.getHttpServer())
      .get('/predicciones/resumen')
      .set('Authorization', 'Bearer token-falso')
      .expect(401);
  });

  it.each(['CLIENTE', 'COMERCIANTE'])(
    'usuario %s → 403',
    async (rol) => {
      await request(app.getHttpServer())
        .get('/predicciones/resumen')
        .set('Authorization', `Bearer ${token(rol)}`)
        .expect(403);

      expect(calcularResumen).not.toHaveBeenCalled();
    },
  );

  it('administrador → 200 (30 días por defecto)', async () => {
    await request(app.getHttpServer())
      .get('/predicciones/resumen')
      .set('Authorization', `Bearer ${token('ADMINISTRADOR')}`)
      .expect(200);

    expect(calcularResumen).toHaveBeenCalledWith(30);
  });

  it.each(['1', '365'])(
    'acepta dias=%s',
    async (dias) => {
      await request(app.getHttpServer())
        .get(`/predicciones/resumen?dias=${dias}`)
        .set('Authorization', `Bearer ${token('ADMINISTRADOR')}`)
        .expect(200);

      expect(calcularResumen).toHaveBeenCalledWith(Number(dias));
    },
  );

  it.each([
    ['0', 'Los días deben ser como mínimo 1'],
    ['-5', 'Los días deben ser como mínimo 1'],
    ['366', 'Los días no pueden ser más de 365'],
    ['2.5', 'Los días deben ser un número entero'],
    ['abc', 'Los días deben ser un número entero'],
  ])(
    'rechaza dias=%s con 400',
    async (dias, mensaje) => {
      const respuesta = await request(app.getHttpServer())
        .get(`/predicciones/resumen?dias=${dias}`)
        .set('Authorization', `Bearer ${token('ADMINISTRADOR')}`)
        .expect(400);

      expect(JSON.stringify(respuesta.body)).toContain(mensaje);
      expect(calcularResumen).not.toHaveBeenCalled();
    },
  );
});
