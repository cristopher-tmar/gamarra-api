import type { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import {
  AnaliticaVendedorService,
  calcularTasaContacto,
} from './analitica-vendedor.service';
import {
  consultaProductos,
  consultaResumen,
  consultaSerie,
} from './consultas/analitica-vendedor.sql';
import { ConsultarProductosAnaliticaDto } from './dto/consultar-analitica.dto';
import { calcularPeriodo } from './periodo-analitica';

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

const AHORA = new Date('2026-12-04T15:00:00Z');
const PERIODO = calcularPeriodo(30, AHORA);

function crearServicio(overrides: Record<string, unknown> = {}) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    producto: { count: jest.fn().mockResolvedValue(0) },
    favorito: { count: jest.fn().mockResolvedValue(0) },
    productoImagen: { findMany: jest.fn().mockResolvedValue([]) },
    ...overrides,
  };
  const service = new AnaliticaVendedorService(
    prisma as unknown as PrismaService,
  );
  service.ahora = () => AHORA;
  return { service, prisma };
}

describe('consultas SQL del vendedor', () => {
  const textoPlano = (sql: Prisma.Sql) => sql.text.replace(/\s+/g, ' ');

  it.each([
    ['resumen', consultaResumen(10, PERIODO)],
    ['serie', consultaSerie(10, PERIODO, 'dia')],
    ['productos', consultaProductos(10, PERIODO, 'vistas', 'desc', 10, 0)],
  ])(
    '%s filtra siempre por la tienda del comerciante con un parámetro',
    (_n, sql) => {
      expect(textoPlano(sql)).toMatch(/t\.usuario_id = \$\d+::integer/);
      expect(sql.values).toContain(10);
      // Ningún valor de la solicitud se concatena en el texto.
      expect(sql.text).not.toContain('2026-');
    },
  );

  it('solo considera eventos con producto (las búsquedas no se atribuyen)', () => {
    const sql = consultaResumen(10, PERIODO);
    expect(sql.values).toEqual(
      expect.arrayContaining([
        'PRODUCTO_VISTO',
        'FAVORITO_AGREGADO',
        'FAVORITO_ELIMINADO',
        'RESULTADO_SELECCIONADO',
        'CONTACTO_WHATSAPP',
      ]),
    );
    expect(sql.values).not.toContain('BUSQUEDA_TEXTO');
    expect(sql.values).not.toContain('BUSQUEDA_VISUAL');
  });

  it('cuenta ids de evento (no *) para que un LEFT JOIN sin eventos dé 0', () => {
    const texto = textoPlano(consultaSerie(10, PERIODO, 'semana'));
    expect(texto).toContain('generate_series');
    expect(texto).toContain('LEFT JOIN eventos ev ON ev.periodo = pu.periodo');
    expect(texto).toContain('COUNT(ev.id)');
    expect(texto).not.toContain('COUNT(*)');
    expect(texto).toContain('ORDER BY pu.periodo ASC');
  });

  it.each([
    ['vistas', 'desc', 'ORDER BY "vistas" DESC, p.id ASC'],
    ['nombre', 'asc', 'ORDER BY LOWER(p.nombre) ASC, p.id ASC'],
    ['stock', 'desc', 'ORDER BY p.stock DESC, p.id ASC'],
  ] as const)(
    'ordena por %s %s con una columna de la lista blanca',
    (orden, dir, esperado) => {
      const sql = consultaProductos(10, PERIODO, orden, dir, 10, 20);
      expect(textoPlano(sql)).toContain(esperado);
      expect(sql.values.slice(-2)).toEqual([10, 20]);
    },
  );

  it('productos: los productos sin eventos quedan en 0 (LEFT JOIN + COALESCE)', () => {
    const texto = textoPlano(
      consultaProductos(10, PERIODO, 'vistas', 'desc', 10, 0),
    );
    expect(texto).toContain('LEFT JOIN metricas m ON m.producto_id = p.id');
    expect(texto).toContain('COALESCE(m."vistas", 0)');
  });
});

