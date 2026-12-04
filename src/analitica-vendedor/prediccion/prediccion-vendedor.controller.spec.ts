import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { PrediccionVendedorController } from './prediccion-vendedor.controller';
import { PrediccionVendedorService } from './prediccion-vendedor.service';

jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class {},
}));

jest.mock('../../generated/prisma/client', () => {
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

const RUTAS = ['predicciones', 'predicciones/5', 'recomendaciones'] as const;

describe('Proyección del vendedor: seguridad y validación', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const service = {
    predicciones: jest.fn().mockResolvedValue({}),
    prediccionProducto: jest.fn().mockResolvedValue({}),
    recomendaciones: jest.fn().mockResolvedValue({}),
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
      controllers: [PrediccionVendedorController],
      providers: [
        JwtAuthGuard,
        RolesGuard,
        { provide: PrediccionVendedorService, useValue: service },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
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

    it('administrador → 403', async () => {
      await get(ruta, token('ADMINISTRADOR')).expect(403);
    });

    it('comerciante → 200', async () => {
      await get(ruta, token('COMERCIANTE', 77)).expect(200);
    });

    it.each(['usuarioId=3', 'tiendaId=2'])(
      'rechaza %s: el alcance sale del JWT',
      async (q) => {
        await get(`${ruta}?${q}`, token('COMERCIANTE')).expect(400);
      },
    );

    it.each([
      'horizonte=14',
      'horizonte=0',
      'diasHistorico=13',
      'diasHistorico=181',
      'diasHistorico=2.5',
    ])('rechaza %s', async (q) => {
      await get(`${ruta}?${q}`, token('COMERCIANTE')).expect(400);
    });
  });

  it('predicciones: usa el id del JWT y valores por defecto', async () => {
    await get('predicciones', token('COMERCIANTE', 77)).expect(200);

    expect(service.predicciones).toHaveBeenCalledWith(
      77,
      expect.objectContaining({
        diasHistorico: 56,
        horizonte: 7,
        page: 1,
        limit: 10,
      }),
    );
  });

  it.each(['page=0', 'limit=0', 'limit=101', 'tendencia=SUBIENDO'])(
    'predicciones rechaza %s',
    async (q) => {
      await get(`predicciones?${q}`, token('COMERCIANTE')).expect(400);
    },
  );

  it('detalle: pasa el producto y el comerciante del JWT', async () => {
    await get(
      'predicciones/5?diasHistorico=30',
      token('COMERCIANTE', 77),
    ).expect(200);

    expect(service.prediccionProducto).toHaveBeenCalledWith(77, 5, 30, 7);
  });

  it('detalle: id no numérico → 400', async () => {
    const respuesta = await get(
      'predicciones/abc',
      token('COMERCIANTE'),
    ).expect(400);
    expect(JSON.stringify(respuesta.body)).toContain('número entero');
  });

  it('recomendaciones: límite por defecto 20 y máximo 100', async () => {
    await get('recomendaciones', token('COMERCIANTE', 77)).expect(200);
    expect(service.recomendaciones).toHaveBeenCalledWith(
      77,
      expect.objectContaining({ limit: 20 }),
    );
    await get('recomendaciones?limit=101', token('COMERCIANTE')).expect(400);
  });
});
