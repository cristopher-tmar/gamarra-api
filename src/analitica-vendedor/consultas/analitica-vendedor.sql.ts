import { Prisma } from '../../generated/prisma/client';
import { TipoEventoComportamiento } from '../../generated/prisma/enums';
import type {
  AgrupacionSerie,
  DireccionOrden,
  OrdenProductos,
} from '../dto/consultar-analitica.dto';
import { type PeriodoAnalitica, sumarDias } from '../periodo-analitica';

/*
 * Consultas de la analítica del vendedor.
 *
 * Alcance: los eventos se unen a producto y
 * tienda, y SIEMPRE se filtran por
 * `tienda.usuario_id` = comerciante autenticado.
 * Cada evento pertenece a un único producto y
 * cada producto a una única tienda, así que la
 * unión no duplica filas.
 *
 * Todos los valores viajan como parámetros; el
 * ordenamiento sale de un mapa fijo, nunca del
 * texto de la solicitud.
 */

const {
  PRODUCTO_VISTO,
  FAVORITO_AGREGADO,
  FAVORITO_ELIMINADO,
  RESULTADO_SELECCIONADO,
  CONTACTO_WHATSAPP,
} = TipoEventoComportamiento;

/** Eventos con producto: los únicos atribuibles a un vendedor. */
export const TIPOS_EVENTO_ATRIBUIBLES = [
  PRODUCTO_VISTO,
  FAVORITO_AGREGADO,
  FAVORITO_ELIMINADO,
  RESULTADO_SELECCIONADO,
  CONTACTO_WHATSAPP,
] as const;

/** Columna de resultado → tipo de evento. */
const METRICAS: [string, TipoEventoComportamiento][] = [
  ['vistas', PRODUCTO_VISTO],
  ['favoritos', FAVORITO_AGREGADO],
  ['favoritosEliminados', FAVORITO_ELIMINADO],
  ['contactos', CONTACTO_WHATSAPP],
  ['seleccionesBusqueda', RESULTADO_SELECCIONADO],
];

/** Medianoche local de una fecha YYYY-MM-DD, convertida al UTC en que se guarda `fecha_evento`. */
function inicioDiaUtc(fecha: string, zonaHoraria: string): Prisma.Sql {
  return Prisma.sql`((${fecha}::date)::timestamp AT TIME ZONE ${zonaHoraria}) AT TIME ZONE 'UTC'`;
}

/** Eventos del vendedor en [desde, hastaInclusive], solo de tipos atribuibles. */
export function eventosDelVendedor(
  usuarioId: number,
  desde: string,
  hastaInclusive: string,
  zonaHoraria: string,
): Prisma.Sql {
  return Prisma.sql`
    FROM evento_comportamiento e
    INNER JOIN producto p ON p.id = e.producto_id
    INNER JOIN tienda t ON t.id = p.tienda_id
    WHERE t.usuario_id = ${usuarioId}::integer
      AND e.tipo::text IN (${Prisma.join([...TIPOS_EVENTO_ATRIBUIBLES])})
      AND e.fecha_evento >= ${inicioDiaUtc(desde, zonaHoraria)}
      AND e.fecha_evento < ${inicioDiaUtc(sumarDias(hastaInclusive, 1), zonaHoraria)}
  `;
}

/**
 * Un COUNT por métrica más el total. Se cuenta
 * el id del evento (no `*`) para que las filas
 * vacías de un LEFT JOIN valgan 0.
 */
export function conteos(
  columnaId: Prisma.Sql,
  columnaTipo: Prisma.Sql,
  condicion: Prisma.Sql,
  sufijo: string,
): Prisma.Sql {
  const columnas = METRICAS.map(
    ([nombre, tipo]) =>
      Prisma.sql`COUNT(${columnaId}) FILTER (WHERE ${condicion} AND ${columnaTipo}::text = ${tipo})::integer AS ${Prisma.raw(`"${nombre}${sufijo}"`)}`,
  );

  columnas.push(
    Prisma.sql`COUNT(${columnaId}) FILTER (WHERE ${condicion})::integer AS ${Prisma.raw(`"interacciones${sufijo}"`)}`,
  );

  return Prisma.join(columnas, ',\n');
}

/** Totales del periodo actual y del anterior en una sola lectura. */
export function consultaResumen(
  usuarioId: number,
  periodo: PeriodoAnalitica,
): Prisma.Sql {
  const enActual = Prisma.sql`e.fecha_evento >= ${inicioDiaUtc(periodo.desde, periodo.zonaHoraria)}`;
  const enAnterior = Prisma.sql`e.fecha_evento < ${inicioDiaUtc(periodo.desde, periodo.zonaHoraria)}`;

  return Prisma.sql`
    SELECT
      ${conteos(Prisma.sql`e.id`, Prisma.sql`e.tipo`, enActual, 'Actual')},
      ${conteos(Prisma.sql`e.id`, Prisma.sql`e.tipo`, enAnterior, 'Anterior')},
      COUNT(DISTINCT e.producto_id) FILTER (WHERE ${enActual})::integer AS "productosConActividadActual",
      COUNT(DISTINCT e.producto_id) FILTER (WHERE ${enAnterior})::integer AS "productosConActividadAnterior"
    ${eventosDelVendedor(usuarioId, periodo.anteriorDesde, periodo.hasta, periodo.zonaHoraria)}
  `;
}

