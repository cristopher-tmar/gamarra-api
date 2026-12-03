import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
} from '../generated/prisma/client';
import {
  TipoEventoComportamiento,
} from '../generated/prisma/enums';
import {
  PrismaService,
} from '../prisma/prisma.service';
import {
  RegistrarEventoDto,
} from './dto/registrar-evento.dto';

/**
 * Ventana de deduplicación de vistas.
 *
 * Una vista única es un PRODUCTO_VISTO por
 * producto e identidad dentro de 30 minutos
 * desde la última vista registrada:
 *  - usuario autenticado: usuarioId + productoId
 *  - visitante: sessionId + productoId
 */
export const VENTANA_VISTA_UNICA_MS =
  30 * 60 * 1000;

/** Eventos que siempre se refieren a un producto. */
const EVENTOS_CON_PRODUCTO: TipoEventoComportamiento[] = [
  TipoEventoComportamiento.PRODUCTO_VISTO,
  TipoEventoComportamiento.FAVORITO_AGREGADO,
  TipoEventoComportamiento.FAVORITO_ELIMINADO,
  TipoEventoComportamiento.RESULTADO_SELECCIONADO,
  TipoEventoComportamiento.CONTACTO_WHATSAPP,
];

/** Eventos de búsqueda: no se asocian a un producto. */
const EVENTOS_SIN_PRODUCTO: TipoEventoComportamiento[] = [
  TipoEventoComportamiento.BUSQUEDA_TEXTO,
  TipoEventoComportamiento.BUSQUEDA_VISUAL,
];

/** Eventos que pueden llevar el texto buscado. */
const EVENTOS_CON_TERMINO: TipoEventoComportamiento[] = [
  TipoEventoComportamiento.BUSQUEDA_TEXTO,
  TipoEventoComportamiento.RESULTADO_SELECCIONADO,
];

const eventoSelect = {
  id: true,
  tipo: true,
  usuarioId: true,
  productoId: true,
  sessionId: true,
  terminoBusqueda: true,
  metadata: true,
  fechaEvento: true,
} as const;

interface ProductoDelEvento {
  id: number;
  tiendaId: number;
  tienda: {
    codigo: string;
  };
}

export interface ResultadoRegistroEvento {
  mensaje: string;
  /** `false` cuando la vista ya estaba registrada. */
  registrado: boolean;
  duplicado: boolean;
  evento: Prisma.EventoComportamientoGetPayload<{
    select: typeof eventoSelect;
  }>;
}

@Injectable()
export class EventosComportamientoService {
  /** Reloj inyectable para las pruebas. */
  ahora: () => Date = () => new Date();

  constructor(
    private readonly prisma:
      PrismaService,
  ) { }

  async registrar(
    registrarEventoDto:
      RegistrarEventoDto,
    usuarioId?: number,
  ): Promise<ResultadoRegistroEvento> {
    this.validarContexto(
      registrarEventoDto,
    );

    const producto =
      registrarEventoDto.productoId !== undefined
        ? await this.obtenerProducto(
          registrarEventoDto.productoId,
        )
        : null;

    const data: Prisma.EventoComportamientoUncheckedCreateInput = {
      tipo: registrarEventoDto.tipo,
      usuarioId: usuarioId ?? null,
      productoId: producto?.id ?? null,
      sessionId: registrarEventoDto.sessionId,
      terminoBusqueda:
        registrarEventoDto.terminoBusqueda?.trim() ||
        null,
      metadata: this.normalizarMetadata(
        registrarEventoDto.metadata,
        producto,
      ),
    };

    if (
      registrarEventoDto.tipo ===
        TipoEventoComportamiento.PRODUCTO_VISTO &&
      producto
    ) {
      return this.registrarVista(
        data,
        producto.id,
        usuarioId,
      );
    }

    const evento =
      await this.prisma.eventoComportamiento.create({
        data,
        select: eventoSelect,
      });

    return {
      mensaje: 'Evento registrado correctamente',
      registrado: true,
      duplicado: false,
      evento,
    };
  }

