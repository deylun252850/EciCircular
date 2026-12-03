# Notas de despliegue para EcoCircular

## Persistencia

Por defecto, el backend guarda solicitudes en `data/requests.json`, relativo al directorio de trabajo.

Para usar almacenamiento persistente en Render:

1. Crear y montar un Render Disk.
2. Configurar `REQUESTS_FILE_PATH` con la ruta del archivo dentro del disco, por ejemplo `/var/data/requests.json`.
3. Verificar permisos de lectura/escritura para esa ruta.

Sin un disco persistente, los archivos locales de Render son efimeros y pueden perderse al reiniciar o redesplegar. Este repositorio no configura el disco ni realiza la migracion de datos existentes.

## Seguridad

Las operaciones `PUT /api/requests`, `DELETE /api/requests/:id` y `DELETE /api/requests` requieren `Authorization: Bearer <ADMIN_TOKEN>` cuando `ADMIN_TOKEN` esta configurado.

En Render o en `NODE_ENV=production`, una operacion destructiva sin `ADMIN_TOKEN` responde `503` y no modifica datos.

La credencial debe configurarse desde el proveedor de despliegue. No se incluye una credencial ni se modifica `.env`.

## Red y CORS

`PORT` debe ser el puerto entregado por la plataforma.

- Desarrollo local: `BIND_HOST=127.0.0.1`.
- Render o produccion: `BIND_HOST=0.0.0.0`.

`CORS_ORIGIN` acepta una lista separada por comas con los origenes frontend autorizados. Cuando esta vacio, se permite el uso sin origen y same-origin; no habilita un origen cruzado desconocido.
