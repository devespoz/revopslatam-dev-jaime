# ESTÁNDAR DE REQUERIMIENTOS
**Estándares de Desarrollo · Revops LATAM**  
*Documento interno — Aplica a CRM Card, Workflow, Integración API, Zapier, Lovable y Desarrollo de Agentes*

* **Cliente / Proyecto:** REVOPS LATAM — Flujo de Traspaso a Implementación (`rv_flow_revopslatam_traspaso`)
* **Repositorio:** `revopslatam-flow-traspaso`
* **Fecha de creación:** 15 de diciembre de 2026
* **Fecha de última modificación:** 15 de diciembre de 2026
* **Definido por:** Jaime Donoso Veloso (Desarrollador / Funcional RevOps)
* **Requerido por:** Revops LATAM
* **Prioridad:** Alta

---

## Tipo de desarrollo

| Tipo | Código | Marcar con X |
| :--- | :--- | :---: |
| CRM Card | `card` | |
| **Workflow custom code** | **`flow`** | **X** |
| Integración API | `api` | |
| Zapier | `zap` | |
| Lovable | `lov` | |
| Desarrollo de Agentes | `agt` | |

---

### Nombre del requerimiento
Automatización de Normalización de Contactos, Validación de Cierre Ganado, Traspaso a Implementación, Cierre de Tickets y Reporte Excel (`WF1` a `WF4` — Proyecto `rv_flow_revopslatam_traspaso`).

### Objetivo del requerimiento
Automatizar de extremo a extremo el ciclo de ingreso de contactos, validación comercial en *Cierre ganado*, creación de tickets y tareas de implementación en días hábiles, control de cierre de implementación y generación bajo demanda de reportes Excel en HubSpot (Portal `52439480`), asegurando calidad de datos, trazabilidad y cero duplicidad sin depender de APIs externas ni endpoints `batch`.

### Especificaciones del requerimiento
La solución se implementa mediante **4 workflows independientes** en HubSpot con acciones de **Código Personalizado (Node.js 24.x)**, consumiendo únicamente APIs REST individuales de HubSpot (`GET`, `POST`, `PATCH`) autenticadas mediante el secreto `RV_FLOW_Secret`:

#### 1. Workflow 1 — Normalización de Contacto al Ingreso (Paso 1)
* **Objeto / Trigger:** Contactos → Creación de contacto (`hs_object_id`).
* **Input (`inputFields`):** `hs_object_id`, `firstname`, `lastname`, `phone`.
* **Lógica y resultado esperado:** Formatea nombre y apellido con mayúscula inicial (*Title Case*) y estandariza el teléfono al formato chileno `+56 9 1234 5678` (manejando teléfonos con o sin prefijo `+56` y contactos sin teléfono sin fallar).

#### 2. Workflow 2 — Validación de Cierre Ganado, Ticket y Tareas de Implementación (Pasos 2, 3 y 4)
* **Objeto / Trigger:** Negocios → Etapa cambia a **Cierre ganado** (con repetición de ejecuciones activada).
* **Propiedades requeridas en Negocios:** `plan_contratado` (`Básico` / `Pro`) y `estado_de_validacion` (`Completo` / `Incompleto`).
* **Input (`inputFields`):** `deal_id`, `dealname`, `amount`, `plan_contratado`, `hubspot_owner_id`.
* **Acciones secuenciales:**
  1. **Validación de cierre (Paso 2):** Verifica contacto asociado, empresa asociada, RUT chileno válido (algoritmo Módulo 11), monto mayor a cero (`> 0`) y plan seleccionado. Actualiza `estado_de_validacion` a `Completo` o `Incompleto`. Si está incompleto, crea una nota detallando todos los requisitos faltantes y detiene el flujo.
  2. **Creación de Ticket (Paso 3):** Si la validación resulta `Completo`, crea el ticket `Implementación - [Nombre del Negocio]` asociado al negocio, la empresa y el contacto, verificando previamente que no exista otro ticket de implementación asociado para evitar duplicados ante reinscripciones.
  3. **Creación de Tareas por Plan (Paso 4):** Crea las tareas asociadas al ticket y asignadas al propietario del negocio según el plan contratado (con control de idempotencia):
     * **Plan Básico (3 tareas):** Bienvenida (`+1` día hábil), Levantamiento (`+3` días hábiles), Capacitación (`+7` días hábiles).
     * **Plan Pro (5 tareas):** Bienvenida (`+1` día hábil), Levantamiento (`+3` días hábiles), Configuración (`+6` días hábiles), Capacitación (`+10` días hábiles), Revisión (`+15` días hábiles).
     * **Reglas de calendario y propietario:** Excluye fines de semana (sábado y domingo), el 25 de diciembre y el 1 de enero. Si el negocio no tiene propietario asignado, crea una nota de aviso.