/**
 * Serie sin huecos: `generate_series` crea todos
 * los días (o semanas ISO) del periodo y los
 * eventos se suman con LEFT JOIN, así un periodo
 * sin eventos queda en 0.
 */
export function consultaSerie(
  usuarioId: number,
  periodo: PeriodoAnalitica,
  agrupacion: AgrupacionSerie,
): Prisma.Sql {
  const unidad = agrupacion === 'semana' ? 'week' : 'day';
  const paso = agrupacion === 'semana' ? '1 week' : '1 day';
  const fechaLocalEvento = Prisma.sql`((e.fecha_evento AT TIME ZONE 'UTC') AT TIME ZONE ${periodo.zonaHoraria})`;

  return Prisma.sql`
    WITH puntos AS (
      SELECT generate_series(
        date_trunc(${unidad}, (${periodo.desde}::date)::timestamp),
        (${periodo.hasta}::date)::timestamp,
        ${paso}::interval
      )::date AS periodo
    ),
    eventos AS (
      SELECT
        date_trunc(${unidad}, ${fechaLocalEvento})::date AS periodo,
        e.id,
        e.tipo
      ${eventosDelVendedor(usuarioId, periodo.desde, periodo.hasta, periodo.zonaHoraria)}
    )
    SELECT
      pu.periodo::text AS periodo,
      ${conteos(Prisma.sql`ev.id`, Prisma.sql`ev.tipo`, Prisma.sql`TRUE`, '')}
    FROM puntos pu
    LEFT JOIN eventos ev ON ev.periodo = pu.periodo
    GROUP BY pu.periodo
    ORDER BY pu.periodo ASC
  `;
}

/** Columna SQL de cada criterio de orden admitido. */
const COLUMNAS_ORDEN: Record<OrdenProductos, string> = {
  vistas: '"vistas"',
  favoritos: '"favoritos"',
  contactos: '"contactos"',
  interacciones: '"interacciones"',
  stock: 'p.stock',
  nombre: 'LOWER(p.nombre)',
};

/**
 * Página de productos del vendedor con sus
 * métricas del periodo actual. Los productos sin
 * eventos aparecen con 0 (LEFT JOIN + COALESCE).
 */
export function consultaProductos(
  usuarioId: number,
  periodo: PeriodoAnalitica,
  orden: OrdenProductos,
  direccion: DireccionOrden,
  limite: number,
  omitir: number,
): Prisma.Sql {
  const columnasMetricas = METRICAS.map(
    ([nombre]) =>
      Prisma.sql`COALESCE(m.${Prisma.raw(`"${nombre}"`)}, 0)::integer AS ${Prisma.raw(`"${nombre}"`)}`,
  );

  return Prisma.sql`
    WITH metricas AS (
      SELECT
        e.producto_id,
        ${conteos(Prisma.sql`e.id`, Prisma.sql`e.tipo`, Prisma.sql`TRUE`, '')}
      ${eventosDelVendedor(usuarioId, periodo.desde, periodo.hasta, periodo.zonaHoraria)}
      GROUP BY e.producto_id
    ),
    favoritos_actuales AS (
      SELECT f.producto_id, COUNT(f.id)::integer AS total
      FROM favorito f
      INNER JOIN producto p ON p.id = f.producto_id
      INNER JOIN tienda t ON t.id = p.tienda_id
      WHERE t.usuario_id = ${usuarioId}::integer
      GROUP BY f.producto_id
    )
    SELECT
      p.id AS "productoId",
      p.codigo,
      p.nombre,
      p.categoria,
      p.stock,
      p.estado,
      t.id AS "tiendaId",
      t.codigo AS "tiendaCodigo",
      t.nombre AS "tiendaNombre",
      ${Prisma.join(columnasMetricas, ',\n')},
      COALESCE(m."interacciones", 0)::integer AS "interacciones",
      COALESCE(fa.total, 0)::integer AS "favoritosActuales"
    FROM producto p
    INNER JOIN tienda t ON t.id = p.tienda_id
    LEFT JOIN metricas m ON m.producto_id = p.id
    LEFT JOIN favoritos_actuales fa ON fa.producto_id = p.id
    WHERE t.usuario_id = ${usuarioId}::integer
    ORDER BY ${Prisma.raw(COLUMNAS_ORDEN[orden])} ${Prisma.raw(direccion === 'asc' ? 'ASC' : 'DESC')}, p.id ASC
    LIMIT ${limite}::integer
    OFFSET ${omitir}::integer
  `;
}
