import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  consultaProductos,
  consultaResumen,
  consultaSerie,
} from './consultas/analitica-vendedor.sql';
import type {
  AgrupacionSerie,
  ConsultarProductosAnaliticaDto,
} from './dto/consultar-analitica.dto';
import type {
  MetricasEventos,
  ProductosAnaliticaVendedor,
  PuntoSerieAnalitica,
  ResumenAnaliticaVendedor,
  SerieAnaliticaVendedor,
} from './dto/respuestas-analitica';
import {
  calcularPeriodo,
  compararMetrica,
  sumarDias,
} from './periodo-analitica';

const NOMBRES_METRICAS: (keyof MetricasEventos)[] = [
  'vistas',
  'favoritos',
  'favoritosEliminados',
  'contactos',
  'seleccionesBusqueda',
  'interacciones',
];

type FilaResumen = Record<string, number>;

type FilaSerie = MetricasEventos & { periodo: string };

type FilaProducto = MetricasEventos & {
  productoId: number;
  codigo: string;
  nombre: string;
  categoria: string;
  stock: number;
  estado: boolean;
  tiendaId: number;
  tiendaCodigo: string;
  tiendaNombre: string;
  favoritosActuales: number;
};

/**
 * Analítica histórica y descriptiva del
 * comerciante autenticado. Todas las consultas
 * se filtran por el `usuarioId` del JWT; nunca
 * por un identificador enviado por el cliente.
 */
@Injectable()
export class AnaliticaVendedorService {
  /** Reloj inyectable para las pruebas. */
  ahora: () => Date = () => new Date();

  constructor(private readonly prisma: PrismaService) {}

  async resumen(
    usuarioId: number,
    dias: number,
  ): Promise<ResumenAnaliticaVendedor> {
    const periodo = calcularPeriodo(dias, this.ahora());

    const [filas, productosRegistrados, productosActivos, favoritosActuales] =
      await Promise.all([
        this.prisma.$queryRaw<FilaResumen[]>(
          consultaResumen(usuarioId, periodo),
        ),
        this.prisma.producto.count({
          where: { tienda: { usuarioId } },
        }),
        this.prisma.producto.count({
          where: { estado: true, tienda: { usuarioId } },
        }),
        this.prisma.favorito.count({
          where: { producto: { tienda: { usuarioId } } },
        }),
      ]);

    const fila = filas[0] ?? {};
    const valor = (columna: string) => Number(fila[columna] ?? 0);

    const metricas = Object.fromEntries(
      [...NOMBRES_METRICAS, 'productosConActividad'].map((nombre) => [
        nombre,
        compararMetrica(valor(`${nombre}Actual`), valor(`${nombre}Anterior`)),
      ]),
    ) as ResumenAnaliticaVendedor['metricas'];

    return {
      periodo,
      metricas,
      inventario: {
        productosRegistrados,
        productosActivos,
        favoritosActuales,
      },
    };
  }

  async serie(
    usuarioId: number,
    dias: number,
    agrupacion: AgrupacionSerie,
  ): Promise<SerieAnaliticaVendedor> {
    const periodo = calcularPeriodo(dias, this.ahora());

    const filas = await this.prisma.$queryRaw<FilaSerie[]>(
      consultaSerie(usuarioId, periodo, agrupacion),
    );

    const puntos: PuntoSerieAnalitica[] = filas.map((fila) => {
      const finPunto =
        agrupacion === 'semana' ? sumarDias(fila.periodo, 6) : fila.periodo;

      return {
        periodo: fila.periodo,
        // Las semanas de los extremos se recortan al periodo.
        desde: fila.periodo < periodo.desde ? periodo.desde : fila.periodo,
        hasta: finPunto > periodo.hasta ? periodo.hasta : finPunto,
        ...this.metricasDe(fila),
      };
    });

    return {
      periodo,
      agrupacion,
      puntos,
    };
  }

  async productos(
    usuarioId: number,
    consulta: ConsultarProductosAnaliticaDto,
  ): Promise<ProductosAnaliticaVendedor> {
    const periodo = calcularPeriodo(consulta.dias, this.ahora());
    const { page, limit, orden, direccion } = consulta;

    const [filas, total] = await Promise.all([
      this.prisma.$queryRaw<FilaProducto[]>(
        consultaProductos(
          usuarioId,
          periodo,
          orden,
          direccion,
          limit,
          (page - 1) * limit,
        ),
      ),
      this.prisma.producto.count({
        where: { tienda: { usuarioId } },
      }),
    ]);

    // Imagen principal de la página en una sola consulta.
    const imagenes = filas.length
      ? await this.prisma.productoImagen.findMany({
          where: {
            productoId: { in: filas.map((fila) => fila.productoId) },
            estado: true,
          },
          select: { id: true, url: true, productoId: true },
          orderBy: [{ principal: 'desc' }, { orden: 'asc' }, { id: 'asc' }],
        })
      : [];

    const imagenPorProducto = new Map<number, { id: number; url: string }>();

    for (const imagen of imagenes) {
      if (!imagenPorProducto.has(imagen.productoId)) {
        imagenPorProducto.set(imagen.productoId, {
          id: imagen.id,
          url: imagen.url,
        });
      }
    }

    return {
      periodo,
      pagina: page,
      limite: limit,
      total,
      totalPaginas: total === 0 ? 0 : Math.ceil(total / limit),
      orden,
      direccion,
      productos: filas.map((fila) => {
        const metricas = this.metricasDe(fila);

        return {
          productoId: fila.productoId,
          codigo: fila.codigo,
          nombre: fila.nombre,
          categoria: fila.categoria,
          imagenPrincipal: imagenPorProducto.get(fila.productoId) ?? null,
          tienda: {
            id: fila.tiendaId,
            codigo: fila.tiendaCodigo,
            nombre: fila.tiendaNombre,
          },
          stock: fila.stock,
          estado: fila.estado,
          ...metricas,
          favoritosActuales: Number(fila.favoritosActuales ?? 0),
          tasaContacto: calcularTasaContacto(
            metricas.contactos,
            metricas.vistas,
          ),
        };
      }),
    };
  }

  private metricasDe(fila: Partial<MetricasEventos>): MetricasEventos {
    return Object.fromEntries(
      NOMBRES_METRICAS.map((nombre) => [nombre, Number(fila[nombre] ?? 0)]),
    ) as unknown as MetricasEventos;
  }
}

/**
 * tasaContacto = contactos / vistas × 100 (un
 * decimal); null si no hubo vistas.
 */
export function calcularTasaContacto(
  contactos: number,
  vistas: number,
): number | null {
  if (vistas === 0) {
    return null;
  }

  return Math.round((contactos / vistas) * 1000) / 10;
}
