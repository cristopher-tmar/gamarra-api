import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import {
  validate,
  ValidationError,
} from 'class-validator';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProductoDto } from './dto/create-producto.dto';
import { CreateProductosMasivoDto } from './dto/create-productos-masivo.dto';
import { UpdateProductoDto } from './dto/update-producto.dto';
import { ImageStorage } from '../producto-imagenes/interfaces/image-storage.interface';

import type { JwtPayload } from '../auth/guards/jwt-auth.guard';
import {
  RolUsuario,
  TipoEventoComportamiento,
} from '../generated/prisma/enums';

import { productoImagenSelect } from '../producto-imagenes/selects/producto-imagen.select';
import { tiendaProductoSelect } from '../tiendas/selects/tienda-producto.select';

export interface ProductoMasivoRegistrado {
  fila: number;
  id: number;
  codigo: string;
  nombre: string;
}

export interface ProductoMasivoError {
  fila: number;
  codigo: string | null;
  motivos: string[];
}

export interface ResultadoRegistroMasivo {
  totalRecibidos: number;
  registrados: number;
  rechazados: number;
  productosRegistrados: ProductoMasivoRegistrado[];
  errores: ProductoMasivoError[];
}

@Injectable()
export class ProductosService {

  constructor(
    private readonly prisma: PrismaService,
    private readonly imageStorage: ImageStorage,
  ) { }

  private readonly logger = new Logger(
    ProductosService.name,
  );

  private validarPermisoSobreTienda(
    usuario: JwtPayload,
    propietarioId: number,
    mensaje: string,
  ): void {
    const esAdministrador =
      usuario.rol === RolUsuario.ADMINISTRADOR;

    const esPropietario =
      propietarioId === usuario.sub;

    if (!esAdministrador && !esPropietario) {
      throw new ForbiddenException(mensaje);
    }
  }

  async create(
    createProductoDto: CreateProductoDto,
    usuario: JwtPayload,
  ) {
    const tienda =
      await this.prisma.tienda.findUnique({
        where: {
          id: createProductoDto.tiendaId,
        },
      });

    if (!tienda) {
      throw new NotFoundException(
        `No existe una tienda con el ID ${createProductoDto.tiendaId}`,
      );
    }

    this.validarPermisoSobreTienda(
      usuario,
      tienda.usuarioId,
      'No tiene permisos para registrar productos en esta tienda',
    );

    const productoExistente =
      await this.prisma.producto.findUnique({
        where: {
          codigo: createProductoDto.codigo,
        },
      });

    if (productoExistente) {
      throw new ConflictException(
        `Ya existe un producto con el código ${createProductoDto.codigo}`,
      );
    }

    return this.prisma.producto.create({
      data: {
        tiendaId: createProductoDto.tiendaId,
        codigo: createProductoDto.codigo,
        nombre: createProductoDto.nombre,
        categoria: createProductoDto.categoria,
        descripcion: createProductoDto.descripcion,
        precio: createProductoDto.precio,
        stock: createProductoDto.stock,
        atributos: createProductoDto.atributos
          ? (
            createProductoDto.atributos as
            Prisma.InputJsonValue
          )
          : undefined,
        estado: createProductoDto.estado,
      },
      include: {
        tienda: {
          select: tiendaProductoSelect,
        },
        imagenes: {
          select: productoImagenSelect,
          orderBy: [
            {
              principal: 'desc',
            },
            {
              orden: 'asc',
            },
          ],
        },
      },
    });
  }

  /*
   * Registro masivo con registro parcial.
   *
   * Cada producto se valida con CreateProductoDto (mismas reglas
   * que POST /productos) y se registra mediante create(), que sigue
   * siendo la única lógica de creación. Un producto rechazado no
   * impide el registro de los demás.
   */
  async createMany(
    createProductosMasivoDto: CreateProductosMasivoDto,
    usuario: JwtPayload,
  ): Promise<ResultadoRegistroMasivo> {
    const { productos } =
      createProductosMasivoDto;

    const productosRegistrados:
      ProductoMasivoRegistrado[] = [];

    const errores: ProductoMasivoError[] = [];

    // Código (sin espacios laterales) -> fila donde apareció por primera vez
    const codigosEnLote =
      new Map<string, number>();

    for (const [indice, item] of productos.entries()) {
      const filaPorDefecto = indice + 1;

      if (
        typeof item !== 'object' ||
        item === null ||
        Array.isArray(item)
      ) {
        errores.push({
          fila: filaPorDefecto,
          codigo: null,
          motivos: [
            'El producto debe enviarse como un objeto JSON',
          ],
        });

        continue;
      }

      const { fila: filaOrigen, ...datos } =
        item as Record<string, unknown>;

      const fila =
        Number.isInteger(filaOrigen) &&
        (filaOrigen as number) > 0
          ? (filaOrigen as number)
          : filaPorDefecto;

      const codigo =
        typeof datos.codigo === 'string'
          ? datos.codigo.trim()
          : null;

      // Detección de códigos repetidos dentro del mismo lote
      if (codigo) {
        const filaAnterior =
          codigosEnLote.get(codigo);

        if (filaAnterior !== undefined) {
          errores.push({
            fila,
            codigo,
            motivos: [
              `El código ${codigo} está repetido en el lote (fila ${filaAnterior})`,
            ],
          });

          continue;
        }

        codigosEnLote.set(codigo, fila);
      }

      const productoDto = plainToInstance(
        CreateProductoDto,
        datos,
      );

      const erroresValidacion = await validate(
        productoDto,
        {
          whitelist: true,
          forbidNonWhitelisted: true,
        },
      );

      if (erroresValidacion.length > 0) {
        errores.push({
          fila,
          codigo,
          motivos: this.obtenerMensajesValidacion(
            erroresValidacion,
          ),
        });

        continue;
      }

      try {
        const producto = await this.create(
          productoDto,
          usuario,
        );

        productosRegistrados.push({
          fila,
          id: producto.id,
          codigo: producto.codigo,
          nombre: producto.nombre,
        });
      } catch (error: unknown) {
        errores.push({
          fila,
          codigo,
          motivos: this.obtenerMensajesError(
            error,
            fila,
          ),
        });
      }
    }

    return {
      totalRecibidos: productos.length,
      registrados: productosRegistrados.length,
      rechazados: errores.length,
      productosRegistrados,
      errores: errores.sort(
        (a, b) => a.fila - b.fila,
      ),
    };
  }