  /**
   * Registra la vista solo si no hay otra de la
   * misma identidad para el producto dentro de la
   * ventana. El bloqueo transaccional evita que
   * dos requests simultáneos creen dos vistas.
   */
  private registrarVista(
    data: Prisma.EventoComportamientoUncheckedCreateInput,
    productoId: number,
    usuarioId?: number,
  ): Promise<ResultadoRegistroEvento> {
    const identidad =
      usuarioId !== undefined
        ? `usuario:${usuarioId}`
        : `sesion:${data.sessionId}`;

    return this.prisma.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`
          SELECT pg_advisory_xact_lock(
            ${productoId}::integer,
            hashtext(${identidad})
          )
        `;

        const desde = new Date(
          this.ahora().getTime() -
            VENTANA_VISTA_UNICA_MS,
        );

        const existente =
          await transaction.eventoComportamiento.findFirst({
            where: {
              tipo:
                TipoEventoComportamiento.PRODUCTO_VISTO,
              productoId,
              fechaEvento: {
                gte: desde,
              },
              ...(usuarioId !== undefined
                ? { usuarioId }
                : {
                  sessionId: data.sessionId,
                  usuarioId: null,
                }),
            },
            orderBy: {
              fechaEvento: 'desc',
            },
            select: eventoSelect,
          });

        if (existente) {
          return {
            mensaje:
              'La vista ya estaba registrada en los últimos 30 minutos',
            registrado: false,
            duplicado: true,
            evento: existente,
          };
        }

        const evento =
          await transaction.eventoComportamiento.create({
            data: {
              ...data,
              fechaEvento: this.ahora(),
            },
            select: eventoSelect,
          });

        return {
          mensaje: 'Evento registrado correctamente',
          registrado: true,
          duplicado: false,
          evento,
        };
      },
    );
  }

  /** Valida que el tipo de evento sea coherente con sus campos. */
  private validarContexto(
    dto: RegistrarEventoDto,
  ): void {
    if (
      EVENTOS_CON_PRODUCTO.includes(dto.tipo) &&
      dto.productoId === undefined
    ) {
      throw new BadRequestException(
        `El evento ${dto.tipo} requiere un productoId`,
      );
    }

    if (
      EVENTOS_SIN_PRODUCTO.includes(dto.tipo) &&
      dto.productoId !== undefined
    ) {
      throw new BadRequestException(
        `El evento ${dto.tipo} no admite un productoId`,
      );
    }

    if (
      dto.terminoBusqueda !== undefined &&
      !EVENTOS_CON_TERMINO.includes(dto.tipo)
    ) {
      throw new BadRequestException(
        `El evento ${dto.tipo} no admite un terminoBusqueda`,
      );
    }

    if (
      dto.tipo ===
        TipoEventoComportamiento.BUSQUEDA_TEXTO &&
      !dto.terminoBusqueda?.trim()
    ) {
      throw new BadRequestException(
        'El evento BUSQUEDA_TEXTO requiere un terminoBusqueda',
      );
    }
  }

  /**
   * La tienda se toma de la relación real del
   * producto; el payload no puede asociar el
   * evento a otra tienda.
   */
  private normalizarMetadata(
    metadata: Record<string, unknown> | undefined,
    producto: ProductoDelEvento | null,
  ): Prisma.InputJsonValue | undefined {
    if (!metadata && !producto) {
      return undefined;
    }

    const {
      tiendaId: _tiendaId,
      tiendaCodigo: _tiendaCodigo,
      ...resto
    } = metadata ?? {};

    return {
      ...resto,
      ...(producto
        ? {
          tiendaId: producto.tiendaId,
          tiendaCodigo: producto.tienda.codigo,
        }
        : {}),
    } as Prisma.InputJsonValue;
  }

  private async obtenerProducto(
    productoId: number,
  ): Promise<ProductoDelEvento> {
    const producto =
      await this.prisma.producto
        .findFirst({
          where: {
            id: productoId,
            estado: true,
            tienda: {
              estado: true,
            },
          },
          select: {
            id: true,
            tiendaId: true,
            tienda: {
              select: {
                codigo: true,
              },
            },
          },
        });

    if (!producto) {
      throw new NotFoundException(
        'El producto relacionado con el evento no existe o no está disponible',
      );
    }

    return producto;
  }
}
