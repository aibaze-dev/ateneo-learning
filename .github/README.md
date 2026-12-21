# Producción en GitHub Actions

[Deploy production](workflows/deploy.yml) se ejecuta con cada push a `main`, tanto directo como al fusionar un pull request. Abrir, actualizar o cerrar un PR sin fusionarlo, crear un tag o hacer push a otra rama no dispara el workflow.

## Configuración

1. En **Settings → Environments → production → Deployment branches and tags**, elegí **Selected branches and tags → Add deployment branch or tag rule → Branch**. Escribí `main` y guardá. Dejá esa única regla.
2. Agregá los valores de la tabla al environment `production`. Generá la clave en el proyecto Convex correcto. El proyecto de desarrollo también puede tener una clave con prefijo `prod:`.
3. Para publicar con un push directo, las reglas de `main` tienen que permitirle hacer push a tu usuario. La regla del environment solo controla qué ramas pueden desplegar.

| Tipo | Nombre | Valor |
| --- | --- | --- |
| Secret | `CONVEX_DEPLOY_KEY` | Clave del deployment de producción |
| Variable | `VITE_CONVEX_SITE_URL` | `https://<deployment>.convex.site` del mismo deployment |
| Variable | `VITE_SITE_URL` | URL pública HTTPS base de las tiendas |
| Variable | `VITE_STRIPE_PUBLISHABLE_KEY` | Clave publicable de Stripe Live (`pk_live_…`) |

Para [Sentry](../README.md#sentry-en-el-recorrido-del-comprador), agregá la variable `VITE_SENTRY_DSN` en `production`. Si querés subir mapas de código, agregá también las variables `SENTRY_ORG` y `SENTRY_PROJECT` y el secreto `SENTRY_AUTH_TOKEN`.

Los nombres de todas las variables del proyecto están en `.env.example`. Static Hosting obtiene `VITE_CONVEX_URL` durante el build. Las credenciales del backend quedan en Convex. Reservá el `.env` local para desarrollo.

## Verificación

En **Actions → Deploy production**, revisá el job del push. Ejecuta `pnpm test` sin la clave, comprueba que el commit siga en la punta de `main` y ejecuta `pnpm run deploy-no-commit`. El comando compila, publica backend y sitio, y verifica los archivos públicos. Buscá `Deploy OK` en el último paso.

Los despliegues se ejecutan de a uno. Si avanzó `main` antes de la última comprobación, se omite la publicación anterior. Si falla la verificación final, la publicación pudo haberse realizado. Revisá el log antes de reintentar.