#### 3. Workflow 3 — Validación al Cerrar Ticket de Implementación (Paso 5)
* **Objeto / Trigger:** Tickets → Estado del ticket cambia a **Cerrado** (con repetición de ejecuciones activada).
* **Input (`inputFields`):** `ticket_id`, `ticket_subject`, `create_date`.
* **Lógica y resultado esperado:** Consulta todas las tareas asociadas al ticket. Si falta al menos una tarea por completar, crea una nota listando las tareas pendientes y devuelve el ticket a la etapa anterior (`Esperando acción por nuestra parte`). Si todas están completadas, calcula los días hábiles transcurridos desde la creación del ticket, actualiza en la empresa asociada las propiedades `fecha_de_termino` y `dias_habiles_de_implementacion`, y crea una nota resumen. Incorpora reintentos automáticos con *exponential backoff* ante errores HTTP `429` y `5xx`.

#### 4. Workflow 4 — Generación y Subida de Reporte Excel (Paso 6)
* **Objeto / Trigger:** Negocios → Propiedad `Generar Excel` (`generar_excel`) cambia a verdadero (`true`).
* **Input (`inputFields`):** `deal_id`.
* **Lógica y resultado esperado:** Consulta vía `GET` los 10 contactos iniciales creados en el portal junto con su empresa y negocio asociados; genera en memoria un archivo `.xlsx` con dos hojas: **`Datos`** (contacto, correo, teléfono, empresa, RUT, negocio, monto y plan) y **`Resultados`** (contacto, empresa, negocio y estado de validación); sube el archivo vía `POST /files/v3/files` a HubSpot Files; guarda el enlace público en `Link Excel` (`link_excel`) y devuelve `Generar Excel` (`generar_excel`) a falso (`false`) vía `PATCH`.

---

## Consideraciones
* **Preparación de entorno:** Apagar workflows previos, limpiar registros existentes y crear 10 contactos iniciales con correos terminados en `@example.com`, cada uno asociado a su empresa y negocio.
* **Restricciones técnicas:** Prohibido el uso de endpoints `batch` o APIs externas; autenticación exclusiva mediante Private App con scopes mínimos (CRM Objects + `files.read` / `files.write`) guardada como secreto `RV_FLOW_Secret`.
* **Gobernanza y entregables:** Respaldo por paso en GitHub (repositorio `revopslatam-flow-traspaso`, rama `test`, un archivo `.js` por bloque de custom code, `README.md`, `.env` sin valores y Pull Request abierto hacia `main` sin auto-aprobación), Test Script estándar con evidencia, documentación para usuarios no técnicos en `docs/` y cápsula explicativa en video.

## Supuestos importantes
* Los endpoints REST v3/v4 de HubSpot (CRM y Files) y el runtime Node.js 24.x de Custom Code operan dentro de los límites estándar de tiempo de ejecución.
* El calendario de días hábiles excluye únicamente fines de semana y los feriados fijos 25 de diciembre y 1 de enero.
* Los 10 contactos iniciales creados tras limpiar la base corresponden a los 10 primeros registros devueltos por `GET /crm/v3/objects/contacts?limit=10`.

## Riesgos
* La ausencia de control de idempotencia o de repetición de ejecuciones en los desencadenantes podría generar duplicación de tickets/tareas ante cambios de etapa o impedir re-evaluar un negocio corregido tras ser marcado como `Incompleto`.
* Errores transitorios de red (`5xx`) o límites de tasa (`429`) durante consultas encadenadas podrían interrumpir el flujo si no se manejan mediante reintentos controlados.
* La exposición accidental de tokens en el repositorio o en el video comprometería la seguridad del portal, mitigándose mediante el uso exclusivo de secretos y `.env` sin valores.

## Referencia cruzada
* **Estándar de Nomenclatura (Documento 0):** Proyecto `rv_flow_revopslatam_traspaso` · Repositorio `revopslatam-flow-traspaso`.
* **Estándar de Test Script (Documento 2):** `docs/test_script.md` y `docs/rv_std_02_test-script_completado.docx`.