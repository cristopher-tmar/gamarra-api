import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import {
  EventosComportamientoService,
  VENTANA_VISTA_UNICA_MS,
} from './eventos-comportamiento.service';
import type { RegistrarEventoDto } from './dto/registrar-evento.dto';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class {},
}));

jest.mock('../generated/prisma/client', () => ({
  Prisma: {},
}));

interface EventoGuardado {
  id: number;
  tipo: string;
  usuarioId: number | null;
  productoId: number | null;
  sessionId: string;
  terminoBusqueda: string | null;
  metadata: unknown;
  fechaEvento: Date;
}

const SESION_A = '11111111-1111-4111-8111-111111111111';
const SESION_B = '22222222-2222-4222-8222-222222222222';

/** Productos activos: 9 en la tienda 2 (TIE-002), 5 en la tienda 1. */
const PRODUCTOS = new Map([
  [9, { id: 9, tiendaId: 2, tienda: { codigo: 'TIE-002' } }],
  [5, { id: 5, tiendaId: 1, tienda: { codigo: 'TIE-001' } }],
]);

describe('EventosComportamientoService', () => {
  let eventos: EventoGuardado[];
  let reloj: Date;
  let service: EventosComportamientoService;
  let bloqueos: number;

  const vista = (
    productoId: number,
    sessionId = SESION_A,
  ): RegistrarEventoDto => ({
    tipo: 'PRODUCTO_VISTO',
    productoId,
    sessionId,
  }) as RegistrarEventoDto;

  const avanzar = (ms: number) => {
    reloj = new Date(reloj.getTime() + ms);
  };

  beforeEach(() => {
    eventos = [];
    bloqueos = 0;
    reloj = new Date('2026-12-03T15:00:00.000Z');

    const eventoComportamiento = {
      create: jest.fn(({ data }: { data: Omit<EventoGuardado, 'id' | 'fechaEvento'> & { fechaEvento?: Date } }) => {
        const evento = {
          ...data,
          id: eventos.length + 1,
          fechaEvento: data.fechaEvento ?? reloj,
        } as EventoGuardado;
        eventos.push(evento);
        return Promise.resolve(evento);
      }),
      findFirst: jest.fn(({ where }: { where: Record<string, unknown> & { fechaEvento: { gte: Date } } }) => {
        const encontrados = eventos.filter((evento) =>
          evento.tipo === where.tipo &&
          evento.productoId === where.productoId &&
          evento.fechaEvento >= where.fechaEvento.gte &&
          ('usuarioId' in where ? evento.usuarioId === where.usuarioId : true) &&
          ('sessionId' in where ? evento.sessionId === where.sessionId : true),
        );
        return Promise.resolve(encontrados.at(-1) ?? null);
      }),
    };

    const prisma = {
      producto: {
        findFirst: jest.fn(({ where }: { where: { id: number } }) =>
          Promise.resolve(PRODUCTOS.get(where.id) ?? null),
        ),
      },
      eventoComportamiento,
      $transaction: (callback: (tx: unknown) => Promise<unknown>) =>
        callback({
          eventoComportamiento,
          $executeRaw: () => {
            bloqueos++;
            return Promise.resolve(1);
          },
        }),
    } as unknown as PrismaService;

    service = new EventosComportamientoService(prisma);
    service.ahora = () => reloj;
  });

  describe('vista única: producto + identidad en 30 minutos', () => {
    it('la primera apertura crea la vista y usa el bloqueo transaccional', async () => {
      const r = await service.registrar(vista(9));

      expect(r).toMatchObject({ registrado: true, duplicado: false });
      expect(eventos).toHaveLength(1);
      expect(bloqueos).toBe(1);
    });

    it('recargar o reabrir dentro de 30 minutos no crea otra vista (visitante)', async () => {
      await service.registrar(vista(9));
      avanzar(5 * 1000);
      const recarga = await service.registrar(vista(9));
      avanzar(29 * 60 * 1000);
      const reapertura = await service.registrar(vista(9));

      expect(recarga).toMatchObject({ registrado: false, duplicado: true });
      expect(reapertura.duplicado).toBe(true);
      expect(recarga.evento.id).toBe(1);
      expect(eventos).toHaveLength(1);
    });

    it('después de 30 minutos se registra una nueva vista', async () => {
      await service.registrar(vista(9));
      avanzar(VENTANA_VISTA_UNICA_MS + 1000);

      const r = await service.registrar(vista(9));

      expect(r.registrado).toBe(true);
      expect(eventos).toHaveLength(2);
    });

    it('otra sesión u otro producto crean otra vista', async () => {
      await service.registrar(vista(9, SESION_A));
      const otraSesion = await service.registrar(vista(9, SESION_B));
      const otroProducto = await service.registrar(vista(5, SESION_A));

      expect(otraSesion.registrado).toBe(true);
      expect(otroProducto.registrado).toBe(true);
      expect(eventos).toHaveLength(3);
    });

    it('usuario autenticado: se identifica por usuarioId aunque cambie la sesión, y conserva el sessionId', async () => {
      await service.registrar(vista(9, SESION_A), 3);
      const otraPestana = await service.registrar(vista(9, SESION_B), 3);
      const otroUsuario = await service.registrar(vista(9, SESION_A), 4);

      expect(otraPestana.duplicado).toBe(true);
      expect(otroUsuario.registrado).toBe(true);
      expect(eventos[0]).toMatchObject({ usuarioId: 3, sessionId: SESION_A });
    });

    it('la vista de un visitante no bloquea la de un usuario autenticado en la misma sesión', async () => {
      await service.registrar(vista(9, SESION_A));
      const autenticado = await service.registrar(vista(9, SESION_A), 3);

      expect(autenticado.registrado).toBe(true);
    });

    it('otros tipos de evento no se deduplican', async () => {
      const contacto = { tipo: 'CONTACTO_WHATSAPP', productoId: 9, sessionId: SESION_A } as RegistrarEventoDto;

      await service.registrar(contacto);
      const segundo = await service.registrar(contacto);

      expect(segundo.registrado).toBe(true);
      expect(eventos).toHaveLength(2);
      expect(bloqueos).toBe(0);
    });
  });

  describe('integridad del evento', () => {
    it('la tienda sale de la relación real del producto, no del payload', async () => {
      await service.registrar({
        tipo: 'FAVORITO_AGREGADO',
        productoId: 9,
        sessionId: SESION_A,
        metadata: { origen: 'favoritos', tiendaId: 1, tiendaCodigo: 'TIE-001' },
      } as RegistrarEventoDto);

      expect(eventos[0].metadata).toEqual({
        origen: 'favoritos',
        tiendaId: 2,
        tiendaCodigo: 'TIE-002',
      });
    });

    it('una búsqueda no puede declarar una tienda en metadata', async () => {
      await service.registrar({
        tipo: 'BUSQUEDA_TEXTO',
        terminoBusqueda: 'polo',
        sessionId: SESION_A,
        metadata: { origen: 'catalogo', tiendaId: 1 },
      } as RegistrarEventoDto);

      expect(eventos[0]).toMatchObject({
        productoId: null,
        terminoBusqueda: 'polo',
        metadata: { origen: 'catalogo' },
      });
    });

    it.each([
      'PRODUCTO_VISTO',
      'CONTACTO_WHATSAPP',
      'FAVORITO_AGREGADO',
      'FAVORITO_ELIMINADO',
      'RESULTADO_SELECCIONADO',
    ])('%s sin productoId → 400', async (tipo) => {
      await expect(
        service.registrar({ tipo, sessionId: SESION_A } as RegistrarEventoDto),
      ).rejects.toThrow(BadRequestException);
    });

    it('producto inexistente o inactivo → 404 y no se registra', async () => {
      await expect(service.registrar(vista(999))).rejects.toThrow(NotFoundException);
      expect(eventos).toHaveLength(0);
    });

    it.each([
      [{ tipo: 'BUSQUEDA_TEXTO', terminoBusqueda: 'polo', productoId: 9 }, 'no admite un productoId'],
      [{ tipo: 'BUSQUEDA_VISUAL', productoId: 9 }, 'no admite un productoId'],
      [{ tipo: 'PRODUCTO_VISTO', productoId: 9, terminoBusqueda: 'polo' }, 'no admite un terminoBusqueda'],
      [{ tipo: 'BUSQUEDA_TEXTO', terminoBusqueda: '  ' }, 'requiere un terminoBusqueda'],
    ])('rechaza campos incompatibles: %j', async (dto, mensaje) => {
      await expect(
        service.registrar({ ...dto, sessionId: SESION_A } as RegistrarEventoDto),
      ).rejects.toThrow(mensaje);
    });

    it('RESULTADO_SELECCIONADO conserva término y posición', async () => {
      await service.registrar({
        tipo: 'RESULTADO_SELECCIONADO',
        productoId: 9,
        terminoBusqueda: ' Polo Topitop ',
        sessionId: SESION_A,
        metadata: { origen: 'BUSQUEDA_TEXTO', posicionResultado: 1 },
      } as RegistrarEventoDto, 3);

      expect(eventos[0]).toMatchObject({
        tipo: 'RESULTADO_SELECCIONADO',
        productoId: 9,
        usuarioId: 3,
        terminoBusqueda: 'Polo Topitop',
        metadata: { origen: 'BUSQUEDA_TEXTO', posicionResultado: 1, tiendaId: 2 },
      });
    });
  });
});
