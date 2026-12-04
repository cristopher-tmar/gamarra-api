import { Prisma } from '../../generated/prisma/client';
import {
  conteos,
  eventosDelVendedor,
} from '../consultas/analitica-vendedor.sql';

/**
 * Conteo diario por producto y tipo de evento
 * (día local de Lima) dentro de [desde, hasta].
 * Solo productos de las tiendas del comerciante;
 * opcionalmente, un único producto.
 */
export function consultaConteosDiarios(
  usuarioId: number,
  desde: string,
  hasta: string,
  zonaHoraria: string,
  productoId: number | null = null,
): Prisma.Sql {
  const dia = Prisma.sql`(((e.fecha_evento AT TIME ZONE 'UTC') AT TIME ZONE ${zonaHoraria})::date)`;
  const filtroProducto =
    productoId === null
      ? Prisma.empty
      : Prisma.sql`AND e.producto_id = ${productoId}::integer`;

  return Prisma.sql`
    SELECT
      e.producto_id AS "productoId",
      ${dia}::text AS dia,
      ${conteos(Prisma.sql`e.id`, Prisma.sql`e.tipo`, Prisma.sql`TRUE`, '')},
      COUNT(e.id) FILTER (WHERE e.metadata->>'datoDePrueba' = 'true')::integer AS "eventosDePrueba"
    ${eventosDelVendedor(usuarioId, desde, hasta, zonaHoraria)}
    ${filtroProducto}
    -- Posicional: la zona horaria va como parámetro y PostgreSQL no
    -- reconocería como iguales dos expresiones con parámetros distintos.
    GROUP BY 1, 2
    ORDER BY 1, 2
  `;
}