  private obtenerMensajesValidacion(
    errores: ValidationError[],
  ): string[] {
    return errores.flatMap((error) => [
      ...Object.values(error.constraints ?? {}),
      ...this.obtenerMensajesValidacion(
        error.children ?? [],
      ),
    ]);
  }

  private obtenerMensajesError(
    error: unknown,
    fila: number,
  ): string[] {
    if (error instanceof HttpException) {
      const respuesta = error.getResponse();

      if (typeof respuesta === 'string') {
        return [respuesta];
      }

      const mensaje = (
        respuesta as { message?: unknown }
      ).message;

      if (Array.isArray(mensaje)) {
        return mensaje.map(String);
      }

      if (typeof mensaje === 'string') {
        return [mensaje];
      }

      return [error.message];
    }

    if (
      error instanceof
        Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return [
        'Ya existe un producto con el código indicado',
      ];
    }

    this.logger.error(
      `Error inesperado al registrar el producto de la fila ${fila}`,
      error instanceof Error
        ? error.stack
        : String(error),
    );

    return [
      'Error inesperado al registrar el producto',
    ];
  }

  /**
   * Lista los productos del usuario con sus
   * métricas reales de interés, calculadas desde
   * EventoComportamiento:
   *   - vistas: eventos PRODUCTO_VISTO.
   *   - contactos: eventos CONTACTO_WHATSAPP.
   */
  async findAll(usuario: JwtPayload) {
    const esAdministrador =
      usuario.rol === RolUsuario.ADMINISTRADOR;

    const productos = await this.prisma.producto.findMany({
      where: esAdministrador
        ? undefined
        : {
          tienda: {
            usuarioId: usuario.sub,
          },
        },
      include: {
        tienda: {
          select: tiendaProductoSelect,
        },
        imagenes: {
          where: {
            estado: true,
          },
          select: productoImagenSelect,
          orderBy: [
            {
              principal: 'desc',
            },
            {
              orden: 'asc',
            },
          ],
        },
      },
      orderBy: {
        id: 'desc',
      },
    });

    if (productos.length === 0) {
      return [];
    }

    const eventos =
      await this.prisma.eventoComportamiento.groupBy({
        by: ['productoId', 'tipo'],
        where: {
          productoId: {
            in: productos.map((producto) => producto.id),
          },
          tipo: {
            in: [
              TipoEventoComportamiento.PRODUCTO_VISTO,
              TipoEventoComportamiento.CONTACTO_WHATSAPP,
            ],
          },
        },
        _count: {
          _all: true,
        },
      });

    const contar = (
      productoId: number,
      tipo: TipoEventoComportamiento,
    ) =>
      eventos.find(
        (evento) =>
          evento.productoId === productoId &&
          evento.tipo === tipo,
      )?._count._all ?? 0;

    return productos.map((producto) => ({
      ...producto,
      vistas: contar(
        producto.id,
        TipoEventoComportamiento.PRODUCTO_VISTO,
      ),
      contactos: contar(
        producto.id,
        TipoEventoComportamiento.CONTACTO_WHATSAPP,
      ),
    }));
  }

  async findOne(
    id: number,
    usuario: JwtPayload,
  ) {
    const producto =
      await this.prisma.producto.findUnique({
        where: {
          id,
        },
        include: {
          tienda: true,
          imagenes: {
            where: {
              estado: true,
            },
            select: productoImagenSelect,
            orderBy: [
              {
                principal: 'desc',
              },
              {
                orden: 'asc',
              },
            ],
          },
        },
      });

    if (!producto) {
      throw new NotFoundException(
        `No existe un producto con el ID ${id}`,
      );
    }

    this.validarPermisoSobreTienda(
      usuario,
      producto.tienda.usuarioId,
      'No tiene permisos para consultar este producto',
    );

    const {
      usuarioId,
      ...tiendaSinUsuarioId
    } = producto.tienda;

    return {
      ...producto,
      tienda: tiendaSinUsuarioId,
    };

  }

