import type { Prisma } from '../generated/prisma/client';
import type { ProductoImagenesService } from '../producto-imagenes/producto-imagenes.service';
import type { PrismaService } from '../prisma/prisma.service';
import { CatalogoService } from './catalogo.service';
import {
  construirConsultaPaginaCatalogo,
  construirConsultaTotalCatalogo,
} from './consultas/orden-catalogo';
import { ConsultarCatalogoDto } from './dto/consultar-catalogo.dto';

/*
 * El cliente generado de Prisma usa imports ESM (.js) que Jest
 * no resuelve; se reemplaza por el runtime real de Prisma.sql.
 */
jest.mock('../generated/prisma/client', () => {
  const runtime = jest.requireActual<
    typeof import('@prisma/client/runtime/client')
  >('@prisma/client/runtime/client');

  return {
    Prisma: {
      sql: runtime.sqltag,
      join: runtime.join,
      empty: runtime.empty,
      raw: runtime.raw,
    },
  };
});

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class {},
}));

jest.mock('../producto-imagenes/producto-imagenes.service', () => ({
  ProductoImagenesService: class {},
}));

const TOTAL_PRODUCTOS = 30;

/** Productos ya en el orden que devolvería la consulta SQL. */
const productosOrdenados = Array.from(
  { length: TOTAL_PRODUCTOS },
  (_, indice) => ({
    id: 100 - indice * 3,
    codigo: `P-${indice}`,
    nombre: `Producto ${indice}`,
    categoria: 'Polos',
    descripcion: null,
    precio: '10.50',
    stock: indice % 4,
    atributos: null,
    fechaCreacion: new Date('2026-01-01'),
    tienda: {
      id: 1,
      codigo: 'T1',
      nombre: 'Tienda',
      galeria: 'G',
      piso: null,
      numeroLocal: '1',
    },
    imagenes: [],
  }),
);

function crearConsulta(
  valores: Partial<ConsultarCatalogoDto>,
): ConsultarCatalogoDto {
  return Object.assign(
    new ConsultarCatalogoDto(),
    valores,
  );
}

describe('CatalogoService.listar', () => {
  let service: CatalogoService;
  let findMany: jest.Mock;

  beforeEach(() => {
    /*
     * Simula Postgres: la consulta de total devuelve
     * la cantidad y la de página aplica LIMIT/OFFSET
     * (los dos últimos parámetros) sobre el orden fijo.
     */
    const queryRaw = jest.fn(
      (consulta: Prisma.Sql) => {
        if (consulta.text.includes('COUNT(*)')) {
          return Promise.resolve([
            { total: TOTAL_PRODUCTOS },
          ]);
        }

        const [limite, omitir] = consulta.values
          .slice(-2) as number[];

        return Promise.resolve(
          productosOrdenados
            .slice(omitir, omitir + limite)
            .map(({ id }) => ({ id })),
        );
      },
    );

    // findMany con "in" no garantiza el orden:
    // se devuelve invertido a propósito.
    findMany = jest.fn(
      (args: { where: { id: { in: number[] } } }) =>
        Promise.resolve(
          productosOrdenados
            .filter((producto) =>
              args.where.id.in.includes(producto.id),
            )
            .reverse(),
        ),
    );

    const prisma = {
      $queryRaw: queryRaw,
      $transaction: (operaciones: Promise<unknown>[]) =>
        Promise.all(operaciones),
      producto: {
        findMany,
      },
    };

    service = new CatalogoService(
      prisma as unknown as PrismaService,
      {} as ProductoImagenesService,
    );
  });

  it.each([1, 7, 12, 50])(
    'recorre todas las páginas (límite %i) sin repetir ni omitir productos cuando los datos no cambian',
    async (limite) => {
      const ids: number[] = [];
      let pagina = 1;
      let tienePaginaSiguiente = true;

      while (tienePaginaSiguiente) {
        const respuesta = await service.listar(
          crearConsulta({ pagina, limite }),
        );

        expect(respuesta.total).toBe(TOTAL_PRODUCTOS);
        expect(respuesta.totalPaginas).toBe(
          Math.ceil(TOTAL_PRODUCTOS / limite),
        );

        ids.push(
          ...respuesta.productos.map(
            (producto) => producto.id,
          ),
        );

        tienePaginaSiguiente =
          respuesta.tienePaginaSiguiente;
        pagina++;
      }

      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toEqual(
        productosOrdenados.map(({ id }) => id),
      );
    },
  );

  it('mantiene el contrato de la respuesta', async () => {
    const respuesta = await service.listar(
      crearConsulta({
        pagina: 1,
        limite: 2,
        buscar: '  polo ',
        categoria: 'Polos',
      }),
    );

    expect(respuesta).toMatchObject({
      pagina: 1,
      limite: 2,
      total: TOTAL_PRODUCTOS,
      totalPaginas: 15,
      tienePaginaAnterior: false,
      tienePaginaSiguiente: true,
      filtros: {
        buscar: 'polo',
        categoria: 'Polos',
        tiendaId: null,
      },
    });

    expect(respuesta.productos[0]).toMatchObject({
      id: 100,
      precio: 10.5,
      disponible: false,
      imagenPrincipal: null,
    });
    expect(respuesta.productos[1].disponible).toBe(true);
  });

  it('no consulta productos si la página está vacía', async () => {
    const respuesta = await service.listar(
      crearConsulta({ pagina: 99, limite: 12 }),
    );

    expect(respuesta.productos).toEqual([]);
    expect(respuesta.tienePaginaSiguiente).toBe(false);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('consultas del orden del catálogo', () => {
  const filtros = {
    buscar: "50%_'; DROP TABLE producto; --",
    categoria: 'Polos',
    tiendaId: 3,
  };

  it('envía los filtros como parámetros y no dentro del SQL', () => {
    for (const consulta of [
      construirConsultaTotalCatalogo(filtros),
      construirConsultaPaginaCatalogo(filtros, 12, 24),
    ]) {
      expect(consulta.text).not.toContain('DROP TABLE');
      expect(consulta.text).not.toContain('Polos');
      expect(consulta.values).toEqual(
        expect.arrayContaining([
          3,
          'Polos',
          "%50\\%\\_'; DROP TABLE producto; --%",
        ]),
      );
    }
  });

  it('ordena por disponibilidad, imagen, popularidad, fecha e id antes de paginar', () => {
    const consulta = construirConsultaPaginaCatalogo(
      {},
      12,
      24,
    );

    const texto = consulta.text.replace(/\s+/g, ' ');

    expect(texto).toMatch(
      /ORDER BY \(p\.stock > 0\) DESC, EXISTS \(.*producto_imagen.*\) DESC, COALESCE\(popularidad\.puntaje, 0\) DESC, p\.fecha_creacion DESC, p\.id DESC LIMIT \$\d+::integer OFFSET \$\d+::integer/,
    );
    expect(consulta.values.slice(-2)).toEqual([12, 24]);
    expect(consulta.values).toEqual(
      expect.arrayContaining([
        'PRODUCTO_VISTO',
        'CONTACTO_WHATSAPP',
        'PROCESADA',
      ]),
    );
  });
});