describe('AnaliticaVendedorService', () => {
  it('resumen: compara con el periodo anterior y no mezcla el inventario de otros', async () => {
    const { service, prisma } = crearServicio({
      $queryRaw: jest.fn().mockResolvedValue([
        {
          vistasActual: 12,
          vistasAnterior: 4,
          favoritosActual: 3,
          favoritosAnterior: 0,
          favoritosEliminadosActual: 0,
          favoritosEliminadosAnterior: 0,
          contactosActual: 2,
          contactosAnterior: 2,
          seleccionesBusquedaActual: 1,
          seleccionesBusquedaAnterior: 0,
          interaccionesActual: 18,
          interaccionesAnterior: 6,
          productosConActividadActual: 3,
          productosConActividadAnterior: 2,
        },
      ]),
      producto: {
        count: jest.fn().mockResolvedValueOnce(9).mockResolvedValueOnce(8),
      },
      favorito: { count: jest.fn().mockResolvedValue(4) },
    });

    const r = await service.resumen(10, 30);

    expect(r.periodo).toEqual(PERIODO);
    expect(r.metricas.vistas).toEqual({
      actual: 12,
      anterior: 4,
      variacionPorcentual: 200,
      comparable: true,
    });
    expect(r.metricas.favoritos).toEqual({
      actual: 3,
      anterior: 0,
      variacionPorcentual: null,
      comparable: false,
    });
    expect(r.metricas.favoritosEliminados.variacionPorcentual).toBe(0);
    expect(r.metricas.contactos.variacionPorcentual).toBe(0);
    expect(r.metricas.productosConActividad.variacionPorcentual).toBe(50);
    expect(r.inventario).toEqual({
      productosRegistrados: 9,
      productosActivos: 8,
      favoritosActuales: 4,
    });

    expect(prisma.producto.count).toHaveBeenCalledWith({
      where: { tienda: { usuarioId: 10 } },
    });
    expect(prisma.producto.count).toHaveBeenCalledWith({
      where: { estado: true, tienda: { usuarioId: 10 } },
    });
    expect(prisma.favorito.count).toHaveBeenCalledWith({
      where: { producto: { tienda: { usuarioId: 10 } } },
    });
  });

  it('resumen: sin eventos todo vale 0 y es comparable', async () => {
    const { service } = crearServicio();
    const r = await service.resumen(10, 7);

    for (const metrica of Object.values(r.metricas)) {
      expect(metrica).toEqual({
        actual: 0,
        anterior: 0,
        variacionPorcentual: 0,
        comparable: true,
      });
    }
  });

  it('serie semanal: recorta la primera y la última semana al periodo', async () => {
    const { service } = crearServicio({
      $queryRaw: jest.fn().mockResolvedValue([
        {
          periodo: '2026-11-02',
          vistas: 1,
          favoritos: 0,
          favoritosEliminados: 0,
          contactos: 0,
          seleccionesBusqueda: 0,
          interacciones: 1,
        },
        {
          periodo: '2026-11-30',
          vistas: 0,
          favoritos: 0,
          favoritosEliminados: 0,
          contactos: 0,
          seleccionesBusqueda: 0,
          interacciones: 0,
        },
      ]),
    });

    const r = await service.serie(10, 30, 'semana');

    expect(r.agrupacion).toBe('semana');
    expect(r.puntos[0]).toMatchObject({
      periodo: '2026-11-02',
      desde: '2026-11-05',
      hasta: '2026-11-08',
      vistas: 1,
    });
    expect(r.puntos[1]).toMatchObject({
      periodo: '2026-11-30',
      desde: '2026-11-30',
      hasta: '2026-12-04',
      interacciones: 0,
    });
  });

  it('productos: metadatos de paginación, imagen principal en una sola consulta y tasa de contacto', async () => {
    const fila = (productoId: number, vistas: number, contactos: number) => ({
      productoId,
      codigo: `P-${productoId}`,
      nombre: `Producto ${productoId}`,
      categoria: 'Polos',
      stock: 5,
      estado: true,
      tiendaId: 1,
      tiendaCodigo: 'TIE-001',
      tiendaNombre: 'Tienda',
      vistas,
      favoritos: 0,
      favoritosEliminados: 0,
      contactos,
      seleccionesBusqueda: 0,
      interacciones: vistas + contactos,
      favoritosActuales: 1,
    });
    const { service, prisma } = crearServicio({
      $queryRaw: jest.fn().mockResolvedValue([fila(7, 4, 1), fila(8, 0, 0)]),
      producto: { count: jest.fn().mockResolvedValue(23) },
      productoImagen: {
        findMany: jest.fn().mockResolvedValue([
          { id: 2, url: 'u/7-principal', productoId: 7 },
          { id: 3, url: 'u/7-segunda', productoId: 7 },
        ]),
      },
    });

    const consulta = Object.assign(new ConsultarProductosAnaliticaDto(), {
      page: 3,
      limit: 10,
    });
    const r = await service.productos(10, consulta);

    expect(r).toMatchObject({
      pagina: 3,
      limite: 10,
      total: 23,
      totalPaginas: 3,
      orden: 'vistas',
      direccion: 'desc',
    });
    expect(r.productos[0]).toMatchObject({
      productoId: 7,
      imagenPrincipal: { id: 2, url: 'u/7-principal' },
      tasaContacto: 25,
      tienda: { id: 1, codigo: 'TIE-001', nombre: 'Tienda' },
      favoritosActuales: 1,
    });
    expect(r.productos[1]).toMatchObject({
      productoId: 8,
      vistas: 0,
      imagenPrincipal: null,
      tasaContacto: null,
    });

    // Una consulta para todas las imágenes de la página (sin N+1).
    expect(prisma.productoImagen.findMany).toHaveBeenCalledTimes(1);
    expect(
      prisma.productoImagen.findMany.mock.calls[0][0].where.productoId,
    ).toEqual({ in: [7, 8] });

    // OFFSET = (page - 1) × limit.
    const sql = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(sql.values.slice(-2)).toEqual([10, 20]);
  });

  it('productos: sin productos no consulta imágenes y totalPaginas es 0', async () => {
    const { service, prisma } = crearServicio();
    const r = await service.productos(10, new ConsultarProductosAnaliticaDto());

    expect(r).toMatchObject({ total: 0, totalPaginas: 0, productos: [] });
    expect(prisma.productoImagen.findMany).not.toHaveBeenCalled();
  });

  it('tasaContacto = contactos / vistas × 100', () => {
    expect(calcularTasaContacto(1, 3)).toBe(33.3);
    expect(calcularTasaContacto(0, 0)).toBeNull();
    expect(calcularTasaContacto(2, 0)).toBeNull();
  });
});