  async update(
    id: number,
    updateProductoDto: UpdateProductoDto,
    usuario: JwtPayload,
  ) {
    const productoActual =
      await this.prisma.producto.findUnique({
        where: {
          id,
        },
        include: {
          tienda: true,
        },
      });

    if (!productoActual) {
      throw new NotFoundException(
        `No existe un producto con el ID ${id}`,
      );
    }

    // El comerciante solo puede modificar productos
    // registrados en una de sus propias tiendas.
    this.validarPermisoSobreTienda(
      usuario,
      productoActual.tienda.usuarioId,
      'No tiene permisos para modificar este producto',
    );

    // Si intenta cambiar el producto de tienda,
    // validamos que la nueva tienda exista y le pertenezca.
    if (
      updateProductoDto.tiendaId !== undefined &&
      updateProductoDto.tiendaId !==
      productoActual.tiendaId
    ) {
      const nuevaTienda =
        await this.prisma.tienda.findUnique({
          where: {
            id: updateProductoDto.tiendaId,
          },
        });

      if (!nuevaTienda) {
        throw new NotFoundException(
          `No existe una tienda con el ID ${updateProductoDto.tiendaId}`,
        );
      }

      this.validarPermisoSobreTienda(
        usuario,
        nuevaTienda.usuarioId,
        'No tiene permisos para trasladar el producto a esta tienda',
      );
    }

    // Si cambia el código, verificamos que no esté
    // siendo utilizado por otro producto.
    if (
      updateProductoDto.codigo !== undefined &&
      updateProductoDto.codigo !==
      productoActual.codigo
    ) {
      const productoConCodigo =
        await this.prisma.producto.findUnique({
          where: {
            codigo: updateProductoDto.codigo,
          },
        });

      if (
        productoConCodigo &&
        productoConCodigo.id !== id
      ) {
        throw new ConflictException(
          `Ya existe otro producto con el código ${updateProductoDto.codigo}`,
        );
      }
    }

    const {
      atributos,
      ...datosProducto
    } = updateProductoDto;

    return this.prisma.producto.update({
      where: {
        id,
      },
      data: {
        ...datosProducto,

        /*
         * Solo se modifica atributos cuando el DTO
         * realmente contiene esa propiedad.
         *
         * Si no fue enviada, Prisma conserva el valor actual.
         */
        atributos:
          atributos !== undefined
            ? (
              atributos as
              Prisma.InputJsonValue
            )
            : undefined,
      },
      include: {
        tienda: {
          select: tiendaProductoSelect,
        },
        imagenes: {
          where: {
            estado: true,
          },
          select: productoImagenSelect,
          orderBy: [
            {
              principal: 'desc',
            },
            {
              orden: 'asc',
            },
          ],
        },
      },
    });
  }

  async remove(
    id: number,
    usuario: JwtPayload,
  ) {
    const producto =
      await this.prisma.producto.findUnique({
        where: {
          id,
        },
        include: {
          tienda: true,
          imagenes: {
            select: {
              id: true,
              nombreAlmacenado: true,
            },
          },
        },
      });

    if (!producto) {
      throw new NotFoundException(
        `No existe un producto con el ID ${id}`,
      );
    }

    this.validarPermisoSobreTienda(
      usuario,
      producto.tienda.usuarioId,
      'No tiene permisos para eliminar este producto',
    );

    const archivosSupabase = producto.imagenes
      .map((imagen) => imagen.nombreAlmacenado)
      .filter(
        (
          nombreAlmacenado,
        ): nombreAlmacenado is string =>
          nombreAlmacenado !== null,
      );

    /*
     * Al eliminar el producto, PostgreSQL elimina también
     * ProductoImagen y sus embeddings mediante cascade.
     */
    await this.prisma.producto.delete({
      where: {
        id,
      },
    });

    const archivosNoEliminados: string[] = [];

    /*
     * Después se eliminan de Supabase los archivos físicos.
     * Un error de almacenamiento no impide que continúe
     * la eliminación de los demás archivos.
     */
    for (const nombreAlmacenado of archivosSupabase) {
      try {
        await this.imageStorage.eliminar(
          nombreAlmacenado,
        );
      } catch (error: unknown) {
        archivosNoEliminados.push(
          nombreAlmacenado,
        );

        this.logger.error(
          `No se pudo eliminar de Supabase el archivo ${nombreAlmacenado}`,
          error instanceof Error
            ? error.stack
            : String(error),
        );
      }
    }

    const imagenesEliminadas =
      archivosSupabase.length -
      archivosNoEliminados.length;

    const almacenamientoLimpio =
      archivosNoEliminados.length === 0;

    return {
      mensaje: almacenamientoLimpio
        ? 'Producto eliminado correctamente'
        : 'Producto eliminado, pero algunos archivos no pudieron eliminarse del almacenamiento',
      productoId: id,
      imagenesEliminadas,
      archivosNoEliminados,
      almacenamientoLimpio,
    };
  }

}