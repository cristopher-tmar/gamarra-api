import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { sumarDias } from '../periodo-analitica';
import { ConsultarPrediccionesDto } from './dto/consultar-prediccion.dto';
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

// 03:00 UTC del 4 de diciembre = 22:00 del 3 de diciembre en Lima.
const AHORA = new Date('2026-12-04T03:00:00Z');
const AYER_LIMA = '2026-12-02';

interface ProductoPrueba {
  id: number;
  codigo: string;
  nombre: string;
  categoria: string;
  stock: number;
  estado: boolean;
  fechaCreacion: Date;
  tienda: { id: number; codigo: string; nombre: string };
  imagenes: { id: number; url: string }[];
}

const producto = (
  id: number,
  cambios: Partial<ProductoPrueba> = {},
): ProductoPrueba => ({
  id,
  codigo: `P-${id}`,
  nombre: `Producto ${id}`,
  categoria: 'Polos',
  stock: 10,
  estado: true,
  fechaCreacion: new Date('2026-06-01T15:00:00Z'),
  tienda: { id: 1, codigo: 'T-1', nombre: 'Tienda 1' },
  imagenes: [{ id: id * 10, url: `https://cdn.test/${id}.webp` }],
  ...cambios,
});

/** Filas de conteo: `valores[i]` vistas el día (ayer − n + 1 + i). */
const filasDe = (productoId: number, valores: number[], prueba = 0) =>
  valores.flatMap((valor, i) =>
    valor > 0
      ? [
          {
            productoId,
            dia: sumarDias(AYER_LIMA, -(valores.length - 1) + i),
            vistas: valor,
            favoritos: 0,
            favoritosEliminados: 0,
            contactos: 0,
            seleccionesBusqueda: 0,
            interacciones: valor,
            eventosDePrueba: prueba,
          },
        ]
      : [],
  );

const lineal = (n: number, a: number, b: number) =>
  Array.from({ length: n }, (_, t) => Math.max(0, Math.round(a + b * t)));

function crearServicio(productos: ProductoPrueba[], filas: unknown[]) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue(filas),
    producto: { findMany: jest.fn().mockResolvedValue(productos) },
  };
  const service = new PrediccionVendedorService(
    prisma as unknown as PrismaService,
  );
  service.ahora = () => AHORA;
  return { service, prisma };
}

const consulta = (
  cambios: Partial<ConsultarPrediccionesDto> = {},
): ConsultarPrediccionesDto =>
  Object.assign(new ConsultarPrediccionesDto(), cambios);

