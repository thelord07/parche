# PARCHE-014 — Nota de despliegue

> Esta nota la **ejecuta Joys** (o quien tenga acceso a `/srv/parche`), nunca un
> agente. Ningún paso de aquí lo ha corrido un agente contra producción — es la
> guía a seguir, derivada del plan aprobado (§7) y de `README.md`/`CLAUDE.md`
> del repo. Nada en esta nota borra, trunca ni fuerza nada sobre `data/` ni
> sobre el estado vivo de parche; cualquier paso destructivo sobre eso queda
> marcado explícitamente y requiere confirmación humana aparte. Única
> excepción, ya acotada por el propio script: el paso 1 (`deploy/backup.sh`)
> hace su propia poda de retención, borrando (`rm -rf`) subdirectorios de
> backups **viejos** dentro de `$BACKUP_DIR` (nunca dentro de `./data`,
> verificado por path antes de cada borrado) — ver `deploy/backup.sh` §3.

## 0. Contexto que hay que tener antes de empezar

- **No está verificado que prod ya corra PARCHE-013** (decisión Q1 del humano,
  2026-12-12). Esta ventana puede tener que aplicar **dos** migraciones:
  `0004_nasty_ironclad` (013) y `0005_military_doctor_octopus` (014, tabla
  `secret_dismissals`). `runMigrations` las aplica en orden y es idempotente,
  así que no hace falta nada especial para eso — pero el paso 2 confirma qué
  hay aplicado **antes** de tocar nada, y el backup del paso 1 cubre las dos.
- **Si 013 entra en esta misma ventana**, su re-escaneo por `rules_version`
  puede cerrar hallazgos como `rules_update` (falsos positivos ya corregidos
  en `@chamba/core` 1.15.1). Los "5 hallazgos de CyA" que vio Joys el
  2026-12-11 pueden ser **menos, o distintos**, después del arranque. Por eso:
  **no se descarta nada hasta que el re-escaneo termine** (`/health` →
  `secretScan.state: 'done'`). Anota en tu reporte el número real que veas,
  no los 5 del ticket.
- Prod corre con **Docker Compose**, no con `pnpm` en el host. No ejecutes
  `pnpm build` ni `pnpm install` directamente en el host de prod — el build
  pasa dentro del contenedor.

## 1. Backup — primero, siempre, con confirmación humana

```bash
cd /srv/parche
BACKUP_DIR=/srv/parche-backups ./deploy/backup.sh
```

Verifica que el snapshot de SQLite y el tar de `blobs/` quedaron escritos y
con un tamaño razonable (no 0 bytes). `backup.sh` exige `BACKUP_DIR` absoluto
y existente — no lo crea solo.

```bash
sqlite3 /srv/parche-backups/<fecha>/parche.db "PRAGMA integrity_check"
# esperado: ok
```

Si este paso falla o el tamaño no parece razonable: **detente** y no sigas al
paso 3. Esto no es negociable — sin backup verificado, no hay migración.

## 2. Verificar qué hay aplicado en prod — no se asume nada

Dos comprobaciones, antes de actualizar el código:

**2a. `/health`** — mira `version` y `secretScan`.

**2b. `__drizzle_migrations`**, leído dentro del contenedor en modo readonly
(no interfiere con el WAL del proceso vivo):

```bash
cd /srv/parche
docker compose exec parche node -e "
  const D = require('better-sqlite3');
  const d = new D('/data/parche.db', { readonly: true });
  console.log(d.prepare('SELECT created_at FROM __drizzle_migrations ORDER BY created_at').all());
"
```

Compara los `created_at` contra el journal del repo:

| Migración | `when` esperado |
|---|---|
| `0003_*` | `1794482392636` |
| `0004_nasty_ironclad` (013) | `1794534276947` |
| `0005_military_doctor_octopus` (014) | `1797078137710` |

Anota en tu reporte cuáles de estas tres ya estaban aplicadas **antes** de
este despliegue.

## 2-bis. Dos migraciones en la misma ventana — qué esperar

Si `0004` **no** estaba aplicada y entra junto con `0005`: al arrancar corre
primero el backfill/re-escaneo de 013 (por `rules_version`). **No toques
ningún botón de "No es un secreto" hasta que `/health` diga
`secretScan.state: 'done'`** (en 013 el campo es el objeto completo
`{state, rulesVersion, pending, scanned}`, no un string suelto). Descartar
durante el re-escaneo no corrompería nada (el descarte es por fingerprint y
el filtro de lectura es derivado — ver README §"Secret scanning"), pero la
lista estaría moviéndose bajo tus pies y el conteo de tu reporte no cuadraría
con lo que viste.

