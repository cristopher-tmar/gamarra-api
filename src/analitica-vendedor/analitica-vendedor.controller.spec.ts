import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AnaliticaVendedorController } from './analitica-vendedor.controller';
import { AnaliticaVendedorService } from './analitica-vendedor.service';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class {},
}));

jest.mock('../generated/prisma/client', () => {
  const runtime = jest.requireActual<
    typeof import('@prisma/client/runtime/client')
  >('@prisma/client/runtime/client');

  return {
    Prisma: {
      sql: runtime.sqltag,
      join: runtime.join,
      raw: runtime.raw,
      empty: runtime.empty,
    },
  };
});

const RUTAS = ['resumen', 'serie', 'productos'] as const;

describe('Analítica del vendedor: seguridad y validación', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const service = {
    resumen: jest.fn().mockResolvedValue({}),
    serie: jest.fn().mockResolvedValue({}),
    productos: jest.fn().mockResolvedValue({}),
  };

  const token = (rol: string, sub = 10) =>
    jwt.sign({ sub, correo: 'x@gamarra.com', rol });

  const get = (ruta: string, tk?: string) => {
    const req = request(app.getHttpServer()).get(`/vendedor/analitica/${ruta}`);
    return tk ? req.set('Authorization', `Bearer ${tk}`) : req;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'clave-de-prueba' })],
      controllers: [AnaliticaVendedorController],
      providers: [
        JwtAuthGuard,
        RolesGuard,
        { provide: AnaliticaVendedorService, useValue: service },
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

  afterAll(() => app.close());

  beforeEach(() => jest.clearAllMocks());

  describe.each(RUTAS)('GET /vendedor/analitica/%s', (ruta) => {
    it('sin token → 401', async () => {
      await get(ruta).expect(401);
    });

    it('cliente → 403', async () => {
      await get(ruta, token('CLIENTE')).expect(403);
    });

    it('administrador → 403 (es exclusivo del vendedor)', async () => {
      await get(ruta, token('ADMINISTRADOR')).expect(403);
    });

    it('comerciante → 200 con su propio id del JWT', async () => {
      await get(ruta, token('COMERCIANTE', 77)).expect(200);

      const llamada = (service[ruta] as jest.Mock).mock.calls[0];
      expect(llamada[0]).toBe(77);
    });

    it('rechaza usuarioId, tiendaId o productoId para ampliar el alcance', async () => {
      for (const extra of ['usuarioId=99', 'tiendaId=2', 'productoId=5']) {
        await get(`${ruta}?${extra}`, token('COMERCIANTE')).expect(400);
      }
      expect(service[ruta]).not.toHaveBeenCalled();
    });

    it.each([
      ['0', 'Los días deben ser como mínimo 1'],
      ['-5', 'Los días deben ser como mínimo 1'],
      ['2.5', 'Los días deben ser un número entero'],
      ['abc', 'Los días deben ser un número entero'],
      ['366', 'Los días no pueden ser más de 365'],
    ])('dias=%s → 400', async (dias, mensaje) => {
      const r = await get(`${ruta}?dias=${dias}`, token('COMERCIANTE')).expect(
        400,
      );
      expect(JSON.stringify(r.body)).toContain(mensaje);
    });
  });

  it('valores por defecto: dias=30 y agrupacion=dia', async () => {
    await get('resumen', token('COMERCIANTE', 5)).expect(200);
    await get('serie', token('COMERCIANTE', 5)).expect(200);

    expect(service.resumen).toHaveBeenCalledWith(5, 30);
    expect(service.serie).toHaveBeenCalledWith(5, 30, 'dia');
  });

  it('serie: acepta "semana" y rechaza otras agrupaciones', async () => {
    await get(
      'serie?agrupacion=semana&dias=60',
      token('COMERCIANTE', 5),
    ).expect(200);
    expect(service.serie).toHaveBeenCalledWith(5, 60, 'semana');

    await get('serie?agrupacion=mes', token('COMERCIANTE')).expect(400);
  });

  it('productos: valores por defecto page=1, limit=10, orden=vistas, direccion=desc', async () => {
    await get('productos', token('COMERCIANTE', 5)).expect(200);

    expect(service.productos.mock.calls[0][1]).toMatchObject({
      dias: 30,
      page: 1,
      limit: 10,
      orden: 'vistas',
      direccion: 'desc',
    });
  });

  it.each([
    'page=0',
    'page=1.5',
    'page=abc',
    'limit=0',
    'limit=101',
    'limit=abc',
    'orden=precio',
    'orden=p.id%3B%20DROP%20TABLE%20producto',
    'direccion=arriba',
    'direccion=DESC%3B',
  ])('productos: %s → 400', async (query) => {
    await get(`productos?${query}`, token('COMERCIANTE')).expect(400);
    expect(service.productos).not.toHaveBeenCalled();
  });

  it.each([
    'vistas',
    'favoritos',
    'contactos',
    'interacciones',
    'stock',
    'nombre',
  ])('productos: acepta orden=%s', async (orden) => {
    await get(
      `productos?orden=${orden}&direccion=asc&page=2&limit=100`,
      token('COMERCIANTE'),
    ).expect(200);
    expect(service.productos.mock.calls[0][1]).toMatchObject({
      orden,
      direccion: 'asc',
      page: 2,
      limit: 100,
    });
  });
});