describe('PrediccionVendedorService', () => {
  it('usa días de Lima: historial hasta ayer y horizonte desde hoy', () => {
    const { service } = crearServicio([], []);

    expect(service.periodo(56, 7)).toMatchObject({
      zonaHoraria: 'America/Lima',
      historial: { desde: '2026-10-08', hasta: AYER_LIMA, dias: 56 },
      horizonte: { desde: '2026-12-03', hasta: '2026-12-09', dias: 7 },
    });
  });

  it('dos lecturas en total, filtradas por el comerciante del JWT (sin N+1)', async () => {
    const { service, prisma } = crearServicio(
      [producto(1), producto(2), producto(3)],
      [],
    );

    await service.predicciones(77, consulta());

    expect(prisma.producto.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.producto.findMany.mock.calls[0][0].where).toEqual({
      tienda: { usuarioId: 77 },
    });

    const sql = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(sql.text.replace(/\s+/g, ' ')).toMatch(
      /WHERE t\.usuario_id = \$\d+::integer/,
    );
    expect(sql.values).toContain(77);
    expect(sql.values).toContain('2026-10-08');
    // Límite superior exclusivo: el inicio de hoy (no entra el día en curso).
    expect(sql.values).toContain('2026-12-03');
    expect(sql.text).not.toContain('2026-');
    // El día local se agrupa por posición (la zona es un parámetro).
    expect(sql.text).toContain('GROUP BY 1, 2');
  });

  it('producto sin eventos: datos insuficientes, sin pronóstico ni NaN', async () => {
    const { service } = crearServicio([producto(1)], []);
    const { productos, evaluacion } = await service.predicciones(1, consulta());
    const [p] = productos;

    expect(p.suficiencia.estado).toBe('DATOS_INSUFICIENTES');
    expect(p.tendencia.clasificacion).toBe('DATOS_INSUFICIENTES');
    expect(p.pronostico).toBeNull();
    expect(p.confianza).toBeNull();
    expect(p.historial.diasObservados).toBe(56);
    expect(p.historial.interesReciente).toBe(0);
    expect(p.recomendaciones.map((r) => r.tipo)).toEqual([
      'AUMENTAR_VISIBILIDAD',
    ]);
    expect(evaluacion.disponible).toBe(false);
    expect(JSON.stringify(productos)).not.toMatch(/NaN|Infinity/);
  });

  it('producto con menos de 7 días: cuenta desde su fecha de creación', async () => {
    const { service } = crearServicio(
      [producto(1, { fechaCreacion: new Date('2026-11-30T12:00:00Z') })],
      filasDe(1, [3, 3, 3]),
    );
    const [p] = (await service.predicciones(1, consulta())).productos;

    expect(p.historial.desde).toBe('2026-11-30');
    expect(p.historial.diasObservados).toBe(3);
    expect(p.suficiencia.estado).toBe('DATOS_INSUFICIENTES');
    expect(p.suficiencia.motivo).toContain('Hay 3 día(s) de historial');
    expect(p.recomendaciones[0].tipo).toBe('DATOS_INSUFICIENTES');
  });

  it('historial suficiente y creciente: pronóstico, tendencia, confianza y validación', async () => {
    const { service } = crearServicio(
      [producto(1, { stock: 3 })],
      filasDe(1, lineal(56, 1, 0.25)),
    );
    const respuesta = await service.predicciones(1, consulta());
    const [p] = respuesta.productos;

    expect(p.suficiencia.estado).toBe('COMPLETA');
    expect(p.tendencia.clasificacion).toBe('CRECIENTE');
    expect(p.pronostico?.interesPronosticado).toBeGreaterThan(50);
    expect(p.pronostico?.nivel).toBe('ALTO');
    expect(p.pronostico?.usaPatronSemanal).toBe(true);
    expect(p.validacion?.observaciones).toBe(7);
    expect(p.confianza).not.toBeNull();
    expect(p.riesgoStock.tipo).toBe('INTERES_ALTO_STOCK_BAJO');
    expect(p.recomendaciones[0]).toMatchObject({
      tipo: 'CONSIDERAR_REPOSICION',
      prioridad: 'ALTA',
      horizonteDias: 7,
      periodo: { hasta: AYER_LIMA, dias: 56 },
    });
    expect(respuesta.evaluacion).toMatchObject({
      disponible: true,
      productosEvaluados: 1,
      diasValidacion: 7,
    });
    expect(respuesta.evaluacion.modelo?.wape).not.toBeNull();
    expect(JSON.stringify(respuesta)).not.toMatch(/NaN|Infinity/);
  });

  it('clasifica decreciente y estable, y filtra por tendencia en el servidor', async () => {
    const { service } = crearServicio(
      [producto(1, { stock: 40 }), producto(2), producto(3)],
      [
        ...filasDe(1, lineal(56, 20, -0.3)),
        ...filasDe(
          2,
          Array.from({ length: 56 }, (_, i) => (i % 2 ? 6 : 4)),
        ),
        ...filasDe(3, lineal(56, 1, 0.25)),
      ],
    );

    const todas = await service.predicciones(1, consulta());
    const porId = Object.fromEntries(
      todas.productos.map((p) => [p.productoId, p.tendencia.clasificacion]),
    );

    expect(porId).toEqual({ 1: 'DECRECIENTE', 2: 'ESTABLE', 3: 'CRECIENTE' });
    expect(todas.resumen.porTendencia).toEqual({
      DECRECIENTE: 1,
      ESTABLE: 1,
      CRECIENTE: 1,
    });
    expect(
      todas.productos.find((p) => p.productoId === 1)?.riesgoStock.tipo,
    ).toBe('STOCK_ALTO_INTERES_DECRECIENTE');

    const decrecientes = await service.predicciones(
      1,
      consulta({ tendencia: 'DECRECIENTE' }),
    );
    expect(decrecientes.productos.map((p) => p.productoId)).toEqual([1]);
    expect(decrecientes.total).toBe(1);
  });

  it('pagina sin repetir y ordena por interés pronosticado', async () => {
    const productos = Array.from({ length: 5 }, (_, i) => producto(i + 1));
    const filas = productos.flatMap((p) => filasDe(p.id, Array(30).fill(p.id)));
    const { service } = crearServicio(productos, filas);

    const pagina1 = await service.predicciones(1, consulta({ limit: 2 }));
    const pagina3 = await service.predicciones(
      1,
      consulta({ limit: 2, page: 3 }),
    );

    expect(pagina1.productos.map((p) => p.productoId)).toEqual([5, 4]);
    expect(pagina3.productos.map((p) => p.productoId)).toEqual([1]);
    expect(pagina1.totalPaginas).toBe(3);
  });

  it('cuenta los eventos marcados como datos de prueba', async () => {
    const { service } = crearServicio([producto(1)], filasDe(1, [0, 2, 2], 2));
    const [p] = (await service.predicciones(1, consulta())).productos;

    expect(p.historial.eventosDePrueba).toBe(4);
  });

  describe('detalle de un producto', () => {
    it('producto ajeno o inexistente → 404 sin revelar cuál es', async () => {
      const { service, prisma } = crearServicio([], []);

      await expect(service.prediccionProducto(77, 999, 56, 7)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.producto.findMany.mock.calls[0][0].where).toEqual({
        tienda: { usuarioId: 77 },
        id: 999,
      });
      const sql = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
      expect(sql.values).toEqual(expect.arrayContaining([77, 999]));
    });

    it('devuelve la serie observada y 7 días de pronóstico desde hoy', async () => {
      const { service } = crearServicio(
        [producto(1)],
        filasDe(1, lineal(56, 1, 0.25)),
      );
      const detalle = await service.prediccionProducto(1, 1, 56, 7);

      expect(detalle.serieHistorica).toHaveLength(56);
      expect(detalle.serieHistorica.at(-1)?.fecha).toBe(AYER_LIMA);
      expect(detalle.pronosticoDiario.map((d) => d.fecha)).toEqual([
        '2026-12-03',
        '2026-12-04',
        '2026-12-05',
        '2026-12-06',
        '2026-12-07',
        '2026-12-08',
        '2026-12-09',
      ]);
      const total = detalle.pronosticoDiario.reduce((s, d) => s + d.interes, 0);
      expect(total).toBeCloseTo(
        detalle.producto.pronostico?.interesPronosticado ?? 0,
        0,
      );
    });

    it('sin datos suficientes no inventa pronóstico diario', async () => {
      const { service } = crearServicio([producto(1)], []);
      const detalle = await service.prediccionProducto(1, 1, 56, 7);

      expect(detalle.pronosticoDiario).toEqual([]);
      expect(detalle.serieHistorica.every((d) => d.interes === 0)).toBe(true);
    });
  });

  it('recomendaciones ordenadas por prioridad con su producto', async () => {
    const { service } = crearServicio(
      [producto(1, { stock: 0 }), producto(2, { imagenes: [] }), producto(3)],
      [...filasDe(1, Array(30).fill(2)), ...filasDe(3, lineal(56, 1, 0.25))],
    );

    const { recomendaciones, porPrioridad, total } =
      await service.recomendaciones(1, {
        diasHistorico: 56,
        horizonte: 7,
        limit: 20,
      });

    expect(recomendaciones[0]).toMatchObject({
      tipo: 'CONSIDERAR_REPOSICION',
      prioridad: 'ALTA',
      producto: { productoId: 1, stock: 0 },
    });
    const rangos = recomendaciones.map((r) =>
      ['ALTA', 'MEDIA', 'BAJA'].indexOf(r.prioridad),
    );
    expect(rangos.every((rango, i) => i === 0 || rangos[i - 1] <= rango)).toBe(
      true,
    );
    expect(porPrioridad.ALTA + porPrioridad.MEDIA + porPrioridad.BAJA).toBe(
      total,
    );
  });
});