## 3. Actualizar

```bash
cd /srv/parche
git pull
docker compose up -d --build
```

El build de la imagen hace `pnpm install --frozen-lockfile` + `pnpm build`
dentro del contenedor. `runMigrations` corre al arrancar el proceso y es
idempotente — no hace falta invocarlo a mano.

## 4. Verificación post-arranque

```bash
docker compose logs -f parche
```

Busca:
- la línea de `secret-scan` del backfill arrancando, sin warnings de
  migración;
- que `/health` llegue a `secretScan.state: 'done'`;
- que el CLI de admin responda dentro del contenedor:
  ```bash
  docker compose exec parche node dist/admin-cli.js
  ```

Y, con el mismo patrón de solo lectura del paso 2b, confirma dentro del
contenedor (nunca copiando el `.db` fuera ni abriéndolo desde el host
mientras el contenedor escribe en WAL):

```bash
docker compose exec parche node -e "
  const D = require('better-sqlite3');
  const d = new D('/data/parche.db', { readonly: true });
  console.log(d.prepare(\"SELECT name FROM sqlite_master WHERE type='table' AND name='secret_dismissals'\").get());
  console.log(d.prepare('SELECT created_at FROM __drizzle_migrations ORDER BY created_at').all());
"
```

Confirma que:
- `secret_dismissals` existe en `sqlite_master`;
- la fila de `0005` aparece **exactamente una vez** en `__drizzle_migrations`
  (y la de `0004` también, si entró en esta misma ventana).

## 5. Verificación funcional (lo que pide AC-3) — solo con `secretScan.state: 'done'`

Joys entra al dashboard de CyA como owner y comprueba:

1. el título dice "N notas · M hallazgos" y el número de filas listadas
   (expandiendo cada nota) cuadra con M;
2. los hallazgos de CyA que **sigan existiendo tras el re-escaneo de 013**
   (pueden ser menos de los 5 originales del ticket — anota el número real
   que veas, no asumas que son 5) ofrecen "No es un secreto" **tanto en
   abiertos como en "Pendiente rotar credencial"** (decisión Q6);
3. descartar uno de ellos lo mueve a "Ignorados" y el botón "Deshacer" lo
   devuelve;
4. descartar uno de los que estaban en "Pendiente rotar credencial" lo manda
   a "Ignorados" y **no** lo marca como rotado (no se escribe ningún acuse).

Si algo de esto no se cumple: no sigas al paso 6, reporta el detalle exacto
(qué viste vs. qué esperabas) y vuelve a este documento o al ticket.

## 6. AC-4 — aparte, y después (acción humana, no de este despliegue)

Solo cuando Joys haya hecho el paso 5 completo: puede empezar a descartar los
dummies reales de CyA. Recién entonces queda desbloqueado el ítem del tablero
de pasar `PARCHE_SECRET_GATE` a `block`.

**Cambiar a `block` NO es parte de este despliegue.** Es una decisión aparte,
ya condicionada por 013 a que todo el equipo tenga un cliente chamba
`≥1.15.1` (ver README "Deployment order to switch `PARCHE_SECRET_GATE` to
`block`"). No la tomes como parte de esta ventana de despliegue.

## 7. Rollback

**De código** (mismo mecanismo de Compose):

```bash
cd /srv/parche
git checkout <tag-anterior>
docker compose up -d --build
```

La migración es aditiva (solo `CREATE TABLE`/`CREATE INDEX`), así que el
código viejo convive con la tabla nueva — simplemente la ignora. El rollback
de código **no necesita** rollback de esquema.

**No hay, y no debe haber, un paso de rollback de esquema** en esta nota:
cualquier `DROP TABLE` es una operación destructiva que **requiere
confirmación humana explícita** — la alternativa no destructiva (dejar la
tabla huérfana) es la correcta y es la que se documenta aquí.

Si en algún momento hiciera falta volver al estado de antes del backup, el
procedimiento es el de `deploy/restore.md` (dentro del repo `parche`, en
`/srv/parche/deploy/restore.md` en producción) — es una operación
**destructiva que pisa `data/`**, requiere **confirmación humana explícita**
y la ejecuta Joys, nunca un agente.

---

Si en cualquier punto de este despliegue alguien propone `drizzle-kit push`,
resetear `data/`, o un force-push a la rama: eso **requiere confirmación
humana explícita** y no lo ejecuta ningún agente.
