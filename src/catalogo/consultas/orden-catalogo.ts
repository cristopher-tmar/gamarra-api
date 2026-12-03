import { Prisma } from '../../generated/prisma/client';
import {
  EstadoProcesamientoImagen,
} from '../../generated/prisma/enums';
import {
  PESOS_EVENTO_COMPORTAMIENTO,
} from '../../shared/popularidad/pesos-evento-comportamiento';

export interface FiltrosCatalogo {
  buscar?: string;
  categoria?: string;
  tiendaId?: number;
}

/**
 * Consultas del orden predeterminado del catálogo.
 *
 * Prisma no permite ordenar por la existencia de
 * una imagen ni por una suma ponderada de eventos,
 * por eso el orden se resuelve en SQL antes de
 * paginar. Todos los valores viajan como
 * parámetros (Prisma.sql), nunca concatenados.
 *
 * Orden:
 *   1. Productos disponibles (stock > 0).
 *   2. Productos con al menos una imagen activa
 *      y procesada (las que muestra el catálogo).
 *   3. Mayor popularidad: suma de los eventos de
 *      comportamiento según sus pesos.
 *   4. Más recientes (fecha_creacion DESC) y, como
 *      desempate estable, id DESC. El id es único,
 *      así que el orden es total y las páginas no
 *      se solapan mientras los datos no cambien.
 */

export function construirConsultaTotalCatalogo(
  filtros: FiltrosCatalogo,
): Prisma.Sql {
  return Prisma.sql`
    SELECT COUNT(*)::integer AS total
    FROM producto p
    INNER JOIN tienda t ON t.id = p.tienda_id
    WHERE ${construirFiltroCatalogo(filtros)}
  `;
}

export function construirConsultaPaginaCatalogo(
  filtros: FiltrosCatalogo,
  limite: number,
  registrosAOmitir: number,
): Prisma.Sql {
  return Prisma.sql`
    SELECT p.id
    FROM producto p
    INNER JOIN tienda t ON t.id = p.tienda_id
    LEFT JOIN (
      SELECT
        e.producto_id,
        SUM(${construirPesoEvento()}) AS puntaje
      FROM evento_comportamiento e
      WHERE e.producto_id IS NOT NULL
      GROUP BY e.producto_id
    ) popularidad ON popularidad.producto_id = p.id
    WHERE ${construirFiltroCatalogo(filtros)}
    ORDER BY
      (p.stock > 0) DESC,
      EXISTS (
        SELECT 1
        FROM producto_imagen pi
        WHERE pi.producto_id = p.id
          AND pi.estado = true
          AND pi.estado_procesamiento::text =
            ${EstadoProcesamientoImagen.PROCESADA}
      ) DESC,
      COALESCE(popularidad.puntaje, 0) DESC,
      p.fecha_creacion DESC,
      p.id DESC
    LIMIT ${limite}::integer
    OFFSET ${registrosAOmitir}::integer
  `;
}

function construirFiltroCatalogo(
  filtros: FiltrosCatalogo,
): Prisma.Sql {
  const condiciones: Prisma.Sql[] = [
    Prisma.sql`p.estado = true`,
    Prisma.sql`t.estado = true`,
  ];

  if (filtros.tiendaId !== undefined) {
    condiciones.push(
      Prisma.sql`p.tienda_id = ${filtros.tiendaId}::integer`,
    );
  }

  if (filtros.categoria) {
    condiciones.push(
      Prisma.sql`LOWER(p.categoria) = LOWER(${filtros.categoria})`,
    );
  }

  if (filtros.buscar) {
    const patron =
      `%${escaparPatronLike(filtros.buscar)}%`;

    condiciones.push(
      Prisma.sql`(
        p.codigo ILIKE ${patron}
        OR p.nombre ILIKE ${patron}
        OR p.categoria ILIKE ${patron}
        OR p.descripcion ILIKE ${patron}
      )`,
    );
  }

  return Prisma.join(
    condiciones,
    ' AND ',
  );
}

function construirPesoEvento(): Prisma.Sql {
  const casos = Object.entries(
    PESOS_EVENTO_COMPORTAMIENTO,
  ).map(
    ([tipo, peso]) =>
      Prisma.sql`WHEN ${tipo} THEN ${peso}::integer`,
  );

  return Prisma.sql`CASE e.tipo::text ${Prisma.join(
    casos,
    ' ',
  )} ELSE 0 END`;
}

/**
 * Escapa los comodines de LIKE para que "%" o "_"
 * escritos por el usuario se busquen literalmente.
 */
function escaparPatronLike(
  valor: string,
): string {
  return valor.replace(/[\\%_]/g, '\\$&');
}
